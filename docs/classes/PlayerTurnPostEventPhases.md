# PlayerTurnPostEventPhases

`PlayerTurnPostEventPhases.js` orders the normal player-turn quest check after
accepted event and need-bar outcomes and before deferred automatic housekeeping.
`runPostEventQuestAndMaintenance` calls `Events.runQuestChecks()` for its
ordinary cadence, then resolves an objective-completion signal against that
result. A successful signaled check retains the native interval reset. Existing
quest gates, active-quest filtering, prompt parsing and reward handling stay in
`Events` and the chat response stage.

The caller supplies the maintenance callback and error policy. A recoverable
quest-check failure still allows scheduled housekeeping to run once after
accepted events, then propagates the original quest error for existing
reporting. Cancellation, fatal execution or a changed game generation skips
maintenance. A failed event pass never enters this helper. When both quest
checking and maintenance fail, an aggregate error retains the quest error as
its cause. A signaled failure is reported by the caller; without a reporter,
the original error propagates.

Normal `/api/chat` turns suppress housekeeping during the player-event pass. The post-event helper runs once after the player action and any responding characters have finished. It uses any quest-completion signal from the completed cycle, runs the quest check before housekeeping, and returns the result for reward application. A cycle without NPC actions reaches the same boundary. NPC and random-event passes contribute outcomes without ticking the interval. Sectioned travel retains one deferred maintenance callback after its shared prompt queue is released. Forced events use the signal-only quest path.
