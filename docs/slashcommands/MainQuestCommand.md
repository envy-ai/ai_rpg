# MainQuestCommand

`/mainquest action=<start|status|check|stage|abandon> [goal="..."] [mode=new|sequel|auto]`

- `start`: starts a main quest (waits for generation) with the optional goal and mode, then replies with its title and premise.
- `status`: developer view of the active main quest, including hidden truth, all stages with outlines, exit conditions and outcomes, roles and bindings, established facts, endings and turns since progress; or the offer state when none is active.
- `check`: runs a progress check now and reports the result.
- `stage`: explicitly generates or regenerates the **ordinary quest for the current stage** from its already saved objective. Use `/mainquest action=stage` to recover a current stage whose quest generation failed. The underlying stage skeleton, current detail/objective, roles, earlier completed stages/outcomes, future stages, locked facts, pressure metadata, turn counter and story prose remain unchanged. It updates the quest link, marks a pending current stage active and replaces any partial objectives on the old unfinished quest. Native quest generation must succeed before that old quest is removed. A missing saved stage objective fails with repair guidance; this action does not generate a stage definition. Completed/rewarded quests and reward/delivery receipts block replacement; use normal reward/delivery controls and `action=check` to progress instead. Failures after native quest creation identify the new quest, linkage and original cause; inspect `action=status` and the quest list before deliberately regenerating again.
- `abandon`: abandons the active main quest.

Uses the same runtime as the API ([main_quest.md](../api/main_quest.md)).

The existing slash-command request admission owns the entire operation; busy gameplay and pending large-item delivery decisions must settle first. The command changes memory only and is persisted by the next ordinary save/autosave. It does not save, load or restart the game.
