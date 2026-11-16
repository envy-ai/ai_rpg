# Frozen turn base context and append-only context updates

Date: 2026-11-16. Status: implementation and offline verification complete; activation and live cache-performance measurement remain separate.

## Implementation and verification

The common player-scoped base is frozen at native turn admission. Every eligible base-function call centrally composes that core with the latest append-only `<contextUpdate>`, and queued standard/TinyBrain requests reacquire the current complete revision before dispatch. The native Strata pin ends before the closing update tag. Native self-exclusions and SYSTEM-policy variants retain their standalone contracts.

Updates use native scoped formatters and changed fields/rows only. Automatic turn/scene summaries, history rollover, short-description refinement, image completion and render-time ages stay out of the journal. The next admitted turn captures those representations. Source edits that await concise final wording retain their affected native marker; batch projection failure cannot partially change those markers. Overlapping item and inventory facts reconcile only when exact child coverage proves the information was already conveyed, without a journal revision. Real later transitions remain distinct.

Native operation owners retain their validation, rollback and accepted-result authority. Notification staging follows existing transactions; it does not introduce whole-turn rollback. Failed publication retains committed gameplay and its exact notification for replay. Generated NPC/location/region cohorts wait for their requested initialization and finalization; required errors prevent a false ready publication. Arrival expansion groups region and landing-location readiness, and stale native generation is rejected before installation, including the single-NPC fallback path.

Protected no-base workflows and ComfyUI share the existing native Strata disk/image lifecycle, configured directory and one overwritten disposable installation file. Queued revision refresh preserves verified same-target managed ownership. Native RESTORE preserves session/checkpoint bytes but does not serialize the checkpoint's pinned boolean: the next canonical request repins, and changed suffixes still require prefill. No cache-hit or latency improvement is claimed from offline fixtures.

| Acceptance area | Verification |
| --- | --- |
| Typed API, atomic append, no-op/replay and immutable bytes | `turn_prompt_context.test.js`, `context_update_staging.test.js`, native receipt cleanup and summary-marker rollback fixtures. Proven coverage-only reconciliation changes no journal bytes or revision. |
| Admission, cache-hit composition, dispatch and exceptions | `base_context_materializer.test.js`, native builder/template fixtures, actual TinyBrain queued-turn transport and protected-workflow tests. Accepted transcript/task suffixes remain ordered. |
| Native information ceiling, scope and concision | Scoped actor/item/location/region/quest/faction/mystery/tracker/rights/guidance fixtures; native XML and Markdown row deltas; grouped item, legacy row, charge, mod-contributor and summary-source checks. Current-region resolution shares the native indexed connection builder. |
| Native commits and surviving effects | Actual or extracted Player, placement, Quest, Tracker, favor, migration, crafting, attachment, status-repair, history and MainQuest boundaries. Tests cover native rollback, accepted publication failure, central retry before caller retry and later prose failure without undoing committed stage quests. |
| Requested generation readiness | Delayed native single-NPC initialization, required initializer/finalizer failures, generic parent/child cohorts, native region/landing arrival coordination and stale NPC completion. The existing standard/TinyBrain generators remain the lifecycle owners. |
| Runtime, late work and persistence | Runtime replacement rejects stale work; same-runtime late publications use the installed epoch. Pending memory, tonal, history and MainQuest notifications retry before dependent prompts. Derived ownership/journal/readiness remains transient. |
| Conditions and transport | Native vehicle birth, departure/arrival, route change, region-to-location fallback and removal; same-ETA countdown suppression; world clock plus rights; protected nested standalone/image/cancellation workflows and queued Strata provenance. |
| Repository verification | Fresh run: **690 test files, 4,247 tests, 4,245 passed, zero failed/cancelled, two skipped**. Artifact: `tmp/frozen-full-verified.out`. The run used one transient systemd scope with 16 GB memory and no swap; elapsed 1m49s, peak memory 577.3 MB. Nineteen core JavaScript files also passed syntax checks. |

The full run includes an isolated headless Chromium layout render check. It is not a live gameplay test. The two skipped probes cover deployed Strata HTTP EOS/trace behavior and a real contained service's resource limits/cleanup. No live model, cache-performance benchmark, game/server/Strata restart, game save/load, deployment or new commit accompanied this verification. The earlier requested checkpoint remains `99cd9f0`; subsequent changes are uncommitted.

The full-suite failures found during implementation were diagnosed and repaired rather than ignored: stale extracted fixtures received their native dependencies, and concrete publication/rollback/queued-ownership defects received regressions. Focused results are retained in the temporary `frozen-*` artifacts; the fresh full result above is the final consolidated result.

Both historical audit appendices remain byte-identical: 135,162 bytes, SHA-256 `8fbababe1c4655a70107c5b4b9942d8b176c63d4ea63c459eeb167a8d613a491`.

The supported play flow has one protagonist. Alternate-player or multiplayer route redesign is outside this implementation. Native new-game, save-load, restore and reset ownership remain part of the runtime lifecycle.

## Scope and precedence

Freeze the common base once per admitted turn; append concise, newly projected information at the end of `<contextUpdate>` and move the native Strata pin immediately before `</contextUpdate>`. Protect the held canonical Strata session across displacing no-base/image work through the existing native disk/image lifecycle. This plan authorizes no game-mechanics, save-format, projection-gap, running-process, configuration or prompt-budget changes. No new LLM summarizer, per-prompt world diff, model fallback or model call is needed to create the update journal.

Appendix A reproduces `docs/turn_prompt_flow_audit_2026-11-16.md`; Appendix B reproduces `docs/base_context_prompt_projection_audit_2026-11-16.md`. Their complete historical texts and already-rebased links are preserved. Appendix B governs corrections to Appendix A's factual projection claims; this operative plan supersedes Appendix A's coalescing, consumer-filtered updates and replacement-style refresh proposals. Audit line references require verification against current owning methods; these static findings are not fresh live measurements.

## Authoritative acceptance contract

1. **One shared turn view.** Establish the owner at `currentTurnToken` admission, before pending ability gates or other turn-owned mutation/prompt work. Capture one coherent ordinary player-scoped base—system/base text, scene, actors/holders, history representation, labels, selected memories, conditions and guidance. Early favor/need/status/secret/seed/vehicle/destination/technique work after capture publishes eligible changes; main prose does not recapture it. Every eligible base-function call, including a frozen-core cache hit, centrally composes that core with the latest complete journal, without invalidation, caller flags, prompt-specific append calls or rebuilding history/world/template data. Preserve DTO versus rendered-text interfaces; emit exactly one update block. Reuse composed results only for the same runtime/turn/revision; reacquire this view at actual queued dispatch. Returned/in-flight requests stay immutable. Same-revision eligible consumers receive identical shared bytes; never filter the journal by consumer.
2. **Append-only bytes, meaningful changes.** Preserve all prior bytes through the old insertion point; never edit/reorder/remove/coalesce/summarize prior entries. The old *closed message* need not prefix the new message because its closing tag moves. Later explicit values/removals supersede earlier ones; omitted fields remain unchanged. Publish real projected changes, eligible evidence/guidance and the memory-view exception below. Ignore history recent→old rollover, turn/scene summaries and short-description refinements of information already present in the base context, summaries/scene coverage of existing evidence, order-only memory changes, render-time ages/timestamps, progress/debug rows and image completion. Representation-only compression never appends a journal entry or refreshes the frozen core; its new representation is captured at the next admitted turn. This does not suppress a real changed source fact or a new ready entity’s final native representation. Distinct eligible occurrences and transitions such as `4 → 3 → 4` or leave/rejoin survive; no final-net-state collapse or content-only deduplication.
3. **One global information/concision ceiling.** Every variant—including receipts, evidence, readiness, guidance, memory selection and scope changes—conveys no more than the equivalent *current ordinary base projection* exposes in the actual scope, at least as concisely as its native representation of those facts. Compare against affected fields already conveyed by the frozen base **and prior entries**, suppress unchanged siblings/rows/contents, and retain only minimal identity/framing. Do not use an entire entity/base's size as budget for a small change or pad with rationale, mechanical explanation, provenance/revisions/debug text. Newly eligible facts may appear; raw persisted/generated data is not automatically eligible. Numeric HP/stats/need balances, full techniques/families/status recipes, pending offers, directed faction relations and scheduler catalogues stay outside global context. Preserve compact/full item mode, privacy, history/guidance selection and all existing omissions. Fuller authoritative mechanics/receipts, remote target profiles, schemas, catalogues and pending facts remain fresh native task suffix inputs. Reject unsupported payloads; do not truncate, summarize with an LLM or silently expand scope to meet the ceiling.
4. **Native commits and readiness.** Notify through the single synchronous `Globals.appendContextUpdate` API after outermost native atomic commit and declared finalization/readiness. Native services retain validation/mutation/rollback/receipt authority. Stage/discard setter notifications within existing rollback-capable transactions; do not create a shadow world or new transaction. Immediate name/schema/domain/slop/repetition/interruption repairs precede first publication of that artifact. New entities wait their complete requested native initialization lifecycle (matrix below). Pre-publication staging can absorb unpublished initialization values, never prior journal bytes. Independent ready mechanics/existing-source changes remain immediate; later helper/prose failure cannot erase them. A real compensation appends with its own identity.
5. **Native-format first publication without repetition.** A ready entity with **no prior coverage** receives its full actual scoped native representation. A partially covered baseline/journal entity, readiness completion or richer scope receives **only new/changed native components plus minimal identity**, never another full unchanged block. Extract native DTO/Nunjucks/`ItemContextProjection` components; test parity of the *represented components*, not a repeated whole entity. Scope/coverage follows actual rendered facts, not promise ancestry. Existing known actors joining/leaving—even a known remote actor—get only `Bob joined the party.` / `Bob left the party.` with internal exact IDs; this overrides NPC/party grouping and implies no physical move or automatic profile copy. A newly generated joining NPC gets one ready snapshot in its final scope plus the real short membership transition, released together without duplication.
6. **Preserve native consumer contracts.** Move consumer-specific action/prose, favor-activation receipts, mechanics, task-location/profile details, lookups, schemas and lore matches after the shared boundary only where instruction roles/semantics remain intact. Retain `TechniquePromptContext`, destination/holder allocations, while-away prearrival snapshots and event section schemas. A differing `locationOverride` already keeps the player's shared scene. Main-quest/tonal self-exclusions, real SYSTEM-policy variants and standalone bounded/non-base/image/generic/no-context programs remain explicit eligibility exceptions when incompatible; retain tool policies, native roles and automatic pin exclusions. No implicit full-base injection or universal self-inclusion. Different policies may limit cache compatibility; exceptions cannot rebuild/invalidate the logical frozen base. Register mod projection extensions explicitly; unknown data fails validation.
7. **Transport/cache correctness.** Materialize the latest complete revision after native queue/request/lifecycle waits and effective target/tool normalization; preserve genuine standard tool exchanges, TinyBrain checkpoints, accepted answers, receipts and operation identities in order. No replay, rewritten accepted transcript or mutable streaming messages. One eligible native `{message: I, chars: N}` pin ends before the closing tag in the final normalized payload; no visible XML pin or hard-coded token count. Updates still need prefill and can require reevaluating the unchanged task/retained transcript suffix after the insertion point. Whole system/tools/template/model/endpoint compatibility matters. One moving pin guarantees neither a separately retained original-base checkpoint, zero misses nor faster total latency.
8. **Lifecycle, errors and bounded cost.** Keep the frozen epoch installed after HTTP completion until actual next-turn admission/runtime replacement. Valid late commits route to the currently installed same-runtime epoch; a genuinely absent epoch uses the API's explicit no-epoch result. Load/new game/restore/reset rotates runtime ownership and rejects stale callbacks before state mutation/publication. Native continuation of the same failed/cancelled turn reuses its base/journal/transcript; a new user request starts a new base even if its text matches. Never simulate rollback of accepted mechanics. Save authoritative entities/history/receipts normally; omit the derived transient base/journal/readiness state. Fail via existing persistent stack-bearing UI with original causes/committed receipts. No silent truncation, numeric clamping, mid-turn refresh, fabricated success, hidden model restart/re-enable or fallback. Validate/project O(affected information), serialize entries once, avoid per-word work, all-world scans and retained historical full-prefix copies; only live request references keep needed revisions. No polling or guessed quiet periods. Keep internal revisions/counters/timestamps out of model text.

## Public API and validation

The following JavaScript/JSDoc API is expressed as TypeScript. Private handles, receipts and affected-field bookkeeping should remain small native implementation details, not a general event/cache framework.

```ts
Globals.appendContextUpdate(input: {
  runtimeGeneration: RuntimeGenerationToken;
  operationId: string;
  operationVersion: string;
  changes: readonly ContextUpdate[];
}): Readonly<{
  disposition: 'appended' | 'unchanged' | 'duplicate' | 'included-in-next-base';
  revision: number | null;
}>;

type ContextUpdate =
  | {
      type: 'entity-ready';
      entityKind: 'npc' | 'location' | 'region' | 'thing' | 'ability'
        | 'technique' | 'status' | 'quest' | 'faction';
      id: string;
      scope: NativeBaseProjectionScope;
      completion: NativeGenerationCompletionHandle;
    }
  | {
      type: 'party-membership';
      actorId: string;
      playerId: string;
      membership: 'joined' | 'left';
    }
  | {
      type: 'entity';
      projection: 'actor' | 'location' | 'region' | 'item' | 'quest'
        | 'mystery' | 'tracker' | 'faction' | 'rights' | 'world'
        | 'continuity';
      id: string;
      set: readonly { path: string; value: ContextValue }[];
      remove?: readonly string[];
    }
  | {
      type: 'remove';
      projection: 'actor' | 'location' | 'region' | 'item' | 'quest'
        | 'mystery' | 'tracker' | 'faction' | 'rights' | 'continuity';
      id: string;
    }
  | {
      type: 'evidence';
      evidenceId: string;
      evidenceKind: 'published-passage' | 'hidden-story-note'
        | 'native-receipt' | 'offscreen-report';
      text: string;
      sourceIds: readonly string[];
    }
  | {
      type: 'guidance';
      guidanceKind: 'plot-summary' | 'plot-expander' | 'tonal-evaluation'
        | 'faction-plan' | 'main-quest';
      sourceId: string;
      text: string;
    };

type ContextValue = string | number | boolean
  | readonly ContextValue[]
  | { readonly [field: string]: ContextValue };
```

`RuntimeGenerationToken` is an opaque server-owned current-world token, not a client authorization, timestamp, save ID or UUID. `operationId`/`operationVersion` are stable native commit/sub-operation identities; incremental commits have distinct sub-operation/version provenance. Repeated callback retries reuse them. Where absent, add one stable accepted-result revision/checksum at the native owner, never a render-time counter/timestamp. Use shared `IdGenerator` for genuinely necessary new game IDs; preserve saved IDs/references. Illustrative adapter fields below do not assert every existing receipt has those exact properties.

`NativeGenerationCompletionHandle` proves successful completion of the requested native readiness scope/current runtime; it is not client XML, a timer or proof all world jobs finished. `NativeBaseProjectionScope` selects the actual canonical local/party/remote/scene/region/holder/native compact projection via internal IDs/component identity, not arbitrary data or broader visibility. Validate kind/scope pairs, readiness and current-world ownership; pending/foreign handles throw. Await before calling this synchronous API. Resolve final canonical data and build an isolated target DTO internally; no public caller-supplied snapshot/XML. Freeze serialized literal output; later entity mutations cannot change earlier bytes.

`ContextValue` is host data constrained by explicit existing projection field/path schemas, not permission for arbitrary dumps. Reject unknown paths/objects, unsafe/prototype keys, nonfinite numbers and wrong types. No caller-authored XML or LLM-written update summaries; already accepted base-eligible canonical text/evidence is allowed with internal provenance. `null` is invalid, not deletion/omission. Missing fields leave values unchanged; `remove` explicitly clears a field or removes a projected scope, not necessarily a saved entity. Meaningful empty collections remain empty collections. Optional scalar absent/self-closing/empty/whitespace means omission; preserve explicit `0`/`false`, validate populated values and branch-required fields. Do not clamp values; native item commits determine whether an explicit zero quantity survives.

Process every call in this order, including when no epoch is installed:

1. Validate the entire envelope, current runtime, native provenance, typed payload, readiness/scope and field rules. Missing identity/stale runtime/malformed data always throw; no-epoch/no-op cases cannot bypass validation. Prepare at native candidate validation before irreversible mutation where possible. Unexpected post-commit publication failure stops dependent prompting and reports the original error plus committed receipt; never replay the mutation.
2. Check `(runtimeGeneration, operationId, operationVersion)` against the stable validated canonical-input receipt, **before comparing with current coverage**. Same identity/payload returns `duplicate`; changed payload throws a collision naming operation/version and offending path. Handle replay uses its stable captured result identity, not a fresh mutable rerender. Retain receipts for appended, unchanged and no-epoch results while native callbacks/receipts need them; clean up with native lifecycle, not polling.
3. Derive only eligible affected native components, remove already conveyed unchanged information within/across this batch, and preserve distinct real occurrences. With no installed epoch, use validated native before/after/affected projection—not an invented frozen baseline or whole-world diff—to determine whether any eligible change exists. If none remains, store the receipt and return `{ disposition: 'unchanged', revision: null }` **before** considering no-epoch handling. No bytes, revision or pin advance. This is a valid new operation with no projected change; a subsequent same-identity replay is `duplicate`, not another `unchanged`.
4. If eligible change remains but no epoch is genuinely installed, store the receipt and return `{ disposition: 'included-in-next-base', revision: null }`; canonical state/history supplies the next base, without a pending replay ledger. HTTP ending alone is not this branch. Otherwise validate/render the complete batch, atomically publish once and return `appended` with the new internal revision. Nonpublishing results (`unchanged`, `duplicate`, `included-in-next-base`) return `revision: null`; no partial batch becomes visible.

Error guidance names the field/path, explains the rule and valid fixes/conditional alternatives, preserves causes and never suggests inventing facts/bypassing validation; ordinary required-field errors stay concise. Example: `contextUpdate.changes[0].set[1].path: "health" is not an ordinary actor projection field; keep numeric health in authoritative task mechanics context or separately approve a global projection expansion.`

Normalized examples (native owner adapters supply actual stable provenance):

```js
Globals.appendContextUpdate({ runtimeGeneration,
  operationId: readyNpc.operationId, operationVersion: readyNpc.operationVersion,
  changes: [{ type: 'entity-ready', entityKind: 'npc', id: readyNpc.id,
    scope: readyNpc.nativeBaseScope, completion: readyNpc.completion }] });

Globals.appendContextUpdate({ runtimeGeneration,
  operationId: partyCommit.operationId, operationVersion: partyCommit.operationVersion,
  changes: [{ type: 'party-membership', actorId: partyCommit.actorId,
    playerId: partyCommit.playerId, membership: 'joined' }] });

// Only changed fields: omitted siblings stay unchanged; removal is explicit.
{ type: 'entity', projection: 'item', id: keeper.id,
  set: [{ path: 'quantity', value: keeper.count },
        { path: 'holderId', value: holder.id }], remove: ['description'] }
{ type: 'remove', projection: 'item', id: mergedSource.id }
{ type: 'entity', projection: 'actor', id: actor.id,
  set: [{ path: 'isDead', value: false }] }
```

## Native integration, domain hooks and readiness

