# MainQuestService

`MainQuestService.js` holds the main quest config, prompt parsers, prompt views and the lifecycle runtime. `api.js` creates the runtime with server dependencies (`mainQuestRuntime`).

## Config

`resolveConfig(config)` reads [`main_quest`](../config.md#main-quest): `enabled`, `stage_count`, `full_check_interval`, `pressure_clock_enabled`. Invalid values throw with the key and valid range.

`start({ goal, mode, followHeroJourney })` validates the optional boolean (default `false`). When true, the new quest or sequel uses the twelve [Hero’s Journey beats](MainQuestHeroJourney.md) in place of the configured stage count. The configured value is still validated. Existing main quests retain their saved structure.

## Prompts

All four prompts render through `base-context.xml.njk` (whole story, cached prefix) with these `promptType`s and includes:

| promptType | Include | Output root | Parser |
|---|---|---|---|
| `main-quest-generate` | `main-quest-generate.njk` | `<mainQuest>` | `parseGenerateResponse` |
| `main-quest-stage` | `main-quest-stage.njk` | `<mainQuestStage>` | `parseStageResponse` |
| `main-quest-check` | `main-quest-check.njk` | `<mainQuestCheck>` | `parseCheckResponse` |
| `main-quest-wrapup` | `main-quest-wrapup.njk` | `<mainQuestWrapUp>` | `parseWrapupResponse` |

`main-quest-state.njk` renders the full GM view (`buildFullPromptView`) for the stage, check and wrap-up prompts and for a sequel's predecessor. `main-quest-pressure-schema.njk` is the shared `<pressure>` block; its `<deadline>` is only offered when the pressure clock is enabled and is ignored otherwise.

Standard and TinyBrain main-quest generation both ask for increasing challenge and narrative significance, tone-appropriate combat, and travel to distinct unexplored dangerous regions, potentially multiple regions within one stage. Combat may admit alternative resolutions; exit conditions specify outcomes rather than methods.

For a selected Hero’s Journey quest, the shared `main-quest-hero-journey.njk` include supplies all twelve ordered beat names and brief descriptions to both generation modes and to later stage/check prompts. The saved choice maps each stage position to its beat in `buildFullPromptView`; the model supplies story content but is not asked to repeat known beat labels or the checkbox choice. Stage details use the current and next beat; check/replan guidance keeps the remaining beats in sequence while respecting locked facts, the goal, sequel consequences, alternative methods, and actual player choices. A storyline that genuinely ends early may still skip future slots.

Parser rules (failures go back through the correction loop):
- Generate: exactly configured `stage_count` stages, or twelve when `followHeroJourney` is true, in both standard and TinyBrain section/final parsing; 2–3 endings; antagonist and role bindings must name existing factions/NPCs (living NPCs only) or be empty; `auto` mode must report `new` or `sequel` in `<modeChosen>`.
- Stage: `<nextStage>` required exactly when another stage follows; binding roles must exist; `<prose>` and `<quest><summary>` required.
- Check: `progress` is `none`, `stage-complete` or `ending-reached`; `stage-complete` is rejected on the final stage; `stageOutcome` required unless `none`; a replan must supply exactly the number of stages after the current one (the remaining numbered beats for a selected quest); an `endingId` must be a planned ending or empty (new ending).
- Deadlines need `in` (a valid duration), `event`, `region` and `location`.

### TinyBrain

`main_quest_generate` and `main_quest_check` are TinyBrain families (`main-quest-generate.tinybrain.njk`, `main-quest-check.tinybrain.njk`). Each stage returns one section (`TINY_BRAIN_SECTIONS`) parsed by the `main_quest_section` parser, which validates it with the same rules (`parseTinyBrainSection`) so errors are corrected at that stage. The check program branches on progress (ending vs. replan question via `yes_no`). `buildTinyBrainGenerateResult` / `buildTinyBrainCheckResult` assemble the full XML, which the standard parser validates again.

## Prompt context

- `buildBaseContextBlock(mainQuest)` → the `<mainQuest>` block in ordinary prompts (`main-quest-block.njk`): title, premise, current objective, hidden direction, hooks, cast roles, established facts, pressure, and `prominence` from `prominenceFor(turnsSinceProgress)` (`low` < 6 ≤ `normal` < 15 ≤ `high`). It never includes the hidden truth, future stages or endings, and is omitted from the main-quest prompts themselves. `factionRoles` (antagonist and faction-bound roles) feed the faction-housekeeping `<mainQuestStoryline>` block.
- `applyPlotAnalysisPin(state, mainQuest)` keeps the active main quest as the first plot thread (`pinned: true, source: 'main-quest'`), using the model's `isMainQuest` thread when present, inserting one otherwise, and clearing pins when no main quest is active.

## Runtime

`createMainQuestRuntime(deps)` serializes all operations on one promise chain. The required `deps.assertCurrent()` validates the host's admitted gameplay operation, including gate generation, native runtime generation and canonical player identity. Queued operations validate when they execute; pressure, stage, start, check and wrap-up work validate before post-await commits. Synchronous progress/turn bookkeeping and pressure cleanup require the same ownership. A stale start cannot roll back against a replacement runtime; if cleanup is also rejected, the aggregate error retains both the original failure and cleanup error.

The API admits direct start/check/decline/abandon requests through `withRewardGameplayOperation`; slash commands inherit their existing admitted request. Deferred starts and automatic checks register their complete promise with `trackTurnContextWork` before yielding to `setImmediate`, retaining the parent lease through all prompts, linked quest creation, stage prose and final updates. Tracking individual prompt promises alone does not own the later stage mutations. Genuine runtime replacement still invalidates the operation and rejects its commits.

- `start({ goal, mode })`: rejects when disabled, without a player, or with an active main quest; `sequel` needs an earlier main quest (`auto` without one becomes `new`). Generates the spine, applies pressure, starts stage 1, sets the offer `started` and emits `started`. The runtime never writes saves; all changes are saved by the game's next ordinary save or autosave. If stage 1 fails, the new record and its pressure are removed and the offer stays as it was.
- Stage start: runs `main-quest-stage`, stores current/next details, binds roles, applies pressure, then creates the stage quest through the `received_quest` handler with `questLine` (direct add, no offer, `originLocationLevel` = player level), resets `turnsSinceProgress`, and stores the response's `<prose>` scene through `storeStageProse`. The scene continues from the recent story and brings the new objective to the player through a hook; for stage 1 it opens the main quest. When a check advanced the stage, the prompt receives `mainQuestPreviousStage` (`title`, `outcome`, `questCompleted`) and opens by briefly wrapping up that stage only if the recent story (for example quest-completion prose) doesn't already show it. The scene must not move the player, change inventory or currency, or resolve anything for them.
- `runCheck({ reason })`: applies locked facts, recasts, replans and pressure; on `stage-complete` records the outcome, removes the stage quest if it was resolved another way, advances and starts the next stage; on `ending-reached` marks remaining stages skipped, completes the record, stops pressure, writes the wrap-up (`storeWrapUp`) and sets the offer `pending` with `followUpOf`.
- `generateCurrentStageQuest()`: explicitly generates or regenerates only the **ordinary linked Quest** for the active main quest's current pending/active stage, returning `{ mainQuest, stage, quest }`. It requires the saved `stage.detail.objective` and uses that exact objective as the `received_quest` summary, with the existing quest's giver name when available. Native quest generation supplies the ordinary base context, including the established main quest; it does not run `main-quest-stage`, invent a missing stage definition or write stage prose. The current stage index, all authored stage fields/details, earlier completed stages/outcomes, role bindings, locked facts, future stages, offer, `turnsSinceProgress`, and pressure text/deadlines/trackers remain unchanged. Only the linked quest ID, pending→active bookkeeping and touch timestamp change. An existing unfinished quest is replaced, including its partial objective completion. A missing (`null`) current quest link is allowed; a populated link must resolve to the same main quest/stage. An existing completed quest, claimed/presented reward, applied benefit/result, native reward receipt or large-item delivery entitlement prevents replacement; complete the ordinary reward/delivery flow and use a progress check instead.
- `abandon()`: removes the unfinished stage quest, marks stages skipped, stops pressure (skips this main quest's pending deadline events and deletes its trackers only), marks the record abandoned and sets the offer `declined`. Factions, NPCs and their plans are untouched.
- `declineOffer()`: pending → `declined` in memory, saved with the game as normal.
- `noteProgressSignal({ kind, evidence })`: records the event checker's `<mainQuestProgress>` gate (`parseProgressSignal`, `PROGRESS_SIGNAL_SCHEMA`) for the active main quest.
- `noteCompletedTurn()`: increments `turnsSinceProgress`, consumes the pending signal, and returns `{ reason, signal }` with reason `stage-quest-completed`, `event-signal` or `interval` (every `full_check_interval` turns), else `null`. `runCheck({ reason, signal })` passes the signal to the prompt as `mainQuestCheckSignal`.
- The host's optional `prepareCompletedTurnContext(mainQuest)` runs before a counter change that crosses the native prominence thresholds (6 or 15), returning the synchronous postcommit publication callback. The API captures/render-projects the ordinary main-quest block; only changed prominence/instructions enter the journal. Failed publication retains the callback and accepted decision for retry without incrementing twice. `getTurnToken()` identifies repeated bookkeeping for the same admitted turn; another turn advances normally. Later serialized main-quest operations first retry any pending completed-turn publication. These receipts are transient runtime state, not save data.
- Pressure: a deadline skips earlier pending deadline events of this main quest, schedules the new event (`sourceMainQuestId` set) and creates or updates one hidden countdown `Tracker` (`sourceMainQuestId` set).

There is no implicit retry for a stage whose linked quest failed to generate after the stage index advanced. A later ordinary check evaluates that current stage; it does not recreate the missing quest merely because `questId` is empty. Explicit recovery uses [`/mainquest action=stage`](../slashcommands/MainQuestCommand.md), preserving earlier progress.

Explicit quest generation waits for native quest creation to succeed before changing the link or removing its old quest. Generation failure leaves the old quest and stage definition intact. Native quest attachment is the commit boundary: subsequent linkage, removal or notification failure is reported with its original cause and `stageGeneration: { mainQuestId, stageId, questId, linked }` (`MAIN_QUEST_STAGE_PARTIALLY_COMMITTED` unless the original error has a code). Its message identifies the new quest and whether it is linked. A linked replacement remains committed after a later failure; the command does not restore the old quest or silently generate another. Inspect status and the quest list before explicitly issuing the command again. Success emits `stage-quest-generated` and refreshes chat history without creating an introductory story scene.

Native context readiness follows the ordinary Quest's completed installation, not the entire MainQuest operation. A stage quest that survives a later prose or linkage failure remains eligible for its own ready notice. MainQuest guidance and prominence changes retain their precommit capture and accepted notification if rendering, publication, or capture cleanup fails; the next base capture retries the exact pending operation before composing a prompt.
