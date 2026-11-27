# FactionHousekeepingPrompt

Each review starts with a short trigger assessment. The standard prompt and TinyBrain program both run the detailed worksheet only when a faction needs its first review or a trigger is activated or missed. The [service](FactionHousekeepingService.md) applies the resulting scoped changes and publishes tentative plans in base context.

The parsers collect independent field, list, and reference errors through [ResponseValidation](ResponseValidation.md). Malformed XML and invalid roots fail before field validation.

The original worksheet flow is available as [Mermaid source](../ideas/faction_housekeeping_flow.mmd), an [offline HTML chart](../ideas/faction_housekeeping_flow.html), and an [SVG chart](../ideas/faction_housekeeping_flow.svg).

## Editable templates and rendering

Render `prompts/faction-housekeeping.xml.njk` with a Nunjucks environment configured with `throwOnUndefined: true`. For standard mode set `factionHousekeepingTinyBrain: false` and `factionHousekeepingStage: 'gate'`. Set the stage to `'synthesis'` for full review and supply `factionHousekeepingScope` and `factionHousekeepingAcceptedGate`. Shared context, policy, and prompt stages live in `prompts/_includes/faction-housekeeping*.njk`.

Supply `factionHousekeeping` explicitly; no live-world getters or implicit context collectors run:

| Field | Shape and meaning |
| --- | --- |
| `intendedTone`, `currentSituation` | Required text describing intended tone and current situation; no tonal evaluation score is required. |
| `objectives`, `threads`, `factions` | Arrays of `{ id, description }` with existing IDs. Faction descriptions should include organizational stakes, means, local presence, and relevant recorded roles. |
| `pendingDevelopments` | Array of `{ reference, threadId, commitment, exposure, description }`. `commitment` is `committed` or `tentative`; `exposure` is `public` or `pending`. Include unseen help and threats. |
| `publicPassages` | Array of `{ reference, text }` pointing to actual stored passages delivered to the player. These alone can substantiate meaningful public context. |
| `deadlines` | Array of `{ reference, threadId, description, publicPassageReferences }`, with a nested list of supplied passage references proving communication. An empty list means no supplied communication evidence. |
| `reviewFactions` | A row `{ id, firstReview, triggers, consumedStandingEvidence }` per faction. Each trigger supplies `id`, `condition`, optional `closingCondition`, optional `closesAtWorldMinute`, and `standing: true` for the code-owned trigger. |
| `evidenceReferences`, `freshEvidenceReferences`, `deferredEvidenceReferences`, `retainedHistoryReferences` | Allowed citation IDs and the bounded history reference groups. Fresh references contain the batch, eligible opening evidence, and any deferred current-turn supplement. |
| `worldTimeMinutes` | Current canonical total world minutes. An exact `closesAtWorldMinute` is a nonnegative safe integer. Once that minute arrives, the opportunity is missed and its assessment cites `world_time`. |
| `knownFacts` | Array of `{ reference, visibility, description }`; visibility is `public` or `private`. Private continuity may be revealed prospectively, but does not prove player exposure. |

All arrays are required and may be empty. The renderer escapes every supplied text value. These are authoring inputs rather than the saved plan schema. The service collects current organizations/objectives/trackers, recorded private continuity, saved tentative plans and scheduled commitments, settled current-turn outcomes, and actual public story passages. Public prose includes named NPC roles. Shared diagnostic/hidden filters and hidden-note stripping keep private text separate from public evidence. An empty deadlines list supplies no pre-verified exception; the worksheet may still cite an actual public passage for a deadline that remains active in current facts/status. Source meaning and awareness judgments remain qualitative.