Reuse [Globals](../../classes/Globals.md), `server.js` preparation/render hooks, `BaseContextTaskPrompt`, [LLMClient](../../classes/LLMClient.md) and [TinyBrainPromptRunner](../../classes/TinyBrainPromptRunner.md); [server flow](../../server_llm_notes.md) and the appendices identify owners. A small transient `TurnPromptContext` plus the Globals API suffices; existing `allNpcs`/`worldOutline` turn snapshots are a native precedent, not ownership of the remaining base. Inspect current owning methods before editing; hook canonical commits rather than prompt names/response acceptance, and avoid duplicate parent/child notifications. Include prompt-free UI/commands, move/teleport, status expiry, corpse cleanup, transfers, time/weather and runtime reload effects; do not mask missing hooks with per-prompt scans.

The single matrix specifies both domain publication and required finalization; all rows obey the acceptance ceiling and API no-repeat rules.

| Native owner / audit anchors | Publication boundary and content |
| --- | --- |
| `Events.applyEventOutcomes`, `Events.js:10025/10143` | Both event **and need** output validate, then actual ordered outermost handler commits; not accepted category proposals. Preserve mixed-program ordering, recursive followups/suppression and shared standard/TinyBrain application. |
| `api.js:30068–30188`, `TechniqueService`, chat tools | Actual accepted checks/attacks/techniques/hidden contests/tool commits. Existing native receipts stay authoritative, including ignored attempts; only base-eligible receipt content enters journal. Exact health/cost/defense math remains task mechanics. |
| `Player.setLocation`, `Globals.advanceTime`, API `19407–20265`, `31499`; arrivals/vehicles/scheduled tools | Actual source/destination/companions, absolute canonical time/conditions and newly relevant scene components; relative ages remain frozen rather than churning on render. No movement/time replay from prose; preserve while-away prearrival snapshots. Party-only changes use the short-line exception. |
| Item placement/families/containers/alteration, `server.js:17023/17634/18488`, `Thing` | Successful native holder/quantity/merge transaction plus requested new-item materialization/name/schema/domain finalizers. Bind final keeper IDs/holders; discard rejected names/merge sources. New child representation waits owner readiness if covered by it; existing source-holder loss remains immediate. Detached family definitions/rosters, pending seeds and uninstantiated tiers do not become global catalogues. |
| New NPC, `server.js:21037/31012` | Per-NPC readiness includes **all requested** profile/name/identity repairs, priorities/skills, abilities, inventory/family materialization, equip-best, attachments, starting techniques and base-relevant finalizers in standard/TinyBrain paths. Join requested async initialization even if formerly fire-and-forget. Shared detached starting-technique batches must actually commit before any affected actor is ready. Unrelated NPCs need not wait. |
| New location/region, `server.js:34597/37649` | Complete requested name/reference/schema repairs, Things/NPC population, region NPCs, member locations/stubs, entrance/arrival selection and required descendant initialization. Parent and uncovered ready child projections release as one cohort/batch. Standalone NPCs have no invented parent barrier. Expand only requested stubs/containers; onward exits/deferred seeds stay native stubs/deferred. Art/raster/thumbnails/unrelated future jobs do not delay readiness. Required-child errors prevent success; declared optional skips are legitimate completed branches. |
| Other generated ability/technique/status/quest/faction data | Complete requested native installation/batch checks/initializers and immediate repairs, while preserving pending-offer/catalogue omissions. Readiness delays notification, not incremental native registration or receipts; it creates no world rollback transaction. |
| Native party membership | Real join/leave commit; an unpublished new member waits creation release. Exact internal actor/player IDs distinguish same-name actors; output only the canonical short line. Already-known remote join has no automatic full-profile entry. New member snapshot uses final name/scope once; do not publish duplicate NPC then party profiles. |
| Quest/reward, `Events.js:6031`, API `31370`, `MainQuestService` | Actual acceptance/installation/objective/reward/stage commit; checker acceptance alone does not apply rewards. Preserve checker → maintenance → reward application order. Project accepted quest/current main-quest guidance, applied effects and eligible evidence; pending offers stay task-only. |
| `CharacterOwnershipService`, favor registries/guards | Successful ownership/entitlement/cooldown/effect transaction. Preserve native duplicate-grant guard; activation-specific context stays task-local. |
| Mystery/tracker/faction setters and atomic maintenance | Active projected values/resolutions/compact faction facts and plans labelled **intentions**, not accomplished events. No complete hidden catalogue or faction matrix. |
| Stored prose/notes/reports/receipts, `pushChatEntry` | Eligible final stored text after slop/repetition/interruption rewrite/response validation; raw drafts/repairs are not separate entries, even if earlier streamed/stored. Exclude diagnostics, pending offer cards and duplicate current input already task-local. Later independent edits append corrections. Offscreen claimed movement is not actual movement without native commit. |
| Memory/goals/disposition/short-description/plot guidance | Actual scoped canonical changes; automatic turn summaries and short-description compression of existing facts wait for next-turn base capture and are not journal changes. Accepted changed `selectedImportantMemories` is a labelled context-view exception, not `addImportantMemory`/new world event. Retain chooser actor/signature/turn-key guards; stale results reject. Schedule once at native opportunity after baseline readiness, not every materialization. Send newly selected contents plus necessary removals, not retained memories/order-only changes. Other representation churn waits next base. |
| Async level/equip, `Player.js:5417/8236`, `server.js:21904/21944/25616`; mods | Existing/published entities: each finalized application, not launch. New creation-owned initialization waits readiness; later independent progression/equipment stays immediate. Registered mod mutators/completion contributors use the same API with explicit schemas. |

For unpublished entities hold only their initialization representations; absorb covered final values before first publication. Do not blanket-drop child changes by ID/ancestry or hold independent attacks/costs/time/moves/existing holders. Repair/initializer prompts receive provisional parent/candidate data and fresh mechanics through native task inputs/retained transcripts; dependent consumers await readiness without incompatible queue leases. No timers, broad background barrier or parent/child deadlock.

Build ready snapshots from fresh **target-scoped** native DTOs, including newly resolved `techniqueSummaries` for new actor/technique IDs absent from the frozen map. Extract reusable native Nunjucks macros/includes and item dispatch instead of mirrored schemas or full-base rebuilding. Preserve component fields/layout/order/labels, scalar escaping, local/party/remote/hidden/holder boundaries and compact/full item mode; trust validated native markup once, avoiding double-escaped `<npc>`/scene blocks. Ordinary deltas/evidence are concise Markdown inside XML; native structured XML/compact item Markdown is allowed where needed. No JSON inside structured XML and no raw entity dump.

Track actual represented component coverage for affected entities only. A full initial local/party NPC projection may cover its inventory/status/technique components; a region description/location-label list does not cover child NPC profiles or Things. Remote index coverage contains only native labels, never a richer private profile. At ready cohort release append uncovered/new/changed components once, in one batch/revision. With prior partial coverage or later richer scope, compare and render only missing/changed components; fixture parity is against those same native components, allowing minimal identity framing. Remote region/location creation is labelled **entity description/creation**, not a player-current-region/location change even if extracted components originated under those native tags; actual movement publishes separately.

Known projection gaps remain separate follow-ups: missing ordinary player `id` for technique rendering, unset `plotAnalysisHasContent`, omitted exit `travelTimeMinutes`, partial quest/faction records and pending container visibility. Preserve/test current behavior; do not fix these while extracting formatters.

## Lifecycle and request ordering

1. **Install runtime / admit turn.** New game/load/restore/reset rotates the opaque world generation, invalidating old base/journal/materializers/handles/pin-prime compatibility while preserving saved IDs/history/receipts. Native stale-world guards act before late callbacks mutate. At turn admission create the coherent base before the first eligible gate/helper; rejected gates needing earlier generation require ownership too. Suppress/defer chooser scheduling until capture is ready. Routine refresh/invalidate APIs cannot recapture mid-turn.
2. **Finalize / publish.** Stage under native transactions/readiness as specified above; bind final survivor/name/scope/version, then validate/append a complete batch synchronously. Queued consumers see the old or new complete revision, never partial output. A no-change finalizer releases its artifact only if publication has new eligible components; otherwise `unchanged`. Independent ready commits do not wait for unrelated finalizers.
3. **Dispatch / continue.** After queue and lifecycle gates/effective policy, the central base-function path reacquires latest journal and creates an immutable outbound copy. Preserve historical task evidence cutoffs/source/prearrival snapshots. An older analysis job can use current shared state only with explicit earlier evidence cutoff; exact historical-world jobs stay standalone/non-pinning. Older queued requests cannot repin an old frozen turn: convert eligible jobs to current-envelope plus historical task inputs, or schedule explicit historical standalone work after active ownership releases. Runtime-incompatible jobs fail. Transport retries may adopt a newer immutable revision without changing accepted transcript/operations; never advertise a new pin over stale bytes. TinyBrain section schemas/preludes/lookups stay task-local, completed checkpoint definitions/answers and standard tool receipts retain chronology; no contradictory update copies elsewhere.
4. **HTTP finish / late work.** Keep the installed epoch after response completion. Valid delayed level/equip/memory/offscreen/main-quest/creation work publishes there, or into the newer installed same-runtime epoch at actual completion. Recheck current-world ownership and affected coverage: if a new baseline already contains the final projection, no duplicate birth; if it captured partial initialization, readiness appends only final new/changed components. No replay ledger atop state already captured. Genuine absence of epoch follows the validated API branch, not automatic closure at HTTP finish.
5. **Failure / cancellation / persistence.** Native cleanup discards uncommitted candidates/pending notifications; failed required children cannot yield a fabricated ready/partial success. If commits survive, retain receipts/original errors, stop dependent prompting and settle via native recovery; independent mechanics remain visible. Explicit same-admission continuation reuses context; new request recaptures. Actual autosave restore/runtime replacement rotates generation rather than pretending journal rollback. Release settled pending references/idempotency bookkeeping through native lifecycle. Save entities/history/receipts normally; derived prompt state is transient to avoid stale replay/private task leakage. Incomplete restored native initialization still needs explicit recovery.

## Native pin and protected no-base/image excursions

`Strata.resolve_prefix` in [native server.py](/home/bart/tmp/codex/strata-ram-standby-pr2/src/serve/server.py:4871) accepts exactly one of `{messages: K}`, `{message: I, chars: N}`, `{tokens: N}`; it renders actual tools/template and resolves token LCP including cross-boundary merges. There is one pin. Malformed specs fail; images/unmarkable prefixes can be logged/ignored, which is not proven reuse.

Extend existing `LLMClient.applyBaseContextToolPolicy`, `applySharedPrefixCachePolicy` and `buildSharedPrefixPrimeRequest` (`:2010–2178`, `:4006–4136`, request path `:8298`). Today these split `[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]`, pin by message count near the stable boundary and can prime near the task. The new common shared tail is:

```xml
<contextUpdate>
<!-- Serialized immutable entries; insertion/pin point is before the close. -->
</contextUpdate>
[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]
<!-- Fresh task facts/instructions/transcript follow. -->
```

Comments are illustrative, not required model text. Fix opening/newline framing before first append. Frozen instructions explain later-value/removal authority, omissions and distinct evidence/intentions/context views. Escape native scalar text strictly; retain trusted native markup once. Identify the generated envelope structurally, not the first user-text closing tag. Compute index/code-point `chars` on **final normalized outbound messages** after splits, system additions, tool/functions, prefill/cachebuster/overrides and effective target resolution; use Python-compatible code points (`Array.from(...).length`), not UTF-16/bytes. Validate exactly one envelope for the expected runtime/turn/revision. Stable bytes can still alter a final BPE token: use fixed newlines and native LCP, verify unchanged token prefix rather than assuming characters imply tokens. No stale token count, guessed padding or visible pin tag.

Keep strict endpoint authorization/manual `strata_prefix` conflict errors. Non-Strata targets receive no Strata fields; images retain native no-pin behavior; generic/no-context/standalone bounded exceptions retain contracts. Effective model/system/tool/template changes define compatibility boundaries. Serialize same-cache-session requests using existing reservations/gates, including retained full TinyBrain/tool leases and nested child work; background lanes wait for the owner. Extend native admission only where needed, not a new scheduler. Disable/adapt base-only one-token priming for moving-pin continuations; no eager main-prose/summary prime can rewind an active transcript. Retain primes only where demonstrably required at safe owner boundaries. Fingerprints include finalized messages/tools/template/model/endpoint/revision; verify native telemetry rather than requested-pin assumptions.

For disk protection reuse [StrataImageContextCache](../../classes/StrataImageContextCache.md) and [ImageGenerationModelLifecycle](../../classes/ImageGenerationModelLifecycle.md), extracting a coherent native primitive rather than duplicate cache code. Current cache is image-specific (strict allocated filename/existing-file guard, managed identity/model/receipt/file checks); image ownership orders **SAVE → elastic shrink → whole batch → ComfyUI cleanup → reserve recovery → RESTORE** under one gate. This does not already implement no-base protection or reentrant nested admission.

- Capture effective protected target/headers and configured `ai.strata_context_cache_directory` once; profiles currently select `/c/tmp`, default `/tmp`, explicit null disables. Never hard-code the profile path. Native `slot_save_path` must match and both processes see the same real directory. Preserve absolute/nonsymlink/trusted-directory ownership/access/sticky-bit and private game-owned regular-file checks; no implicit mkdir/chmod/config/service repair. Current disk image support is **managed elastic Strata only**. Unmanaged/RAM-standby, router unload/termination/disabled modes preserve actual contracts; RAM-standby attach/restore is distinct. Native `server.py:4003–4013` rejects disabled session API and parallel/batch mode. Unsupported protection is explicit, not a silent fallback or hidden model re-enable.
- Use **one stable installation-owned disposable filename for the managed slot**, across cycles and normal restarts. Runtime/model ownership stays internal. This supersedes existing-file refusal and historical retention/revision/manifest advice in [the broader proposal](../../strata_disk_context_cache.md) for this scope. Reviewed native `conversation_file.cpp:462–489` atomically renames a same-directory exclusive temp over the final name (Windows replacement too); reverify installed version, reuse native overwrite and amend frontend regex/guard—no pre-unlink, archives, growing names or backup store. Never overwrite an actively protected outer file or touch unrelated/foreign/unsafe paths; no directory scan/startup replay. Failed recovery leaves at most that one disposable file; next independent SAVE may overwrite it. Successful restore may delete that acknowledged artifact and reuse its name later.
- Invalidate old in-memory receipt **before new SAVE**; bind acknowledgement to exact target/session, file device/inode/size/mtime and positive integer token/byte counts/nonnegative timings. Before RESTORE verify unchanged file/managed owner-instance-host/API-start/loaded exact model; restored counts must match. Failed new SAVE never authorizes stale bytes. Only typed `HTTP 400`, `error.kind: invalid`, exact `error.message: no complete session to save`, without `published: true`, means no snapshot: log it, make no preservation claim; other refusals fail. Disposable cache loss is accepted, game-state loss is not.
- Classify by actual effective target/session and final system/tool/envelope metadata, not labels. Compatible base calls incur no SAVE/RESTORE; an independent backend unable to displace the protected session needs none. A different URL/model switch that unloads/replaces the protected instance is not automatically safe. Save the actual compatible canonical session **before displacement**, never whatever side session happens to be held after switching. Track dispatch/completion provenance; cold/no-held is honest no-cache, lost/unknown canonical provenance is explicit failure. Gate ownership/counts alone do not prove prefix/checkpoint fidelity; external independent clients must be quiescent.
- One outer boundary spans the complete no-base standard/TinyBrain/retained conversation, nested descendants and semantic/transport retries. Hold the native exclusive lifecycle gate from capture/SAVE through side work and recovery, blocking unrelated queued requests. No restore between continued checkpoints/retries, synthesized conversation or accepted-tool replay. Existing exclusive helper is **not reentrant** (`LLMClient.js:3116`; transport takes shared/exclusive lifecycle access near `:8182`): merely wrapping transport deadlocks. Prove an explicit already-owned reservation/admission join; never acquire exclusive while retaining conflicting shared/in-flight access, wait behind own permits or reacquire inside restore. Compatible nested prompts/images join the outer boundary and never resave side state/overwrite its file/restore early. A nested base call can read latest journal without replacing the outer receipt; incompatible nesting is explicit, not a disk snapshot stack.
- Finish a dispatched bounded SAVE acknowledgement despite cancellation, then attempt acknowledged-snapshot recovery on success/error/cancel with bounded requests independent of aborted signal and the already-held gate. For images preserve all cleanup/reserve/session recovery attempts in native order, even after earlier failure. Preserve original plus independent save/request/render/cleanup/recovery errors via causes/`AggregateError` and stack-bearing UI. Do not restart/re-enable a manually off/changed instance; report recovery failure. Restore **backend session only**: accepted game tools/mutations/readiness/membership/history/journal remain current. Next base request composes latest journal and prefills suffix beyond the restored older session; no guaranteed checkpoint retention/100% hit.

## Ordered implementation and verification

1. **Prove native feasibility early, before broad domain hooks.** Reconfirm effective consumers/owners and known projection gaps. In a focused fixture/prototype, establish actual canonical held-session provenance and native saved prefix/checkpoint/pin fidelity; exercise **canonical request → SAVE → owned nested no-base conversation/retries → cancellation-safe RESTORE → canonical request with latest journal**. Include request concurrency one, nested image lifecycle, existing exclusive/shared lock ordering and unsupported target/mode branches. Reuse native interfaces; if they cannot preserve the required session or safely admit nested work, record the concrete limitation before claiming support or adding replacements. Offline fixtures/source validation come first; no real model probe without approval.
2. Implement the small transient owner/API/strict projection schemas, atomic append/idempotency and disposition ordering; establish runtime/admission/late-job ownership and central cache-hit/dispatch composition. Validate with focused native-like fixtures. Keep private completion/receipt/coverage mechanics flexible and proportional.
3. Extract native component DTO/formatters, wire the matrix's canonical commits/readiness/finalizers and prompt-free/mod paths, then standard/TinyBrain section refresh and final normalized pin/prime policy. No new prompts are required; modified prompt text must retain XML structured-response rules (nested elements, no JSON-in-XML), default output limit (no `<maxTokens/>`) and `LLMClient.logPrompt()` logging. Keep exact dispatched revision in existing diagnostic metadata, not model text.
4. Run focused checks, full affected suites and repository full suite once before eventual activation; repeat only for new edits/failures/unresolved risks. Update `docs/classes/Globals.md`, `TurnPromptContext.md`, relevant LLMClient/TinyBrain/history/server/StrataImageContextCache/ImageGenerationModelLifecycle docs and `docs/README.md`. Deliver optional diagnostics off; no new production diagnostic loops.

Focused acceptance coverage:

- **API/bytes:** empty→first→successive append prefixes; no prior-byte edits; no-op new operations return `unchanged/null` and retain receipts; identical replay is `duplicate/null`, collision has path/cause; valid/invalid no-epoch calls follow ordering; genuine equal-looking occurrences/reverts survive. Atomic batches deduplicate only already-conveyed components. Exercise optional empties/zero/false/null/collections, branch requirements, unsafe fields, astral Unicode, literal closing-tag/marker text and nested XML structures.
- **Projection/readiness:** compare every variant to equivalent current native scope/concision, including receipt exclusions; changed scalar/row/memory selection omits unchanged siblings. Full first ready snapshot only with zero coverage; partial baseline/journal completion and richer scopes match **only new/changed native components**. Include new IDs/technique summaries, trusted markup/scalar escaping, compact/full item modes, scoped parent-child coverage, region labels not masking NPC/items, two unrelated NPCs versus shared atomic technique batch, parent population/entrance cohorts, intentional stubs/deferred seeds and nonblocking art. Known/remote party join/leave uses only the exact line/IDs; new joining NPC has one final-scope snapshot. Test no-op/leave-rejoin/same names/real movement independently.
- **Lifecycle/finalizers:** initial helper/gates/favor/need/vehicle/destination, staged Events versus live player mechanics, checker→maintenance→reward order, sequential NPCs, late level/equip/memory/offscreen/main-quest/creation after HTTP/new turn, already-final versus partial newer baseline, stale runtime, source-holder independence, detached rollback and surviving native state. Multiple rewrites/name repairs yield final eligible artifact once; no-change finalizers can be `unchanged`. No provisional revision, failed-child fake-ready or lost independent mechanics; pending references settle.
- **Composition/transcript/transport:** base function→append→cache-hit function with no invalidation; unchanged core build count/latest complete journal/exactly one envelope. Queued later append versus immutable returned/streaming request; real standard retries/tools/TinyBrain chronology and no old-prefix repin. Final system/tools/prefill/cachebuster/provider normalization, endpoint/manual-pin conflicts, images/generic/standalone exceptions; code-point offsets/native token LCP and merge effects per append; no fake pin/stale tokens/eager rewind prime. Over-budget growth/native errors reach existing UI without rebuild/truncation.
- **Excursions/recovery:** early feasibility sequence above; entire workflow boundary, compatible nesting/no unrelated intrusion/no self-deadlock/no active outer overwrite; configured/native directory mismatch, same owned filename across failures/restarts, unsafe/unrelated files, receipt invalidation/count/integrity checks, typed no-held versus all other refusals, disabled/parallel/mode/model-off/instance-change cases. Restore after errors/cancel without rerunning tools or rewinding journal; preserve all independent image/cleanup/reserve/restore errors and exact artifact cleanup.

