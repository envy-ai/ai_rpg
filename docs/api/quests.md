# Quest API

Common payloads: see `docs/api/common.md`.

Quest state lives on the current player. There is no standalone quest-list route; the quest panel reads `/api/player`, using the serialized player's `quests` array for active quests and `completedQuests` array for completed quests.

Quest creation normally comes from the chat event pipeline. A newly generated quest is stored as a durable pending offer and appended to chat after the originating turn's event/status rows. While-you-were-away event passes append only the confirmation ids that pass returned and parent them to that arrival's visible entry. Every client renders the saved offer inline; it remains pending across disconnects and save/load until `/api/quests/confirm` accepts or declines it. Quest edits, manual completion, reward retry, and abandon actions use the routes below.

Initial physical-reward selection uses shared
[item-proposal novelty guidance](../classes/ItemBatchGenerationPlan.md): at least
25% of freely chosen portable designs, rounded up, should be genuinely new, and
more may be new. This includes freely authored item-supplying favor benefits,
while established reward names/designs and promised supplies stay fixed.
Physical rewards remain optional; non-item rewards and scenery do not count.
This is prompt-only guidance, not reward validation or a guarantee of new
families. Committed-prose extraction and reward application do not apply it.

## GET /api/quests/pending

Returns `{ success: true, pendingQuestConfirmations }`, ordered oldest first. Each record contains a `confirmationId`, player/request/chat linkage, creation timestamp, and the client-safe quest preview. Private candidate data such as `secretNotes` is not returned.

Quest payloads and offer previews include recorded `originLocationLevel`, signed `relativeLevel`, derived positive `level`, and authored base `rewardXp`. On load, older quests/offers without level metadata become level 1 (origin 1, offset 0); positive XP is retained, otherwise base XP is 25 per required objective with a minimum of one objective. Existing pending chat rows are refreshed from the migrated authoritative preview during reconciliation.

## POST /api/quests/confirm
Accept, decline, or revise a durable quest offer. Any connected client may change the choice until the next gameplay action starts; repeated identical choices are idempotent.

Request:
- Body:
  - `confirmationId` (string, required)
  - `clientId` (string, required)
  - decision (one of):
    - `accepted` (boolean)
    - `decision` (string: `accept`, `accepted`, `yes`, `y`, `true`, `decline`, `declined`, `reject`, `rejected`, `no`, `n`, or `false`)
    - `accept` (string: `true`, `1`, `yes`, `accept`, `false`, `0`, `no`, or `decline`)

Response:
- 200: `{ success: true, accepted: boolean, confirmationId, questId, status, decisionRevisable: true }`
- 400: `{ success: false, error }` for missing fields, invalid decisions, or an invalid/unavailable offer record
- 409: `QUEST_CONFIRMATION_RESOLVED` when the decision window has closed; `QUEST_CONFIRMATION_CHANGED` with the original error/stack when accepted quest state was changed outside the normal sealing boundaries. The latter locks the row and surfaces the failure.
- 503: `{ success: false, error }` (confirmation service unavailable)

