# BaseContextMaterializer

`BaseContextMaterializer.js` adapts native context DTO construction and template rendering to the transient [TurnPromptContext](TurnPromptContext.md) owner. It does not mutate the world, summarize content, run a prompt or save a game.

- `beginTurn(turnToken)` captures the native context, synchronous memory selection, rendered shared core and actual projection coverage once. Repeating the same admission returns the installed view. The native renderer supplies a private capture boundary so marker-like source text cannot define the real boundary.
- `prepare(options)` returns task-local native DTOs plus the latest immutable `frozenBaseContext`. Cache hits do not rebuild the frozen core or require invalidation. Startup without an admitted epoch keeps native context construction.
- `selectFrozen(candidate, promptType, systemPrefix)` preserves main-quest, tonal and plot-analysis self-exclusions and differing SYSTEM-prefix contracts. These variants use their native rendering rather than filtering the canonical shared journal.
- `materialize({ messages, baseContext })` refreshes an eligible request after queue waits, replacing only its known shared prefix and preserving task and accepted transcript content. It returns `{ messages, baseContext }`, or `null` for a noncanonical request. A replaced runtime fails explicitly. A newer same-runtime turn may supply the current envelope for queued work with separately retained historical task evidence.
- `reset()` discards the derived DTO on actual runtime replacement. World state, history and accepted receipts remain owned by native services.

The constructor requires native `getOwner`, `buildContext`, `prepareSelection`, `renderSnapshot`, `captureBaseline`, `refreshTaskContext` and `resolveSystemPrefix` callbacks. Projection and task refresh callbacks must use focused native builders, not whole-world scans or per-request diffs. Returned request objects remain immutable with respect to later appends.

`server.js` owns the actual runtime rotation, turn admission, selected-memory scheduling, template adapter and `Globals.materializeBasePromptContext` registration. Nunjucks reuses `_includes/base-context-macros.njk` for native scene/actor formatting; the frozen branch emits the cached shared bytes while retaining the task suffix. [LLMClient](LLMClient.md) owns final normalized transport policy and pin offsets.

Focused fixture coverage is in `tests/base_context_materializer.test.js`. It proves the adapter contract with isolated native callbacks; it is not evidence of complete domain-hook integration or live Strata performance. The [implementation plan](../superpowers/plans/2026-11-16-frozen-base-context-append-only-updates.md) remains the full acceptance contract.