For **separately authorized performance measurements**, record SAVE and RESTORE wall time, bytes/read-write I/O, journal/task/transcript suffix prefill, and **total workflow latency**, not cache-hit ratio alone. Compare matched protected excursions with appropriate cold/no-excursion controls (same model/prefix/tasks; do not equate a different workload with a speedup); report protection overhead and cache-resume shortfalls. Real native tokenizer/count inspection is read-only, not generation/cache-speed evidence. Generation probes require separate approval and must not insert primes between live continuation stages. Measured regressions do not authorize disabling requested protection or an automatic fallback. Keep fixture/source proof, live correctness and performance claims separate.

No tests/probes are executed to write this plan. Future test execution uses one outer 16 GB/no-swap systemd scope:

```bash
systemd-run --wait --collect --pipe \
  -p MemoryMax=16G -p MemorySwapMax=0 \
  -p "WorkingDirectory=$PWD" \
  node --test <focused-test-files>
```

Browser-visible integration/errors use:

```bash
systemd-run --user --scope \
  -p MemoryMax=16G -p MemorySwapMax=0 \
  npm run test:e2e:headless
```

Use the documented existing-X-session headed runner when needed. Store artifacts/CLI override YAML in `./tmp`, Playwright scripts in `./playwright_scripts`; do not manually delete logs. Standalone syntax/type checks need no test scope unless they execute tests. Long turns can exhaust model context; compaction is only at next real turn, so surface the native error and require an explicit decision rather than silent truncation/rebuild. Activation, model probes, profile changes, restarts, migrations and save loading are separate authorized operations; no automatic restart/load step is in this plan. Obtain required restart permission and report only actual authorized measurements/activation.

## Historical audit appendices

The complete source reports follow. Markdown link destinations are the only mechanical rebasing changes; wording and historical recommendations are preserved. Main-plan decisions and Appendix B corrections govern implementation when these reports disagree.


---

## Appendix A — Complete historical turn-flow audit

# Turn prompt flow and compact updates audit — 2026-11-16

This is a static audit of the current workspace source, including standard and TinyBrain branches, conditional generation, native tool descendants, asynchronous callbacks, and background/response-time work. It is not a trace of one completed turn and does not prove that every branch has executed in the live process. No game code, configuration, save, or running service was changed for this audit.

**Projection follow-up:** the [per-prompt base-context audit](../../base_context_prompt_projection_audit_2026-11-16.md) distinguishes these possible world changes from fields actually rendered in ordinary shared context. It supersedes broad implications that persisted mechanics, pending offers, faction relationships, scheduler queues or complete generation output automatically appear there. It also corrects the remote-location prefix claim below and records source-level projection gaps without changing game behavior.

## Editable FigCraft graph

- Zanarkand: `C:\Users\Bart\Documents\AI RPG Audits\turn-prompt-flow-2026-11-16.figcraft`.
- Repository copy: [native FigCraft board](../../diagrams/turn-prompt-flow-2026-11-16.figcraft).
- Reproducible native command script: [commands JSON](../../diagrams/turn-prompt-flow-2026-11-16.commands.json). This is FigCraft's automation format, not an LLM response schema or game prompt.
- The board has **9 pages, 156 flow nodes and 147 directed connectors**. Native file internals also contain text, label and shape children, so native layer counts are larger than flow-node counts.

| Page | Scope |
| --- | --- |
| 01 Turn overview | Admission, setup, prose, Events, quest checks, maintenance, reward application, arrival, NPCs, random events, finalization and response tail |
| 02 Inputs, prose and travel | Ordinary/creative/forced/comment/question/generic modes, standard/TinyBrain prose, authoritative mechanics, rejection, travel sections and recovery exits |
| 03a Event extraction and application | Event/need programs, staged validation, ordered handlers, recursive checking, maintenance, quest and mystery descendants |
| 03b World and NPC generation | Regions, route selection, locations, population, NPC assignments, inventories, copies, attachments and techniques |
| 03c Items, abilities and mechanics | Compact rosters, family reuse/authoring, scenery, alteration, containers, equipment, level-up, attachments and technique execution |
| 04 NPC turns and random events | Sequential NPC planning/mechanics/narration/Events and the subsequent random-event branch |
| 05 Background and response tail | Early/late detached prompts, summaries, memories, async progression/equipment, due events, hooks and corpse cleanup |
| 06 Prompt runtime and cache | Rendering, native queue/tool policy, standard versus TinyBrain retries, nested prompts, commit boundaries and remaining prefix hazards |
| 07 Proposed compact updates | A design inference from the audit; this buffer/cache is **not implemented** |

Colors distinguish prompts, commits, conditional paths, detached work and proposed design. Arrows show conditional invocation/order dependencies, not a claim that all nodes execute every turn. Family groups can contain multiple native completions and loops. Source references are visible on cards and retained in each card's native plugin data. Standalone prompts and adjacent UI operations are labeled separately; future arbitrary mod implementations are extension points rather than a finite enumerated graph.

## Main findings

A stable rendered base plus a compact updates section is feasible, but the context owner must cover more than the final player-action call. Before the main prose prompt, region secrets/random seeds, vehicle arrivals, explicit mechanics and destination generation may already start prompts. During prose, accepted player TinyBrain mechanics and standard native tools can commit damage, costs, movement or generation. Event-category proposals, in contrast, wait for event and need validation before their common application pipeline.

The actual normal-player order is **event/need processing → quest checker → ordinary/faction maintenance → application of returned objective completions/rewards**. This differs from treating the quest check itself as a complete reward commit. NPC and random-event Events may run maintenance again if its interval is due. Split movement passes defer maintenance until their outcomes are merged. Scheduled-event tools own their mutations; their prose does not undergo a second ordinary Events extraction.

Background work has several starting points. Plot summary/expander can capture facts before Events. Memory selection changes the context projection without changing canonical actor memories. Offscreen reports, generated goals/dispositions, mystery resolution, main-quest advancement, level-up callbacks and equipment callbacks can change real state. `summarizeChatEntry()` enqueues work; awaiting it does not mean its LLM completion finished. HTTP completion is not the end of owned background work.

Successful question/generic/comment/no-context/halt paths can still reach the common due-vehicle/scheduled-event tail. The current halt documentation overstates its suppression. The forced-event path returns before the ordinary later NPC/quest pipeline; its own native Events descendants still apply. Forced NPC queues skip selection, not the other scheduler gates. These are audit findings, not changes made here.

## Compact updates: what to carry

The proposed section should use concise Markdown facts keyed by exact entity IDs, with changed fields and their current authoritative values. Coalesce repeated writes relative to the baseline. A missing field does not mean deletion, and explicit zero/false remain meaningful. Do not send entire actors, item XML, saved objects or all-world snapshots merely to convey a few changed values.

| Domain | Useful changed facts | Later consumers |
| --- | --- | --- |
| Actor mechanics | Health, active needs/resources/capacities, status gain/expiry, death/incapacitation, level, abilities/techniques and actual gear/grants | Checks/attacks, NPC plans, Events, ability/equipment authoring |
| Presence/travel | Actual arrivals/departures, player/party/companions, source/destination IDs, relevant scene/exits, trip state/time and visited/absence facts | Destination Events, while-away, hostile arrival, next NPC, narration |
| Items/holders | New/removed/altered item identity, family/tier/absolute level, quantity, exact holder/container, charge/equipment and surviving merge keeper | Inventory/equipment, alterations, transfer/consume checks, rewards |
| Quest/rights | Pending offers, objective status, actually applied rewards, ownership/favor recipients/cooldowns, main-quest progression | Housekeeping, quest checking, rewards/followups, narration |
| Continuity | Newly committed mystery/tracker/faction facts, relevant offscreen actions, genuine new memories/goals/dispositions | Later story/quest/mystery and actor-specific tasks |
| New evidence | Published passages and accepted action/check/attack/technique/reward receipts, in causal order | All later prompts that must know what actually occurred |

**Preserve actions separately from net state.** Damage followed by healing can restore baseline health while still being relevant story evidence. A coalesced current-state map therefore needs a separate compact ordered occurrence/receipt projection. New player-facing prose is new evidence; unpublished planning or rejected drafts are not published story advancement. Some narrative consumers may need the actual new passage, so an absolute tiny byte budget would not guarantee adequate context.

**Exclude representation churn.** Moving unchanged history between recent/older sections, adding summary coverage, sorting selected memories, image completion, progress/debug rows and timestamps do not belong in a world-updates section by themselves. A genuinely new canonical short description, new goal, or corrected fact is different from a pure formatting change. Keep the chosen history representation frozen until a deliberate base refresh; carry genuinely new evidence after it.

**Snapshot per request.** Capture the updates relevant to a completion when it is dispatched. Do not let a queued or in-flight request share a mutable buffer that acquires later facts. Preserve retries' accepted transcript and receipts, hidden-information rules, task-location authority and queue ownership. Late valid world commits must not be discarded merely because an older turn buffer closed; use runtime/base-generation ownership to keep them out of the wrong save or snapshot.

## Remaining design boundaries

1. Decide the baseline capture point relative to early helper work, favor activation, time ticks and explicit mechanics. The first prompt can occur before `player_action` rendering.
2. Keep scope selection explicit: a changed remote NPC need not inflate every local mechanical prompt, while a newly generated target may need more targeted facts than a name-only line. Use existing canonical projections and native receipts.
3. Decide how standalone narrow prompts participate. Automatically prepending the entire frozen base to every bounded name, skill, faction, summary or image helper would change their contracts and token costs; the audit does not assume that is desirable.
4. Replace current TinyBrain continuation prefix refresh deliberately if adopting a frozen prefix plus updates. Existing section transitions refresh the prefix/schema in place, not by appending a general semantic buffer.
5. Stable base text does not eliminate misses caused by changed tool definitions, system text, model/endpoints or other conversations. Task-matched lore and one standard location expansion currently also affect prefix ordering; they need separate treatment when implementing the cache.

## Verification and tooling

The installed Zanarkand CLI is FigCraft 0.18.1. Its native command runner created the board; native `info` reported nine pages with no missing-font warnings or import notes. All pages were rendered with FigCraft itself and reviewed, with long connectors routed through gutters and factual retry/response-order corrections applied. Artifacts and CLI receipts are under `tmp/figcraft-audit`. No game test suite or model generations were run: this was source/diagram work, not a game implementation change.

FigCraft's [official agent documentation](https://craft.wiki/apps/figcraft/ai-agents/) describes headless CLI/MCP operation and attachment to an app started with a control port. Its [native CLI reference](https://github.com/storytold/figcraft/blob/main/docs/cli.md) documents command scripts, native saves and rendering. The existing app had no control listener, so construction used a separate headless CLI document rather than altering its open file. The completed board was then opened in a separate interactive Zanarkand window. The CLI's MCP server attached to that window, verified the native file path, clean saved state and all nine pages, and captured the overview window after zoom-to-fit. The temporary desktop-launch task was removed; the editor window remains open.

## Source audit A: route orchestration

# /api/chat orchestration audit (read-only, 2026-11-16)

Scope: actual `api.js` turn orchestration and API-local prompt helpers; no implementation, git, server restart, or tests. Read `~/AGENTS.md`, project `AGENTS.md`, `docs/developer_overview.md`, `docs/README.md`, `docs/api/chat.md`, and `docs/server_llm_notes.md` before source inspection. Source references below are repository-relative line numbers. Events internals, generation descendants and TinyBrain checkpoint internals are separate audit territory; a node here expands into those nested families rather than implying one native request.

## Governing interpretation

A turn is a directed graph with optional retry/tool-loop cycles and concurrent background branches, not a fixed list of prompts. `await summarizeChatEntry()` only enqueues work. `void runX()` starts work immediately until its first await; it does not establish that it runs after event processing. A `runInBackground` request flag likewise does not decide application-level ordering. Track the moment each helper builds its context and commits its result separately.

The ordinary main prompt currently rebuilds a base through `prepareBasePromptContext`, and almost every later helper rebuilds another base. Therefore a frozen context design needs a baseline plus authoritative semantic changes, scoped to each prompt's consumption point. Replacing every later base by the first rendered string without these changes would lose real mechanics/scene/history facts.

## Main graph: source-backed execution order

```text
POST /api/chat
  admission/identity/local-LLM/game-load/pending-quest gates
  turn token; normalize request; pending ability gate
  snapshot time/initial location; autosave
  normalize travel and validate origin/exit; optional favor activation + grant receipt
  Player.updatePreviousLocationsForAll
  classify # ? @ @@ @@@ \\ !! ! / ordinary
  seal ordinary action's quest decisions
  apply time/status need deltas
  +-- trigger region-secrets generation [unawaited]
  due vehicle arrivals [may expand/generate destination]
  ensure area random seeds: location [await]; region [unawaited]
  store user entry (except @@@); possible consecutive-travel row removal
  |
  +-- # comment -> common successful response tail
  |
  choose periodic post-prose branches; tick action statuses (except ?/@/\\)
  optional explicit pinned player technique: resolve + commit before prose
  |
  +-- !! forced event -> Events checks (+ native maintenance descendants)
  |                     store forced prose; enqueue summary; summaries -> response tail
  |
  build main prompt: ordinary / ! creative / ? question / @ generic / \\ no context
  standard completion+tools OR TinyBrain staged program
    loops can perform checks/attacks/techniques, user input, lookups, nested prompts
  reconcile committed technique receipts; update current location after teleport
  parse result; possible rejected result -> response tail
  optional repetition mitigation completion/tool loop
  if nonmoving turnResult crosses scheduled local event:
    advance to interruption; scheduled resolution(s); optional rewrite prompt
  optional slop editing prompt(s)
  advance remaining narrated time + status/need deltas
  store final prose; enqueue entry summary (unless halt flag)
  |
  +-- ?/@/\\ -> response tail
  +-- haltAfterPlayerAction -> response tail (corpse processing explicitly suppressed)
  |
  +-- plot-summary [unawaited, periodic]
  +-- plot-expander [unawaited, periodic]
  +-- improvement [unawaited, periodic opt-in]
  |
  normal prose -> Events checks (automatic housekeeping suppressed)
  OR movement prose -> resolve/expand destinations; origin Events;
       vehicle/player move + travel time; destination/transit/tracker Events;
       merge (housekeeping deferred)
  quest check [await; interval/cache gates inside Events]
  if event signaled objective completion, force/reconcile quest checker result
  automatic ordinary + faction maintenance [await native runner]
  apply returned quest objective completions/rewards/followup Events [await]
  enforce event-driven exit travel if still needed; expand/move/time; due work
  append event/status/quest/check history and offer cards
  arrival: while-away [await if eligible] -> direct updates -> arrival Events
           -> hostile-arrival generation [await] -> hidden world discovery [no prompt]
  |
  NPC scheduler gate: movement, ordinary/combat config, frequency
  -> next-NPC selection OR supplied forced queue
  -> sequential NPCs: status tick; plan; optional plan slop; technique intent/commit;
       optional attack precheck+commit; narrative+tools; prose slop; Events;
       append summaries
  random event chance -> narrative; slop; Events or movement sequence; summaries
  |
  +-- supplemental story notes [unawaited if periodic/new NPC or Thing]
  +-- offscreen NPC report [unawaited if time/counter due; max one daily/weekly]
  +-- mystery cleanup [unawaited if periodic]
  +-- pending line/scene summarization [unawaited]
  automatic hidden NPC checks; sightings; finalizeTurn on all actors
  +-- plot analysis [setImmediate, ordinary player_action only]
  +-- main quest check/advance [setImmediate, ordinary player_action only]
  +-- tonal evaluation [unawaited periodic]
  response tail

common response tail on HTTP 200:
  due vehicle arrivals -> due scheduled event resolution(s)
  location-change NPC memories scheduled/tracked [not awaited to completion]
  if completed ordinary/event-driven-travel turn: schedule party memory cadence
  set lastActionWasTravel; mod turn-completion contributors; serialize response
  response finish hook: process corpses unless suppressed/already processed
```

Ingress/action setup: `api.js:27606`, `27618`, `27660`, `27688`, `27780`, `28038`, `28120`, `28470`, `28535`, `28668`, `28734`. Main classification `api.js:28562`, `28791`, `28821`; postprocessing eligibility counters `28912`; action statuses/explicit technique `28956`. Main rendering `29281`; main mode family selection `29509`; completions/tool policies `29848`, `29921`, `30024`, `30352`, `30390`; final parsing/repetition/interruption/slop/time/history `30421`–`30749`. Main event/quest/maintenance `31031`–`31203`; quest result application `31370`; exit-travel enforcement `31499`; arrival processing `31990`; NPC/random block `32045`–`32225`; late branches/finalization `32230`–`32371`; response implementation `28242`; error/cleanup `32413`–`32490`.

## Guards and meaningful alternative paths

