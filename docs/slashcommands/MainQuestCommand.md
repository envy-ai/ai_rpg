# MainQuestCommand

`/mainquest action=<start|status|check|stage|resume|abandon> [goal="..."] [mode=new|sequel|auto]`

- `start` starts a main quest with the optional goal and mode, then replies with its title and premise. The command uses the configured stage count and one quest per stage. Open the main quest start modal to set ranges.
- `status` shows the developer view, including the hidden truth, stages, planned substages, active step, outcomes, roles, established facts, endings and turns since progress. It shows the offer state when there is no active quest.
- `check`: runs a progress check now and reports the result.
- `stage`: explicitly generates or regenerates the **ordinary quest for the current stage** from its already saved objective. Use `/mainquest action=stage` to recover a current stage whose quest generation failed. The underlying stage skeleton, current detail/objective, roles, earlier completed stages/outcomes, future stages, locked facts, pressure metadata, turn counter and story prose remain unchanged. It updates the quest link, marks a pending current stage active and replaces any partial objectives on the old unfinished quest. Native quest generation must succeed before that old quest is removed. A missing saved stage objective fails with repair guidance; this action does not generate a stage definition. Completed/rewarded quests and reward/delivery receipts block replacement; use normal reward/delivery controls and `action=check` to progress instead. Failures after native quest creation identify the new quest, linkage and original cause; inspect `action=status` and the quest list before deliberately regenerating again.
- `abandon`: abandons the active main quest.

In substage mode, `action=stage` targets the current substage’s ordinary quest. `action=resume` finishes interrupted substage entry from the last accepted step. It can plan the current stage’s substages, prepare the current quest handoff, or finish materializing the quest and its introductory scene. An already attached quest is reused for an interrupted introduction.

`action=resume` also continues an interrupted ending in either mode. After successful ending settlement records a completed reward quest, use **Retry Pending Rewards** on that quest if delivery still needs to finish.

Uses the same runtime as the API ([main_quest.md](../api/main_quest.md)).

The existing slash-command request admission owns the entire operation; busy gameplay and pending large-item delivery decisions must settle first. The command changes memory only and is persisted by the next ordinary save/autosave. It does not save, load or restart the game.
