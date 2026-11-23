# ContextEntityReadiness

`ContextEntityReadiness.js` coordinates publication of newly generated native entities. It does not create, validate, roll back or persist a shadow world. The requested native generator still owns its mutations and finalizers.

`run(callback)` joins an active parent generation cohort, or creates an independent cohort. `register(kind, entity)` records installed IDs in that cohort; `discard(kind, id)` removes a rolled-back candidate. `fail(error)` retains a required initializer/finalizer error even when the native caller catches it. A failed required child prevents a successful ready publication. Raster jobs and unrelated independent generators are not included by a timer or global background barrier.

`retireThing(id)` reconciles an exact Thing physically deleted by the native
placement boundary, including an incoming stack consumed by a merge. It may
retire the source from another same-runtime cohort without adopting or renaming
its keeper; ordinary rollback `discard` remains owner-restricted. An unpublished
source birth and source-only related item fields are removed, while unrelated
related effects and capture cleanup remain. The returned `true` identifies an
unpublished cohort birth so placement can omit that ephemeral source's no-op
removal. The keeper's real quantity update remains in its native placement
operation or waits for the keeper's own pending cohort release.

The server injects `registerRollback` and `deferCommit` using the existing native
notification stage. Retirement inside a rollback-capable stage records a narrow
undo for its exact transient source records and changed notification/related
fields. If native rollback restores the source while its cohort is active, that
source becomes pending and publishable again. A cohort already finalized or
discarded within the stage stays closed; rollback never resurrects its dead
owner. Other owners/siblings and replaced runtimes cannot be overwritten.
Direct retired capture cleanup waits for commit and retains its ordinary direct
retry until cleanup succeeds. No native Thing or holder rollback is performed by
readiness itself.

`hold(input)` absorbs unpublished initialization fields into the final canonical snapshot, retaining genuine party transitions until release. Existing-source holder losses pass through independently. Final release resolves current native scopes, completes private owner handles and appends the parent/child cohort once; the projection suppresses already conveyed components. A changed runtime rejects release.

Registering a newly created world entity records its prior absence on the
private readiness handle. Without a frozen chat-turn snapshot, a visible
creation is accepted into the next base. Related changes to existing records
still require their own before-state capture. Direct installed-entity
publication keeps the before-state rules of its native operation.

If initialization succeeds but scope resolution or append fails, the cohort remains committed and `retryPending()` retries publication with the same operation and completed notification. Errors retain the cause and identify committed entity IDs. The base-context entrypoint retries pending publications before dependent prompting. Required initialization itself is not rerun by this recovery.

Confirmed native deletion can also retire an unpublished birth from a prepared
failed notification, allowing its remaining siblings/effects to retry. The
owner's read-only `isCompletionPublished(handle)` query distinguishes that case
from an already published notification whose later cleanup failed: published
payloads and receipts replay identically. Direct pending publication retains
unrelated effects or records an explicit retired result when nothing remains.
Missing entities without this exact native retirement evidence still fail scope
resolution; the resolver never guesses another item by name or ignores absence.

`publish(kind, entity, identity)` supports an already-installed final entity outside a generation cohort. Its latest receipt is held weakly by canonical entity; pending notifications retain their exact completed handle for replay. Replaying the same native identity does not allocate a different handle. `reset()` clears derived readiness and retries on native runtime replacement. None of this state is saved.

Fixtures in `tests/context_entity_readiness.test.js` exercise cohort/direct failures and retries. `tests/server_npc_readiness_integration.test.js` exercises an extracted native single-NPC program with delayed initializer adapters and stale completion. Native arrival and region/finalizer fixtures cover additional parent/child boundaries. These are offline orchestration checks, not live generation of every region/location branch; the [plan](../superpowers/plans/2026-11-16-frozen-base-context-append-only-updates.md) records the consolidated verification and activation boundary.
