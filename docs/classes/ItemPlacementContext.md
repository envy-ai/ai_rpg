# ItemPlacementContext

`ItemPlacementContext` is a transient native notification boundary for complete item placement. `Player.addInventoryItem`, `Location.addThingId`, and container `Thing.addInventoryItem` select their existing holder candidates before removing the source and call `runPlacement(source,candidates,mutate,{mergeStacks})`. `Thing.mergeIntoExistingStack` registers the actual keeper before its count changes, using the supplied candidates. A standalone merge uses the same boundary. Player inventory/barter, container inventory, and location Thing removals/replacements use `runAffectedItems` around the complete native method; `Thing.removeFromWorld`, `delete`, and `drop` keep their nested holder edits under one final result. Affected sources come only from the involved native ledgers and supplied item list. Detached candidates are silent until installed.

The helper captures only the source and selected keeper's scoped native item components before mutation. `Globals.resolveContextEntityScope('thing',id)` supplies the actual ledger-validated holder ID; detached Things use an explicit unprojected scope. Nested complete placements join the outer affected set and preserve each source's earliest before-state. After the native method returns or throws, the helper reads their actual final Thing records and queues one typed context operation through `Globals.queueContextUpdate`. A merged source is a scoped `remove`; the surviving keeper carries its final quantity. When an existing visible item moves to a pending NPC, the old holder's loss publishes while the destination entry waits for that NPC's readiness release. A failed placement that already removed its source publishes that committed loss without pretending the native world rolled back. An outer `Globals.withStagedContextUpdates` scope holds the notification until its own commit and discards it on rollback. The reviewed item-family migration uses that stage around its existing native transaction. Its finalizer verifies that its own merge emitted a final removal, then drops all unpublished item updates for that retired Thing ID in the atomic stage, retaining the earliest before-state, final removal, keeper result and all unrelated IDs.

A failed notification retains its operation ID and version before final scope resolution; `retryPending()` finishes or republishes the same committed operation before another placement can start, never replaying item mechanics. Once final descriptors are resolved, they are held unchanged for retries. `resetRuntime()` clears old-world pending state during runtime rotation. The helper and all of its state are private to the running process and are not saved.

After the complete synchronous mutation, the boundary checks only its captured
source IDs against the native Thing index. A physically deleted source is sent
to `Globals.retireContextGeneratedThing`, reconciling its pending generation
birth before publication. An unpublished generated source contributes no
ephemeral removal; ordinary published-source losses and the exact surviving
keeper quantity remain. This also runs after a partial deletion followed by a
mutation error, preserving that original error and any independent retirement
failure. A generic holder-loss `remove` alone is never deletion evidence: a live
item moving to a pending NPC retains its normal former-holder loss and birth
holding behavior.

Inside an existing rollback-capable context stage, readiness retirement uses its
native synchronous rollback hook. Restored sources recover their exact pending
record while the owning cohort remains active; a cohort already closed stays
closed. Keeper quantity and source world restoration remain the original native
transaction's responsibility. Stage success keeps retirement, while a later
publication failure retries the committed notification rather than undoing it.

See [BaseContextProjection](BaseContextProjection.md), [Thing](Thing.md), [Player](Player.md) and [Location](Location.md).
