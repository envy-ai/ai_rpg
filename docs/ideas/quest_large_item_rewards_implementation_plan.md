# Quest large item rewards: implementation plan

Status: implemented and verified. See the [progress ledger](quest_rewards_implementation_progress.md) and [acceptance record](quest_rewards_implementation_verification.md) for current source and verification evidence. The contracts below remain acceptance criteria.

## Domain implementation evidence

Domain implementation exists in `QuestLargeItemRewardService`: detached native validation, strict reward/delivery normalization, durable entitlement upsert, canonical destination options, checked atomic delivery/decline, historical retries, pending index/guard projections and exact chat-link reconciliation. Native detached generation, quest completion, API/UI, shared admission, save/load and runtime verification are complete; the acceptance record contains the current evidence.

## Shared prerequisites

Implement the [shared implementation contracts](quest_rewards_shared_implementation.md#shared-implementation-contracts) first: explicit gameplay/reward exclusion and runtime admission/drain ordering, exact sequential/full-title ID adapters, global favor identity validation where applicable, and one common `Quest.rewardBenefitResults` schema backed by authoritative domain receipts. Settlement tracking is not a mutex. Domain phases below depend on these contracts rather than introducing independent locks or result maps. Current delivery status is tracked in the [progress ledger](quest_rewards_implementation_progress.md); these contracts remain acceptance criteria.

## 1. Confirmed scope and behavior

Use this reward category for crafting benches, processors, harvest points, containers, and any other large object or scenery. It does not require one of those functional flags. Portable `rewardItems` retain their current inventory delivery. Large item rewards do not grant ownership of a location/region, require property ownership, or depend on the [character ownership plan](character_location_region_ownership_implementation_plan.md).

A quest may award several large items alongside existing rewards. Show one stable delivery card per reward, ordered by completion and authored reward order. Each requires its own explicit decision; all pending cards block subsequent gameplay. No disconnect, timeout, location change, or unavailable destination accepts or declines a reward. There is no current-location default, automatic placement, inventory staging, or inventory fallback.

Delivery and confirmed decline are final. This deliberately borrows the blocking inline UX from new quest offers, not their reversible decision window: undoing an installed bench after crafting, harvesting or container use could destroy legitimate state. Repeating the same resolved request returns its stored result; an opposite decision or a different destination fails without moving, recreating or deleting anything. Cancel/Escape on the decline confirmation leaves the choice pending.

The completing turn finishes its normal postprocessing and response. It never retains a prompt, queue reservation or HTTP request while waiting for a human decision. Existing ability/quest choices remain separately resolvable; clearing a large item choice must not bypass another native gate.

## 2. Reuse the native scenery lifecycle

[Thing](../classes/Thing.md) already models both portable items and scenery; `itemOrScenery` XML/API input normalizes to `thingType`. Its flags include `isCraftingStation`, `isProcessingStation`, `isHarvestable`, `isContainer`, `requiresCheckToOpen`, `isSalvageable` and `isVehicle`. Preserve all supported combinations and structural fields rather than inferring behavior later from an object's name.

A prepared large item is a complete validated `scenery` definition: name/description, type detail, rarity, level, properties, bonuses/effects, flags, native harvest state, pending container seed contents and registered mod fields. Requested roles are hard seed constraints: a promised processor must retain `isProcessingStation=true`, for example, rather than merely having processor prose. Native crafting, processing, harvest and container flows consume those same fields after delivery. Do not introduce a parallel recipe, resource-production or furniture model, strip capabilities to prose, or mark scenery portable to reuse inventory rewards.

[ThingMutationService](../classes/ThingMutationService.md) already offers `prepareCreate` and `commitCreateBatch`; `Thing.fromJSON(..., { register:false })` validates without entering indexes or allocating a Thing ID. The single named-Thing generator in `server.js` currently couples preparation, registration and placement. Extract a narrow reusable detached preparation operation from that flow, preserving its seeded constraints, strict XML, mod validation, retries and scaling. Existing callers retain their complete native behavior. Do not manufacture a live off-world Thing or put scenery in an inventory while waiting for a destination.

Prepare the complete definition before creating a quest offer or committing an edited/generated quest reward. Capture the native named-generation authoring reference level, relative level, rarity and scaled/raw values once; for quest generation, use its captured player authoring context. Save the resulting absolute level and mechanics. Selecting a delivery destination does not rescale the reward to that location, the player's later level, or a later configuration. Keep portable rewards' completion-time generation unchanged. No new rarity/level formula or numeric clamping is needed.

Scenery is outside the portable standard-item family catalogue. Reuse shared generation, parsing and validators without forcing scenery through `ItemReuseService`'s portable-family authoring. Preserve container `containerContents` seeds and native later content generation; no seeded child is materialized twice. Delivered benches/processors/harvest points immediately expose their normal interactions; container opening retains its existing checks and lazy contents lifecycle. Delivery itself consumes no gameplay time.

## 3. Quest representation and immutable promises

Add `Quest.rewardLargeItems`, separate from `rewardItems` and nonmaterial `rewardBenefits`. Proposed canonical entries:

```js
{
  id: 'quest_large_item_reward_3',
  name: 'Alchemical Processor',
  description: 'A freestanding processor for the promised work.',
  prepared: { /* complete detached native scenery definition */ }
}
```

Allocate reward IDs with the shared explicit `IdGenerator.nextSequential` adapter after the complete reward response validates. Preserve them through offer reuse, decline/reaccept, edits and save/load. A repeated name is not an identity or deduplication key: two benches can be separate rewards. Count defaults to one; an intentionally repeated large item should use separate entries and delivery choices, each representing one scenery object. Reject malformed/multiple-object definitions rather than silently splitting a promised object.

Normalize structure in `Quest` without requiring live destinations. The prepared payload is private/server-owned; safe previews expose the promised description, functional capabilities, rarity/level and “Choose delivery location on completion.” Edits before entitlement creation explicitly reprepare changed definitions. Once a delivery record exists, lock its reward identity/definition through quest editing, generated existing-quest updates and generic `updateObjectFields`; never silently discard pending or resolved fulfillment. Applied portable rewards and benefits retain their own native protections.

Extend `QuestConfirmationManager` candidates/previews and same-name offer reuse without installing Things. Save/hydrate detached definitions using the same native validators, without enrichment or generation. Missing legacy fields normalize to an empty list; populated malformed data fails with its field/path and original cause. Reserve embedded operational/reward IDs during `Utils` hydration. Do not migrate old portable rewards into scenery by guessing size or interpreting reward notes as mechanics.

## 4. Completion, entitlements and reward recovery

Introduce `QuestLargeItemRewardService.js`, owning delivery preparation, records, destination policy, decisions and projections. Persist records on the awarding quest, e.g. `quest.largeItemDeliveries[rewardId]`; maintain only a rebuildable game-scoped index for pending choices. There is no duplicate mutable Player-owned list or second global fulfillment journal.

Each record stores a sequential delivery ID, player/quest/reward IDs, immutable definition fingerprint, stable chat linkage/parent/source location, created time, revision, and `pending`, `delivered` or `declined` status. A terminal result stores decision, destination IDs when delivered, actual Thing ID, immutable display facts and resolution metadata. The prepared definition remains on the locked reward; fingerprints pin its exact content.

At native completion, synchronously upsert the delivery entitlements by quest/reward ID before conventional reward success is finalized. Do not run the synchronous quest-benefit registry with an asynchronous “wait for browser” handler. Existing typed benefits and ordinary rewards continue through their existing direct application flow. Upsert returns existing records/results on retry, never another bubble or Thing.

`rewardClaimed=true` means the normal immediate reward application succeeded, including creation of durable large item entitlements. It does **not** mean scenery was already placed. Keep delivery status independent: the completed card says “Large item delivery pending” and provides a jump to the chat card. Do not reset `rewardClaimed` because the user has not chosen a destination, expose conventional reward retry merely for a pending delivery, or rerun XP/currency/items when a delivery resolves.

If another reward fails, retain created delivery records and native applied-benefit bookkeeping, leave `rewardClaimed=false`, and use existing explicit **Retry Pending Rewards** for that application failure. A retry reuses all large item records, including resolved declines/deliveries, while the normal reward pipeline resumes its remaining work. Existing conventional-reward failure handling must not acquire a new failure point after successful awards merely to append delivery prose/cards: establish entitlements first and make subsequent chat reconciliation/presentation recoverable. Verify conventional awards run once across the new waiting/resolution path; do not claim this feature repairs every preexisting partial conventional-reward failure.

Completion summaries and standard/TinyBrain reward prose say the named large item is **available for delivery**, not received into inventory or installed somewhere. Delivery/decline produce deterministic receipt-based chat/status updates without LLM calls. They run no event extraction, quest checker, NPC turn, clock increment, autosave turn or extra reward pass. Later prose can describe the actual placed scenery from normal location context.

## 5. Destination options and checked delivery

User-confirmed selection policy: reuse the existing player-facing named-location directory, offering every listed canonical non-stub Location in a live Region with consistent direct `regionId`/region membership. No visited or travel-reachability requirement is added; visit state can be displayed as context. Include eligible vehicle locations; delivery does not board, move, reroute or operate the vehicle. No ownership, faction relationship, distance or current-player-location restriction is added. Region options contain only live regions with at least one eligible location, labeled with native hierarchy context to disambiguate duplicate names.

Pending region-entry records and ordinary unexpanded location stubs are not delivery destinations. Fetching options never expands them, creates regions, discovers destinations, grants visits or advances time. The region dropdown chooses one immediate region, not its entire descendant tree. Only its eligible member locations populate the second dropdown. If none are available, retain the pending reward with a clear explanation and confirmed-decline action; never create a substitute destination.

Provide read-only options endpoints such as `GET /api/quests/large-item-deliveries/:id/regions` and `.../locations?regionId=...`, backed by the existing pure directory logic behind named `GET /api/locations` and grouped `GET /api/exits/options`, filtered to eligible live targets. Avoid `GET /api/locations/:id` expansion side effects. Return exact IDs plus display labels and a runtime/choice revision token. These are candidate snapshots, not permission to ignore later changes.

On explicit Deliver, recheck player ownership of the delivery record, runtime generation, pending revision, exact selected region/location, eligibility and membership. Deleted, moved, unstubbed/replaced or newly ineligible selections return a specific stale-selection error and refreshed choices; no implicit destination substitution. Source identity refers to the current canonical object, not just a matching name.

Use the saved definition to prepare/revalidate a candidate, commit through `ThingMutationService`, and attach through native `Location.addThingId`/Thing placement with `mergeStacks:false`. Supply persisted quest/reward/delivery metadata; scenery belongs to the selected location, never an actor inventory or container. Allocate its normal Thing ID once at materialization. Preserve all effects, flags and pending content seeds. Recheck mod validators on commit; changed enabled definitions can cause an explicit pending delivery failure rather than silently rewriting promised mechanics.

Prevalidate the decision/result writes and commit Thing registration, location membership, placement metadata and terminal delivery result as one synchronous rollback-capable unit. Snapshot only touched state; failed placement/result writing removes exactly the provisional object using native cleanup and restores the pending record. Preserve original causes; failed rollback raises an aggregate error. No async generation or image work belongs inside this unit. After commit, native image generation and UI refresh can run separately; their failure leaves delivery resolved and reports the original error without recreating the object.

Stored terminal results are checked before live Thing/destination existence. If a delivered bench is later altered, moved, salvaged or deleted, retries still return its historical receipt and never replace it. Confirmed decline materializes nothing and permanently settles only that reward.

## 6. Inline chat choice, gates and concurrency

Reuse [quest offer](../classes/QuestConfirmationManager.md) patterns: saved prompt-excluded player-facing chat rows, safe previews, exact chat-entry linkage, cross-client broadcasts and reconciliation. Add `type:"quest-large-item-delivery"` keyed by delivery ID. Link after completion rows, including manual completion/retry and other native completion origins. Reconciliation may create only genuinely unlinked rows; duplicate rows, unrelated linked IDs or orphan pending rows are corruption errors. Protect pending rows from ordinary hiding/deletion/editing that would lose the choice; completed receipts remain history, never authoritative scenery state.

No generic durable-choice manager currently supplies this lifecycle. Compose the domain service with existing inline UI/shared helpers, gameplay guards and settlement hooks; do not substitute `Globals.requestUserInput`'s transient promises or build another choice platform.

The card contains a reward summary, a region dropdown, a dependent location dropdown, **Deliver large item**, and **Decline large item**. Changing region immediately clears the location and disables Deliver. Populate options without auto-selecting/delivering the first location; require an explicit valid location selection and button submit. Abort or discard stale option responses using delivery ID, runtime token, selected region and request sequence. Preserve a valid unsent selection during ordinary rerenders in that client; it is not a committed decision.

Decline opens the existing shared confirmation dialog naming the reward and explaining permanent loss. Initial focus goes to Cancel; Cancel/Escape preserves the pending card and returns focus. Confirm submits the exact delivery ID/revision. Native select keyboard interaction, labeled controls, Tab order and Enter on the focused action remain accessible. Keep controls usable on phones and preserve focus/disclosures under realtime refresh. Reuse existing `SearchableSelect`, disclosure/action chrome and shared error dialog; produce the required UI mockup before implementation and edit authoritative SCSS/compile its CSS.

Add an authoritative pending-delivery gameplay guard through the existing API guard boundary, with explicit route/action classification. Block ordinary/creative/forced-event chat, direct/fast travel, favor activation, crafting, processing/harvest/salvage, location modification, checked container opening, manual time advancement and mutating slash/tool/alternate no-prose paths. Audit native preflight and GET handlers with generation/expansion side effects; HTTP GET alone does not prove inspection is read-only. Gate before beginning gameplay or mutating turn state, with a second check under the relevant execution lock to close races.

Allow side-effect-free inspection/options, save/load/new-game/cancellation controls, canonical ability/quest/delivery decisions, and explicit pending-reward retry for the awarding quest without starting gameplay. Match the existing quest-offer gate's chat policy: while delivery is pending, block all `/api/chat` submissions, including informational questions, comments and meta prompts; inspection remains available through read-only panels/endpoints. This avoids adding chat-mode exemptions or allowing tool mutations to bypass the choice. Keep the existing quest-offer gate's behavior unchanged.

Return HTTP 409 `QUEST_LARGE_ITEM_DELIVERY_REQUIRED` with safe pending records and linked chat IDs. Client guards explain the pending choice and jump to the first unresolved card; server checks remain authoritative across tabs, stale clients, automation and direct HTTP. No polling.

Implement the shared exclusion/admission contract before this slice. `withGameplayRequestSettlement` only tracks settlement/load drain and provides no mutual exclusion. Delivery/decline must busy-check the creating turn **before registering the decision as active work**, then recheck under the shared runtime/player gates. Return retryable busy while parent completion/postprocessing remains active; never wait on a drain containing the decision or reacquire a parent-held gate. All completion/retry routes use the same exclusion, including awaited generation before setting `rewardClaimed`; settlement callbacks still run after disconnect. Recheck runtime generation/choice revision immediately before commit. Same-choice retry is idempotent and first terminal commit wins across clients. Choice settlement is not a completed gameplay turn.

Persist quest definitions/results, canonical Things/locations and linked history in one coherent native save snapshot. Load/new-game closes admission, drains accepted handlers without holding gates they need, then exclusively advances generation and clears transient requests/indexes before hydrating the selected world's quest records and rebuilding its pending index/chat links. No old-runtime response may install a reward. Disconnect does not reject records. Deleting an awarding quest with pending deliveries is blocked with links to resolve them first; terminal history does not depend on retaining a live Thing.

## 7. XML, delivery order and verification

Extend quest generation/editing, `Quest.toJSON/fromJSON`, confirmations, main-quest stage generation, housekeeping-created quests, generic field mutation, API payloads and UI summaries. Add nested `<rewards><largeItems><largeItem>...<definition>…native scenery fields…</definition></largeItem></largeItems>` XML. Use the shared Thing schema/parser with server-bound `itemOrScenery=scenery`, count one and known promised fields. **Fix branch isolation:** `Events._parseQuestXml` currently descendant-searches `<item>` reward nodes; nested scenery/container definitions must not become phantom portable rewards. Parse each reward branch's permitted direct children before normalization.

Reject duplicate singleton fields, unexpected children/attributes, nested scalar text, unsupported mechanics and contradictory seed constraints before any offer/quest mutation. Optional scalars treat omitted/self-closing/empty/whitespace consistently as omission while preserving valid `0`/`false`; required branch fields remain required and empty structured collections retain their contracts. Errors identify the field/path, problem and valid repair, retaining causes. Use XML, including nested structures, in standard/TinyBrain prompts and checkpoint parsers. Share generation validators and immutable reward projections; do not ask TinyBrain for known kind/count/level facts or call tools to recover data already supplied. Log new prompt calls with `LLMClient.logPrompt()` and omit `<maxTokens/>`.

Implement in six slices: detached scenery preparation and quest model; durable entitlement/completion semantics; destination policy and atomic decisions; native gates/lifecycle/save-load; inline UI and API projections; focused tests/docs. Update Quest, Thing/ThingMutationService as affected, the new service, confirmation, Events, quest API, chat/modals and lifecycle docs plus `docs/README.md`.

Meaningful checks cover functional bench/processor/harvest/container and ordinary scenery; promised level/rarity/mod fields and container seeds across save/load; unchanged portable rewards; nested XML branch isolation and correction without registration; multiple rewards/mixed completion failures/retry; entitlement-only `rewardClaimed`; pending exact chat linkage; no timeouts/disconnect decisions; options visibility/no expansion; stale/late selections; delivery placement rollback; cross-client Deliver/Decline races; save/load/new-game during decisions; later scenery deletion without regrant; every gameplay/alternate path gated before effects; read-only/control paths usable; accessible dropdowns, confirmation cancellation, phone layout, 409 jump and stack-bearing errors.

Run focused non-browser tests once per needed scope through:

```bash
systemd-run --wait --collect --pipe -p MemoryMax=16G -p MemorySwapMax=0 \
  -p "WorkingDirectory=$PWD" node --test <focused-test-files>
```

Browser checks use `systemd-run --user --scope -p MemoryMax=16G -p MemorySwapMax=0 npm run test:e2e:headless` with focused specs. Keep artifacts in `./tmp`, Playwright scripts in `./playwright_scripts`, syntax-check altered JavaScript and compile changed SCSS. No server restart is needed for this plan; runtime restart requires permission and must not automatically load a save.

Planning validation is documentation/source inspection and local links/Markdown checks only. Runtime behavior and tests remain implementation work.
