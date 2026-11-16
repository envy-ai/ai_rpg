# CraftingItemCommit

`commitCraftingItems(options)` is the synchronous consumption/output transaction
used after crafting, processing, salvage or harvest has accepted its result roster
and prepared every output through CanonicalItemOutputBatch.

It requires the actual player/location/Thing registry, exact consumed Things and
quantities, prepared batch/family session, native mutation service, consumption
and holder adapters, source-freshness callback and family provenance callbacks.
It checks freshness immediately before writes, commits families and all detached
output candidates, consumes selected quantities, then places complete outputs.
Output placement disables implicit physical merging so new records retain exact
IDs; shared collections still group same-name variants. Barter and unrelated
holders are never substituted for selected sources.

The native `Player.withNeedBarMutation` boundary preserves actor inventory, gear,
mod/need state and timestamps. The transaction additionally snapshots exact source
Thing state and `captureDeletionRollback()` closures, affected containers/location
ledgers/timestamps and ItemCatalogue transactional state. A failure removes only
owned new outputs and revives original sources as the same JavaScript objects,
then restores their fields, holders and catalogue. Incomplete rollback raises an
AggregateError retaining the original failure and every rollback cause.

When native turn-context publication is coherent, the complete existing rollback
transaction runs inside one `Globals.withStagedContextUpdates` boundary. Inner
item placement notifications are released only after all consumption, placement,
provenance and family binding succeed. A native failure still uses the original
rollback and drops the staged notifications. A publication failure after native
commit retains the accepted batch result and operation identity on the prepared
batch object; retrying that same batch replays the pending context receipt before
freshness checks and never repeats consumption or output registration.

No model request occurs inside the commit. Family authoring and scenery/native
candidate validation must finish first, and later narration/time progression is
outside this item transaction.
