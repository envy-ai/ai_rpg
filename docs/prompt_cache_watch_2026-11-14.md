# Live prompt cache watch — 2026-11-14

Observed requests starting **18:38:14–18:58:14 UTC (13:38:14–13:58:14 EST)**.
Status: watch complete. Final extraction at 18:59:20 includes an in-window vision
request that completed at 18:58:16. No watcher remains running.

## Findings at a glance

- **Level-up context changes:** 22.300 s outgoing plus 25.664 s returning to an
  identical ordinary base. Preserve canonical history/player projections and
  put level-up facts only in the task. This is the largest clear cohort mismatch.
- **Standalone NPC-name repair:** a warm identical base becomes cold after a
  733-token helper; returning costs 24.504 s prefill. Its native helper already
  accepts retained conversation messages, but this caller omits them.
- **Image writer:** omits ordinary selected NPC memories, producing a 14.865 s
  prefix rewind. Apply the existing synchronous cached-memory projection.
- **Duplicated in-flight input:** a 153-character history insertion, repeated in
  the task, changes an otherwise identical base and precedes 4.869 s prefill.
- **Repeated task material:** duplicate origin-location blocks, catalogue text
  after mutable task-location inventories, and event-only schema inside the base
  are concrete compaction/ordering candidates. Their full token counts are not
  wholly removable savings.
- **Genuine changes remain:** new NPC goals, status effects, exits and appended
  prose require evaluation. Checkpoint spacing appears to amplify some rereads.
  Historical absence-annotation churn is documented but remains deferred under
  the earlier instruction about early history changes.

Across **217 native requests** (191 application attempts plus 26 primes),
**95.38% of input tokens were reused**. Nevertheless **23 significant rereads
spent 274.364 seconds (4.57 minutes) in native prefill**. All requests together
spent 413.973 s prefilling, including normal warm per-request overhead. These
are observed costs, not guaranteed or additive optimization savings.

## Method

Read-only observation of application completion timings, Strata termination
traces and native cache/prefill logs. No gameplay requests, configuration changes,
cache manipulation, prompt changes or restarts are performed. Source logs are
preserved. Analysis offsets and extracts live in `tmp/cache-watch-2026-11-14/`.

The watch starts after native line 172242, completion-timing line 1973 and
termination-trace line 33043. Earlier requests are background context, not watch
results. UTC timestamps identify requests; native line numbers identify token and
prefill evidence. Priming requests are included: their prefill is classified as
preparation in the main completion timing and must not be mistaken for queue wait.

Record misses that read at least 30,000 new tokens, prefill for at least three
seconds, or otherwise show a repeated avoidable transition. Smaller warm
continuations are summarized together. Separate measured prefill from output,
retry and queue time. Mark inferred causes and uncertain correlations explicitly.

Assess each significant miss as **expected**, **potentially reducible**,
**avoidable**, or **uncertain**, with a short reason and concrete next check when
needed. Cache reuse percentages alone do not establish avoidability; changed
history/scene facts, cold startup and unavailable checkpoints matter.

## Observations

