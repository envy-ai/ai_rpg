# FactionHousekeepingService

`FactionHousekeepingService.js` turns the [faction housekeeping prompt](FactionHousekeepingPrompt.md) into automatic faction creation and saved planning guidance. It runs after settled event outcomes at its independent `faction_housekeeping.interval` (default `11`). A positive eligible-turn count divisible by that interval runs a review, with no offset: 11/22 by default, or from turn 1 at interval 1. Ordinary housekeeping retains its separate interval. One shared counter advances once per eligible top-level pass. Chat advances it once after the player action and all responding characters finish. NPC, random-event, forced-event, recursive, suppressed, reprocessing, and while-away passes do not add ticks. Split movement counts once. Normal-housekeeping failure does not alter faction cadence. The existing persisted counter remains the shared eligible-turn clock; changing configuration uses its current value without a reset or new counter. The first-review history window also uses the faction interval.

The API registers the service during server startup.

## Context and generation

`buildFactionHousekeepingContext({ baseContext, factions, chatHistory, previousState, currentPlayer, interval, textToCheck, actionText, currentEventText, currentTurnId, scheduledEvents, isHiddenEntry, publicText })` returns `{ context, boundary }`. It uses actual faction IDs/content, active quest objectives and mystery threads, current trackers, private mystery/supplemental facts, saved tentative plans, recorded scheduled attempts, and public stored story passages. Named NPC-role prose is eligible public evidence. Production injects the existing server hidden-entry and hidden-note projectors, and the shared history helper excludes diagnostics. Settled current-turn event text is included even before its summary is stored. Current status and timestamps govern interpretation of older passages.

History is a bounded projection, rather than the complete saved transcript. The first review selects the latest configured interval; subsequent reviews process the oldest unreviewed batch, up to twice the interval so a failed-review backlog can catch up. A 96,000-character budget counts XML-escaped source rows and authoritative supplements using Nunjucks' native escaping, retaining whole turns and reserving the current turn plus explicitly referenced older evidence first. If required evidence or the first indivisible turn cannot fit, context construction raises an actionable error without truncating passages or advancing state. Smaller batches leave later turns pending. The current turn remains available as a labeled supplement and cannot move the review cursor past deferred history. A newly reviewed turn with no timestamp retains a null timestamp, rather than inheriting an unrelated older one.

Public passages and hidden supplemental notes come from that batch/current turn, plus older records whose exact IDs occur in saved plans or current canonical objectives, mystery threads, trackers, plot threads, or scheduled events. Selection does not infer relevance from names or keywords. Opening passages before the first player turn remain eligible when the initial window reaches that opening (including an opening with no player turns). Ordinary public prose appears once in `publicPassages`; `currentSituation` contains its reference alongside actions and event text. The native hidden-note projector's replacement callback preserves removed inline hidden blocks as private `knownFacts`, without repeating the public body. Custom projectors handling hidden blocks must support this callback; otherwise context construction fails explicitly.

The prompt labels deferred history and distinguishes unavailable evidence from evidence that communication never occurred. Saved awareness constraints retain exact supplied public-passage IDs while an exposure or communicated-deadline condition remains relevant, allowing future bounded reviews to retrieve the original source. Existing uncited plans remain tentative and cannot establish public awareness.

Saved plans are tentative intentions, not evidence of action or exposure. Hidden scheduled clocks do not establish an awareness exception. No awareness ledger is created: `awarenessConstraints` steers later narrative prompts, and only actual public communication can justify a known-deadline exception. An empty pre-verified deadlines list does not assert that no genuine communicated deadline exists.

`runFactionHousekeeping(...)` accepts the same context inputs plus `promptEnv`, `parseXMLTemplate`, `config`, `generateFactionsList`, and `assertCurrent`; completion/log callbacks can be injected for tests. Effective `faction_housekeeping` model configuration chooses the standard parse-and-correct path or registered TinyBrain program with an initial gate and conditional worksheet. Both paths disable tools, log attempts through `LLMClient.logPrompt()`, and preserve parser feedback within the configured retry budget. TinyBrain keeps its queue reservation across completions and uses the documented fixed-wrapper/bare-program protocol.

