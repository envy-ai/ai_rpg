# Live cache watch, second session — 2026-11-14

Post-activation watch: **20:02:20–20:22:20 UTC (15:02:20–15:22:20 EST)**.
Status: complete; final drain at 20:25:44 found no additional requests. No watcher
remains running. The watch was
requested at 20:01:54; offsets were initialized at 20:02:20 while a player action
that started at 20:00:41 was already in progress. Its earlier requests are context,
not part of the new aggregate.

## Findings at a glance

- **94 in-window native requests:** 85 application attempts plus 9 primes;
  **94.93% input-token reuse**. Nine significant rereads account for **94.197 s
  (1.57 minutes)** of native prefill; all warm/cold requests total 160.247 s.
- **Main new fix candidate:** the standalone technique-damage judge displaces a
  warm parent. The in-window return rereads 53,269 tokens in **17.429 s**. A second
  17.713 s occurrence just before the watch is documented separately and excluded
  from these totals. Judge inside the active TinyBrain transcript, preserving
  its before-roll validation and sequential mechanics.
- **Prior fixes visibly held:** event/mod schema appears once, task-side; image
  selected memories match ordinary context; current player input appears only
  task-side. Ordinary TinyBrain checkpoints retain their rendered base text.
- **Most other large rereads reflect genuine changing combat state:** stamina,
  durations, loot and death. One initial miss follows a confirmed game-load
  reverting earlier scene state. Late volatile-state layout remains a possible
  optimization, with semantic work required.
- **No controlled speedup percentage:** this window has combat/redo/image work,
  unlike the preceding location/NPC-generation-heavy watch. The lower count and
  prefill total are not a measured saving from the deployed fixes. Level-up,
  NPC-name repair and inventory-roster fixes were not exercised here.

## Scope and method

Read-only analysis of newly appended completion timings, Strata termination
traces and native prompt/cache logs. Baseline offsets: timing line 2546, trace
line 33696 and native line 175023. Source logs are retained; incremental extracts
and correlation results are under `tmp/cache-watch-2026-11-14-session2/`.

Use the same significance rule as the [previous watch](prompt_cache_watch_2026-11-14.md):
at least 30,000 newly read tokens or three seconds of native prefill, plus notable
repeated avoidable transitions. Small warm stages are summarized together.
Separate priming prefill, real-request prefill, queue/preparation, generation and
retry time. Do not infer cache loss from latency or parking warnings alone.

Check whether the deployed fixes preserve canonical prefixes, native naming
continuations, image memories and task-reference ordering. Judge further
opportunities as expected, avoidable, potentially reducible or uncertain, keeping
necessary game facts and the user's no-bulk-standard-base constraint. Earlier
history-annotation work remains deferred. Different gameplay from the previous
watch is not a controlled benchmark and does not establish a percentage saving.

## Observations

| UTC start | Request / stage | Prompt tokens | Reused / read | Native prefill | Evaluation |
| --- | --- | ---: | ---: | ---: | --- |
| 20:02:28 | Event-check prime, player request `request_173063` | 62,088 | 20,912 / 41,176 | 13.505 s | **Expected state invalidation; potentially reducible suffix cost:** real NPC need/status/duration changes occur inside location context. History and selected memories remain identical. |
| 20:02:41 | Event check, actual first task | 75,974 | 62,081 / 13,893 | 4.711 s | **Legitimate first-use task/reference work:** one event/mod schema is entirely after the boundary; the shared base is reused. |
| 20:03:10 | Quest-check prime, same turn | 61,414 | 20,912 / 40,502 | 11.860 s | **Expected state invalidation; potentially reducible suffix cost:** defeated drone's loot moves into the scene, then death/status/need facts change. Do not retain stale combat state. |
| 20:07:37 | Next player action `request_174081`, shared-context prime | 60,931 | 20,912 / 40,019 | 11.730 s | **Expected rollback/load state transition:** a logged game-load restores earlier scene/history. New input stays task-only; the exclusion fix holds. |
| 20:08:27 | Player checkpoint 12 after technique judge | 74,181 | 20,912 / 53,269 | 17.429 s | **High-confidence reducible helper context switch:** a standalone damage judge displaces a warm parent that cannot park. Same candidate as the separately documented pre-watch incident. |
| 20:09:44 | Event-check prime, `request_174081` | 62,298 | 20,912 / 41,386 | 14.123 s | **Expected combat/need change; potentially reducible layout cost:** first difference repeats Energized→Fully Energized in current-location NPC status. History/memories stay identical. |
| 20:09:58 | Event check, actual first task | 76,341 | 62,291 / 14,050 | 4.859 s | **Task/reference work:** shared base reused; schema/prose payload follows boundary. |
| 20:10:29 | Quest-check prime, same turn | 61,517 | 20,912 / 40,605 | 12.657 s | **Expected item transfer; potentially reducible layout cost:** the recovered data cube leaves scene items before later death/need changes. History/memories stay identical. |
| 20:11:02 | Image writer, actual task | 70,350 | 61,679 / 8,671 | 3.323 s | **New task/transcript work:** shared base warm; image instructions/prose larger than first batch. |

