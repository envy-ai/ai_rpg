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

Normal `/api/chat` turns suppress `Events`' internal housekeeping and run the
deferred phase after `runEventChecks` returns. Sectioned travel already
suppresses housekeeping in each origin, between, destination and tracker pass;
its wrapper returns a once-only deferred maintenance callback after releasing
the TinyBrain prompt queue reservation. The chat layer records the accepted
travel/event result before running this phase. A null/skipped event pass does
not advance housekeeping cadence. Forced-event actions keep their existing
signal-only quest check and maintenance ownership.

Quest-result objective/reward application remains in the existing later chat
response stage. This module orders the quest **check** before housekeeping; it
does not move that application stage or rewrite quest rewards.