| UTC start | Request / stage | Prompt tokens | Reused / read | Native prefill | Evaluation |
| --- | --- | ---: | ---: | ---: | --- |
| 18:40:57 | Player action `request_173057`, shared-context prime | 77,421 | 50,348 / 27,073 | 10.073 s | **Expected invalidation; potentially reducible cost:** a party NPC gained a goal. Checkpoint/layout granularity may amplify the suffix reread; keeping stale goals would be incorrect. |
| 18:42:18 | Same turn, event-check shared-context prime | 85,258 | 33,964 / 51,294 | 17.525 s | **Expected state invalidation; reducible layout inconsistency:** the “Full” effect disappears early in player/party context. Event-only schema also changes the supposedly shared base. |
| 18:43:03 | Same turn, quest-check shared-context prime | 77,326 | 33,964 / 43,362 | 14.644 s | **Expected invalidation; potentially reducible cost:** a discovered exit changes current-location context before the large unchanged player/party blocks. |
| 18:43:26 | Same turn, plot-analysis shared-context prime | 77,679 | 66,732 / 10,947 | 4.684 s | **Expected history append; potentially reducible checkpoint amplification:** the fresh event summary is appended late in recent history. |
| 18:45:58 | Next player action `request_173058`, shared-context prime | 77,727 | 66,732 / 10,995 | 4.869 s | **Avoidable base-key change:** the new input appears inside primed history and again in the task. Keeping only the in-flight copy task-local could preserve this otherwise identical base. Exact savings remain unmeasured. |
| 18:47:17 | Same turn, location-generation prime | 78,047 | 33,964 / 44,083 | 14.638 s | **Expected late-history append; potentially reducible rewind:** only final travel narration is added to the logged base; no early scene rewrite. Retained checkpoint positions are unlogged. |
| 18:47:31 | Location generation, actual task | 87,201 | 78,040 / 9,161 | 3.978 s | **Partly avoidable duplication:** task origin-location block repeats 29,650 characters already in cached base. Other generation instructions still require evaluation. |
| 18:47:57 | Location Things generation, actual task | 96,212 | 78,040 / 18,172 | 7.452 s | **Mostly legitimate new task/reference work:** different target-location facts and a large reusable-family catalogue; compaction/reuse may help, but base remains warm. |
| 18:48:32 | Location NPC generation, actual task | 103,572 | 78,040 / 25,532 | 9.156 s | **Partly reducible task work:** substantial NPC/technique reference data is needed, but retained location-generation tail repeats cached origin data and prior instructions. |
| 18:49:31 | NPC progression after name repair, shared-context prime | 78,047 | 2,633 / 75,414 | 24.504 s | **High-confidence avoidable context switch:** standalone NPC-name repair displaces an identical warm base that could not park. The native naming helper already supports retained conversation messages, but this caller omits them. |
| 18:50:30 | Inventory roster: Digital Parasite Larva | 97,139 | 78,040 / 19,099 | 7.371 s | **First-use task work, partly reducible:** stable family catalogue follows mutable target-location data; first evaluation still needed. |
| 18:50:49 | Inventory roster: Corrupted Maintenance Drone | 97,302 | 78,040 / 19,262 | 7.530 s | **Partly avoidable repeated reference work:** prior inventory commit changes target-location text before the unchanged 39k-character catalogue. Warm primes and parking failures also limit reuse. |
| 18:51:06 | Ability-attachment first checkpoint | 96,075 | 78,040 / 18,035 | 7.476 s | **Likely first-use task/reference work:** the shared base is reused, with warm following checkpoints. No early base invalidation established. |
| 18:51:30 | Next ability-attachment first checkpoint | 96,034 | 78,040 / 17,994 | 7.591 s | **Task-tail work:** same shared base; another roughly 18k-token task/reference suffix. Repeated references may be reducible with compatible retained checkpoints. |
| 18:51:58 | Starting-techniques first checkpoint | 104,799 | 78,040 / 26,759 | 9.324 s | **Mostly new task/reference work:** base remains intact; not a root-cache loss. Do not equate the whole task suffix with removable waste. |
| 18:52:34 | Arrival event-check prime | 85,670 | 2,633 / 83,037 | 26.878 s | **Deferred early-history churn:** all 28 historical absence annotations change with current cast, invalidating an early prefix. Later arrival facts also legitimately change. Earlier user instructions deprioritized history fixes. |
| 18:53:30 | Level-up ability prime | 80,433 | 2,633 / 77,800 | 22.300 s | **High-confidence avoidable projection mismatch:** full history replaces canonical older history, duplicating recent prose; brief player projection replaces full player context. Keep canonical base and task-local level-up facts. |
| 18:54:00 | Return to ordinary event-check prime | 85,670 | 2,633 / 83,037 | 25.664 s | **High-confidence avoidable return switch:** ordinary base is byte-identical before/after level-up. Its temporary projection mismatch creates the switch; queue delay is separate. |
| 18:54:26 | Event check, actual task | 98,850 | 85,663 / 13,187 | 4.867 s | **New task/transcript suffix:** primed base reused; prefill distinct from the preceding prime and queue wait. |
| 18:54:34 | Ability-attachment prime | 77,456 | 58,484 / 18,972 | 7.096 s | **Uncertain:** partial base change after event/level-up work; not explained solely by its queue delay. |
| 18:54:41 | Ability attachment, actual task | 95,812 | 77,449 / 18,363 | 7.321 s | **Task-tail work:** same pattern of a warm base plus large attachment references/instructions. |
| 18:55:11 | Image-writer shared-context prime | 76,676 | 33,908 / 42,768 | 14.865 s | **Avoidable selected-memory projection mismatch:** full-base image wrapper emits empty selected memories where ordinary prompts include them. |
| 18:57:51 | Seasonal image vision | 79,185 | 33,908 / 45,277 | 14.558 s | **Avoidable reverse memory mismatch:** vision restores the selected memories omitted by the image writer. Disk restore succeeded; changed prompt text still forces rereading. Rendering/lifecycle wait is separate. |