Native lines 175030 and 175034; prime termination trace 33699, response
`chatcmpl-3dc717a00a8746939dbf3547`. Parent `completion_702591` records 15.794 s
preparation (including priming) and 4.819 s main TTFT. Its system/schema context
will be compared directly rather than inferring cause from the timing alone.

The quest prime is native 175073 / trace 33710,
`chatcmpl-d51e39c58b9f45ddbfe195b0`, parent `completion_702601`. Its actual request
reuses 61,407 of 62,600 tokens; 1.887 s main TTFT is separate from 12.062 s of
preparation containing the prime. The first image-writer prime afterward takes
under three seconds and following identical-base primes take roughly 80 ms;
image requests with 12–17 s preparation are predominantly queued, not equivalent
new cache misses.

**First event assessment.** Systems match the preceding player action. The first
generation difference is character 95,055 inside a current-location NPC status:
Digital Parasite Larva changes from Energized (+5%) to Fully Energized (+10%).
A drone effect's remaining duration changes 3→2 and another temporary effect
expires. Older history (36,147 characters) and selected-memory blocks (5,422
characters) are byte-identical. These are actual need/status/time changes before
the later history append, not the previous image-memory projection defect or
early-history annotation churn.

**Quest assessment.** The first changed region, at generation character 81,001,
is current-location items: five loot stacks move from the defeated drone's
inventory into the scene. The drone then changes to dead/deceased, with other
authoritative need/party changes. Both history blocks and selected memories
match the preceding event prompt. Quest logic must see the new state. Moving
volatile combat/loot facts later could preserve more unchanged bulk, but is a
larger layout change requiring semantic checks; more parking memory cannot reuse
text after these changed facts.

**Deployed fixes exercised.** The event checkpoint contains exactly one event
schema and one registered-mod schema, both beyond `BASE_CONTEXT_END`; neither
appears in the 250,035-character shared base. The schema starts at task-tail
character 1, with checked prose/instructions later. The roughly 13.9k newly read
tokens therefore belong to this new task payload, not a repeated shared-base
schema inconsistency.

Quest→first image prompt shares system text and all selected memories (5,422
characters), current-location projection (30,095) and party context (73,740).
Only the new 1,095-character player-turn event summary is appended late in recent
history; neutralizing it leaves equal bases apart from three trailing blank
lines. The former empty-image-memory mismatch did not recur. The observed
`/c/tmp` session restore completes in 0.934 s; it is distinct from model prefill.

**Reload transition, verified.** The new initial player base is byte-identical
to the earlier 20:00:41 action (245,409 characters), rather than its later
post-combat image base. It restores living drone state, its prior inventory and
status durations, and earlier recent history. The server journal confirms runtime
generation advancing for `game-load` at **20:04:33**, followed by save hydration
at 20:04:43. This explains the apparent rollback; it is not evidence that the
fixed builder spontaneously reverted game state. The new current input appears
zero times before the boundary and once in its task `playerAction`, verifying
the scoped duplicate-input removal on an actual request.

**In-window damage-judge recurrence.** Parent checkpoint 11 is warm: native
175166 reuses 74,132 of 74,332 tokens, reading 200 in 0.642 s. The judge
`completion_703504` (trace 33734, native 175171) then evaluates a standalone
876-token prompt with zero reuse, taking 1.295 s and generating 16 tokens.
Native 175170 refuses a 1,875 MiB parent snapshot; 175175 skips parking the
891-token helper result; 175176 restores only a 20,912-token checkpoint.
The next parent checkpoint `completion_703505` rereads 53,269 tokens in
17.429 s (175177; trace 33735), followed by a warm 105-token/0.475 s checkpoint.
This occurrence **is included** in session-two totals; the earlier incident below
is not. It supports the same native wrapper/continuation improvement without
changing any damage decision or combat mechanics.

