# MainQuestService

`MainQuestService.js` holds the main quest config, prompt parsers, prompt views and the lifecycle runtime. `api.js` creates the runtime with server dependencies (`mainQuestRuntime`).

## Config

`resolveConfig(config)` reads [`main_quest`](../config.md#main-quest): `enabled`, `stage_count`, `full_check_interval`, `pressure_clock_enabled`. Invalid values throw with the key and valid range.

`start({ goal, mode, followHeroJourney, stageRange, substageRange })` accepts inclusive `{ min, max }` ranges. The modal defaults to 8–12 stages and 3–5 substages per stage. A caller omitting the ranges uses the configured stage count and one quest per stage. `followHeroJourney` uses the twelve [Hero’s Journey beats](MainQuestHeroJourney.md) and retains the substage range. Existing saves retain their recorded structure.

## Prompts

Main quest prompts render through `base-context.xml.njk` with the following task includes.

| promptType | Include | Output root | Parser |
|---|---|---|---|
| `main-quest-premise` | `main-quest-premise.njk` | `<mainQuestConcept>` | `parsePremiseResponse` |
| `main-quest-generate` | `main-quest-generate.njk` | `<mainQuest>` or `<mainQuestDesign>` | `parseGenerateResponse` |
| `main-quest-stage` | `main-quest-stage.njk` | `<mainQuestStage>` | `parseStageResponse` |
| `main-quest-substage-plan` | `main-quest-substage-plan.njk` | `<mainQuestSubstagePlan>` | `parseSubstagePlanResponse` |
| `main-quest-substage` | `main-quest-substage.njk` | `<mainQuestStage>` | `parseStageResponse` in substage mode |
| `main-quest-check` | `main-quest-check.njk` | `<mainQuestCheck>` | `parseCheckResponse` |
| `main-quest-wrapup` | `main-quest-wrapup.njk` | `<mainQuestWrapUp>` | `parseWrapupResponse` |

`main-quest-state.njk` renders the full GM view (`buildFullPromptView`) for the stage, check and wrap-up prompts and for a sequel's predecessor. `main-quest-pressure-schema.njk` is the shared `<pressure>` block; its `<deadline>` is only offered when the pressure clock is enabled and is ignored otherwise.

During an admitted player turn, the main-quest base rebuild uses the turn's inventory format for both its instructions and item rows. The fresh base excludes the compact main-quest block, and the task sees the full quest record. See [BaseContextMaterializer](BaseContextMaterializer.md).

Standard and TinyBrain main-quest generation both ask for increasing challenge and narrative significance, tone-appropriate combat, and travel to distinct unexplored dangerous regions, potentially multiple regions within one stage. Combat may admit alternative resolutions; exit conditions specify outcomes rather than methods.

Substage-mode creation first develops a grand premise. The target is the midpoint of the effective stage range multiplied by the midpoint of the substage range, or about 40 playable quests with default ranges. The plan pass writes broad parent arcs and exit conditions. It validates the number of stage outlines against the effective range. TinyBrain uses its existing concept, plan and closure steps for this work.

On stage entry, one prompt creates an ordered substage plan within the saved range. The final substage inherits the parent exit condition. On substage entry, the detail prompt writes the current objective, hooks, quest handoff and introductory scene. The ordinary `received_quest` path generates the linked quest, with rewards and objectives following the existing rules.

For a selected Hero’s Journey quest, the shared `main-quest-hero-journey.njk` include supplies all twelve ordered beat names and brief descriptions to both generation modes and to later stage/check prompts. The saved choice maps each stage position to its beat in `buildFullPromptView`; the model supplies story content but is not asked to repeat known beat labels or the checkbox choice. Stage details use the current and next beat; check/replan guidance keeps the remaining beats in sequence while respecting locked facts, the goal, sequel consequences, alternative methods, and actual player choices. A storyline that genuinely ends early may still skip future slots.

Parser rules (failures go back through the correction loop):
- Generate validates the stage range or the fixed stage count in standard and TinyBrain parsing. It requires 2–3 endings. Antagonist and role bindings use existing factions or NPCs, or empty values. `auto` mode requires `new` or `sequel` in `<modeChosen>`.
- Stage: `<nextStage>` required exactly when another stage follows; binding roles must exist; `<prose>` and `<quest><summary>` required.
- Check: `progress` is `none`, `stage-complete` or `ending-reached`; `stage-complete` is rejected on the final stage; `stageOutcome` required unless `none`; a replan must supply exactly the number of stages after the current one (the remaining numbered beats for a selected quest); an `endingId` must be a planned ending or empty (new ending).
- In substage mode, `substage-complete` advances within the parent and requires `substageOutcome`. The final substage shares the parent exit and advances with `stage-complete` or `ending-reached`. A check can replan the future parent stages, the future substages of a continuing stage, or both. The saved counts stay fixed and active/completed steps retain their details, quest links and outcomes.
- A new deadline requires `in` (a positive duration), `event`, `region` and `location`. Omit the deadline or leave all four fields empty to keep the current schedule. The parsers use the scheduled-event target resolver to check that the referenced region and location exist and belong together. Invalid targets return to prompt correction before the draft can apply quest changes or replace an existing deadline. The model can correct the names or IDs, or omit the deadline.

### TinyBrain

`main_quest_generate` and `main_quest_check` are TinyBrain families (`main-quest-generate.tinybrain.njk`, `main-quest-check.tinybrain.njk`). Each stage returns one section (`TINY_BRAIN_SECTIONS`) parsed by the `main_quest_section` parser, which validates it with the same rules (`parseTinyBrainSection`). Deadline errors retry the generation closure or the progress check's pressure checkpoint. The check program branches on progress (ending vs. replan question via `yes_no`). `buildTinyBrainGenerateResult` / `buildTinyBrainCheckResult` assemble the full XML, which the standard parser validates again.

## Prompt context

- `buildBaseContextBlock(mainQuest)` → the `<mainQuest>` block in ordinary prompts (`main-quest-block.njk`): title, premise, current objective, hidden direction, hooks, cast roles, established facts, pressure, and `prominence` from `prominenceFor(turnsSinceProgress)` (`low` < 6 ≤ `normal` < 15 ≤ `high`). It never includes the hidden truth, future stages or endings, and is omitted from the main-quest prompts themselves. `factionRoles` (antagonist and faction-bound roles) feed the faction-housekeeping `<mainQuestStoryline>` block.
- `applyPlotAnalysisPin(state, mainQuest)` keeps the active main quest as the first plot thread (`pinned: true, source: 'main-quest'`), using the model's `isMainQuest` thread when present, inserting one otherwise, and clearing pins when no main quest is active.

## Runtime

`createMainQuestRuntime(deps)` serializes all operations on one promise chain. The required `deps.assertCurrent()` validates the host's admitted gameplay operation, including gate generation, native runtime generation and canonical player identity. Queued operations validate when they execute; pressure, stage, start, check and wrap-up work validate before post-await commits. Synchronous progress/turn bookkeeping and pressure cleanup require the same ownership. A stale start cannot roll back against a replacement runtime; if cleanup is also rejected, the aggregate error retains both the original failure and cleanup error.

The API admits direct start/check/decline/abandon requests through `withRewardGameplayOperation`; slash commands inherit their existing admitted request. Deferred starts and automatic checks register their complete promise with `trackTurnContextWork` before yielding to `setImmediate`, retaining the parent lease through all prompts, linked quest creation, stage prose and final updates. Tracking individual prompt promises alone does not own the later stage mutations. Genuine runtime replacement still invalidates the operation and rejects its commits.

- `start` rejects a disabled feature, missing player, or active main quest. `sequel` needs an earlier main quest and `auto` without one becomes `new`. The runtime generates the spine, applies pressure and begins stage 1. A substage-mode record remains available for `resumeCurrentStage()` if first entry fails after the spine and starting pressure commit. The one-quest-per-stage path rolls back a failed first entry. The game’s next ordinary save or autosave persists the record.
- Stage start: runs `main-quest-stage`, stores current/next details, binds roles, applies pressure, then creates the stage quest through the `received_quest` handler with `questLine` (direct add, no offer, `originLocationLevel` = player level), resets `turnsSinceProgress`, and stores the response's `<prose>` scene through `storeStageProse`. The scene continues from the recent story and brings the new objective to the player through a hook; for stage 1 it opens the main quest. When a check advanced the stage, the prompt receives `mainQuestPreviousStage` (`title`, `outcome`, `questCompleted`) and opens by briefly wrapping up that stage only if the recent story (for example quest-completion prose) doesn't already show it. The scene must not move the player, change inventory or currency, or resolve anything for them.
- `runCheck({ reason })`: applies locked facts, recasts, replans and pressure; on `stage-complete` records the outcome, removes the stage quest if it was resolved another way, advances and starts the next stage; on `ending-reached` marks remaining stages skipped, completes the record, stops pressure, writes the wrap-up (`storeWrapUp`) and sets the offer `pending` with `followUpOf`.
- In substage mode, a substage completion advances to its next quest and resets the progress counter. Reaching the parent exit early skips the remaining substages. An alternate resolution can retire the active unfinished quest while completed quests and committed rewards stay available.
- `resumeCurrentStage()` continues incomplete substage entry. A saved plan and quest handoff are reused. If the ordinary quest already attached, the command can finish the pending introduction without creating another quest. `generateCurrentStageQuest()` targets the active substage in this mode and retains the replacement safeguards.
- An accepted ending records `success` or `failure`. A successful ending grants a Legendary portable item and a repeatable faction or individual favor through one native reward quest even when a shortcut bypasses the planned finale. A failure settles the story without those rewards. The saved ending and reward quest ID let `resumeCurrentStage()` retry interrupted settlement. If reward application fails after the quest objective is complete, the ordinary completed quest can retry its pending rewards.
- `generateCurrentStageQuest()` explicitly generates or regenerates the **ordinary linked quest** for the current pending or active step. It returns `{ mainQuest, stage, quest }` and adds `substage` in substage mode. It uses the saved objective and the existing quest’s giver when available. The native quest generator receives the ordinary base context. An unfinished replacement resets its partial objective progress. A populated link must identify the same main quest and step. Completed quests, committed rewards, and delivery entitlements prevent replacement.
- `abandon()` retires the unfinished linked quest, marks remaining stages and planned substages skipped, stops the main quest’s pressure, marks the record abandoned, and sets the offer `declined`.
- `declineOffer()`: pending → `declined` in memory, saved with the game as normal.
- `noteProgressSignal({ kind, evidence })`: records the event checker's `<mainQuestProgress>` gate (`parseProgressSignal`, `PROGRESS_SIGNAL_SCHEMA`) for the active main quest.
- `noteCompletedTurn()`: increments `turnsSinceProgress`, consumes the pending signal, and returns `{ reason, signal }` with reason `stage-quest-completed`, `event-signal` or `interval` (every `full_check_interval` turns), else `null`. `runCheck({ reason, signal })` passes the signal to the prompt as `mainQuestCheckSignal`.
- The host's optional `prepareCompletedTurnContext(mainQuest)` runs before a counter change that crosses the native prominence thresholds (6 or 15), returning the synchronous postcommit publication callback. The API captures/render-projects the ordinary main-quest block; only changed prominence/instructions enter the journal. Failed publication retains the callback and accepted decision for retry without incrementing twice. `getTurnToken()` identifies repeated bookkeeping for the same admitted turn; another turn advances normally. Later serialized main-quest operations first retry any pending completed-turn publication. These receipts are transient runtime state, not save data.
- Pressure: a deadline skips earlier pending deadline events of this main quest, schedules the new event (`sourceMainQuestId` set) and creates or updates one hidden countdown `Tracker` (`sourceMainQuestId` set).

Use [`/mainquest action=stage`](../slashcommands/MainQuestCommand.md) to recover an ordinary quest from a saved objective. Use `/mainquest action=resume` to continue an interrupted substage entry, including a missing plan or handoff. Both recoveries preserve earlier progress.

Explicit quest generation waits for native quest creation to succeed before changing the link or removing its old quest. Generation failure leaves the old quest and stage definition intact. Native quest attachment is the commit boundary: subsequent linkage, removal or notification failure is reported with its original cause and `stageGeneration: { mainQuestId, stageId, questId, linked }` (`MAIN_QUEST_STAGE_PARTIALLY_COMMITTED` unless the original error has a code). Its message identifies the new quest and whether it is linked. A linked replacement remains committed after a later failure; the command does not restore the old quest or silently generate another. Inspect status and the quest list before explicitly issuing the command again. Success emits `stage-quest-generated` and refreshes chat history without creating an introductory story scene.

Native context readiness follows the ordinary Quest's completed installation, not the entire MainQuest operation. A stage quest that survives a later prose or linkage failure remains eligible for its own ready notice. MainQuest guidance and prominence changes retain their precommit capture and accepted notification if rendering, publication, or capture cleanup fails; the next base capture retries the exact pending operation before composing a prompt.