Native evidence: line 172244. Termination trace line 33044 identifies the
one-token priming request, ending 18:41:07 UTC. Adjacent native rows 172243 and
172247 refuse parking 2,054 MiB and 1,803 MiB snapshots respectively; those refusals
are relevant pressure evidence but do not by themselves establish the miss cause.

The parent is player action `request_173057`, first checkpoint
`completion_684172`. The main request then reused 77,414 of 82,813 tokens and
prefilled 5,399 new tokens in **2.090 s** (native 172248; 2.153 s main TTFT).
Its 10.280 s preparation includes the prime above; do not count it twice.
Checkpoints 2–18 stayed warm, reading only 51–2,075 tokens apiece, with native
prefill 0.395–1.889 s. Early checkpoint-19 retries also stayed warm: 37–410 tokens
reread and 0.194–0.710 s prefill. Those retries add delay but are not large cache
misses; their application usage can be absent after streaming disconnection, so
native counts are the evidence.

**First miss assessment.** Compared with the immediately preceding Warlord Luna
memory prompt (18:06:28), the system text is identical and generation text shares
252,730 characters before a new goal appears in Warlord Luna's party record.
Older history, world index, scene and player sections before it are unchanged.
The preceding player-action prompt differs earlier because history rolled over,
but the later memory prompt had already used that rolled-over history: rollover
is not the earliest new divergence for this request.

Reused tokens fell from an earlier 66,732 checkpoint to 50,348, exactly one
16,384-token interval. That is consistent with checkpoint amplification; character
offsets do not prove wire-token positions. No unrelated request intervened, so
parking refusals alone do not prove this miss was caused by eviction. A later
volatile-goal section or a closer useful checkpoint might reduce recomputation;
simply retaining more snapshots cannot reuse text after the changed goal. Any
layout change must preserve the authoritative updated goals. No accidental
system/setting rewrite was found.

The event-check prime is native line 172457 and termination trace 33097
(`chatcmpl-f2e24afa11e54835b8905990`). Parent `completion_684212` records 19.016 s
preparation and 2.239 s main-request TTFT; the main request reused 85,251 of 90,547
tokens. Priming, rather than the main request alone, carries most of this stall.

The quest-check prime is native 172500 / trace 33108
(`chatcmpl-9ee35e505ad34a53b5c43ad3`), parent `completion_684222`. Its main request
reused 77,319 of 78,263 tokens, with 1.407 s main TTFT. The following smaller
prime is native 172509 / trace 33110
(`chatcmpl-b814ff1d850b406dae8f2d7f`).
Its parent is plot analysis `completion_684223`: 4.915 s preparation, 0.981 s
main TTFT and 1,777 generated tokens. Most of that prompt's approximately 25 s
elapsed time is response generation, not the cache miss.

