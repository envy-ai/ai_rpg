# BaseContextMaterializer

`BaseContextMaterializer.js` adapts native context DTO construction and template rendering to the transient [TurnPromptContext](TurnPromptContext.md) owner. It does not mutate the world, summarize content, run a prompt or save a game.

- `beginTurn(turnToken)` captures the native context, synchronous memory selection, rendered shared core and actual projection coverage once. Repeating the same admission returns the installed view. The native renderer supplies a private capture boundary so marker-like source text cannot define the real boundary.
- `prepare(options)` returns task-local native DTOs plus the latest immutable `frozenBaseContext`. Cache hits do not rebuild the frozen core or require invalidation. Startup without an admitted epoch keeps native context construction.
- `selectFrozen(candidate, promptType, systemPrefix)` preserves main-quest, tonal and plot-analysis self-exclusions and differing SYSTEM-prefix contracts. These variants use their native rendering rather than filtering the canonical shared journal.
- `materialize({ messages, baseContext })` refreshes an eligible request after queue waits, replacing only its known shared prefix and preserving task and accepted transcript content. It returns `{ messages, baseContext }`, or `null` for a noncanonical request. A replaced runtime fails explicitly. A newer same-runtime turn may supply the current envelope for queued work with separately retained historical task evidence.
- `reset()` discards the derived DTO on actual runtime replacement. World state, history and accepted receipts remain owned by native services.

Generic prompt admission keeps the synchronous selection used to build the shared snapshot and skips scheduling the background `choose_important_memories` model request.

The constructor requires native `getOwner`, `buildContext`, `prepareSelection`, `renderSnapshot`, `captureBaseline`, `refreshTaskContext` and `resolveSystemPrefix` callbacks. Projection and task refresh callbacks must use focused native builders, not whole-world scans or per-request diffs. Returned request objects remain immutable with respect to later appends.

`server.js` owns the actual runtime rotation, turn admission, selected-memory scheduling, template adapter and `Globals.materializeBasePromptContext` registration. Nunjucks reuses `_includes/base-context-macros.njk` for native scene/actor formatting; the frozen branch emits the cached shared bytes while retaining the task suffix. [LLMClient](LLMClient.md) owns final normalized transport policy and pin offsets.

Prepared DTOs carry an enumerable symbol identifying their native source options and task DTO. The server's render adapter uses it only for the declared self-excluded or SYSTEM-policy variants: those render a fresh native standalone view without the canonical journal. Compatible calls retain the frozen bytes without rebuilding the base. The symbol survives caller object spreads and is absent from serialized prompt data.

Ordinary player-action admission passes `{ itemFamilySummaryOnly: true }` to
`beginTurn`. The frozen core summarizes visible bound item families. The exact
scoped DTOs still supply item journal deltas and [selected family details](ActionItemDetails.md).
Task-local location overrides retain exact item rows. The prepared source also carries the frozen core's inventory mode for main-quest prompts. Their fresh self-excluding render uses that mode for both the format instructions and the item rows, and the task supplies the full current quest state.

Stored primary replies explicitly release deferred current-user history after prose finalization. Unrelated entries do not release it. Both canonical notifications are prepared before flushing, so a failed first append retains user/reply order without appending either chat entry again. Manual edits/deletions append corrections with a short native text locator; already summarized sources withdraw the represented summary/scene rather than disclosing raw older text. Representation rollover alone still emits nothing.

Explicit edits or deletion of the selected plot summary/expander update their existing guidance component. The base builder and correction path share `findLatestPlotGuidance`: removing a selected entry exposes the next native eligible entry or explicitly removes the last component. Editing an older unselected guidance entry emits nothing. This applies to manual source corrections; automatic story compression still waits for the next turn.

Accepted important-memory selections retain their exact native notification and precommit capture if publication or cleanup fails. The central getter flushes these committed selections before dependent prompts, and the chooser flushes them before requesting another selection. Recovery does not repeat the model request or replace the accepted selection. Native runtime replacement clears this transient pending state. Settled history, memory and region-connection owners retire their notification receipts only after their final cleanup succeeds.

Focused fixture coverage is in `tests/base_context_materializer.test.js`. It proves the adapter contract with isolated native callbacks; it is not evidence of complete domain-hook integration or live Strata performance. The [implementation plan](../superpowers/plans/2026-11-16-frozen-base-context-append-only-updates.md) remains the full acceptance contract.