The redo's second event transition repeats the first difference at character
95,055: Energized→Fully Energized, with systems/older history/selected memories
identical. Event→quest now first differs at character 79,709 when the Beta Version
Patch Note Data Cube leaves location items. These are new authoritative facts,
not a recurrence of the old history-split or image-memory projection bugs. The
exact comparisons are in the temporary `redo-prefix-comparisons.json` extract.

## Pre-watch context, excluded from aggregates

The action already in progress contains a concrete context-switch opportunity:

| UTC | Transport | Native evidence | Assessment |
| --- | --- | --- | --- |
| 20:01:20 end | Player checkpoint 11 | 74,691 input; 70,112 reused; 4,579 read in 2.048 s (native 174899) | Warm parent context. |
| 20:01:22–23 | Technique damage-effectiveness judge | Standalone 763-token input, zero reuse, 1.093 s prefill (174904; trace 33667). Previous 1,882 MiB conversation cannot park (174903). | Small helper changes system/context and displaces the live parent. |
| 20:01:25 return | Player checkpoint 12 | Only a 20,912-token checkpoint restored (174908); 76,805 input, 55,893 reread in 17.713 s (174909; trace 33668). | **High-confidence reducible context-switch cost**; includes legitimate new checkpoint-tail work, so not all 17.713 s is a guaranteed saving. |

`TechniqueDamageEffectiveness` currently dispatches bespoke standalone system
and task messages. The existing `BaseContextTaskPrompt.wrapTaskInBaseContext`
integration, already used by ability/technique authors, can retain its precise
judging rules and per-effect/target facts as a task while sharing the canonical
base/system. The actual retained parent conversation would preserve even more
task-tail context if passed through a native continuation seam; its current
callback supplies facts/environment, not that transcript. Preserve ordered 1–5
ratings, ordinary attack rules, strict XML validation/correction, signature
freshness checks and the existing before-roll/mutation boundary. No damage
mechanics or necessary assessment should be omitted. This incident precedes
collection and is not included in the new watch's counts or prefill total.

This candidate covers technique damage, including weapon-based techniques and
known-technique attack interception. Ordinary weapon attacks use their existing
resolver/check path; `DamageEffectiveness` itself is validation/multiplier math,
not another model request. The helper uses a strict domain parser and expected
`damageEffectiveness` root with tools disabled, rather than a separate XML schema
file. An offline prefix/metadata/parser regression should precede any authorized
live comparison. The whole 17.713 s return includes new parent instructions, so
it is not a measured promise of that exact saving.

## Running assessment

Sampling and prompt comparisons were read-only: no gameplay, cache, configuration
or restart actions were performed. The user separately requested the queue-policy
correction and proposed in-conversation judging during the watch; their source
work is recorded below and has not been activated during this measurement.

## User-requested TinyBrain policy verification

During the watch the user requested that base text remain cached across a run
and that a TinyBrain prompt retain its queue position until finished.

**Base text is already retained.** The native runner captures the initial text
before its program marker once, then rerenders only the family program after
assignments. Checkpoints and retries append instructions/results to the retained
transcript. Required post-parse tool results do not rebuild that base. Separately
rendered event sections intentionally refresh current state between programs,
retaining accepted answers and receipts. Application text retention does not
guarantee provider cache retention after a standalone helper.

**The current same-model queue reservation is already held.** The runner's outer
reservation owns the whole program through checkpoints and retries. In observed
`request_174081`, player checkpoints 1–40 run from 20:07:36 to 20:09:36 without an
unrelated prompt starting; the required technique judge is its nested child.
Images start only after 20:10:58. Required child work must stay in that reservation
so results awaited by the parent can complete. Independent models/free serving
slots retain their existing separate capacity.

