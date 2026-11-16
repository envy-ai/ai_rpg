# ContextEntityReadiness

`ContextEntityReadiness.js` coordinates publication of newly generated native entities. It does not create, validate, roll back or persist a shadow world. The requested native generator still owns its mutations and finalizers.

`run(callback)` joins an active parent generation cohort, or creates an independent cohort. `register(kind, entity)` records installed IDs in that cohort; `discard(kind, id)` removes a rolled-back candidate. `fail(error)` retains a required initializer/finalizer error even when the native caller catches it. A failed required child prevents a successful ready publication. Raster jobs and unrelated independent generators are not included by a timer or global background barrier.

`hold(input)` absorbs unpublished initialization fields into the final canonical snapshot, retaining genuine party transitions until release. Existing-source holder losses pass through independently. Final release resolves current native scopes, completes private owner handles and appends the parent/child cohort once; the projection suppresses already conveyed components. A changed runtime rejects release.

If initialization succeeds but scope resolution or append fails, the cohort remains committed and `retryPending()` retries publication with the same operation and completed notification. Errors retain the cause and identify committed entity IDs. The base-context entrypoint retries pending publications before dependent prompting. Required initialization itself is not rerun by this recovery.

`publish(kind, entity, identity)` supports an already-installed final entity outside a generation cohort. Its latest receipt is held weakly by canonical entity; pending notifications retain their exact completed handle for replay. Replaying the same native identity does not allocate a different handle. `reset()` clears derived readiness and retries on native runtime replacement. None of this state is saved.

Fixtures in `tests/context_entity_readiness.test.js` exercise cohort/direct failures and retries. `tests/server_npc_readiness_integration.test.js` exercises an extracted native single-NPC program with delayed initializer adapters and stale completion. Native arrival and region/finalizer fixtures cover additional parent/child boundaries. These are offline orchestration checks, not live generation of every region/location branch; the [plan](../superpowers/plans/2026-11-16-frozen-base-context-append-only-updates.md) records the consolidated verification and activation boundary.