**Event-check assessment.** Relative to the immediately preceding action, system
text is identical. The first generation change is character 168,478 in
`player/statusEffects`: the conditional Food status “Full” disappears; the same
change occurs in party state. Older history, world index and scene sections are
unchanged. This is real authoritative state, so stale effects cannot be reused.
Putting volatile effects later could preserve more of the large unchanged suffix.
There is also a concrete cohort inconsistency: event prompts insert **33,303
characters** of “Registered Mod Event Elements” before `BASE_CONTEXT_END` via
the conditional event schema include. That task-only schema belongs after the
shared boundary to avoid changing the base priming key. It still has to be
evaluated for event work; those characters are not wholly removable savings, and
moving them alone would not prevent the earlier status-effect invalidation.

**Quest-check assessment.** The first changed section, compared with the preceding
event/need-bar prompt, is a newly discovered exit under `currentLocation/exits`
(generation character 135,220). Systems and all earlier sections are identical;
player and party sections are also unchanged. The quest checker must see the
exit. Moving volatile exits later or retaining a useful closer checkpoint could
reduce rereading the unchanged suffix; omitting/fixing the old location state is
not a valid optimization. No exact character-to-wire-token mapping is claimed.

**Plot assessment.** Every base section through location/player/party and
continuity is identical to quest check. The first change is at generation
character 312,128 near the old recent-history closing tag: the new player-turn
event summary is appended, recording the exit, stamina updates and three elapsed
minutes. The 66,732-token reuse is consistent with falling back to a periodic
checkpoint before this late append. The append needs evaluation; a closer useful
checkpoint might reduce the roughly 11k-token reread. No unrelated request
intervened, so parking pressure alone does not prove causal eviction.

**Second action assessment.** Compared with the immediately preceding plot
prompt, systems and all older-history/world/scene/player/party/tracker sections
are identical. The first change is a new user line appended to recent history
(generation character 313,502). The pre-task base grows only **153 characters /
48 native tokens**, yet the backend rereads 10,995 tokens. That strongly suggests
checkpoint amplification; it does not prove exact wire-token positions or
eviction. The new input must be processed, but it is also present after the
boundary in the explicit `playerAction` task. The same action text begins at
generation characters 313,561 (history) and 343,576 (task), with the boundary at
318,581. Source stores the user row before preparing base context and supplies
the sanitized action separately to both standard and TinyBrain templates.

**Concrete avoidable inconsistency:** omit only the exact in-flight user row from
the initial player-action shared-history projection, while keeping it saved and
keeping its authoritative task copy. All other compared base bytes match, so
this could avoid that particular re-prime rather than only reduce its reread.
It must not remove earlier identical messages, change history-tool results or
hide the action from downstream event/history/memory processing. This is a
proposal, not an implemented fix or a measured 4.869-second saving.
Removing exactly that 153-character insertion makes the compared pre-boundary
base byte-identical to the preceding plot base, with the same system text.
Wire-level tool/schema identity still needs consideration before promising a
fully identical priming key.

**Location-generation transition.** The immediately preceding player action's
checkpoint 41 ended 18:47:09.673, reusing 96,004 of 96,057 tokens. Its logged
fixed base and location generation share 313,655 generation characters; only
the final travel narration (1,553 characters) is appended late in recent history.
Older history/world/region/location/player/party sections remain identical.
The 44k-token rewind therefore is not 44k of new facts. Checkpoint availability
is the likely amplifier, but exact retained positions are not logged. The active
native launch already includes `--prompt-cache-spread`; enabling it again is not
a remedy. More/closer useful checkpoints require memory-cost measurement.

