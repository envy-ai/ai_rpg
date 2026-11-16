# RewardGameplayRuntime

`RewardGameplayRuntime.js` adapts the shared `GameplayMutationGate` to the native API settlement and runtime-generation lifecycle. `run(work, {actorIds, request, allowPending, decision})` admits external work before registering it as active, rejects busy/stale work, and holds one operation through asynchronous preparation and commit. Nested calls reuse an internal async-local lease and generation; clients cannot supply either.

`current()` exposes the trusted internal context and `assertCurrent()` checks both gate and native runtime generations before a post-await commit. `wrap(handler, options)` provides an Express adapter with original stack-bearing error responses and pending-delivery details. Verified request-bound player-input responses bypass this wrapper to resume their waiting parent directly.

`allowPending` is a boolean or server-owned request predicate, evaluated during both preflights. External mutation routes use the pending-delivery guard; canonical ability/quest/delivery decisions and save controls have explicit exceptions. Reward retry permits an outstanding delivery only for its exact awarding quest. Side-effect-free previews remain native read paths. JSON cannot supply or override admission options.

The host installs `scope.withRewardGameplayOperation`, `runRewardGameplayOperation`, and context/assertion accessors. It reconciles delivery chat rows under admitted work, keeping preflight read-only. Manual saves enter the same boundary and nested autosaves reuse it without replacing the world or advancing generation.


HTTP responses reconcile newly created delivery choices before JSON is sent. A cached reconciliation avoids repeated whole-history validation when delivery linkage has not changed. Native tracked actor-memory/continuity continuations retain the admitted operation through settlement, even after the connection finishes; external requests reject native background busy state before registering themselves. World replacement invalidates/cancels and drains through its separate lifecycle lease.

Tracked HTTP settlement failures are reported through the existing independent
`turn_postprocessing` gameplay failure window before propagating, including when
the HTTP response has already finished. The original exception, cause chain and
AggregateError members remain available. Already-reported prompt failures retain
their original identity, and explicit cancellation does not open a failure window.
Synchronous player-action event failures reach the chat error response before a
successful completion is sent; committed world changes are not rolled back.