Behavior:
- `QuestConfirmationManager` owns pending confirmations, keyed by `confirmationId`; records are not tied to the originating browser.
- First acceptance constructs the canonical `Quest`; decline removes its exact player ownership/static indexes, and reacceptance preserves the first quest/objective IDs. Both decisions retain a private complete candidate, update the same inline chat row, and broadcast `chat_history_updated` to every client. New decisions remain reversible through save/load until gameplay starts; older finalized chat-only offers stay final.
- Pending offers never time out. They remain pending until explicitly resolved.
- The confirmation request payload contains a safe quest preview: `id`, `name`, `summary`, `description`, `giver`, `objectives`, `rewardItems`, `rewardCurrency`, `rewardXp`, `rewardNpcDispositions`, typed `rewardBenefits`, and narrative `rewardNotes`. Each physical `rewardItems` entry carries its item `name` separately from its `description`. Generated quest previews also include display-ready faction reward entries.
- Each `rewardNpcDispositions[].dispositions[]` entry carries both the authored `intensity` and a resolved `delta` (the actual disposition change, `intensity` scaled by the disposition definitions' `typicalStep`/`typicalBigStep`). The inline offer displays `delta`, falling back to `intensity` only if no delta is available. Generated faction reputation tiers are resolved to configured numeric amounts before creating the offer, and those stored amounts are applied without a multiplier. Only numeric faction changes appear in previews and ordinary quest UI; changing config does not change pending or saved rewards. The first-impression multiplier is intentionally excluded because it depends on runtime disposition state known only at award time.

## Pending-offer chat gate

Before starting any `POST /api/chat` turn, the API checks for pending quest confirmations. If a pending record has `chatEntryId: null` and no inline row, the gate first creates and links that row, broadcasts `chat_history_updated`, and then refreshes the public records so their `chatEntryId` values are usable as jump targets. Matching existing rows are reused, so repeated reconciliation does not duplicate offers. Duplicate rows, pending rows without records, and non-null `chatEntryId` values that point to missing or unrelated rows fail explicitly as corruption. The API then returns HTTP 409 with `code: "QUEST_CONFIRMATION_REQUIRED"` and the current public pending records. No turn state or prompt tracking begins before this check; the only permitted mutation is this chat-log repair.

## POST /api/quest/edit
Edit an existing quest on the current player. This route does not create quests and does not apply completion rewards by itself.

Request:
- Body:
  - `questId` (required)
  - Optional scalar fields: `name`, `description`, `secretNotes`, `rewardCurrency`, `rewardXp`, `relativeLevel`, `rewardClaimed`, `paused`, `giverName`
  - Optional collection fields: `rewardItems`, `rewardFactionReputation`, `rewardNpcDispositions`, `rewardBenefits`, `rewardLargeItems`, `rewardNotes`, `objectives`

Field behavior:
- `questId` must identify a quest on the current player.
- `name`, when supplied, must trim to a non-empty string.
- `description` and `secretNotes` are accepted as strings; omitted fields keep the existing values.
- `rewardCurrency` retains its existing numeric normalization. `rewardXp` must be a non-negative safe integer; `relativeLevel` must be a signed safe integer whose sum with the recorded origin is positive. Null/omitted/blank/whitespace XP or offset values preserve existing values; explicit zero is stored as zero. Invalid populated values fail with correction guidance; neither field is rounded or clamped.
- `originLocationLevel` and `level` are read-only. Submitting either in an edit fails with 400; submit `relativeLevel` to change difficulty while preserving the recorded anchor.
- `rewardItems` accepts an array of `{ name, description }` objects, an array of legacy name strings, or a legacy string split on newlines/commas. Names are required for object entries; descriptions are trimmed and may be empty for legacy/manual rewards. Blank legacy item names are discarded. Omitted `rewardItems` keeps the existing list.
- `paused`, when supplied, must be a boolean. Paused quests remain on the player but are excluded from quest-check prompts.
- `rewardClaimed` is stored as a boolean. Setting it true prevents the completion pipeline from granting that quest's completion rewards.
- `giverName`, when supplied, is trimmed and stored as display metadata. The edit route does not resolve or rewrite `giverId`.
- `objectives`, when supplied, replaces the quest objective list. Each entry must include a non-empty `description` and may include `id`, `completed`, and `optional`.
- `rewardBenefits` supports `party-member`, exact `knowledge/route`, `technique-learn`, `technique-upgrade`, `faction-favor`, `individual-favor` and `property`. Party targets must be living NPCs; route targets pin an existing directed hidden exit and its destination. Receipt-backed types require canonical server preparation through [QuestRewardApi](../classes/QuestRewardApi.md). Unchanged public rows merge with the exact saved private promise by stable ID. Committed mechanical identities cannot change, including a domain commit whose applied-ID bookkeeping was interrupted. Unsupported or retargeted entries fail with correction guidance.
- `rewardLargeItems` carries server-prepared detached scenery promises. Once a delivery entitlement exists, its full definition and identity are immutable. Delivery records, result maps and applied-ID bookkeeping are server-owned, separate from editable reward descriptions.
- `rewardNotes` accepts an array of non-empty strings or newline-separated text. Notes are narrative-only and perform no mutation.

`rewardFactionReputation` formats:
- Object map: `{ "factionIdOrName": integerDelta }`
- Array entries: `{ factionId|faction|name, amount|delta|points|value }`
- Array tuples: `[factionIdOrName, integerDelta]`
- Formatted string lines: `Faction Name or ID: +/-points`
- `null`, `undefined`, or an empty string clears reputation rewards.
- Faction keys must resolve by id or name through the faction registry. Unknown factions make the edit fail with 400.
- Deltas must be integers and may be negative. Zero entries are omitted; duplicate entries are merged when the input format allows duplicates.

`rewardNpcDispositions` formats:
- Formatted string lines: `NPC Name: disposition type +/-intensity - reason`
- Multiple dispositions for one NPC can be separated with semicolons in the value after the colon.
- Normalized array entries: `{ npcId?, npcName|name|npc, dispositions: [{ type, intensity, reason? }] }`
- The `dispositions` value may also be an object map of `{ type: intensity }`.
- Entries must include `npcId` or a name field. Disposition types must be non-empty strings. Intensities must be non-zero integers.
- NPC targets are resolved by id or name. Unknown NPC targets are skipped with a console warning; valid entries are saved.

Response:
- 200: `{ success: true, quest: Quest, player: NpcProfile }`, where `quest` is `Quest.toJSON()`
- 400/404 with `{ success: false, error }`

## GET /api/quests/reward-benefit-options

Returns authoritative choices for typed quest-benefit editors.

- Response includes `routeKnowledge`, canonical technique/discipline references and learned upgrade choices, qualified favor providers/definitions, property candidates and recipients. See [QuestRewardApi](../classes/QuestRewardApi.md) for the complete authoring contract.
- `routeKnowledge` contains one row per currently hidden outgoing exit: `{ sourceLocationId, sourceLocationName, targetId, direction, destinationLocationId, destinationLocationName, label }`, sorted for stable display.
- Missing destinations are treated as corrupt graph state and return 500. The endpoint never invents or accepts free-form route ids.

## POST /api/quests/:questId/retry-rewards

Explicitly retry pending direct rewards for a completed quest.

- The quest must exist, be complete, and have `rewardClaimed: false`.
- Successfully applied benefit ids are skipped, while their authoritative summaries remain in the final reward presentation.
- Success returns the serialized quest/player, reward summaries, benefit results, and conventional change arrays.
- A still-pending application returns 409 with structured completion errors and a server stack. Unexpected failures return 500 with a stack.
- Successful reward prose is stored as a visible `quest-reward` chat entry. The completed-quest UI provides a **Retry Pending Rewards** action and surfaces failures through the stack-bearing chat error popup.

## POST /api/quests/:questId/complete

Manually complete an active quest from the quest list and run its normal reward pipeline.

- The route resolves the quest in the current player's canonical quest list and rejects an already-completed or unknown quest.
- It submits every incomplete objective to `Events.processQuestObjectiveCompletionEntries(...)`, including optional objectives. Optional objectives are processed first so every objective is committed before the final required objective can trigger asynchronous reward generation.
- Direct rewards, typed benefits, reward prose, retry metadata, and reward errors use the same authoritative processing as model-detected quest completion. Successful reward prose is stored as a visible `quest-reward` chat entry, and a persisted event summary records the manually completed objectives.
- Success returns `objectivesCompleted: true`, the updated quest/player, completed-objective records, rewards, benefit results, and conventional change arrays.
- If reward processing fails after objective mutation, the response preserves `objectivesCompleted: true`, the completed quest, and structured stack-bearing errors. The quest remains complete with unclaimed direct rewards available through **Retry Pending Rewards** when applicable.
- The quest-list button confirms the irreversible action. On success it refreshes chat/player/party/location state and activates the Adventure tab; after a reward failure it refreshes the quest panel but stays there so the pending-reward action is visible.

## DELETE /api/player/quests/:questId
Remove a quest from the current player.

Request:
- Path:
  - `questId` (string, required)

Response:
- 200: `{ success: true, message, player: NpcProfile }`
- 400/404 with `{ success: false, error }`

Behavior:
- The route calls `currentPlayer.removeQuest(questId)`.
- Removing a quest deletes it from the current player's quest list; it is not moved to completed quests.

## Quest Checks And Rewards

Quest objective completion is applied by `Events.runQuestChecks()` and `Events.processQuestObjectiveCompletionEntries(...)`, not by the edit route.

Quest checks:
- Require `quest_checks.enabled === true`.
- Also require `event_checks.enabled !== false`, unless the caller passes `allowWithoutEventChecks`.
- Use active, unpaused, incomplete quests from the current player's canonical quest order.
- Return `null` without building a prompt when there are no active, unpaused quests; these calls do not advance the interval counter.
- Increment the persisted quest-check counter once per eligible call and run only on every `quest_checks.interval`th eligible call. The runtime fallback is `1`, the shipped default config sets it to `5`, and configured values must be integers greater than or equal to `1`.
- A true XML event-check `anyQuestObjectivesCompleted` signal bypasses the interval and runs one quest check in the same turn when the normal check did not already run. When either path successfully ran the prompt, the signal resets the quest-check counter to zero. `quest_checks.enabled`, active-quest filtering, and duplicate suppression still apply.
- Standalone connected moves, fast travel and current-player teleports consume the arrival event’s true quest signal after committing movement. The check receives the committed movement record and applies results through native quest completion. Standalone arrival checks are signal-driven and add no cadence tick to a narrated move already counted in chat.
- Render the `quest-check` prompt and call `LLMClient.chatCompletion` with metadata label `quest_check`. Quest-check validation requires one complete `<quests>...</quests>` root, so a response that stops after a nested `</quest>` is rejected and retried before objective parsing.
- The prompt asks for newly completed objectives using all supplied recent history. It preserves canonical indices when omitting completed objectives.
- Parse completed objectives from quest-status XML using one-based quest and objective indices.

Objective completion:
- Marks the targeted objective complete.
- Records `completedQuestObjectives` entries with quest id/name, zero-based objective index, one-based objective number, objective description, completion reason, and quest completion flags.
- A quest is complete when every objective is completed or optional.

Completion rewards:
- Objective completion is committed before reward processing. A reward exception does not reject or roll back the completed objective.
- Rewards are processed once per completed quest. `rewardClaimed` is set to true only after the direct reward mutations succeed; reward-prose generation is presentation-only and does not undo that claimed state.
- A failed reward application remains pending with `rewardClaimed: false`. The processor appends a `QUEST_REWARD_APPLICATION_FAILED` object to `questCompletionErrors`, including the quest identity, cause, claimed state, and stack. A later presentation-only failure uses `QUEST_REWARD_PRESENTATION_FAILED` and retains `rewardClaimed: true`. Chat responses carry these errors to the client, which displays an error popup while preserving the successful turn and objective update.
- Completed quests are filtered out of subsequent automatic quest checks, so pending rewards are not retried automatically. The explicit retry endpoint resolves them.
- Typed reward benefits are applied before conventional rewards. Each successful benefit id is persisted immediately. `party-member` validates an existing living NPC and calls the player's authoritative party-membership API; an already-present NPC is an idempotent success, and the NPC's inventory/equipment stays with the NPC. Quest completion then applies the existing hostile-to-friendly transition to that canonical NPC before recording this benefit's success and before any quest NPC disposition bonuses. If neutralization fails after the join, the id remains pending and an explicit retry repeats neutralization despite already-satisfied membership. Previously recorded benefit ids skip it, preserving later positive/negative disposition rewards. First-impression scaling uses the post-transition baseline normally. `knowledge/route` validates a canonical source/exit/destination triple and reveals only that exact directed hidden exit through the shared discovery helper. It does not visit/expand the destination, reveal the reverse edge, or grant fast travel; independent prior discovery is idempotent success.
- Narrative `rewardNotes` add presentation lines but no mutation. `rewardNotesPresented` is set after direct reward application succeeds.
- Reward item names are generated directly into the player's inventory. Each generated item carries its quest id and reward index in metadata and remains a distinct stack, allowing retries to recognize an already-created reward without merging it into unrelated inventory.
- Currency rewards call `player.adjustCurrency(...)` and append `currencyChanges`.
- XP rewards pass `ceil(rewardXp * quest.level / completingPlayer.level)` into `player.addExperience(...)`, preserving the native level reduction and party sharing. `player.previewExperienceAward(...)` uses that same scaler before mutation to report the actual awarded player XP, including when the award crosses a level-up threshold. `experienceAwards[].amount`, completion `xp`, prose, and reward lines use that actual value; structured records also expose `baseRewardXp`, `experienceAwardInput`, and `questLevel`. Saved `rewardXp` remains unchanged. New quests and offers require recorded origin/offset metadata; save hydration supplies it for older records.
- Faction reputation rewards resolve stored faction ids and call `player.setFactionStanding(...)`; applied rows append `factionStandingChanges` and reward summaries.
- NPC disposition rewards resolve target NPCs, convert configured intensity to a disposition delta using the disposition range settings, apply the first-impression multiplier when applicable, write the NPC disposition toward the current player, and append `dispositionChanges`.
- Unknown faction or NPC reward targets are skipped with console warnings during reward application.
- Reward prose is derived from the structured rewards after they are applied and is not run through event checks. This prevents narration from duplicating currency, items, XP, faction reputation, NPC dispositions, or incidental effects.
- Player-visible completion summaries use authoritative `questCompletionRewards[].rewards` plus parallel typed `rewardSummaryEntries` accumulated during application. XP and currency appear in their ordinary rounded change rows, while gift rows use only the other typed rewards. No display filtering parses generated prose, guesses from item names, or changes numeric awards. This applies to player actions, crafting, and location modification; previously persisted summary rows are not rewritten.
- Post-action objective results are exposed as `questObjectivesCompleted`. On split travel turns, the chat layer records a separate quest-update summary because the origin and destination event summaries were finalized before the post-action quest check; ordinary turns keep the objective rows in the merged main event summary to avoid duplicates.

## Quest Shape

`Quest.toJSON()` returns:
- `id`, `name`, `description`
- `originLocationLevel`, `relativeLevel`, `level` (derived from the first two)
- `objectives`: array of `{ id, description, completed, optional }`
- `rewardItems` as `{ name, description }` entries, plus `rewardCurrency`, `rewardXp`
- `rewardFactionReputation`: object map of `factionId -> integerDelta`
- `rewardNpcDispositions`: array of `{ npcId, npcName, dispositions: [{ type, intensity, reason }] }`
- `rewardBenefits`: validated typed benefit entries.
- `rewardNotes`, `appliedRewardBenefitIds`, `rewardNotesPresented`
- `secretNotes`, `rewardClaimed`, `paused`
- `giverId`, `giverName`, `giver`
- `completed`

The current player serializer exposes active quests as `player.quests` and completed quests as `player.completedQuests`. Player payloads also include `dispositionDefinitions`, which the quest editor uses to populate NPC disposition reward controls and preview disposition reward deltas.

## Revising decisions before the next turn

Decided inline offers carry `decisionRevisable: true` until a valid gameplay action starts. Both choices remain visible, with the current choice disabled. The next ordinary gameplay turn, direct travel, plausible craft/location modification, checked container action, or nonzero manual clock change sets this flag false and retires the private revision record. Invalid/blocked preflight requests, information/meta prompts, comments, and save/load do not themselves close the window. A later failure after action execution begins does not reopen it.

Editing, abandoning, progressing, or claiming rewards for one accepted quest seals only that quest's decision before mutation. This also applies to quest/objective mutation tools inside meta prompts. Granted rewards are never undone. A defensive changed-snapshot rejection locks the offer and returns an explicit stack-bearing error. Existing finalized offers without retained complete candidates remain final; they cannot be recovered from their public preview.

Prepared technique/favor/property/large-item authoring, exact delivery decisions and safe editor DTOs are documented in [QuestRewardApi](../classes/QuestRewardApi.md). Unchanged public reward rows merge with canonical private state by stable ID; changed promises require a server preparation result. Committed benefits expose separate committedRewardBenefitIds and cannot be removed or mechanically rewritten, including interrupted applied-ID bookkeeping. Quest deletion/main-quest abandonment reject pending large-item deliveries. Final delivery does not invoke reward application again.