**Generation task tails.** Location, Things and NPC generation have identical
320,134-character pre-task bases. Their new 9k/18k/25k-token suffixes are separate
from cache eviction. Location generation repeats an exact **29,650-character
`currentLocation`** copy inside `taskLocation`, although that origin is already
in the base. Retain unique target facts; remove or reference only proven duplicate
origin fields. Things instead needs a different 10,329-character target-location
projection and a **39,091-character reusable-family catalogue** (213 families,
610 rarity entries), which supports canonical item reuse and cannot simply be
dropped. NPC generation deliberately retains the previous 39,819-character
location task as its fixed program prefix, then adds accepted location results,
NPC rules and substantial trait/technique references (141 public techniques).
That design preserves continuity; reducing duplicate origin/obsolete task prose
must retain the accepted location and required NPC rules/catalogues.

## Assessment

**Name-repair transition, high-confidence avoidable miss.**
`npc_name_regen` (`completion_684272`) runs 18:49:15–18:49:21 with only 733 input
tokens and generates 471. Native 172768 records zero reuse. Immediately before
it, native 172767 refuses a 2,385 MiB conversation snapshot; after it, 172772
skips parking its 1,204-token result because it is below the 4,096 minimum.
The progression prime (trace 33176, native 172774) then borrows only 2,633 tokens
from a parked conversation and rereads 75,414 in 24.504 s. This is a much stronger
cache-loss chain than a parking warning alone. Parent `completion_684273` has
24.711 s preparation and 2.130 s main TTFT. The following ability assignment also
waits in the queue; its total start delay must not be counted as another 24 s miss.
Full system and pre-boundary base bytes are identical across location, Things,
NPC and progression prompts, with base SHA-256 `842b941c…2dec1e`. A warm identical
prime immediately before the helper (native 172745) reused 78,040 tokens and read
seven in 66 ms; the source did not change before the later cold prime.

The existing `enforceBannedNpcNames` helper accepts `conversationMessages` and
prepends them before its naming task. The post-generation caller omits that
option, producing the observed standalone prompt. Forwarding the actual retained
NPC-generation transcript through this native path is a concrete fix candidate;
preserve TinyBrain's final accepted transcript, rather than reconstructing only
its initial messages. Better cache admission/retention could also protect the
long conversation, but memory-budget changes need separate sizing. The existing
4,096-token minimum prevents parking the small helper afterward; it does not
protect the long conversation before the switch.

**Inventory catalogue repetition.** Both roster systems and 320,134-character
bases match. Their first task difference is 14,660 characters after the boundary:
Digital Parasite Larva's inventory changes from empty to its newly committed
items inside `taskLocation/currentLocation/npcs`. The unchanged 39,091-character
family catalogue begins later, around task character 25,979, after the mutable
task-location block. Moving it before the per-owner character block did not put
it before this earlier invalidator. A warm base prime also rewinds the live
session before each roster, while the larger preceding task snapshot cannot
park. Put stable references before mutable task-location data and retain useful
compatible task checkpoints; preserve owner/target facts. The first catalogue
evaluation and each NPC's actual item choices remain necessary, so the whole
19k-token rereads are not removable savings.

**Arrival history churn, deferred.** Comparing starting techniques with arrival
events, system text matches. The first difference is character 15,729 inside
older-history scene 1: the absent-character roster changes to the current cast.
All 28 such annotations change; neutralizing just those annotations makes older
history byte-identical. World index and player are unchanged at that comparison;
new region/location and status facts change later and must be evaluated. This
is reprojected old prose, not history-window rollover or evidence of eviction
alone. Stabilizing historical annotations or moving cast-dependent information
late could help, but this belongs to the early-history work previously deferred
by the user. No history was edited.

**Level-up projection mismatch.** Compared with the immediate event/need-bar
context, the earliest difference is character 107,277 inside older history.
`server.js` constructs `gameHistory` from `baseContext.fullGameHistory` plus a
level-up line, then overrides the canonical split history. About 41,436
characters of recent history therefore appear in old history and again in the
ordinary recent section. It also replaces canonical `currentPlayer` with a
name/description/level/class/race brief: the rendered player block shrinks from
24,793 to 634 characters, showing default currency/empty state in that prompt
rather than the real profile. Saved/live player state is not lost. Preserve
`baseContext.gameHistory` and the full canonical player; level-up facts already
have a task-local `levelUpSummary`. Both prefix changes are avoidable without
suppressing the actual new level or ability-generation rules. More cache memory
cannot reuse an early prefix whose bytes were changed this way.