Runtime historical evidence is bounded to whole review turns and exact older references needed by saved plans/current facts; the service labels deferred history and current supplements. Missing passages prove neither awareness nor absence of prior communication. Preserve exact supplied public-passage IDs in `awarenessConstraints` while exposure or communicated-deadline conditions remain relevant, so later reviews can retrieve their sources. Inline hidden blocks remain private facts, and ordinary public prose is supplied once with references from the current situation. See the [service history projection](FactionHousekeepingService.md#context-and-generation) for selection, budget, and cursor rules shared by standard and TinyBrain generation.

## Trigger assessment

Both modes request `factionHousekeepingGate/factions/faction`, with exactly one `factionRef` and brief `evidence` sentence per faction, including what closed any missed opportunities. Each listed trigger gets its own status in `triggers/trigger`, keyed by `triggerId`. References use nested `references/reference` elements.

| Status | Meaning |
| --- | --- |
| `activated` | The opportunity is currently actionable. |
| `nearly activated` | Concrete evidence brings it close and a requirement is still unmet. |
| `not activated` | Evidence is insufficient for activation, proximity, or closure. |
| `missed` | The opportunity has expired or become impossible. Cite a source that establishes closure. |

`parseFactionHousekeepingGate(response, context)` verifies exact faction and trigger coverage and requires supporting source references for `activated`, `nearly activated`, and `missed`. Each missed row cites its own closure source, including `world_time` when the canonical closing minute elapsed. The parser returns `{ value, normalizedResponse }`. The `value` contains `firstReviewFactionIds`, eligible `triggers`, `standingSources`, and `hasWork`, derived from accepted labels and the supplied first-review flags.

A reviewed faction without a specific trigger gets a standing trigger for fresh evidence of direct organizational involvement. An activated standing row cites a fresh source in its own references and excludes sources already consumed for that faction from its qualifying evidence. A timed opportunity can close according to the world clock, while an awareness exception still requires a real public passage communicating a deadline.

## Scoped worksheet and synthesis

When full review is needed, both modes use the nine existing reasoning questions about commitments, awareness, faction involvement, roles, support, existing faction fit, new factions, activities, and continuity. Standard mode considers them in its second request. TinyBrain runs them as separate XML checkpoints after the gate. The worksheet admits first-review factions and activated or missed triggers. An inactive sibling trigger remains saved while another trigger for the same faction is reviewed.

The synthesis returns `factionHousekeepingProposal` with three possible child lists.

- `newFactions/faction` describes a draft faction for a relevant unmet role. Its `basis` identifies a qualifying faction and, where applicable, its trigger. At least one initial activity for the draft must supply complete plan guidance and the same basis.
- `triggerDispositions/triggerDisposition` gives each reviewed trigger exactly one `close`, `replace`, or `retain` decision. Replacement allocates a new trigger ID, while retain preserves the current ID. Both need a fresh prospective condition. On retain, omission clears the closing fields and preserves existing guidance. A standing trigger requires `close`. The service supplies the standing trigger on later reviews whenever the faction still lacks a specific trigger.
- `activities/activity` describes a new trigger and any associated tentative plan. A `basis` ties the activity to a qualifying first review or reviewed trigger. A watch-only activity supplies a condition. A planned activity also supplies `role`, `plan`, a nonempty `nextSteps` list, and `awarenessConstraints`. The engine allocates persistent trigger identities.

`parseFactionHousekeepingProposal(response, knownFactions, scope)` returns `{ value, normalizedResponse, proposal }`. The service uses the validated `proposal` lists `newFactions`, `dispositions`, and `activities` for commit. A first review may return an empty proposal. Missed opportunities stay closed. Any subsequent activity needs a distinct prospective basis.

Awareness remains per thread. A material development generally needs meaningful public context before the next discretionary development. Only an already communicated deadline supported by an actual public passage permits the deadline exception. Preserve player choice and treat faction activities as intentions.

## TinyBrain integration

The registered family remains `faction_housekeeping`. The service captures the wrapper once and uses the existing runner for the branch after the first `llmparse`. The gate, each worksheet section, and synthesis have checkpoint-local parser retries. An empty scope returns locally after the gate. A full pass uses eleven model calls before any independent faction authoring. The standard path uses one call for the gate and a second only when there is scoped work. Both paths log their attempts through the existing prompt logger.

See [service verification](FactionHousekeepingService.md#verification) for the mocked review tests.
