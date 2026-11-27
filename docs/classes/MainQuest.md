# MainQuest

`MainQuest.js` is the record for one main quest (active or historical) plus the save-wide offer state. Design: [main_quest_brainstorm.md](../ideas/main_quest_brainstorm.md); lifecycle: [MainQuestService](MainQuestService.md); API: [main_quest.md](../api/main_quest.md).

## Fields

| Field | Notes |
|---|---|
| `id` | `mquest_...` via `IdGenerator.next('mainQuest', title)`. |
| `title`, `premise` | Player-facing. |
| `playerGoal` | What the player typed when starting, or `null`. |
| `hiddenTruth` | GM-private; only main-quest prompts see it. |
| `antagonist` | `{ description, factionId, npcId }`; ids are `null` when the opposition doesn't exist in the world yet. |
| `roles` | `[{ key, description, boundTo: { type: 'npc'|'faction', id, name } | null, history }]`. `bindRole` appends `{ from, to, reason, at }` to `history`. |
| `stages` | `[{ id: 'stage_N', title, outline, exitCondition, detail: { objective, hiddenDirection, hooks } | null, questId, status, outcome }]`; status is `pending`, `active`, `completed` or `skipped`. Only the current and next stage get `detail`. |
| `currentStageIndex` | Zero-based. |
| `stageRange`, `substageRange` | Optional saved inclusive `{ min, max }` ranges. A missing substage range or 1–1 uses one ordinary quest per stage. Hero’s Journey uses an effective stage range of 12–12. |
| `stages[].substages`, `stages[].currentSubstageIndex` | Present in substage mode. The plan is `null` until the stage is reached. Each planned substage has a durable `substage_N` ID, an outline, an exit condition, optional quest detail and link, status, and outcome. The last substage inherits its parent’s exit condition. |
| `lockedFacts` | Established facts replanning must keep; `addLockedFacts` dedupes case-insensitively. |
| `endings` | `[{ id: 'ending_N', description }]`, rewritable until reached. |
| `reachedEnding` | `{ endingId | null, description }`; `null` id is an unplanned ending. |
| `pressure` | `{ playerFacingText, trackerIds, scheduledEventIds }` (ids of the hidden deadline tracker and deadline events this main quest created). |
| `status` | `active`, `completed`, `abandoned`. At most one record is `active`; constructing a second throws. |
| `mode`, `previousMainQuestId` | `new` or `sequel`, and the earlier main quest a sequel continues. |
| `followHeroJourney` | Boolean chosen at start, default `false` when omitted by an older save. A selected record has exactly twelve ordered stage slots, one for each [Hero’s Journey beat](MainQuestHeroJourney.md); future replans keep that total. |
| `turnsSinceProgress` | Completed player-action turns since the last stage change; drives prompt prominence and the check interval. |
| `pendingEnding`, `endingRewardQuestId` | A pending ending keeps its accepted outcome and story evidence. The saved reward quest ID identifies the ordinary quest that grants a successful ending’s rewards. Both allow an interrupted ending to be resumed. |
| `outcomeLog` | `[{ stageId, substageId?, summary, worldMinute }]`. |

Mutators: `setStageDetail`, `replanFutureStages(stages)` (keeps stages up to and including the current one, renumbers the rest as pending), `replaceEndings`, `addLockedFacts`, `bindRole`, `recordOutcome`, `touch`.

`toPlayerView()` is the client-safe projection: title, premise, goal, `followHeroJourney`, status, current stage objective, completed stage outcomes, pressure text and reached ending. It omits the hidden truth, future stages, endings and stage count.

In substage mode, each parent holds the broad outline and its substages own the ordinary quest links. `setSubstagePlan` saves the current stage’s first plan. `setSubstageDetail` saves the current substage’s objective, hidden direction, hooks, and quest handoff. `replanFutureSubstages` rewrites outlines after the current substage while keeping the saved count and IDs. `currentQuestStep` resolves to the stage or substage that owns the active ordinary quest. Substage progress resets `turnsSinceProgress`.

New `reachedEnding` records include `outcome` (`success` or `failure`). Historical records can omit it.

The player view adds `currentStage.currentSubstage` and projects the active ordinary quest ID at `currentStage.questId`. Pending outlines and skipped substages are GM-private.

## Offer state and persistence

`MainQuest.getOffer()` / `setOffer({ state, followUpOf })` hold `{ state: 'pending'|'declined'|'started', followUpOf }`. `followUpOf` must name a saved main quest.

- New game (`reset`/`clear`): no records, offer `pending`.
- `serializeAll()` → `{ offer, mainQuests: { id: record } }`, saved as `mainQuests.json`.
- `loadAll(null)` (older save without the file) leaves the offer `pending`, so the start popup appears once. Present payloads restore records (non-active first) and the offer.

Static API: `getById`, `getAll`, `getActive`, `findByQuestId(questId)`, `removeById`, `statuses`, `offerStates`.

`findByQuestId(questId)` returns `{ mainQuest, stage }` for a stage quest and adds `substage` for a substage quest.