The exact duplicated narrative body is 41,332 of the 41,436 recent-history
characters; only its 104-character location/absence header is excluded. The
ordinary base before and after level-up is byte-identical: 353,768 characters,
SHA-256 `b7e8376a5aa776d86c7a57df3009319a9770215766eac96a9d94f965576bdfdf`.
The level-up base differs (335,107 characters). Thus the subsequent 25.664 s
prime restores already-evaluated canonical context, rather than new history.
The two measured primes total 47.964 s; eliminating unnecessary cohort changes
does not eliminate legitimate ability/event task suffixes or prove a benchmark
saving of that exact amount.

**Image writer projection.** The immediate preceding quest-check and attachment
bases match (317,957 characters); the image base is 314,044. System text matches.
The first difference is at generation character 138,880 in current-location NPC
`importantMemories`: ordinary selected memories become empty, followed by empty
party memories. Earlier history/world/region/player/tracker sections match; a
normal recent event summary is appended later. `buildImagePromptWriterContext`
calls the base builder directly, skipping the synchronous cached-memory
population that ordinary `prepareBasePromptContext` performs. Use the existing
synchronous population helper without starting extra background memory-selection
prompts; preserve the canonical shared projection. Its roughly 4.3 s queue wait
is distinct from the measured 14.865 s prefill. Later image waits of around 32 s
and 16 s are not additional equivalent cache misses: those primes were warm.

The subsequent seasonal vision request reverses that exact mismatch: memory
blocks become populated again at the same character 138,880. Systems and all
other pre-boundary text, including recent history, match. Neutralizing only
`importantMemories` blocks makes both entire bases byte-identical (313,956
characters after normalization). Its measured prefill is 14.558 s; roughly
76.561 s of application preparation is primarily rendering/lifecycle waiting.
Preserving the selected-memory projection in both directions would avoid the
text mismatch. The restored snapshot has only one checkpoint and vision adds an
image later in the request, so this is not a promise to eliminate every second
of measured prefill.

**Image cache protection observed.** Native 173133 successfully restores 78,476
tokens from `/c/tmp/strata_image_cache_19457.bin` in 1.089 s after rendering;
173142 restores 80,126 tokens in 1.010 s afterward. This verifies successful
native restore operations, not guaranteed reuse for a different next prompt.

## Evidence and limitations

Incremental captures and offsets are under `tmp/cache-watch-2026-11-14/`.
`attempts.json` joins all 217 native prompt rows to termination traces in order,
checking exact prompt-token equality; main response IDs link application timings.
`summary.json` contains the aggregate counts and every significant native line.
Some aborted/early-closed streams lack application usage; native counts remain
available. Source comparisons use rendered prompt text, not a tokenizer or full
wire-payload hash. Tool/schema identity and exact retained checkpoint inventories
are not established solely by text equality. Parking warnings are treated as
causal only where the intervening switch and matching prior base support it.

No source/configuration changes, cache operations, gameplay actions or restarts
were performed by this watch. The cache restores above were the game's existing
image lifecycle. Proposals require separate implementation and measurement.

Before this watch, native logs already showed
1.8–2.1 GiB conversation snapshots refused because the remaining parking budget
was insufficient. That is a retention-pressure clue, not proof of a new miss or
its cause.

## Authorized implementation follow-up — source complete

The user authorized the concrete fixes below on condition that they do not add
bulk to the standard shared base. Reuse its existing canonical fields; place
special-purpose information after the boundary and remove only proven duplicates.
The earlier-history absence annotations, actual new scene/character facts and
native cache-memory/checkpoint settings are outside this implementation.

1. Preserve canonical history/player fields during level-up generation; keep the
   actual level-up facts and generation rules in its existing task context.