| Branch | Actual behavior and prompt implication |
|---|---|
| Invalid/reused request, missing user message | Rejects before gameplay work (`27606`–`27631`). |
| Managed local LLM switched off | Rejects prompt-backed inputs before turn token and quest reconciliation; ordinary nontravel `#` bypasses this one guard (`27621`–`27644`). |
| Pending quest offers | Repairs missing offer rows then HTTP 409; no main prompt (`27675`). Pending large reward delivery/admission behavior also belongs to installed reward middleware, not inferred from this handler body. |
| Pending ability selection | Gate can ensure native selection state; returns 409 before autosave/main prompt (`27780`). |
| `#` | No main/action/event/NPC prompt, but **still reaches pre-branch needs, region secrets, random seed generation and common scheduled-event response tail** (`28679`, `28791`, `28242`). Do not equate comment with globally prompt-free. |
| `?` | `question` base prompt, tool mutation requirement false; no status action tick or normal event/NPC processing; stored answer can enqueue summary; common successful response tail still runs (`29281`, `29951`, `30914`). |
| `@`, `@@`, `@@@` | Generic base prompt, world-mutation tools allowed. `@@` excludes stored request/answer from base history; `@@@` stores neither request nor answer. Tool changes can be real despite skipping ordinary Events/NPC work (`28580`, `29848`, `30914`). |
| `\\` | Generic no-context template; setting/config only; no tools; stored rows excluded from base history (`29300`, `29848`). |
| `!!` | Bypasses ordinary main narration; event checks operate on supplied text; regular later quest/NPC branch in handler is unreachable because forced response returns earlier (`29664`–`29839`). Native Events may itself do maintenance/descendant prompts. |
| `!` | Creative main family; skips explicit player technique preparation/plausibility prechecks; otherwise reaches ordinary post-prose Events/NPC/random/background processing (`28827`, `28956`, `29510`). |
| Empty ordinary action | Skips early pinned technique/legacy checks, still can render/execute normal action program (`28902`). |
| Legacy player checks | Handler sets `legacyPromptChecksEnabled = false`; the old standalone attack/plausibility blocks are not a live ordinary-player branch (`28894`, `28976`). NPC checks still use config. |
| XML rejected action | Main parser returns rejection and excludes request row from base history; no standard post-action event pipeline; successful response tail applies (`30427`). Older pre-main rejection branch at `29110` is effectively unreachable through disabled legacy checks, but contains periodic plot/improvement/cleanup launches. |
| `haltAfterPlayerAction` | Suppresses ordinary Events/NPC/background/finalize work and entry-summary scheduling, but **calls common `respond()` and therefore due vehicles/scheduled-event prompts still run**; pending memory jobs from location change can also run (`30947`, `28242`). Docs overstate suppression of all postprocessing. |
| Direct travel (`travel:true`, eventDriven:false) | Main prose/event pass suppresses duplicate movement/time; client movement endpoint owns actual travel and its memory cadence. Returns companions/authoritative movement metadata. Do not depict the actual move as guaranteed inside this `/api/chat` (`31106`, `31167`, `32406`). |
| Event-driven travel | Main movement can apply it; explicit enforcement after quest results handles unapplied destination, accompanying movers, stub expansion, exit time. Under current combined player mechanics, legacy `plausibilityType` can be empty, so do not assume enforcement's old success predicate is the only movement authority (`31051`, `31499`). |
| Fixed-route vehicle failure | Interactive `TurnEventRecovery` can rerun starting autosave, skip event remainder or accept time skip. Rerun/skip returns with `respondDirect`, skipping common tail; accepted time skip continues (`31201`; movement helper `19110`). |
| Errors | Several API-local helpers catch/log and return empty/null or retain partial committed changes; top handler returns prompt failure/committed receipts where available. Audit describes these actual flows without recommending such silent behavior (`32413`). |

## API-local prompt nodes and required changed facts

| Node / source | Guard/order | Semantic inputs downstream actually needs; mutation/result |
|---|---|---|
| Region secrets, `27191` | `regions.secrets_enabled === true`; none stored; triggered before main, unawaited | Current region/setting/context; persists region secrets. Newly generated secret content is real continuity data for subsequent relevant consumers; the in-flight job label is not. |
| Random seed location/region, `14019`, `14111` | enabled; expanded area; missing seeds. Location awaited, region void promise. Deduplicated by area key. | Current area fiction; seed catalogue persisted; main narration ordinarily does not need all unseen candidate seed text. Random selector needs availability and chosen seed. |
| Main player, `29281`, `30024` | standard `player_action` native tools or TinyBrain staged program; creative separately switchable | Current action, origin scene, explicit target/travel time, selected companions/hidden contests, favor grant and committed technique outcomes. Checks/attacks/technique costs/effects/teleports commit inside program; each later stage needs accepted receipts and fresh relevant resources, not a rerendered all-world representation. |
| Repetition rerun, `30530`–`30595` | too similar to recent prose, config/repetition conditions | Accepted existing tool results, current draft and offending overlap; avoid reapplying mechanics. Ordinary re-render uses stored `promptVariablesSnapshot`, not automatically fresh state. |
| Slop remover, `6462`, `30628` | slop_buster; visible matches; bounded attempts | Text to edit, forbidden matches, story style/context. Main caching path preserves saved rendered player prefix via `snapshotPlayerActionBaseContextForSlop`; pure wording edits do not invalidate mechanics or demand world deltas. NPC/random/arrival/scheduled prose and NPC plan text can each invoke it. Noncaching uses separate `slop-remover.xml.njk`; caching uses base suffix unless explicit saved prefix (`6532`–`6590`). |
| Scheduled resolution, `9857`, `9895` | due events, in-progress guard; sequential; at response tail, exact-time interruption, or world-time adjustment | Scheduled identity/location/intention, current world time, player presence, relevant current scene/actors; standard native tool loop or TinyBrain tool plan executes mutations before summary/prose. Marks skipped/resolved; hidden summary + optional visible prose. No subsequent `Events.runEventChecks` over this prose: tool results own mutations (`10203`–`10333`). |
| Scheduled interruption rewrite, `10371`, `10487` | stationary XML turn crosses due event in local action interval; happened=true | Original action XML, interruption offset and occurred event summaries/prose; preserve original duration/no movement. Uses dedicated include, not ordinary full base wrapper. Event tools have already mutated state; rewrite consumes receipt-like descriptions. |
| Movement events, `19407`–`20265` | moving XML result; uses TinyBrain event queue reservation only for event_checks family | Destination resolution/expansion may run in parallel (`19616`), then origin pass sees origin; movement/time occurs; destination sees destination. Standard non-split uses combined pass; TinyBrain runs origin/transit/destination then trackers, applying shared accepted XML and protected companion roster. Transit suppresses needs and movement/time, tracker mode suppresses needs/movement/time; section passes suppress housekeeping. One deferred merged maintenance callback after quest check. Need semantic scene switch, new/removed actors/objects/exits, exact movement/time receipts; not global reserialization. |
| Ordinary/faction housekeeping, `4134`, `4385`, `4401`, `4426` | Events-owned interval scheduler; after quest checker but **before returned objective result application** | Housekeeping native turn-history since boundary/current prose+action+merged event text, current pending offers, current scene. Ordinary parses then executes housekeeping XML tool calls and writes native update entries. Faction runner gets scheduled events + native faction maps; can generate factions. Both can introduce real mutable changes consumed by later quest reward/arrival/NPC/background prompts. |
| Quest checker/application, `31031`, `31370`; `PlayerTurnPostEventPhases.js:25` | runQuestChecks always invoked by phase helper; internal interval/cache gate; event signal can force same-turn check. | Current objectives, action/event evidence. It returns XML; only after maintenance does handler call `processQuestObjectiveCompletionEntries`. Objectives/rewards/XP/currency/items/ownership/favor grants and followup events can then change state. Do not label quest check result acceptance itself as applying all quest rewards. |
| While-away, `9284`, `31990` | only arrival to different location; previously visited; threshold default 30m | Prearrival visited snapshot, absent duration, last-seen candidates, eligible remote reunion actors, destination scene, carried/scenery roster. Directly applies NPC whereabouts/needs/Thing moves before arrival Events; may store hidden summary and optional visible return prose. `/api/chat` sets arrivalProseAlreadyProvided=true. Arrival Events suppress moves/time/needs/housekeeping and ignore already handled needbar/arrival/with-character mutations (`9777`). |
| Hostile arrival + discovery, `28176` | after while-away on actual changed-location arrival | Hostile generation sees changed destination and native prior-arrival facts; hidden discovery is prompt-free. Both can change visible encounter roster/exits/Things before NPC scheduling. |
| Next NPC list, `24386`, `26664` | scheduler passed; bypassed with forced queue | Current combat/location/party actors, player/currentTurnLog, already-resolved attack exclusions and caps. Output only selects queue; later state can invalidate actor. Dead/unavailable/excluded actors filtered. |
| NPC plan, `25079`, `26746` | per sequential eligible NPC after status tick | Actor identity/current situation/goal/action context; `omitGameHistory:true` task flag. Disabled plausibility substitutes fixed trivial description. Plan only returns description; native matching supplies mentioned item/ability details. |
| NPC technique/attack, `26783`, `22252`, `22392`, `23481` | technique intent before narrative always; ordinary attack precheck only legacy checks or TinyBrain NPC family, unless technique invocation exists | Actor exact resources, targets, selected technique/weapon, current defenses; commits costs/attack/effects before prose. Native receipts are authoritative, including misses and ignored attempts. `runAttackCheckPrompt` may first call small non-base `attack_precheck.xml.njk` (`22392`), skipped with prompt_uses_caching; full `attack-check` base task has `omitGameHistory:true`. |
| NPC narration, `26225`, `26856` | main-style template using characterName; standard native tools OR npc_action TinyBrain lookup-only + prechecks | Accepted action plan/check results, committed technique receipts, latest actor/target health/status/resources and updated scene from prior NPCs. Clean prose appended, then Events isNpcTurn=true, allowEnvironmentalEffects=false, suppressTimeAdvance=true (`26920`). Native Events may run maintenance since suppressHousekeeping is not passed. |
| Random event, `21741`, `21359` | after NPCs even if NPC config/movement skips; frequency enable/multiplier/chance, area seeded gate | Chosen seed and current post-NPC scene. Local/regional seed removed **before** narrative. Standard or TinyBrain narrative -> slop -> stored prose -> Events; ordinary random Events suppress time, moving result uses movement helper. Summary queued. Random can move player because route temporarily suspends processedMove guard (`27178`, `32164`). |
| Plot summary/expander, `11097`, `11192` | extra-plot enabled; default 10-turn cadence each; expander 0 disables; busy skips | Prose/history at build time; launched before event checks, so may see pre-event facts. Stored diagnostic/admin rows set excludeFromBaseContextHistory=true. These are not new world mechanics and need not become ordinary turn deltas. |
| Improvement, `11301` | improvement_prompt.enabled === true; interval default 10 | includeAllHistoryEntryTypes=true; output admin suggestion row excluded from base history. No world mechanics delta. |
| Supplemental story info, `11932` | extra plot switch, frequency nonzero; triggered by any new NPC/Thing or periodic | Latest fiction/generation details; stores storyNotes auxiliary prose that is eligible continuity material, no direct world mutation. |
| Offscreen activity, `7992`, `10862` | switches; crossed 7am/7pm daily or weekly point, or max-turn bounds (defaults daily20/weekly100); weekly priority; at most one; busy skip | Remote living nonparty/nonpresent candidates (max80), last mention/current locations; daily configured count default5, weekly15 capped by candidates. Directly moves NPCs based on activity report; stores eligible offscreen auxiliary history, counter/time state. Changes are real for future location/reunion/quest consumers, irrelevant distant detail can stay out of local mechanical prompt. |
| Mystery cleanup, `11667` | interval default10, no cleanup threads => no request | Live unresolved threads/boxes and evidence; applies resolved flags and persists. Changed continuity resolution may affect later narrative/plot tasks, not actor mechanics by itself. |
| Plot analysis, `11776`, `11897` | enabled by default, interval1; ordinary player_action only; setImmediate; stale sequence/token results discarded | Current finalized scene/history; explicit allowToolCalls=false. Sets/persists plot-analysis state only. Diagnostic read-model rebuild is representation unless specific later task uses its actual new inference. |
| Main quest, `40902`, `40695` | ordinary player_action finalized; native noteCompletedTurn interval/progress gate; tracked setImmediate continuation | Main quest stage exit/pressure/current evidence, accepted progress signals. Can check/advance/generate next stage quest via Events received_quest and schedule events/trackers/store stage or wrapup prose. These are real continuity/state changes, not simply summary replacement. |
| Tonal evaluation, `11507` | enabled default true; interval default5; after finalize; unawaited | Narrative tone evidence; stores/persists evaluation metadata; ordinary scheduled form storeChatEntry=false. No mechanical mutation. |
| Per-entry summary, `16069`, `16234` | summaries enabled + eligible length/type; queue scheduler | Batch content and desired word length; updates only summary representation, not original occurrence. `summarizeChatEntry` returns after queueing. Scene threshold branch calls native scene-summary helper, also representation of existing facts (`16318`). |
| Departure/party NPC memories, `25213`, `25442`, `25804`, `26046` | response tail schedules departure if location changed unless consecutive travel; party cadence only completed ordinary or event-driven travel; dead excluded | Filtered history mentioning each actor; prior memories/goals/dispositions. Parallel `Promise.allSettled` per-actor jobs can commit memory/goals/disposition changes after response. Memory summary itself is representation, newly assigned goals/disposition are semantic state changes. |
| Corpse finalization, `27832` | res.finish, unless corpseProcessingRan; **ordinary inline corpse calls are commented out** | Prompt-free corpse countdown/removal can alter later roster/Things; it is after most same-turn prompts. No separate corpse prompt family. |

## Frozen baseline / slim coalesced updates implications (design findings, not implementation)

1. Choose and record baseline timing. The first prompt of a request can be region secrets, random seeding, explicit technique descendants or vehicle destination generation, before main player prose. A baseline captured only when `player_action` renders cannot explain cache relation of those earlier jobs.
2. Distinguish committed semantic facts from projections. Coalesce actor health/needs/resources/status/techniques/party/disposition/goals, ownership/favor rights/cooldowns, inventory quantity/holders, object/location/exits/danger/faction facts, world time/weather/arrival, quest state, mystery resolutions, scheduled/vehicle state. Do not treat summary replacement, history-window rollover, selected-memory ordering, updated timestamps, progress/debug rows, collector order or rewritten equal prose as game events.
3. Preserve occurrences separately from latest-state values. A new final prose passage, NPC action, scheduled interruption, accepted check/attack/technique receipt or quest reward is new evidence even if final scalar state equals the baseline. Coalesce repeated mechanical values, but retain ordered action/receipt identity needed to avoid rerolls/reapplication and establish who knew what where.
4. Use consumer-specific scope. NPC #2 needs NPC #1's consequences; destination pass needs actual post-move destination and origin outcomes; maintenance needs merged action/event history and pending offers; quest reward followups need committed reward inventory/permissions; while-away needs prearrival snapshots plus current destination; rewrite/slop tasks mostly need draft/receipts. Distant offscreen changes only need inclusion when relevant to chosen actors/location/story continuity.
5. A single growing 'all changes' append log is not equivalent to coalesced latest facts. Replacing an actor need value six times still enlarges every later prompt; compact values keyed by stable entity/field plus immutable receipts/evidence is a better design unit. This is an inference from the repeated mutation boundaries, not existing infrastructure.
6. Background job context must be captured at an explicit semantic revision. Plot summary/expander branch before Events, while late summary/memory/offscreen/main-quest jobs can complete after HTTP and affect next turns. Their context/render time and their commit time are distinct. A mutable shared delta object could accidentally show late facts to a job whose evidence cutoff is earlier.
7. Keep retry/tool transcript stability separate from base stability. Standard tool receipts and TinyBrain retained results must remain authoritative; correction loops should not regenerate or duplicate accepted mechanics when appending updated context. Main slop path already demonstrates safe rendered-prefix reuse for a wording-only consumer (`6550`).
8. Extension boundaries are open: mod tools/XML events/turn-completion contributors can mutate or prompt. The source-backed core graph is exhaustive for native orchestration branches inspected here, but cannot enumerate arbitrary future mod implementations or every generated-content descendant in this artifact.

## Specific documentation/implementation discrepancies worth preserving in the eventual diagram

- `docs/api/chat.md` calls action-suggestions read-only (a distinct endpoint); this does not imply that `?`/`#` within `/api/chat` avoids all context/seed/tail work.
- `haltAfterPlayerAction` documentation says all postprocessing is suppressed; actual shared response tail still processes scheduled events/vehicles and location-change memory scheduling.
- The forced-event quest clause in later normal postprocessing is dead after the early forced-event response; do not draw a mandatory quest pass after `!!`.
- There is no live standalone player attack/plausibility precheck sequence: legacy boolean is hardcoded false; combined main conversation owns ordinary player mechanics.
- NPC configured chance is sampled twice when between 0 and 1; forced NPC queues do not bypass either scheduler sample or movement/config guards.
- Awaiting `summarizeChatEntry` does not guarantee a summary request completed or even started.

## Exact local prompt task / metadata aliases for graph labels

- Main `player-action` -> `player_action`; `creative-mode-action` -> `creative_mode_action` (standard final manual log prefix currently also player_action); `question` -> `question`; `generic-prompt` -> `generic_prompt`; `generic-prompt-nocontext` -> `generic_prompt_nocontext`.
- `housekeeping` -> `housekeeping`; faction housekeeping owns separate imported runner.
- `generate-random-events` -> `random_event_seed_location` / `random_event_seed_region`; `random-event` -> `random_event`.
- `region_generate_secrets` -> `region_secrets`.
- `while-you-were-away` -> `while_you_were_away`; `scheduled-event-resolution` -> `scheduled_event_resolution`; dedicated rewrite include -> `player_action_interruption_rewrite`.
- `next-npc-list` -> `next_npc_list`; `npc-plausibility-check` -> `npc_plausibility`; NPC main-style player-action include -> `npc_action`; `attack-check` -> `attack_check`; standalone `attack_precheck.xml.njk` -> `attack_precheck`; `npc-memories` -> `npc_memories_<sanitized NPC name>` (`25357`).
- `plot-summary` -> `plot_summary`; `plot-expander` -> `plot_expander`; `improvement-prompt` -> `improvement_prompt`; `supplemental-story-info` -> `supplemental_story_info`; `offscreen-npc-activity-daily` / `weekly` -> `offscreen_npc_activity_daily` / `weekly`; `mystery_box_cleanup` -> same; `plot-analysis` -> `plot_analysis`; `tonal-scale-evaluation` -> `tonal_scale_evaluation`.
- `summarize_batch` -> same; scene summarization delegated to Globals/server helper.
- `slop-remover` / standalone slop template -> `slop_remover`; repetition tool-loop rerun -> original metadata label plus `_rerun`. Live deslop modifies an active generation and is not necessarily a separate LLM request.
- `main-quest-check` / `main-quest-generate` -> their caller-supplied main quest labels; TinyBrain families `main_quest_check`, `main_quest_generate`.

Exact aliases are present in the listed helper bodies; tools/native correction attempts can add further requests under the same family label.


## Source audit B: nested helper graph

# Turn prompt helper graph audit

Read-only source audit, 2026-11-16. No code changes, git commands, tests, restart, or save/load. Read `~/AGENTS.md`, project `AGENTS.md`, `docs/developer_overview.md`, `docs/README.md`, then relevant Events, TinyBrain, Player, Location, Region, item, technique, faction and server-flow docs before source. This report covers Events and server/module descendants; the companion API audit owns `/api/chat` and API-local orchestration (NPC narration, plot/offscreen/memory/while-away/scheduled/housekeeping callers). References are source line anchors in the current workspace, not deployed-process guarantees.

## Principal conclusion

A turn is a dynamically branching graph of LLM conversations, native mutations, delayed background work and parser retries. Freezing just `/api/chat`'s rendered base will not freeze its descendants. A future turn-context owner must flow through Events, shared server generators, module-built task wrappers, native tool executors, callbacks such as level-up/inventory-change, image-text jobs, and deferred maintenance. Some current prompts deliberately have standalone prefixes and bounded data; their inclusion in a frozen-base scheme is an explicit architecture change, not already implemented behavior.

Current implementation has no general semantic turn-updates ledger. It repeatedly constructs current base context, sometimes holds a per-operation snapshot, and uses several narrower authoritative receipts/transcripts. Representation-only history/summary changes must remain separate from actual world changes. Scene-summary replacement and selected-memory choice can alter rendered bytes without any world event.

## Shared mechanics that multiply the graph