The gate and synthesis declare `factionHousekeepingGate` and `factionHousekeepingProposal` as their XML response roots. TinyBrain also declares each worksheet section’s root separately. These contracts scope the shared XML guard.

## Trigger assessment and review scope

Each review lists every faction and its saved trigger conditions. The model returns a status for each trigger with one brief evidence sentence per faction. Code admits first-time factions and activated or missed triggers to detailed review. Nearly activated and not activated activities retain their existing plans and IDs, even when the same faction has another trigger in scope. A successful first review records completion even if it returns no activities.

A previously reviewed faction without activities can return to full review when newly supplied evidence establishes direct organizational involvement. The service tracks standing-trigger evidence used from the current-turn supplement until that turn enters the historical batch. A gate-only review advances through its accepted historical batch. An empty roster can settle that batch locally.

## Detached authoring and atomic commit

`stageFactionHousekeepingProposal({ proposal, factions, generateFactionsList, settingDescription })` calls the shared full generator with the exact proposed count, `asDraft: true`, detached existing faction DTOs, concept notes, and `requiredNames`. Exact proposed names/cardinality are validated inside its core-generation correction budget. The shared generator then supplies full faction descriptions, goals, assets, violence, reputation tiers, and sparse directed relations. Mutations to detached existing DTO relation maps cannot leak into the live world.

Staging validates every generated faction with `new Faction({ ...draft, register: false })`, requiring its explicit temporary ID and allocating/registering nothing. Incoming relations are validated the same way. Only meaningful edges touching a new faction are eligible for commit; omitted pairs stay absent, existing edges remain preserved, and generated existing-to-existing additions are ignored. Neutral entries remain valid only as explicit meaningful ties under the shared authoring contract.

Before commit, the service checks the active game, faction roster, and saved-review snapshot. The commit merges scoped trigger dispositions and new activities into that snapshot while preserving sibling and dormant plans. Newly authored factions, relation edges, first-review markers, and the accepted history boundary install together. Frozen base-context publication uses the existing per-faction guidance and removals. If publication fails after installation, the coherent committed state remains available for publication retry.

## Persistence and base context

`Globals.getFactionHousekeepingState()` returns an isolated normalized snapshot. `Utils` saves and hydrates it in `metadata.factionHousekeepingState`. An older save without per-faction markers retains its plans and existing cursor. Each current faction receives one full review to establish explicit triggers. Legacy plans stay available until that review commits.

`server.buildBasePromptContext()` and `BaseContextProjection.renderFactionPlan()` use the shared Markdown digest for narrative activities. It includes trigger conditions, plan and next-step text, and awareness constraints. Gate assessments, watch-only triggers, first-review markers, and cursor changes stay in housekeeping state.

Automatic errors retain the existing `FACTION_HOUSEKEEPING_AFTER_EVENT_CHECKS_FAILED` error path.

## Verification

Mocked tests cover cadence/warmup, excluded passes, independent failure handling, standard/TinyBrain routing and reservation, full detached generation and sparse incoming/outgoing edges, draft-to-actual IDs, atomic failure/cancellation, saved-state roundtrip/older-save reset, public/private context, and shared XML plan context. Run under the required memory/no-swap scope:

```bash
systemd-run --wait --collect --pipe -p MemoryMax=16G -p MemorySwapMax=0 -p "WorkingDirectory=$PWD" node --test tests/faction_housekeeping_prompt.test.js tests/faction_housekeeping_integration.test.js
```

These tests make no actual model calls. See the [trigger review implementation plan](../superpowers/plans/2026-11-24-faction-housekeeping-triggers.md).