2. Carry the actual accepted NPC-generation transcript into native name repair,
   using its existing conversation option, including TinyBrain's final state.
3. Apply the existing synchronous selected-memory projection to image writers,
   without launching additional background LLM selection requests.
4. Exclude only the exact in-flight user entry from initial player-action shared
   history, retaining saved history, explicit task input, tools and later passes.
5. Move event-only schema beyond the shared boundary in standard/TinyBrain paths.
6. Place stable item-family references before mutable task-location/owner fields,
   while keeping them task-local rather than adding them to all prompts.
7. Remove proven duplicate origin-location projection from generation task
   context, retaining distinct target/connection facts and accepted NPC program
   continuity. Do not discard legitimate catalogues or authoring rules.
8. Preserve actual validated main-stream cache-progress observations for prefix
   verification when early XML closure omits final usage. Explicit final usage,
   including zero, stays authoritative; absent telemetry stays unknown. This
   metadata change avoids unnecessary warm priming that rewinds useful task tails
   and adds nothing to prompt context.

Verification will compare rendered shared prefixes and retained task facts,
exercise native conversation/memory/history lifecycles and run the affected
regression suites. Preserve cancellation, logging and tool permissions. The
initial source-fix request did not authorize a live benchmark or restart; the
user subsequently authorized saving, restarting and restoring the current game.

All eight scoped source changes are implemented. Specialized level-up, image and
naming paths now reuse existing canonical context; no new shared data sections
were added to standard base prompts. Scene deduplication compares exact rendered
region/location blocks, preserving differing same-ID facts and explicit null
target semantics. Inventory/event references stay after the shared boundary.

TinyBrain continuation refresh now retains its exact completed task prelude in
process-local state, replaces that prelude once alongside the base snapshot, and
preserves earlier questions, accepted responses and authoritative receipts. No
new wire markers are needed. A temporary render-state capability kept event
schemas in the existing position for the actual older loaded backend while
templates hot-reloaded. It was removed after the confirmed authorized restart;
event schemas now always use the corrected late position.

The final combined run passed **161/161 tests** under the required 16 GiB,
no-swap systemd scope. Coverage includes rendered standard/TinyBrain prefixes,
PC/NPC level-up targets, exact-ID history exclusion and scene coverage, preserved
memory-chooser relevance, real accepted naming transcripts, image memory
population/batching, distinct task-location facts, schema refresh across sequential
sections, catalogue ordering and validated cache-telemetry precedence/reuse.
JavaScript and Nunjucks syntax checks passed; focused review has no remaining
concrete blockers. The exact test command and output are recorded in
`tmp/cache-watch-affected-tests.log` and
[the verification report](../tmp/cache-watch-validation.md).

No live latency benchmark was performed. The watch timings above remain the
pre-fix baseline; savings require post-activation measurement and must not be
inferred by summing all observed stalls.

### Activation verified

On explicit user approval, the current game was saved as
`2026-11-14T19-35-27-474Z_Luminex_Online_-_HD_Anime-Exis-Server_Graveyard-char_exis-mwgt2goi`.
The game service restarted at **19:36:01 UTC**, and its fresh managed Strata
runtime reported running. That new save was then loaded successfully, restoring
Exis at Server Graveyard with the same day/time (day 123, minute 107).

All **2,312 original history rows retain their IDs, order and text**. Native
load reconciliation added one missing chat card for the already-saved pending
offer **Beta Patch Note Recovery** (`quest_offer_40961`); its preview matches
the saved candidate and authoritative live pending record exactly. Live history
therefore contains 2,313 rows, with no duplicate IDs. The original save was not
rewritten for this repair.

The temporary old-runtime schema capability, branch and obsolete fixture are
removed. **82/82 focused post-cleanup checks passed**, overlapping the earlier
161-test combined run. Evidence and responses are under
`tmp/cache-watch-activation-2026-11-14/`; verification output is
`tmp/cache-watch-postactivation-tests.log`. No post-activation latency reduction
is claimed yet.