- `server.js:10857` `prepareBasePromptContext` calls `buildBasePromptContext` (`8250`) then `populateNpcSelectedMemories(...deferSelectionJob:true)` (`10844`). Deferred work (`10825`) may start `choose_important_memories` (`10710`, completion `10766`) when an alive actor has more than `max_memories_to_recall` and only the initial deterministic selection exists. One job is globally in flight; results apply only to the same `turnKey` (`10791`). Thus every new base preparation is potentially an independent background LLM edge. The chooser's own prompt is `choose_important_memories.njk`, not the shared wrapper. It updates the projection cache, not canonical important memories. `10556` builds deterministic/cached selections synchronously; dead actors do not get chooser work.
- `BaseContextTaskPrompt.js:14` `wrapTaskInBaseContext` uses `Globals.renderBaseContextTaskPrompt` (`server.js:10866`), which prepares a fresh ordinary base. Task-specific system instructions move after the shared boundary. Starting techniques and ability attachments use this path, so they do not automatically inherit a caller's frozen context.
- TinyBrain routing: `TinyBrainPromptFamilies.js:3` template allowlist; `:30` label mapping; `:88` effective per-label AI override; `:106` gate requires effective `tinybrain:true`, with an omitted known family switch enabled. This includes families missing from the older docs list: `event_checks_rewards_v2`, `ability_attachments`, `main_quest_generate`, `main_quest_check`. `event_checks_rewards_v2` uses `event_checks` model metadata but its own family-switch key.
- `TinyBrainPromptRunner.js:514` runs a program under queue ownership; `:665` walks dynamically rendered checkpoints; `:712` rerenders after each accepted result; `:949` prohibits changing already-completed checkpoint definitions. `:1030` gives each checkpoint `retryAttempts+1` parser attempts. Accepted conversation and native receipts persist; failed current checkpoints are corrected locally. `:1128` allows nested children under the retained queue owner. A terminal local builder (`:839`) is not another LLM call. If no local builder terminates the program, remaining final text is another completion.
- Continuation refresh (`TinyBrainPromptRunner.js:765`) explicitly **replaces** the existing base-context prefix and fixed task prelude in the retained conversation; current Events section transitions use it. It is not a frozen append-only update buffer.
- Native tool loops are separate multiplicative edges (`chat_tool_calls.js:13415` completion loop, `:13638` nested prompt work). Tools can create NPCs/items/locations/quests or alter entities and thereby start the descendants below. Native tools' outer arguments remain JSON; model-authored structured XML stages are separate contracts.
- Prompt transport retries in `LLMClient` and parser/semantic attempts are separate layers. Do not model a successful parser correction as a second world mutation. Whole candidates/batches are generally prepared before acceptance and committed afterward; post-commit naming/equip/images may still have their own calls and incremental boundaries.

## Events graph and exact stage behavior

### Entrypoints, preparation and branches

`Events.runEventChecks` (`Events.js:4910`) -> `_runEventChecks` (`4927`) -> `prepareBasePromptContext({locationOverride,...})` (`5109`). XML branch is default (`event_checks.use_xml !== false`, branch at `5122`); grouped legacy path remains reachable when explicitly false. Ignored categories, move/time/tracker/need suppression, `isNpcTurn`, environmental-effect permission, explicit location, accepted earlier-section XML, section kind and followup depth change the graph.

XML path (`4303`):

1. Build current hidden NPC/Thing/exit targets, reward ownership/recipient/property context, committed-technique projections, action/prose and section schema (`4363` onward).
2. Current standard render type is **`events-xml-rewards-v2`** (`4380`), not just old `events-xml`. `omitGameHistory:true` is intentional for this extraction payload (`4404`).
3. Standard mode makes a preparatory technique-reference selection when technique authoring is eligible (`4426` -> `TechniqueSelectionContext.js:202`; completion `214`). This standalone bounded selection is an extra LLM request, metadata `event_checks`, strict `techniqueSelections` correction loop. It asks which existing mechanics are needed, then supplies authoritative details; it does not cast or learn.
4. Standard event completion uses `runPromptWithParseRetries` (`Events.js:4462`) and validates complete events/final flags before acceptance. TinyBrain uses `_runTinyBrainEventXmlPrompt` (`4452`, definition `8119`) and `event_checks_rewards_v2` (`4435`).
5. Need bars can be the same TinyBrain transcript, or a separate possibly parallel conversation (below).
6. Both event and need output settle before application (`4550`); results inject parsed need-bar events into the common pipeline.
7. World mutation occurs through `applyEventOutcomes` (`Events.js:10025`/`10143`); followup checking drains at top depth (`4761`), then housekeeping and faction housekeeping run after settled outcomes (`4894`).

TinyBrain regular section stages are defined at `Events.js:242` and filtered/constructed at `7087`:

| Stage | Eligible changes |
|---|---|
| scene | ownership/individual favors; hidden Things/exits; discovered exits; location alteration; item/scenery/resource appearance; inanimate arrivals/departures |
| items | currency, reload/charge, pickups/containers/drop/transfer/consume/alter/harvest/inflict/ingest/item-to-NPC |
| characters | reveal/hide NPC, alter NPC, statuses, NPC arrival/departure/first appearance, party and trade availability |
| combat | damage/environmental damage/healing, hostility, death/incapacitation/defeat |
| progression | received quests, XP, reputation, danger, mystery mention |
| final | missed supported nontracker tags, triggered ability, mandatory `inCombat` and `anyQuestObjectivesCompleted`; technique authoring/notifications and registered mod tags where eligible |

Template `prompts/_includes/events-xml-rewards-v2.tinybrain.njk:20` loops stages. Before a stage allowing `techniqueChange`, `:24` asks `technique_selection`; `:42` parses that stage's `events`. Stage XML accumulates; local `event_xml_result` (`:49`) assembles terminal result, so no final “repeat everything” completion.

Special stage graphs: tracker mode/section has only `trackerUpdates` unless suppressed (`Events.js:7169`). Between/transit has only `thingMoveWithCharacter` then a final missed-carry sweep (`7183`). Hidden reveal stages omit unavailable target types; ignored keys and `suppressTimeAdvance` narrow tags (`7124`). Ordinary origin/current/destination use regular stages. Sequential travel sections retain accepted prior XML and transcript but refresh the base/schema in place, using one lexical movement-owner reservation; maintenance starts after owner release (see `Events.js:8119` and companion API movement orchestration).

Legacy grouped mode (`Events.js:5180` onward) launches configured numbered groups (`5200`, completions `5252`) plus a dedicated staggered need prompt, parses `<final>` groups and then uses the same mutation pipeline. It can also request preparatory technique authoring facts (`5166`). This path is not an unstructured fallback after TinyBrain failure.

### Need bars

`_runNeedBarEventChecks` (`Events.js:3479`) skips with no definitions (`3487`). It renders `need-bars` (`3498`), metadata `need_bar_event_checks`, action and checked text, with `omitGameHistory:true`. Standard completion (`3526`) validates `characters` using the existing completion correction budget; TinyBrain program (`3565`/`3582`) has planning then parsed `characters`.

When both effective `event_checks` and `need_bar_event_checks` TinyBrain switches are enabled and needs are unsuppressed/present, append those stages inside event program (`Events.js:4350`; template `events-xml-rewards-v2.tinybrain.njk:46`). The planning checkpoint is one plain answer; the characters checkpoint is one XML answer (`need-bars.tinybrain.njk:9`, `:14`; enclosing program `:47`). Need metadata/model policy stays `need_bar_event_checks`. Mixed families keep separate programs. With retained queue ownership they run sequentially after event extraction; independent standard/mixed checks can overlap after `stagger_concurrent_prompts` (`Events.js:4528`-`4554`, delay resolver `2731`).

Need changes must carry actor/bar identity and actual before/after/current applicability and maxima when relevant. Time drift/capacity/status effects are already native work, so later prompts must not recompute them from prose or repeat a cost.

### Application descendants and recursive closure

`applyEventOutcomes` ensures NPC mentions first (`Events.js:10025` -> `_ensureNpcMentions`, `10176` -> `ensureNpcByName`, `10368`) before ordered handlers (`10143`). The handler order is `EVENT_PROMPT_ORDER_FLAT` (`10075`); supported mod handlers append from registry (`10133`). `omit_npc_generation`, `omit_item_generation` and move suppression skip relevant handler sets (`10006`). Native handler mutation errors do not generally replay the response; many current errors are recorded/logged per category, while danger/ownership/favor failures explicitly propagate (`10149`-`10168`).

| Event or tool edge | Nested prompt/helper graph and source |
|---|---|
| Mention/new/arrival NPC, item-to-NPC | `ensureNpcByName` (`server.js:7722`) resolves exact names/aliases/loose local matches first; only unmatched identities call `generateNpcFromEvent` (`7790`, definition `21037`), then banned-name enforcement. Events edges `10368`, `14238`, `16451`. Full NPC fanout below. |
| New exit/player or NPC or Thing destination | Event travel helpers call `createLocationFromEvent`, `createRegionStubFromEvent`, stub expansion, name repair and travel-time backfill (`Events.js:1104`, `1383`, `1403`, `1638`, `1836`; departure edges `15660`, `15709`, `16366`, `16412`). They may create only a pending stub, or fully expand it. |
| Location alteration | Per entry prepares current base `Events.js:13240`, render `location-alter` `13255`, completion `13332`, metadata `alter_location`; parser correction before mutation, later image invalidation/work separate. Each accepted change can affect subsequent entries. |
| NPC alteration | Per actor fresh base `18147`, `character-alter` `18243`, completion `18308`, metadata `alter_npc`; `_applyCharacterAlteration` `18341` can ensure missing inventory items (`18584` -> `_ensureItemsExist` `19996`) and thereby named-item generation. Intrinsic statuses and ability attachment snapshots are supplied for preservation. |
| Item appearance/missing transfer/harvest/container materialization | `generateItemsByNames`: Events `14706`, `14803`, `15344`; `_generateItemsIntoWorld` (`19931`) also serves missing pickup/drop/container/inanimate placement (`14972`, `15174`, `15412`, `15467`). Canonical family resolution/roster/scenery graph below. |
| Item alteration | `preparePortableAlterationByPrompt` + commit for portable family items, or `alterThingByPrompt`; event edge `14365`/`14571`. Current portable path is a decision prompt plus family reuse/extension/modification. Details below. |
| New status mechanics | Gained statuses grouped by description at `17530` -> `StatusEffect.generateFromDescriptions` (`17581`; definition `StatusEffect.js:246`). One batch, `status-effect-generate` (`285`), metadata `status_effect_generate` (`419`), strict `statusEffects` response correction. Item cause-status enrichment can also use it (`server.js:18803`/`18846`; Thing generation plumbing). |
| Mystery mention | `Events.js:16942`: one `_runMysteryThreadCheckPrompt` (`12815`) if active threads exist, then one `_runMysteryBoxUpdatePrompt` (`12892`) **for each mention** (`16966`). Thread checker renders `mystery-thread-check` (`12845`), metadata `mystery_thread_check` (`12863`), strict `resolvedMysteries` correction; commits resolutions only after validation. Each box update refreshes context and indices/capacity (`12906`), renders `mystery-box-update` (`12916`), runs its dedicated limited tool loop (`12949`) under `mystery_box_update`. Earlier mention changes/capacity must reach later mentions. |
| Received quest | `Events.js:13458` onward -> shared generator `quest-generate-rewards-v2` (`13604`), `quest_generate` completion `13711`; validation captures origin level and resolves recipients/factions/typed benefits before offer/attachment. Large scenery definitions can recursively call detached named-Thing authoring from response validation (`13674`, `QuestLargeItemRewardService.js:100`, injected `server.js:38530`). A rejected quest can therefore already have made nested preparation LLM calls, while no live reward is committed. |
| Quest objective completion | `processQuestObjectiveCompletionEntries` (`6031`) commits objective, applies typed benefits, generates physical rewards through `generateItemsByNames` (`6315`), adds XP/currency/reputation/dispositions, then `quest-reward-prose` (`6530`, `quest_reward_prose` `6569`/`6637`). TinyBrain uses the narrative runner/local result builder; standard has one completion. `slop_buster:true` additionally invokes `Globals.applySlopRemoval` (`6690`). Existing standard presentation errors can fall back to a generated-item list (`6660`-`6682`); TinyBrain errors propagate. Do not mistake this existing behavior for a proposed new fallback. |
| XP/level gain | `Player.addExperience` (`5452`) can share XP with party and trigger level handler (`server.js:21904`) -> `generateLevelUpAbilitiesForCharacter` (`21941`, definition `25616`), then automatic ability attachments; see progression below. |
| Individual/faction favor supplies | `FactionFavorEffectRegistry.js:209` named items -> optionally eagerly seeded container contents (`234`). Same registry serves individual supplies. A favor turn may also enter ordinary action/event processing; existing favor grant guard blocks duplicate matching item/currency rewards (`Events.setFavorGrantGuard`, Events API docs). |

Followup machinery is implemented: at top depth, `Events.js:4761` drains the shared queue in batches, deduplicates exact text, reruns `runEventChecks` at depth+1 with time suppressed and inherited protection/suppression, and merges results. Legacy mirror `5548`. Recursive passes do not independently run housekeeping. No direct `followupQueue.push` was found in current Events source; treat this as supported externally supplied/enqueued callback work, not evidence every reward necessarily causes another check.

### Quests and maintenance gates

- Quest checker `Events.js:3910`: requires `quest_checks.enabled:true`; event checking disabled skips unless explicitly allowed (`3916`); no active unpaused quest skips prompt; interval gate runs only on eligible calls (`3980` onward). Standard `quest-check` wrapper (`4020`) -> metadata `quest_check` (`4053`). Completed objectives feed the same reward application. Event `anyQuestObjectivesCompleted:true` may bypass interval once unless an existing same-turn check already ran (`2825`); successful signaled result resets quest counter.
- Housekeeping counter increments once per eligible top-level event pass (`Events.js:2845`); ordinary `housekeeping.interval` default 1 (`2772`); faction interval default 11 (`2779`). Recursive/suppressed passes skip scheduling. Both runners are attempted after finalized outcomes (`3878`); split movement merges first (API responsibility). Counter is saved/hydrated (`2807`).
- Faction maintenance `FactionHousekeepingService.js:263`: standalone bounded `faction-housekeeping.xml.njk` (`292`), not ordinary base wrapper. Standard compact proposal with semantic correction or TinyBrain 9 worksheets + compact synthesis (`305`); no tools. `stageFactionHousekeepingProposal` -> `generateFactionsList` (`server.js:30658`) with exact names, draft-only. Full faction generator has three sequential prompt families: `faction_generation` (`30761`), `faction_relationship_generation` (`30802`), `faction_reputation_generation` (`30815`). Atomic commit installs factions, relations and saved plans; later narrative base context includes those plans.
- Main quest model logic is module-owned but its prompt runner is API-supplied. `MainQuestService.js:668` stage -> ordinary received-quest generation; `:754` main outline generation; `:838` check -> next stage or `:819` wrap-up. TinyBrain families exist only for generate/check in the router; stage/wrap-up retain their actual call-site behavior. See companion API audit for interval, deferred ownership and route invocation.

## NPC generation fanout

### Core entrypoints

| Family | Invocation and guard |
|---|---|
| `npc_generation_single` | `server.js:21037` `generateNpcFromEvent`, complete `21175`; `npc-generator-single` render `21006`. In-flight same-name requests join (`21068`), canonical existing NPC/alias matches can skip generation. Parent action/event identity, location/region, source Thing and explicit seed matter. |
| `location_npc_generation` | `server.js:31012`; skip on `omit_npc_generation` or zero hinted NPC+hostile total (`31063`). Standard batch continuation retains original location-generation system/user, accepted location XML, new NPC request (`31088`). TinyBrain keeps original location generation prompt fixed (`31103`), plans roster then **one profile per approved NPC** (`LocationNpcGenerationProgram.js`, template `location-generator-npcs.tinybrain.njk:8`, `:24`), local final assembly. Whole parsed batch construction is checked before registration. |
| `region_npc_generation` | `server.js:31488`, one standard structured continuation of accepted region/stub proposal (`31584`); no separate region-NPC TinyBrain family. Uses region-specific placements/concepts/secrets (only enabled secrets). |
| `hostile_presence` | Arrival service `server.js:23146` -> `generateHostilePresenceDrafts` (`23015`) -> bounded generation (`23048`). Chooses `hostile-presence` or `hostile-presence.tinybrain` include from effective configuration (`23031`); there is no separate registered TinyBrain family. It still invokes shared NPC generation/parse retry operation. Native arrival accounting limits replenishment. Ability attachments and initial techniques later (`23223`). |

### Shared child sequence

Each location/region batch shares a large original accepted conversation and starts additional assignment conversations from it. Single generation has analogous calls:

1. Banned/duplicate names, if required: `enforceBannedNpcNames` (`26854`; constrained candidate repair branch `26943`; ordinary response `27161`), `ensureUniqueNpcNames` (`27449`, completion `27558`, label `npc_name_regen_duplicate`). These continue the actual accepted transcript in the TinyBrain path rather than reconstructing a fake assembled assistant response. Renaming affects later memory lookup keys and actor identities.
2. Initial attribute/skill priority/progression prompt `requestNpcSkillAssignments` (`23629`), include `npc-generate-skills` (`23680`), metadata `npc_progression_assignments...` (`23703`). Called for initial profile traits (`21206`, `31226`, `31666`), then again for actual initial skill-point allocation after native actor creation (`requestAndApplyNpcInitialSkillPointAssignments`, `23765`; calls `21350`, `31383`, `31864`). Distinguish these two phases; not one generic “skills prompt.”
3. `requestNpcAbilityAssignments` (`24315`): include `npc-generate-abilities` (`24325`), metadata `npc_ability_assignments...` (`24343`); calls `21224`, `31246`, `31685`.
4. Aliases `requestNpcAliasAssignments` (`24379`), include `npc-generate-aliases` (`24178`), metadata `npc_alias_assignments...` (`24423`); calls `21371`, `31264`, `31703`.
5. Inventory per NPC (`21384`, `31399`, `31880`), canonical item family graph below; then equip-best (`31437`, `31918`; single generation's inventory auto-equip may do it).
6. Quantity group expansion clones accepted NPC identity/inventory, avoiding a separate full NPC generation for every copy (`server.js:22202`). Each copy still needs correct independent learned/ability state.
7. Ability attachments (`initializeGeneratedNpcAbilityAttachments`, `24486`; calls `21430`, `31464`, `31946`) precede initial techniques (`21431`, `31465`, `31947`). Initial technique authoring sees actual abilities/equipment/status-granted sources.
8. Portrait/item art can queue additional image-text jobs after actual placement, guarded by image configuration and native existing-image checks.

Concurrency is conditional. `runNpcInventoryTasks` (`server.js:16691`) waits for already-started assignment prerequisites and executes whole inventories sequentially under one queue owner; independent callers use parallel inventories/prerequisites. Parent location Things/NPC population similarly runs sequential complete programs under ownership, otherwise `Promise.all` (`28525`). A drawn graph must show parallel regions and reservation-induced sequencing, not assume global parallelism.

## Inventory, named Things, families, containers and alteration

| Family/stage | Exact entry and behavior |
|---|---|
| Inventory roster | `generateInventoryForCharacter` (`server.js:16685`) owns/joins queue, delegates `16707`; can skip via `omit_item_generation` or unavailable new-game player setting. `renderInventoryPrompt` (`21498`) uses ordinary shared wrapper and selected character/holder task context. Compact roster prompt `16820` -> `runItemBatchPlanningPrompt` (`16642`, `items-plan-v3.schema.xml`). Fully specified barter seed roster can skip LLM planning. |
| Canonical item family creation/rarity extension | `resolveItemBatchRoster` (`16674`) resolves each row serially through reuse session. Known compatible name/rarity can avoid full mechanics calls; missing family/tier -> `authorStandardItemFamily` (`17409`), render `item-family-v3` (`17466`), complete/validate with `item-family-v3.schema.xml` (`17499`). Metadata is inherited operation label or `item_family_generation`. Authors only missing family tiers, checks full native candidates, does not install the family until owning session commit. This path is standard even when called from TinyBrain roster parser, retaining nested owner. |
| Inventory unresolved expansion | After roster/family resolution only unresolved rows are expanded and combined with reusable rows, validate full scaled/mod candidates before batch commit (`server.js:16990`). Most portable rows resolve through families; remaining native expansion contract stays present. Placement is atomic/rollback-aware (`17023`), then optional `equip_best` (`17080`). |
| Named event/tool/reward Things | `generateItemsByNames` (`17634`) prepares current base per named operation (`17734`). Portable item may need compact `item-batch-plan-single-v3` roster (`17845`) if fixed input is insufficient; repair new banned canonical name (`17790`/`17865`); family resolve/reuse; scenery uses `thing-generator-single` (`17769`) and strict one-Thing generation (`17912`). Names iterate serially; merges determine surviving canonical Thing. Events, tools and rewards share this generator. |
| Seeded container contents | `generateContainerContentsForThing` (`18279`) requires container/pending seeds; shared base (`18309`), `thing-generator-contents` (`18326`), roster (`18362`), family resolve (`18378`), unresolved expansion validation (`18488`), atomic attachment and seed clearing. Exact minimum names/quantities preserved, extras valid. Concurrent requests join native container job. Ordinary turn-reachable creation can leave contents pending; materialization occurs when inspected/opened or eagerly for particular favors. It is not an unconditional child of every generated container. |
| Location Things | `generateLocationThingsForLocation` (`28518`) owns generation; `28533` skips omitted items, missing scene/backend, zero configured/hinted counts. Counts/rarity requirements are native (`28560` onward); compact roster before family work (`28659`). Standard roster `28858`; TinyBrain roster checkpoint `28816`, nested families during roster parse, then only unknown scenery expansion `28881`/template `location-generator-things-v3.tinybrain.njk`. If all resolved, local catalogue result, no final LLM. Strict full validation before atomic commit. |
| Portable item alteration | `preparePortableAlterationByPrompt` (`18896`): `item-alteration-plan-v3` (`18975`) chooses existing canonical design/rarity or extension/changed design; missing tier authoring (`18989`); substantive mechanics use `item-modification-v3` (`19006`). Native family mutation commit applies only selected source quantity. These multiple conversations are additional descendants of `alter_item` or native alter tools. |
| Scenery/nonportable alteration | `alterThingByPrompt` (`19131`), render `thing-alter` (`19196`), metadata `alter_thing`, completion/parse retry `19243`; status description enrichment can call `StatusEffect.generateFromDescriptions` (`18846`). |
| Separation | `separateThingByPrompt` (`18728`) compact `thing-separate-v3` roster (`18767`), canonical portable-family resolution then scenery-only expansion (`18782`); not an automatic ordinary item event, but reachable from explicit supported callers/tools/routes. |
| Equip-best | `equipBestGearForCharacter` (`21725`) -> shared `equip-best` render (`21647`), completion `21837`, parser validates exact native assignments before gear setters. Inventory changes mark deferred equipment work. `Player.finalizeTurn` (`Player.js:8236`) calls `#notifyNpcInventoryChange` only when that flag is set, and `server.js:21944` installs the async equip handler. Therefore item transfer/pickup can cause a later equip prompt indirectly; it is not necessarily awaited at the original inventory mutation. |
| Item banned/duplicate names | `ensureThingNamesAllowed` (`29681`), `item-name-regen` (`29765`), metadata `thing_name_regen`, parser correction `29793`; `ensureUniqueThingNames` (`29839`) -> `thing-name-regen` (`29927`, completion `29956`). Canonical portable family identity is protected; new names repair before acceptance, existing saved names authoritative. |

`Thing.js` is a native data/mutation hub, not a single independent prompt family. Portable families/grouped holder ledgers require update identities beyond display names: exact instance IDs, family IDs, rarity, absolute/relative levels, counts, charges, container/owner/location and keeper IDs after merge. A named event summary alone cannot fully communicate these changes to dependent generation, checks or equipment selection.

## Ability/progression/technique graph

- XP can synchronously change level then register async level-handler work (`Player.js:5452`, `server.js:21904`). NPC generation uses initial ability assignments; actual NPC level gain uses `generateLevelUpAbilitiesForCharacter` (`server.js:25616`) and `buildLevelUpAbilityPromptRequest` (`24843`). Prompt type `npc-generate-abilities-levelup` (`24939`), label `levelup_abilities`; it renders base once (`25647`) for its semantic attempts, retains accepted partial cards/plans, validates known targets/point budgets and new abilities at each gained level, authors new ability attachments (`25779`) before applying accepted native progression allocations once (`25793`), so rejected attachment generation can restore the old ability set without spending points. Nonlevel optional requests have different single-attempt behavior. Current-level/player ability gate is API-owned.
- Player missing ability options: `resolvePlayerAbilitySelectionState` (`25261`) -> `generatePlayerAbilityOptionsForLevel` (`25126`) when pending options missing (`25342`) -> configured partial-card correction loop (`25168`), label `player_ability_options`, same level-up base builder; then per-option independent attachment drafts (`25240`, `25352`). Pending options/drafts persist; no option is applied merely by drafting. Selection may produce next missing level (`25579`). These calls may happen in turn gates before ordinary action.
- Ability attachments: `AbilityAttachmentAuthoring.js:193` standard one ability: if catalogue nonempty, `techniqueSelections` lookup (`214`-`240`), then full `abilityAttachments` authoring (`250`-`278`), both with parse correction. Batch standard loops abilities serially (`307`). TinyBrain batch (`323`) shares one ordinary wrapped prefix (`345`), for each ability optional selection then one draft checkpoint (`prompts/_includes/ability-attachments.tinybrain.njk:3` onward), local result assembly; all prompts no native tools. Selected revision pins and actual actor prerequisites must reach later authoring, grants/statuses only after commit.
- Initial techniques: `GeneratedNpcTechniques.js:90` forwards to `StartingTechniques.generateStartingTechniques` (`242`). Skips actors with durable completed initialization receipts, uses existing/explicit catalogue selections, and permits empty repertoire. One conversation per active actor (`StartingTechniques.js:280`), ordinary shared wrapper (`289`), standard full `startingTechniques` parse correction (`297`) or TinyBrain compact parent discipline/child roster (`144`), then **one technique per child checkpoint** (`164`, template `starting-techniques.tinybrain.njk:6`, `:15`), local terminal assembly. Detached cumulative catalogue from earlier accepted actor proposals is visible to later actors; one final batch commit installs the definitions/learning. No extra cast occurs.
- Main player action technique intent is integrated, not a separate `technique_intent` completion. Shared selected-technique snapshots feed standard tools or TinyBrain resolution plans; actual execution commits receipts before prose. `TechniquePrompt.js:332` standalone `technique_intent` remains for scheduled NPC preparation (and other explicitly invoking entrypoints), with bounded actor/catalogue projection and correction. Explicit player UI Use can resolve deterministically without intent detection. See companion API audit for actual turn calls.
- `TechniqueDamageEffectiveness.js:65` adds target-specific pre-roll judging for damage-bearing technique effects when needed. Standalone uses its own bounded system/task, label `technique_damage_effectiveness`; active TinyBrain player plans continue the **actual parent** messages/metadata/reservation and append accepted exchange (`134`), rather than rebuilding base or repeating mechanics. Strict ordered `damageEffectiveness` ratings have their own parse correction (`99`). This can happen once per appropriate execution preparation, including plans generated in supplemental draft audits.
- `TechniqueSelectionContext.js:202` ordinary event authoring selection and player TinyBrain `technique_selection` are read-only additions, not executed casts or evidence of a learning mutation. New definitions, learned source/personal revisions, discipline access, costs, resource payments, health/status/summon/teleport effects and saved execution receipt IDs are separate authoritative updates.

## Player-action TinyBrain checkpoint graph (nested mechanics view)

The API audit owns route setup/executors; this is the actual template program reachable through the runner. `prompts/_includes/player-action.tinybrain.njk`:

1. Goals/status (`101`), respond/act NPC roster (`111`). With `config.repetition_buster`, acceptance/rejection (`140`, rejection terminates), exact committed duration (`144`), selected NPC motivations (`151`), optional exterior deferred beat (`157`), destination preview (`168`, no tools, skipped if supplied), pressing needs (`191`), initiative (`197`).
2. Hidden-character contests (`219`) -> server-owned opposed resolutions/receipts (`221`). With combined mechanics enabled, selected technique facts (`228`) -> initial ordered checks/attacks/technique resolution plan (`232`) -> server execution. Legacy branch uses already resolved checks and lookup-only N/A stage (`236`).
3. Subtext (`245`) and conditional per-NPC inference (`249`), mod stage-1g checkpoints (`254`), possibilities (`259`), choose direction (`263`), full provisional draft (`280`).
4. Combined mechanics: another technique selection (`284`) + supplemental plan (`288`) for unresolved actions introduced in draft. Then ten separate audit answers (`297`-`351`) plus mod stage-3m steps (`356`), revised draft (`361`), third selected-technique lookup (`365`) + remaining supplemental plan (`369`), continuity audit (`379`). Each plan may contain multiple ordered actions and nested damage judging or destination expansion; committed receipts are protected against duplicate rerolls/reapplication.
5. Mechanical movement choice (ordinary/aboard) (`426`/`431`) unless native travel already supplied, optional destination decision (`442`) -> server destination lookup/creation/unstubbing through `resolvePlayerActionDestinationContext` (`448`). Real new destination can recursively generate location/region/NPC/item families. A single-location vehicle's onboard area movement must not instantiate a world location; region-sized vehicles differ (`435`).
6. Optional vehicle decision (`492`), vehicle destination (`534`) and duration (`537`); native-known unchanged choices skip requests. Player travel duration is native if available else checkpoint (`512`); nonparty companion selection only if candidates exist (`524`), party travels natively.
7. Move branch: prose scopes (`554`), revisited destination changes when conditions apply (`562`), separate requested origin/between/destination final prose (`567`, `571`, `585`), changed hidden notes (`589`). Normal branch: final prose (`592`), changed hidden notes (`595`), elapsed-time reasoning and exact duration only if explicit duration absent (`599`, `602`). `player_action_result` is local (`606`).
8. Without repetition-buster, final remaining template prose is one terminal generation, following the two initial planning checkpoints; do not assume the long audited program always runs.

TinyBrain player native lookups are a restricted set (runner/ChatToolPolicy docs), server XML plans are distinct. All family stages count toward one native-call budget. Changing native tool definitions/subsets, model overrides or output schemas can affect provider cache behavior independently from frozen user text.

## World generation recursion and location snapshots

- `createLocationFromEvent` (`server.js:13894`) may reuse existing location/stub or create a new stub, respect `expandStub` and region/vehicle/origin-exit ownership. `scheduleStubExpansion` (`14649`) is deferred; it is not evidence expansion completes before the next prompt unless awaited by caller. `createSuggestedExitStubs` (`14594`) makes unexpanded children, avoiding infinite recursive location generation.
- Ordinary full/stub expansion `generateLocationFromPrompt` (`34597`) -> shared base wrapper `renderLocationGeneratorPrompt` (`32142`), type `location-generator-full`/`location-generator-stub` (`32325`), validated location completion (`34989`, label `location_generation`) -> name enforcement (`35043`) -> Things and NPC population (`35060`, `35074`) -> one-time unknown onward-exit stub suggestions (`35101`). Existing stub identity is preserved; valid main response commits before downstream population, so this is not one atomic whole-world transaction.
- Region doorways `createRegionStubFromEvent` (`14110`) -> pending shared region identity or existing region arrival; expanding doorway `expandRegionEntryStub` (`14767`) joins in-flight same stub, uses existing-region arrival selection or `region_stub_locations` (`15015`) for full stub details/locations, creates native member stubs (`15283`), important NPCs (`15303`), entrance selection (`15317`), finalizes doorway (`15330`). Later sibling doorway can choose a different appropriate existing arrival without regenerating region (`15343`).
- Full region creation `generateRegionFromPrompt` (`37649`) -> shared `region-generator` render (`32572`) -> `region_generation` (`37724`) -> optional missing region offset (`37823` -> `requestRegionLevelOffset` `13795`, label `region_level_offset`, standalone template) -> name repair (`37840`) -> member location stubs (`37849`) -> entrance (`37865`) -> important NPCs (`37881`). Region level/weather/exits/factions/secrets/vehicle definitions and pending location identity matter downstream.
- `chooseRegionEntrance` (`37447`) uses `region-generator-entrance.xml.njk`, completion `37466`, label `region_entrance_selection`; `chooseArrivalLocationForEntryStub` (`37554`) uses `region-arrival-selection` task, completion `37606`, label `region_arrival_selection`. A single candidate returns locally; invalid/no candidate fails explicitly. `chooseExistingRegionExit` (`35235`) -> standalone `region-existing-exit.xml.njk`, label `existing_region_exit` (`35258`).
- Existing route times backfill `backfillRegionExitTravelTimes` (`35440`) -> base-wrapped `set_travel_times` (`35322`), completion `35628`; only missing unless forced. Event movement calls it (`Events.js:1836`). Destination/time native resolution may thereby have a nested LLM dependency.
- Name correction is an independent conditional family: location `regenerateLocationName` (`30023`) -> standalone `location_region_name_regen.xml.njk`, `location_name_regen` (`30108`); region `regenerateRegionNames` (`30356`) -> same template, `region_name_regen` (`30439`). Existing/pending identity rewiring and aliases must survive these changes.

## Short descriptions and contextual image-text work

- Short description batch plumbing: `runShortDescriptionPrompt` (`server.js:20092`), standalone `short-description.xml.njk` (`20128`), metadata `short_description_${itemType}` (`20141`), batched `populateShortDescriptions` (`20165`); wrappers for Things/NPCs/factions/locations/regions/abilities/techniques (`20470` onward). Some hydration/generation/UI read/tool mutation paths call them; they are not universally invoked by every turn. Native tools can explicitly regenerate a short description (`chat_tool_calls.js:7670`) or do so after field edits (`8063`, `8107`, `8350`, `8732`, `8834`). These are prompt-visible canonical description changes when committed, not merely formatting compaction.
- Asset queue entrypoints: `queueNpcAssetsForLocation` (`server.js:6765`), `queueLocationThingImages` (`6795`), generated player/NPC portraits (`32636`), location (`33835`), weather variant (`34020`), exit (`34278`), Thing/family art (`34425`), faction emblem (`33717`), action icons (`33667`). They can start during creation, arrival or post-change work, but images/existing prompts/config can skip text generation. Raster provider execution itself is outside the text-prompt graph.
- All template-to-image text passes `generateImagePromptFromTemplate` (`33420`) -> `buildImagePromptWriterContext` (`33425`), which uses **ordinary current-scene** `buildBasePromptContext` plus synchronous selected memories (`33432`), deliberately avoiding deferred chooser scheduling; target facts stay task-only. Already-wrapped requests are reused. It renders `image-prompt-writer` (`33437`).
- Single image-text completion `33226`, metadata `image_prompt_generation` (`33243`), background. Batch grouping `33255` combines compatible prefixes/system/task splits; batch completion `33279`, XML `imagePrompts`; batching configured at `32951`, retries at `33029`. A future turn owner must decide whether queued batch peers/deferred art remain in originating turn snapshot or are independent jobs with their own current snapshot. Current batching and detached lifecycle are not semantic turn updates.

## Prefix hazards demonstrated by current helper code

1. **Corrected by the projection follow-up:** fresh bases with `locationOverride` are normal, but a differing target already preserves the actual player's shared scene/cohort through the recursive player-location build (`server.js:10463–10502`). Differing target scene/region blocks render in `<taskLocation>` after the base-context end marker. Actual player-world changes and caller-specific shared variables can still change the base; the target override alone is not evidence of an early shared-cohort change.
2. `authorStandardItemFamily` reuses supplied base or prepares a new one (`server.js:17425`), then augments `lorebookEntries` with request-matched lore (`17471`). If the shared include renders that collection before its boundary, these task-specific matches change the shared bytes. Move request matches into the suffix in the proposed design, preserving actual relevant lore content.
3. Standard location-Things expansion currently constructs content with approved roster/instructions **before** the rendered generation prompt (`server.js:28897`-`28900`). Frozen shared-prefix insertion must normalize this ordering, not merely add a base cache parameter to its renderer.
4. Module wrappers (`BaseContextTaskPrompt.js`) fetch their own ordinary base. Passing a frozen object is insufficient if it is later reread, filtered differently or re-rendered with current collection state. Frozen rendered system+user prefix, owned by one logical turn, is the relevant unit.
5. Several helpers have standalone prefixes: memory chooser, ordinary event technique selection, damage judging outside active TinyBrain, NPC name repair, skill/faction generation, region offset/entrance/existing-exit/name selection, short descriptions, scene summaries, faction maintenance. Their current narrower scope and schemas must be preserved or intentionally moved after shared context. Do not silently classify their supplied task facts as game-world changes.
6. Current TinyBrain section refresh intentionally replaces base/schema before retained questions. Append-only semantic updates would replace this behavior and require parsing/precedence tests for superseded facts, earlier accepted stage output and current required tags.

## Proposed semantic update requirements (not current behavior)

A frozen prefix can work only if every downstream prompt receives the current facts it needs after the boundary. Prefer native committed operations/receipts and compact current records over asking an LLM to derive a broad diff from prose. Record failed/unapplied events separately; append no invented success. All entries should identify stable target IDs and the phase/order that made them true. A later authoritative entry supersedes earlier/base values for those explicit fields; absence is not deletion.

Needed update domains:

- Current authoritative actor/location/region/vehicle scope; move source/destination, accompanying actual actors, arrival visit/last-seen/absence facts, trip route/ETA/state, established canonical target descriptions and known exits. Remote generation task targets must not mechanically move the player.
- World time advance, native ongoing need/status ticks and expiry, active bar applicability/capacity/value, current health/disabled/dead/combat state. Give resulting facts, exact cost/payment receipts, and zero/false values; no reapplication.
- Newly created/renamed/altered/revealed/deleted NPCs, aliases, local presence, party state, important memories/goals/AI notes, relationships/dispositions/reputation, initial abilities/techniques, summon expiry. A mere dialogue mention is not a presence update.
- New/altered/deleted/transferred/merged Things/families, rarity/absolute level/count, exact holders/container state/equipment/charges/status grants. Name-only summaries cannot disambiguate same-family variants and merged keeper IDs.
- Learned/new/revised techniques/disciplines, chosen canonical source/revision pins, selected read-only mechanics snapshots, execution receipts and checks/rolls/effects. Selected facts are not grants; tentative candidates and accepted detached generation proposals are not live canonical records until commit.
- Quest offers/accepted quests/objectives/paused state/completion reason/reward application receipts/pending grants; linked main quest stage/progress/pressure; property ownership and favors with explicit recipients and cooldown/payment facts.
- Mystery boxes/threads/capacity/resolution/hidden facts, hidden scheduled clocks and actual public exposure as separate facts, tracker changes, faction proposals vs committed factions/plans, actual offscreen activity.
- Published narrative and hidden notes, authoritative event summaries, extra quest/stage/reunion/scheduled scenes emitted during the turn. Unpublished drafts/planning answers are conversation-local and must not be reported as canonical story advancement.

Do not conflate these with representation-only history compaction:

- Scene summary generation (`server.js:11053` -> dedicated `scene-summarize.xml.njk` at `11174`) chunks indexed filtered history. Standard one completion per chunk (`11234`); TinyBrain boundary proposal + verification + one accepted scene summary per completed range, local result (`11195`; `scene-summarize.tinybrain.njk:21`, `:31`, `:60`). It stores summaries/range coverage after response parsing. This changes the projection of existing public history, not events, location, knowledge or world time.
- Updated summary ranges, excluded diagnostic rows, refreshed selected-memory indices and content deduplication should not be added to a meaningful-world-updates list merely because rendered bytes changed. Keep frozen history representation for the turn; new published passages belong in suffix updates. Later turns can adopt the newly compacted representation.
- A memory-generation prompt that actually adds important memories or modifies goals/dispositions is a semantic actor change; the background memory **selection** chooser is only projection. API audit owns the former `npc_memories` call.

## Out-of-turn or explicit-only surfaces

Settings/initial setup skill lists and faction setup, manual NPC/entity editing, migration/legacy canonical-item review/rename, repair-status effects, explicit respec, explicit scene-summary rebuild, manual main quest start/check/regeneration, explicit craft/process/salvage/checked-open/location-modify routes, authoring-mod jobs, direct image regeneration/icon editing and slash generic prompts can call many shared helpers without an ordinary `/api/chat` turn. They need their own operation scope or optional context owner. An explicit UI technique Use/favor action can be submitted as a real chat turn and belongs to the route graph; do not classify it solely by which UI button started it.

The shared prompt graph is extension-open: registered mod XML handlers, player-action checkpoints and native tools can invoke additional prompt services. An exhaustive built-in inventory does not bound arbitrary future mod code; the proposed owner/context interface needs extension hooks rather than hard-coded prompt-name enumeration.

## Compact prompt-family inventory for the graph board

Names below are metadata families (templates/types in parentheses only where necessary). Dynamic suffixes are genuine native labels and may have per-label override implications. `→?` means conditional descendant, `↻` correction/checkpoint/tool loop, not a guaranteed extra mutation.

| Parent | Prompt names and conditional descendants |
|---|---|
| Any ordinary prepared base | `choose_important_memories` deferred if cache needs selection; changes projection only |
| Player action | `player_action` standard tool loop or TinyBrain checkpoints →? `technique_damage_effectiveness` (or same-parent continuation), location/region generation, `npc_generation_single`, named item/family, alterations, `quest_generate`, short descriptions through tools |
| Event extraction | preparatory bounded `event_checks` technique selection → `event_checks` (`events-xml-rewards-v2` / TinyBrain `event_checks_rewards_v2`, or legacy groups); `need_bar_event_checks` combined or separate; each stage ↻ |
| Applied event changes | `alter_location`; `alter_npc`; `status_effect_generate`; `npc_generation_single`; named item/roster/family; portable/nonportable alteration; world generation/route times; `quest_generate`; `mystery_thread_check` → one `mystery_box_update` per mention with its own native tool loop |
| Quest check | `quest_check` → reward item/family generation → `quest_reward_prose` →? `slop_remover`; XP →? NPC `levelup_abilities`/`ability_attachments` |
| New quest | `quest_generate` →? detached scenery reward generation before final acceptance |
| New single NPC | `npc_generation_single` → `npc_progression_assignments[:names]` attribute priorities, `npc_ability_assignments[:names]`, `npc_alias_assignments[:names]` → native create → `npc_progression_assignments[:names]` initial skill points → `inventory_generation_<sanitized-name>` →? `equip_best` → `ability_attachments` → `starting_techniques`; conditional NPC name repair and art |
| Location NPC batch | `location_npc_generation` roster → one profile per roster NPC (TinyBrain) or full-batch standard → same assignments/inventory/attachments/techniques; quantity cloning is native |
| Region important NPC batch | `region_npc_generation` standard full batch → same assignments/inventory/attachments/techniques |
| Arrival replenishment | `hostile_presence` → native batch commit → `ability_attachments` → `starting_techniques` |
| Named Thing | `thing_generation_<request-label>` compact single roster where needed → canonical family definition/extension under inherited label →? strict scenery expansion; conditional `thing_name_regen` |
| Inventory | `inventory_generation_<sanitized-name>` compact roster → canonical family definition/extension under same label →? unresolved expansion → native place/merge →? `equip_best` |
| Container contents | `thing_generator_contents_<normalized-container-name>` roster → same-label family generation →? unresolved expansion → native container commit |
| Location Things | `location_things_generation` roster → same-label nested family authoring →? scenery expansion; TinyBrain fully resolved catalogue uses local result instead |
| Portable alteration | `item_alteration_plan_v3` →? `item_alteration_family_extension_v3` →? `item_modification_v3` |
| Nonportable alteration | `alter_thing` →? `status_effect_generate` |
| Separation explicit caller | `separate_thing` roster → same-label family generation →? scenery expansion |
| Automatic player choices | `player_ability_options` partial-card ↻ → `ability_attachments` independent drafts for offered cards |
| NPC level-up | `levelup_abilities` partial-card/progression ↻ → `ability_attachments` → native stat/skill allocation (single commit) |
| Ability attachment | `ability_attachments` existing-technique selection (if catalogue nonempty) → authoring; one standard conversation per ability or one sequential TinyBrain batch |
| Starting techniques | `starting_techniques`: one conversation per active actor; standard full roster or TinyBrain parent/child roster → one child per checkpoint; detached shared catalogue → one final batch commit |
| Location expansion | `location_generation` →? `location_name_regen` → location Things/NPC full child programs → native new exit stubs (unexpanded children); images optional |
| Pending region doorway expansion | `region_stub_locations` → member stubs → `region_npc_generation` → `region_entrance_selection`; existing region uses `region_arrival_selection` instead |
| Full region generation | `region_generation` →? `region_level_offset` →? `region_name_regen` → member stubs → `region_entrance_selection` → `region_npc_generation` |
| Route preparation | `existing_region_exit`, `region_arrival_selection`, `region_entrance_selection`, `set_travel_times` only when native route facts/candidates require them |
| Silent maintenance | API `housekeeping` → XML synthetic native tools → any relevant shared generators/alterations/quests; `faction_housekeeping` proposal/stages →? `faction_generation` → `faction_relationship_generation` → `faction_reputation_generation` → atomic factions/plans commit |
| Main quest runtime | `main_quest_generate` → `main_quest_stage` → `quest_generate`; `main_quest_check` →? next `main_quest_stage`/`quest_generate` or `main_quest_wrapup`; API audit owns actual labels/gates |
| Description repair | `short_description_<itemType>` batches for canonical missing/edited descriptions; conditional descendant of UI reads/native tools/generation helpers |
| Asset text writing | `image_prompt_generation` single/plain or batched XML; reaches location/NPC/item/family/exit/weather/faction/icon targets after their own native image gates; actual raster provider outside text graph |
| History representation | `scene_summarize` standard chunk or TinyBrain boundaries/verification/per-completed-scene → local stored summary ranges; no new world facts |
| Conditional name repair | `npc_name_regen`, `npc_name_regen_duplicate`, `thing_name_regen`, `location_name_regen`, `region_name_regen`; preserve actual accepted transcript and original identity where caller contract requires |

API-owned families that must also be visible in the assembled graph: `game_intro`, `random_event`, `creative_mode_action`, `npc_action`, `npc_plausibility`, `npc_memories`, `attack_precheck` and related attack/check assessments, `while_you_were_away`, `scheduled_event_resolution`, `player_action_interruption_rewrite`, `offscreen_npc_activity_daily`, `offscreen_npc_activity_weekly`, `plot_summary`, `plot_expander`, `improvement_prompt`, `tonal_scale_evaluation`, `plot_analysis`, `slop_remover`; explicit alternative routes include `craft_player_action`, `location_modify_player_action`, `player_action_open_container`. See companion route audit for exact gates/reachability and final metadata. No automatic standard→TinyBrain or TinyBrain→standard fallback exists after chosen-family parser exhaustion.

## Mutation timing and retry boundaries for the graph board

Draw at least two distinct edge types: **accepted prompt fact/conversation** and **committed native world change**.

- Events TinyBrain category parsing accepts structured proposals only (`Events.js:8176`); optional `afterParse` for technique selection adds read-only details (`8230`). It does not apply that category immediately. Local terminal assembly completes, need results validate, then shared application runs (`4550`, `10025`/`10143`). The next *section* can observe prior section mutations through refreshed base/accepted XML. Standard events similarly commit only after event+need output settles.
- Player-action TinyBrain differs: `api.js:30068` `afterParse` immediately executes accepted `player_action_resolution_plan` (`30085`), may run nested damage judging (`30098`) and return authoritative receipts to later checkpoints. Hidden contests also resolve mid-program (`30188` onward), and destination resolving can expand real stubs mid-render. These are live authoritative changes before final story prose or later event extraction. A fatal final prose failure is not proof earlier costs/damage/generation never happened.
- Standard native tool loops may mutate before final assistant output. Tool output caching, operation IDs and receipt pins prevent blind replay; parser retry must not reapply successful calls. Planned tool work accepted via scheduled TinyBrain is server-executed in the post-parse hook; check companion audit.
- NPC batch/Thing batch/starting-technique programs mostly hold detached accepted candidates until terminal validation; final native commits are outside parse retries. They can perform nested detached family authoring during a roster parser without committing Things. Subsequent NPC followups are incremental after actor commit, and a later attachment/technique failure does not erase a successfully spawned actor automatically.
- NPC level-up is asynchronous callback work: `Player.levelUp` (`Player.js:5417`) changes level/health immediately and calls the handler; `5435` attaches an error logger to the returned promise rather than awaiting it. `server.js:25637` coalesces active work per actor; player branch returns existing choice-state resolution with `ensureOptionsForNext:false` (`25644`), NPC branch generates. New attachments are authored before accepted progression points apply (`25768`-`25793`). Ensure a future turn owner outlives this work; freezing only an awaited route stack misses it.
- Equipment auto-selection is deferred: `Player.finalizeTurn` (`8236`) tests `#checkEquipment`, then its handler promise is not awaited (`2065`-`2074`). This is another end-of-turn descendant separate from directly awaited inventory auto-equip.
- `PromptRetryPolicy.js:5` resolves configured `ai.retryAttempts + 1` (default total often 3); `:94` loops complete/parse. Transport errors/cancellation/fatal nested execution propagate; validation errors append precise correction context. TinyBrain parses one checkpoint then `afterParse` (`TinyBrainPromptRunner.js:1124`, `:1142`). A nested family error flagged `fatalTinyBrainExecution` is not correctable by regenerating a valid roster (`server.js:28677`); its own budget already owns correction.
- `scene_summarize` and memory selection are projection changes; generated *new NPC memories/goals/dispositions* are canonical actor mutations. Do not color all background prompts as harmless representation work.


---

## Appendix B — Complete authoritative projection follow-up

# Per-prompt base-context projection audit — 2026-11-16

This follow-up audits the earlier [turn-flow audit](../../turn_prompt_flow_audit_2026-11-16.md) and conversational prompt outline against current source. Its question is narrower: **which accepted outputs actually change the rendered ordinary base, and in what form?** Persistence, a JavaScript context property, raw response XML, a task suffix and shared rendered text are distinct.

This is a static source audit, not a live-turn trace. No game implementation, configuration, save or service was changed; no model requests or game tests were run. This report and the documentation index are audit artifacts. The existing FigCraft graph was not changed by this follow-up.

## Meaning of base context and timing

Here **shared base** means text before `[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]` in `prompts/base-context.xml.njk:1021`, including the system prompt, `<gameState>`, later guidance and `<currentConditions>`. The selected task include, `<taskLocation>`, reference schemas and `<supplementalPromptHistory>` follow that boundary. Some caller-injected receipts are physically before the boundary even though they are not universally supplied by the builder.

Rows below describe a **later fresh build/render after successful commit**. Already-rendered requests and retained conversations do not update retroactively. Helpers can reuse older prepared context. Background jobs must finish and commit before a later build can show their results. Only `allNpcs` and `worldOutline` already have a general per-turn snapshot; other ordinary base fields are rebuilt. An active turn key delays index changes until the next key/reset.

A differing `locationOverride` already keeps the actual player's scene in shared context. The task's differing scene is emitted after the boundary. This corrects a claim in the old helper audit that a remote override necessarily changes the early shared actor cohort. The shared property/favor context also remains player-scoped; a remote task needs its own appropriate extra facts.

## Corrections and unexpected projection gaps

1. **Raw actor mechanics are not generally shared fields.** Actor HP/maxHP tags are commented out. Actor level/XP, attribute values/priorities, numeric skill ranks, numeric need balances/maxima, and skill-point budgets do not render. Skills are only names with rank greater than 1. Needs are configured current-threshold sentences, not balances. A change within one need tier or from skill rank 4 to 5 can leave those fields unchanged. Historical prose/notices may mention numbers, but are not complete current mechanical records.
2. **The ordinary player technique list is skipped.** The template's repertoire macro requires `character.id`; native `currentPlayerContext` does not contain `id`. Party and present NPC records do have IDs and can render their technique summaries. This is a native ordinary-builder gap, not a statement about every custom caller.
3. **Plot analysis is supplied but normally not rendered.** The template also requires `plotAnalysisHasContent`; the native builder never sets it. A repository-wide runtime JS/NJK search found the condition but no assignment. A custom caller could supply it. Plot summary and plot expander, in contrast, do render in dedicated tags despite their history-exclusion metadata.
4. **Saved exit durations do not currently reach ordinary exits.** The exit mapper omits `travelTimeMinutes`; the template defaults that missing value to `0 minutes`. Real durations can still reach task-specific travel contexts.
5. **Faction and quest records are partial.** Global factions omit directed relations/reputation tiers; player/NPC records omit faction standings/membership. Pending quest offers have no shared catalogue. Incomplete accepted quests omit paused state, IDs and most reward-fulfillment bookkeeping; completed quests leave the current list.
6. **Actor and item scope matters.** Remote actors are not full profiles. Compact item lists omit much of the authored mechanics; global item-family definitions are not a base catalogue. Pending container-generation seeds are not projected, so an unmaterialized seeded container can look empty.
7. **Caching-mode omission override has a limit.** The template ignores inventory/ability omission flags under caching, but builder-level omissions already empty the arrays. Restoring enclosing tags does not restore their content. Render-time-only flags behave differently.

These are findings, not fixes. An updates buffer that adds all raw saved mechanics would introduce information the ordinary base does not currently contain; that is a separate design choice.

## Projection key

| Key | Actual shared representation and important limits |
| --- | --- |
| **H — history** | Eligible committed text through `<olderStoryHistory>` / `<recentStoryHistory>`, with speaker/location/time/absence annotations and configured raw, line-summary or scene-summary windows. Not raw prompt logs/XML/tool dumps. System, ephemeral and diagnostic rows are excluded. Dedicated status/level notices are recent-only. Hidden notes can appear in retained raw history as `[Hidden from Player]`, but hidden rows are skipped by older summary fallback and scene-summary assembly. No guarantee a particular old note survives. |
| **A — actor** | `<player>`, `<playerParty><member>`, or `<currentLocation><npcs><npc>` according to actual scope. Name/description/class/race; statuses; qualifying skill names; abilities; inventory; needs; relationships. NPC/party additionally have IDs, death/hidden flags, disposition labels, personality/goals/AI notes and selected important memories. Player lacks several of those fields. HP/level/attributes/numeric balances omitted as above. NPC resistance/vulnerability tags are normally blank because the mapper does not populate them. |
| **T — techniques/abilities** | Abilities: current-save name, ability level and short description (full-description fallback). Party/present NPC techniques: name, stored short description and canonical ID only where ambiguity requires it. No full technique costs/checks/effects, discipline catalogue, revision pins or initialization receipts. Ordinary player technique omission applies. Pending ability options/attachment drafts absent. |
| **I — item/holder** | Player/party/present NPC inventories, local items/itemsInScene, scenery and recursively materialized contents. Current-save v3 portable lists are compact Markdown with name, rarity, absolute level, quantities, exact member IDs/counts, short descriptions, recorded values, equipped/charge/ammo/module/container state. Full mode additionally projects mapped mechanics/family IDs; compact mode omits ordinary effect/bonus/grant/mod payloads, weight/properties/family IDs and many flags. Scenery uses a separate narrower template branch. No remote-holder inventory or global family registry. |
| **S — current scene** | `<currentRegion>` name/description, conditional secrets, member-location names and connected-region names. `<currentLocation>` name/description/statuses, exit identity/direction/destination-name/description/hidden/vehicle fields, local actors/items/scenery. No general numeric difficulty/level, controlling faction, spawn settings, complete route graph or raw stub data. Exit-time mapper gap applies. |
| **W — world indexes** | `<allNpcs>` has name plus first sentence of short/full description, not IDs or full profiles. `<worldOutline>` has region/location short labels and per-location `Characters: ...` names. Both are frozen per turn key, including location membership, renames and short descriptions. They are not a full graph, faction-membership map or catalogue of stats/secrets/inventories. |
| **Q — ordinary quests** | `<player><quests>` has incomplete accepted quests: names/descriptions/levels/rewardXp/secretNotes/objective completed+optional+ordinal+description, selected reward-benefit fields, reward notes and giver. Paused incomplete quests remain but lack a paused marker. Completed quests disappear. No pending-offer catalogue, canonical quest/objective IDs, full rewards or fulfillment journals. Quest capacity is separate. |
| **M — main quest** | `<mainQuest>`: title, premise, current-stage objective/exit condition, hidden direction, hooks, role keys/names, established facts, pressure text and prominence. Enabled active story only; omitted from `main-quest-*` prompts. No full hidden truth, future stages/endings, bound role IDs, pressure deadlines or full stage history. |
| **F — factions/plans** | `<factions>` identity, descriptions, tags, goals and home-region name. Saved faction plans are a Markdown digest of role/plan/next steps/awareness constraints, explicitly future intentions. No structured directed ties, assets/violence, tier definitions or numeric actor standings. |
| **R — ownership/favors** | `<characterPropertyAndIndividualServices>`: relevant direct property owners, living recipients, individual entitlements and known provider definitions. `<repeatableFavors>`: eligible provider-qualified service IDs/names/short descriptions/status. Not all-world ownership or every locked/remote service. Current operation-context ownership/grant receipts can also render; active `favorActivation` requires explicit caller injection. |
| **C — conditions** | `<currentConditions>` world time/date/segment/season/holiday/light/weather; current represented vehicle name/description/trip flags/destination/pending-destination/remaining time; duplicated living NPC/party need sentences. No general pending scheduled-event/vehicle registry, complete vehicle routes or exact actor needs. |

## Main turn, extraction and execution

| Prompt / named stage | In shared base? | How; what does not enter automatically |
| --- | --- | --- |
| `player_action` | **H + affected fields** | Final stored passage enters H; committed tool/check/technique/movement effects affect A/T/I/S/Q/R/C only to the extent those projections expose them. Drafts, plans and complete roll/cost receipts are not general shared fields. `committedTechniqueResults` / feedback can render before the boundary only when the caller supplies them. |
| `creative_mode_action` | **H + affected fields** | Same distinction for accepted prose and actual permitted tool/Events changes; no automatic dump of its complete response or mechanics. |
| `question` | **H when stored/eligible** | Answer text, not an independent state snapshot. Common due work may separately change projected state; that is not an effect of the answer itself. |
| `generic_prompt` | **Conditional H + tool effects** | Normal `@` eligible history; `@@` rows carry history exclusion; `@@@` rows are not stored. Actual tool effects still project normally. All-entry task supplements are after the boundary and are not a new shared history block. |
| `generic_prompt_nocontext` | **No ordinary result history/state** | Its stored request/answer are marked excluded from base history; no tools. Separate common response-time work can still change shared fields. |
| `event_checks` main extraction | **Committed effects only, plus eligible H** | Proposals become ordered native mutations only after event/need validation. Resulting fields follow A/I/S/Q/M/R/C/mysteries/trackers; authored-but-unapplied XML and raw result objects do not render. Mechanical summaries enter H only if stored and eligible. |
| `event_checks` technique-reference selection / TinyBrain `technique_selection` | **No** | Chosen canonical details are task/continuation reference material, not learned techniques or performed actions. |
| `need_bar_event_checks` | **Partial A/C** | Changed threshold sentences and applicable need-status condition/mechanics. Exact balances/capacities are not ordinary shared fields. Same-threshold changes can leave shared text identical. |
| `housekeeping` | **Projected committed changes** | Relationship labels, tracker lines, supported actor/scene/quest changes, etc. Its diagnostic tracker/relationship history rows are excluded. Its current-turn pending offers and merged work history are task suffixes, not ordinary base fields. |
| `while_you_were_away` | **S/A/I/C + conditional H** | Actual direct arrivals/departures/item/need changes project by current scope; private return summary can appear as hidden raw history and public return prose as ordinary H. Absence snapshots/last-seen arrays/selection reasoning remain task inputs. |
| `scheduled_event_resolution` | **Effects + conditional H; no queue** | Successful tool mutations project normally. Happened summaries may enter hidden raw H and public prose enters H where produced. Skipped state/pending or resolved scheduler records have no shared queue block. |
| `next_npc_list` | **No** | Selection/order is conversation/task control only. Later actual NPC actions are separate. |
| `npc_plausibility` | **No independent field** | Intended action is task-local. Only actual later consequences or stored final prose reach shared state/H. |
| `technique_intent` | **No for selection; partial for effects** | Chosen attempt stays task-local. If its executor commits learning/execution, T and relevant resulting fields may change; full definitions/ratings/receipts do not appear globally. |
| `attack_precheck` | **No** | Preparatory attack decision/references only. |
| `attack_check` | **Partial effects / H** | Native applied statuses/death flags and stored final narrative/event evidence can appear. Raw HP values/roll numbers do not become ordinary current-stat fields merely because this prompt ran. |
| `technique_damage_effectiveness` | **No independent field** | Ratings remain attempt/receipt/continuation facts. Actual later effects follow their projected state paths. |
| `npc_action` | **H + affected fields** | Published NPC prose and applied Events/tools. Updated remote full profiles and omitted mechanics are not automatically added. |
| `random_event` | **H + affected fields** | Stored final event prose and native consequences. Chosen/remaining seeds and planning answers stay task/native control data. |
| `random_event_seed_location` | **No** | Saved location random-event seed catalogue is not in S or W. |
| `random_event_seed_region` | **No** | Saved regional seed catalogue is likewise absent. |

## World and character creation

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `location_generation` | **S if current; W later otherwise** | Current scene uses full location description and mapped exits/statuses/populated entities. Remote target full facts are in `<taskLocation>`/generation continuation after the boundary. W uses only short labels/character names and waits for index refresh. Difficulty/control/spawn/raw stub metadata omitted. |
| `region_generation` | **S if current; W later otherwise** | Current region description, names and enabled secrets; relevant weather in C. Full regional mechanics, status effects, difficulty offsets, faction/control and future location details do not render wholesale. |
| `region_stub_locations` | **Partial S/W** | Committed region/member/doorway data can affect region names, local exits and later W. Full stub/entrance proposal remains task/saved data. |
| `region_level_offset` | **No direct numeric field** | No ordinary regional base/average/relative level. Indirect resulting item levels may appear in I; actor numeric levels still do not render. |
| `region_secrets` | **Conditional S** | `<currentRegion><secrets>` only for the relevant current region and `regions.secrets_enabled === true`. Remote full secrets remain task-specific; not a public discovery. |
| `existing_region_exit` | **No selection; partial consequences** | A committed local link can change current exit fields. Candidate roster/selected-index rationale and full remote graph do not render globally. |
| `region_arrival_selection` | **No selection; partial consequences** | Actual linked destination/move changes S/C and eventually W. Choice details are task-only. |
| `region_entrance_selection` | **No selection; partial consequences** | Same scoped entrance/link/scene consequences; no shared entrance-choice catalogue. |
| `set_travel_times` | **Normally not correctly** | Saved minutes exist, but the ordinary exit mapper fails to supply the template field and shared exits render `0 minutes`. Task travel facts can carry actual time independently. |
| `npc_generation_single` | **Scoped A/T/I; W later** | Actual present NPCs/party receive their limited character record. Remote actors receive only frozen index name/first-sentence description and location-name placement. Generated XML is not automatically shared history. |
| `location_npc_generation` | **Same per committed actor** | Remote population does not replace the player's shared scene. Explicit task scene/profile continuation carries the richer target data. |
| `region_npc_generation` | **Same per committed actor** | Region association does not expose every remote NPC profile/mechanical sheet in shared base. |
| `hostile_presence` | **Scoped A/T/I + W later** | Spawned local NPC records/hidden/death fields and initialization projections. Native hostility/faction membership/deficit/danger rolls are not independent ordinary actor fields. |
| `npc_progression_assignments` — priority phase | **No direct fields** | Attribute/skill priority lists and numeric attributes do not render. Consequences matter only where they alter another projected field. |
| `npc_progression_assignments` — skill allocation | **Partial A** | Only resulting skill names with rank >1. Exact ranks/points/budgets/priorities absent. A 4→5 rank increase can leave the base unchanged. |
| `npc_ability_assignments` | **Scoped T after application** | Applied ability summaries for player/party/present NPC, not remote full repertoires or raw ability-generation XML. |
| `npc_alias_assignments` | **No alias list** | Aliases affect resolvers/task lookups but do not have an ordinary shared field. |
| `npc_name_regen` | **Scoped name; W later** | Final canonical displayed name changes relevant A; frozen W may retain its old/absent name for the turn. Repair reasoning/alias rewiring absent. |
| `npc_name_regen_duplicate` | **Same** | No separate shared duplicate-resolution transcript. |
| `alter_npc` | **Only modified projected A/T/I fields** | Text/personality/goals/relationships/needs/abilities/status summaries/inventory can change. HP, numeric stats, level, aliases, full attachment/status recipes and faction membership remain omitted. |
| `alter_location` | **Scoped S; W later** | Current scene mapped description/exits/statuses/items/etc. Remote full changes remain task-local unless relevant short labels change W after refresh. Image invalidation is not a shared textual fact. |

## Items, equipment and character progression

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `inventory_generation_<actor>` — roster/expansion | **I after commit** | Only actual records in rendered holders. Approved roster/detached candidates are not inventory. Remote NPC inventory is not globally listed. |
| `thing_generation_<label>` | **Scoped I/S after commit** | Final surviving stack IDs/counts/description/value/placement, rather than simply requested names or complete response XML. |
| `location_things_generation` | **Local I/S; remote task-only** | Actual local portable/scenery lists; remote target details can be shown after the boundary. W has no per-location object catalogue. |
| `thing_generator_contents_<container>` | **Recursive I after materialization** | Actual contents only where the parent container/holder renders. Pending seeds/unresolved generation status are omitted; an unmaterialized seeded container can look empty. |
| `item_family_generation` / `item-family-v3` | **No global family catalogue; partial I** | Authored family/tier only shows through committed instantiated items. Compact lists omit detailed effects/bonuses/grants/recipe/raw scaling; uninstantiated rarity extensions may leave base unchanged. |
| `item_alteration_plan_v3` | **No for the decision itself** | Final committed selected-quantity/tier/level/design changes affect I. A plan is not a separate shared field. |
| `item_alteration_family_extension_v3` | **Only instantiated I** | Missing tier definition alone is not shared. Full/compact item rules govern any resulting instance. |
| `item_modification_v3` | **Partial I after commit** | New identity/tier/description/state usually visible; mechanics-only changes can be invisible in compact mode. |
| `alter_thing` | **Scoped I/S** | Final mapped Thing/scenery fields; neither arbitrary metadata nor every authored mechanic is dumped. |
| `separate_thing` | **Scoped I after commit** | Resulting source/output quantities, IDs, holders and merges. The separation allocation/recipe itself stays task/operation data. |
| `thing_name_regen` | **Scoped I** | Final displayed item/scenery name, not a global item-name registry or repair transcript. |
| `equip_best` | **Equipped I + derived A/T** | Equipped-slot annotations and effective status/known-technique summaries where applicable. Exact gear bonus totals/raw attributes/HP are not independent shared fields. |
| `status_effect_generate` | **No for a definition; partial when attached** | Active actor/location statuses render name/description/duration. Only need-level statuses add their structured numeric conditional mechanics. Full-mode items have additional mapped effect data. No global status-definition catalogue. |
| `player_ability_options` | **No pending options** | Draft cards/attachment previews do not enter current abilities. Later applied choice changes T and effective statuses. |
| `levelup_abilities` | **Scoped T/A, not raw level/stats** | Accepted applied new abilities/statuses/grants; qualifying skill names may change. Current actor level/XP/attribute numbers/point allocations remain absent; eligible recent level notices are historical H only. |
| `ability_attachments` — reference selection | **No** | Read-only selected canonical techniques/revisions remain task/continuation facts. |
| `ability_attachments` — authoring | **Partial after application** | Effective status descriptions/durations and party/local NPC granted technique summaries. Pending previews/full recipe/revision pins absent; player repertoire gap applies. |
| `starting_techniques` | **Partial T after final batch commit** | Party/present NPC name/short-description repertoires, optional ambiguous IDs. No global disciplines/definitions/full costs/effects/initialization receipts; remote repertoires absent; ordinary player list currently skipped. |

## Quests, factions, ownership and favors

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `quest_generate` | **Q only once installed** | Ordinary new candidates are pending offers and absent from shared Q/history; system offer cards are excluded. Acceptance attaches Q. Main-quest stage quests attach directly; same-name existing quest may update. Pending-offer details are explicitly supplied only to relevant tasks such as housekeeping. |
| `quest_check` | **Q after application, not raw findings** | Applied partial objective completion changes objective booleans; completed quests disappear. Paused incomplete quests remain without a paused label. Complete checker XML/reasons/short summaries are not automatically shared state. |
| `quest_reward_prose` | **H; reward effects elsewhere** | Published reward prose in H. Actual currency/items/party/ownership/favors change their own projections. No complete shared reward journal, pending delivery ledger or numeric faction-standing field. |
| `main_quest_generate` | **M after active commit** | Compact current-stage guidance only, not full hidden truth/future stages/endings. |
| `main_quest_stage` | **M + attached Q + stored H** | Current objective/direction/hooks plus incomplete stage quest; stored stage prose enters H. Full stage linkage, seed/reward proposal and future plan remain task/saved state. |
| `main_quest_check` | **M/Q after native updates** | Current stage, established facts, bound role names, pressure text and prominence; stage advancement can replace Q. Full replan/evidence/deadlines/endings not shared. M is omitted from main-quest prompts themselves; their full GM state is after the boundary. |
| `main_quest_wrapup` | **H and disappearance of M** | Stored conclusion enters H; completed active storyline no longer has the ordinary M block. No full private ending/outcome journal. |
| `faction_generation` | **Partial F after commit** | Canonical identity/descriptions/tags/goals/home-region name. Full assets, violence, directed ties, tiers and artwork omitted. |
| `faction_relationship_generation` | **No structured faction edges** | May influence later native consequences/descriptive facts, but no ordinary relationship matrix in F. Full directed ties are explicit faction-authoring/maintenance inputs. |
| `faction_reputation_generation` | **No tier definitions/standing values** | Can indirectly alter eligible R rows; numeric tiers/standing are not globally rendered. |
| `initial_faction_standings_generation` | **No direct standing field** | Saved actor standings may change R eligibility. This setup prompt is adjacent to normal turn flow. |
| `faction_housekeeping` | **F plans + compact new factions** | Saved Markdown role/plan/next steps/awareness digest and committed faction records. Worksheets/proposals, assets/ties and pending developments remain bounded maintenance input/transcript. Plans explicitly do not establish accomplished events. |
| `faction_favors_backfill` | **Eligible R only** | Newly saved service definitions can add compact unlocked service rows. Locked definitions/full tier/perk/effect catalogues are not global F fields. |
| `faction_favor_regeneration` | **Eligible R only** | Updated visible service name/short description/status; full faction favor mechanics stay specific to activation/authoring unless another projection supplies them. |
| `individual_favor_regeneration` | **Relevant R** | Current entitlements/relevant provider definitions have richer descriptions, presence, cooldown, target/effect fields; unrelated remote providers remain absent. Provider-directory rows omit targetPrompt even though entitlement rows include it. |
| Ownership / individual service grant operations inside supported prompts | **Relevant R + current-context receipts** | Current local/containing-region/pending-doorway property owners and current player's entitlements. Operation-scoped ownership/grant receipts render when available; not every saved operation or property worldwide. |
| Favor activation associated with a turn | **Caller-injected block + projected effects** | Foreground caller supplies `<favorActivation>` with exact service/target/already-applied receipts/reaction. Builder does not attach that activation to every later request. Native cooldown/contents/need/travel consequences affect R/I/A/C/S within their projection limits. |

## Continuity, history, formatting and adjacent prompts

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `mystery_thread_check` | **Active mystery projection after commit** | Changed active thread status/summary/constraints/boxes and capacity; resolved threads leave the active list. |
| `mystery_box_update` | **Conditional active mystery projection** | Attached unresolved boxes' ID/name/keys/text under capped active threads. Standalone/unattached boxes and complete hidden planning transcripts are not universally rendered. |
| `mystery_box_cleanup` | **Removal/resolution/capacity changes** | Resolved boxes disappear, active/capacity state recomputes. Unbounded cleanup candidates are task-only. |
| `offscreen_npc_activity_daily`, `offscreen_npc_activity_weekly` | **Hidden raw H + actual scoped movement** | Stored activity summary may appear with hidden label; actual moved actor affects local cohort and W only at its next refresh. Remote full actor state absent. A report's claimed `[Moved]` is not proof movement committed: per-actor movement errors can be caught before report storage. |
| `npc_memories_<actor>` | **Selected local/party memories + A** | Only selected important-memory strings, goals and disposition labels for projected actors, not complete remote memory stores/raw XML. New canonical memory may not be chosen. |
| `choose_important_memories` | **Yes, projection change only** | Changes which existing memory strings later builds render. Does not change canonical memories and does not retroactively alter an already-rendered request. |
| `supplemental_story_info` | **Hidden raw H** | Stored story notes, no dedicated shared story-notes block. Hidden summaries can drop from older summary/scene-summary projection. |
| `plot_summary` | **Yes: `<plotSummary>`** | Latest nonempty stored content/summary selected independently of ordinary history exclusion/windows. No self-prompt exclusion on this tag. |
| `plot_expander` | **Yes: `<plotExpander>`** | Same latest-text path. This is story guidance, not an enacted-world-event claim. |
| `plot_analysis` | **Normally no, current flag gap** | Builder supplies analysis, but unset `plotAnalysisHasContent` suppresses its ordinary tag. If explicitly enabled by a custom caller: thread/complication descriptions and focus/main-quest markers, not the whole saved object. |
| `tonal_scale_evaluation` | **Yes: `<tonalScaleEvaluation>`** | Latest metadata text plus “N turns ago”; omitted from tonal-scale-evaluation itself. Its diagnostic history row remains excluded. |
| `improvement_prompt` | **No** | Administrative suggestions are hard-excluded diagnostic history and have no dedicated base tag. |
| `summarize_batch` | **Yes: H representation** | Changes selected per-entry summaries according to summary mode/windows; does not add new events. |
| `scene_summarize` | **Yes: H representation** | Scene ranges/summary/details/quotes/time/absence annotations replace covered history. Hidden note rows are not ordinary scene-summary content. |
| `slop_remover` | **Final stored text only** | H changes only if cleaned prose is committed/replaces a stored passage. Editing draft/diagnostics are not additional shared facts. |
| `<original_label>_rerun` | **Final stored text/effects only** | Accepted replacement passage in H; no separate shared retry transcript. Already committed mechanics retain their own projection/receipt handling. |
| `player_action_interruption_rewrite` | **Final H + existing event consequences** | Updated stored player narrative includes interruption; original XML, timing breakdown and rewrite drafts stay task-only. |
| `short_description_<type>` | **Type/scope-dependent** | Compact item/ability text; local/party technique summary; global NPC first-sentence description; W region/location labels; faction shortDescription. It does not replace full local NPC/location/region descriptions. Frozen W delays its index effects. |
| `image_prompt_generation` | **No ordinary shared asset fields** | Image prompt text/IDs/files/variants are not rendered by ordinary actor/item/scene sections. |
| `scene_illustration_prompt` | **No ordinary shared asset fields** | User-triggered image instructions/artwork are not shared narrative facts by themselves. |
| `game_intro` | **Stored H + actual initialized projections** | Opening prose and actual setup consequences only. No raw generation transcript. |
| `craft_player_action` | **Stored H + committed I/A consequences** | Crafting narrative/results and actual rendered-holder changes, not complete crafting allocations/recipes. Adjacent operation scope. |
| `location_modify_player_action` | **Stored H + scoped S/I consequences** | Actual committed mapped changes; full modification task/plans absent. Adjacent operation scope. |
| `player_action_open_container` | **Stored H + materialized I** | Accepted opening passage and actual contents/holder state; pending seed plan not shared. Adjacent operation scope. |
| `story_authoring_decision` | **No for the decision itself** | Proposed protagonist action/choice remains mod task state. Submitted ordinary gameplay later contributes eligible action/prose/effects. Mod-authored base contributions, if enabled, are a separate explicit extension. |

## Shared fields without their own prompt

Tracker mutations render `<trackers>` lines with id/name/type/value/hidden/relative-lastUpdated/guidance/note; their diagnostic update entries are excluded from H. Time ticks/weather/vehicle arrivals/status expiry/actual movement/equipment callbacks/corpse cleanup can change the same projections without issuing a prompt. Scheduling a pending event, changing actor raw stats, or consuming a random seed need not change shared text at all.

Thus a future frozen-base buffer should distinguish (a) changed shared projected facts/guidance, (b) new eligible published or hidden evidence, (c) representation-only changes, and (d) necessary authoritative task facts that were never in the shared base. These sets are not interchangeable. Full raw mechanics, pending offers, catalogue definitions and scheduler queues should not be presumed existing base content merely because a downstream task needs them.

## Source anchors and review evidence

- `server.js:8250` builder, `:9201` player projection, `:9278–9383` local/party actors, `:10374–10441` returned context, `:10463–10502` player/shared scene versus task override, `:10857` preparation; full entity and task projections are separate.
- `server.js:1738–1892`, `:5039`, `:8606–8677`: world labels, all-character index and per-turn freeze.
- `prompts/base-context.xml.njk:2–20` need-status and technique macros; `:211–251` indexes/factions; `:259–550` region/location/actors/items; `:554–815` player/quests/party; `:826–919` plot/main quest/mysteries/trackers/favors/history/guidance; `:922–1011` conditions; `:1021–1071` boundary and task tail.
- `Player.js:6159–6193` need sentences; `:3722` incomplete quest getter; `ItemContextProjection.js` compact/full actual-holder formatter; `_includes/item-context-v3.njk` native dispatch.
- `api.js:4174–4200` task-only pending offers; `:11100–11290` excluded stored plot rows; `:11932–12008` hidden supplemental notes; `:29471` active favor injection; `:40430–40668` favor authoring/regeneration.
- `_includes/main-quest-block.njk`, `MainQuestService.buildBaseContextBlock`, `_includes/faction-housekeeping-plans.njk`, `_includes/character-property-favors-v2.njk`, `_includes/faction-favors-rewards-v2.njk`, `RewardPromptContext.js` specify the exact compact quest/faction/right/service fields.
- `base_context_history.js` hard diagnostic exclusions versus ordinary history policy; `server.js:9850`, `:9992` hidden summary omissions and `:10322–10356` dedicated latest plot scans.

Independent source-review notes retained in `tmp/base-projection-entities-audit.md`, `tmp/base-projection-quests-audit.md`, and `tmp/base-projection-continuity-audit.md`. The coordinator independently checked the missing player ID, unset plot-analysis flag, omitted exit minutes, pending-offer injection, item modes, current-scene override, and plot/history paths. No rendered live-model prompt or deployed-process behavior was claimed as newly measured.