Source inspection found a latent edge case: deliberately deferred memory/image
work can inherit an explicit nested async owner, letting independent work join
the parent or retain a released token. The user authorized tightening this queue
policy. The focused source correction now detaches known independent job and
memory-selection scheduling without releasing parent permits. Image-batch
requests capture their native execution scope, batch only with compatible scopes
and restore that scope at dispatch; the global flush itself is detached. Required
awaited writers therefore remain parent-owned while independent work queues.
Foreign/stale ownership fails explicitly. All **78 affected tests passed**, with
focused review finding no concrete blockers. Evidence: `tmp/detached-affected-tests.log`.
No deployment, restart or runtime configuration change occurred during sampling.

## TinyBrain judge integration — source complete

The user asked whether the damage judge can become part of the TinyBrain prompt.
It can use the existing per-technique pre-roll assessor callback with the actual
active player-action transcript. Commands must remain sequential: an earlier
technique may change the next target's statuses, resistances or resources. Do not
prepare every plan command in advance or throw a fake parser error to suspend
mechanical execution. Preserve native rating validation, signature/epoch checks,
correction/cancellation, ignored blocked actions and committed-prefix receipts.
Standalone paths without an active parent transcript remain available.

The focused integration is implemented separately from watch sampling. Active
TinyBrain player-action resolution plans pass their actual retained transcript,
parent routing/queue and prompt log into the existing per-technique assessor.
Each accepted judge question and real answer remains with a stable retained key;
each completed command receipt is appended before judging the next technique.
Pending-suffix corrections retain these exchanges without replaying committed
commands. Native plan parsing already converts recognized technique attack shims
to the same `useTechnique` path; NPC actors within those plans are covered too.

No `TechniqueService` phase was reordered. Exact ordered 1–5 ratings, signature
checks, parser correction, cancellation and ignored/no-damage paths remain native.
Other entry points without this active player-plan transcript keep the standalone
assessor. Facts use nested XML, including ordered lists and explicit scalar/empty
distinctions, rather than JSON. Parent logs retain the judge attempts/corrections
without repeating the full base. No standard-base data or extra base rendering
is introduced.

Verification passed: 174 broader service/context tests before the final XML-only
formatting adjustment, then 43 focused XML/plan/intent checks afterward, plus a
real native reservation/schema integration test with a mocked provider. That
test dispatches parent→judge→next parent using the same captured prefix/system,
and dispatches a detached unrelated request only after owner release. Counts
overlap and must not be added. Source/template syntax and focused reviews pass.
Artifacts: `tmp/technique-judge-affected.log`, `tmp/technique-judge-xml-tests.log`,
`tmp/technique-judge-native-integration.log`.

Both this change and the deferred-job ownership correction were activated after
the watch through the separately authorized restart recorded below. No runtime
activation occurred during sampling. Savings remain to be measured; observed
historical reread times are not a benchmark promise.

## Authorized activation and state verification

After the user's approval, the current game was saved as
`2026-11-14T20-42-08-145Z_Luminex_Online_-_HD_Anime-Exis-Server_Graveyard-char_exis-mwgvg7m9`.
The game service restarted at 20:44:52 UTC with PID 3949659; its managed Strata
was started through the existing local-LLM controller, and that new save was
loaded through the native save API.

The first Strata startup failed its generation probe with `probe_http_400`;
the engine log reported `verify: instantiate: out of memory`. Idle ComfyUI still
held 13,490 MiB of GPU memory despite its Cache Monitor release hook reporting
success. A one-time native `/free` cleanup released its loaded models (562 MiB
remained), and the managed Strata startup retry succeeded. No runtime profile,
memory budget or cleanup implementation was changed.

Verification found Exis in Server Graveyard, with name, level and health matching
the save. All 2,342 history entries retained their IDs, order, content, summaries
and parent/location links, with no duplicate IDs or added rows. The world clock
matched day 123, minute 109; saved and restored pending quest offers were empty.
The local-LLM controller reported Strata running with no error. Operation and
verification artifacts are in
`tmp/cache-watch-session2-activation-2026-11-14/`. No gameplay action or live
latency benchmark was run during activation.

## Correlation and limitations

`tmp/cache-watch-2026-11-14-session2/attempts.json` and `summary.json` retain exact
counts and native line references. All 95 raw captured native summaries match
termination traces in order by prompt-token count; one request started before
the initialized boundary and is excluded, leaving 94 in-window requests. Main
response IDs match application timing rows. Scope is by request start time;
pre-watch incidents are explicitly separate. Source comparisons concern rendered
text, not a complete provider wire hash or exact tokenizer/checkpoint inventory.
