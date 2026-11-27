# Main Quest API

Optional persistent storyline. Model: [MainQuest](../classes/MainQuest.md); lifecycle and prompts: [MainQuestService](../classes/MainQuestService.md); config: [main_quest](../config.md#main-quest).

Mutation endpoints share canonical gameplay admission. Busy or replacing runtimes reject new operations with the shared guard error (normally 409); start/check/abandon also enforce pending large-item delivery decisions. Declining an offer permits an outstanding delivery but still requires settled gameplay ownership.

## GET /api/main-quest

`{ success, enabled, gameLoaded, offer: { state, followUpOf }, active: PlayerView | null, history: PlayerView[], previousTitle }`. Player views never include the hidden truth, future stages, endings or stage count. `history` is newest first.

## POST /api/main-quest/start

Body `{ goal?: string (≤500), mode?: 'new' | 'sequel' | 'auto', followHeroJourney?: boolean, stageRange?: { min, max }, substageRange?: { min, max } }`. Each range is inclusive, with positive safe integers and `min ≤ max`. The modal sends 8–12 stages and 3–5 substages by default. Omitted ranges use the configured `stage_count` and one quest per stage. `followHeroJourney: true` fixes the effective stage count at twelve while retaining the substage range.

Unknown fields or bad values return 400. A disabled feature, missing game, or active main quest returns 409. Otherwise the endpoint returns 202 `{ success, started: true }` and generates in the background with audited prompt progress. Clients receive `main_quest_updated` with `reason: 'starting'`, then `reason: 'started'`, or `main_quest_error` with `{ action: 'start', message, stack, state }`. If a substage-mode start commits the main quest record and then fails during substage entry, the active record is available for `/mainquest action=resume`.

The 202 response does not release gameplay ownership: the complete deferred start remains tracked until linked quest creation, introductory prose and final state updates settle. Concurrent mutation requests remain busy during that work. A runtime replacement invalidates it normally.

## POST /api/main-quest/decline

Sets a pending offer to `declined` (no further popup; starting later is still possible). Returns `{ success, offer }`. Like every main quest change, the dismissal is not saved immediately and no save is created or modified: it is written with the game's next ordinary save or autosave.

## POST /api/main-quest/abandon

Abandons the active main quest (409 when there is none). Returns `{ success, abandoned, ...state }`.

## POST /api/main-quest/check

Runs a progress check now (409 without an active main quest). Returns `{ success, result, ...state }`.

A successful ending, including a shortcut to the real goal, uses an ordinary quest record to grant a Legendary item and a newly unlocked repeatable favor. Defeats and abandonment grant neither ending reward. If settlement pauses, `/mainquest action=resume` continues the recorded ending. Delivery errors after quest completion use the ordinary pending-reward retry.

## Automatic checks

The full check prompt only runs when something suggests progress, or on a slow timer:

1. **Event-checker gate.** While a main quest is active, ordinary event checks can emit `<mainQuestProgress><value>stage-complete|ending</value><evidence>…</evidence></mainQuestProgress>` when the story meets the current parent or substage exit condition or the storyline concludes. The `core:main-quest` registry provides the gate in standard and TinyBrain event checks. The full check distinguishes substage completion from parent-stage completion.
2. **End of turn.** After each completed normal player-action turn, `noteCompletedTurn` counts the turn and consumes any event signal. It triggers a full check when the current linked quest is complete, an event signal arrived, or the periodic `full_check_interval` elapsed (default 12).
3. **Full check.** `runCheck({ reason, signal })` runs in the background; a signal's evidence is passed to the check prompt, which must still confirm it against the story. Its whole deferred continuation is registered before the turn yields, so the turn retains gameplay ownership through stage transitions, linked quest generation, prose and final updates. Individual prompt completion does not release that ownership.

Failures are recorded in the prompt audit log and sent as `main_quest_error`.

## Realtime events

- `main_quest_updated` `{ reason, state }` with reasons `starting`, `started`, `checked`, `stage-complete`, `substage-complete`, `stage-quest-generated`, `stage-resumed`, `ending-reached`, `abandoned`, `declined`. Stage, substage and ending changes also emit `chat_history_updated`.
- `main_quest_error` `{ action, message, stack, state }`.

## Related behaviour

- Main quest steps use ordinary quests with `questLineId` and `stageId`, plus `substageId` when applicable. They are exempt from `soft_quest_limit`. `DELETE /api/player/quests/:id` returns 409 (`code: MAIN_QUEST_STAGE`) for the active main quest’s unfinished quest. Pausing is allowed.
- Each new stage or substage’s introduction is stored as a visible `main-quest-stage` assistant entry, followed by `chat_history_updated`. Metadata includes `mainQuestId`, `stageId`, `questId` and, in substage mode, `substageId`. When advancing from a completed step, the scene wraps up that step if the recent story still needs to show its outcome.
- The ending wrap-up is stored as a visible assistant chat entry of type `main-quest-wrapup` (`metadata.mainQuestId`).
- `/mainquest action=stage` generates or regenerates the current step’s linked ordinary quest from its saved objective. `/mainquest action=resume` continues an interrupted substage entry or ending. See [MainQuestCommand](../slashcommands/MainQuestCommand.md).
