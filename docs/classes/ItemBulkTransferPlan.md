# ItemBulkTransferPlan

This read-only planner validates an aggregate drag before the host performs a
native atomic transfer. It never splits, moves, merges or mutates live Things.

`preview({sourceHolder,members,epoch,resolveHolder,resolveThing})` returns deeply
frozen `{gameEpoch,freshnessToken,members}`. Holders are `{type,id}` with type
`player`, `npc`, `barter`, `container` or `location`. Members are exact
`{thingId,count}` records; counts are positive safe integers. `resolveHolder`
returns `{thingIds:string[]}` from the actual native ledger. `resolveThing`
returns real server Things with native `count` and `checksum` values.

The SHA-256 freshness digest covers the current loaded-game epoch, source holder,
its sorted full ledger of IDs/counts/native mechanical checksums and exact selected
IDs/counts. Native checksums exclude artwork. Image completion therefore does not
invalidate a drag, while membership, quantity or mechanical changes do. Member
ordering does not change freshness. Every requested record must still belong to
the source and have sufficient quantity.

`validateCommit(options, {gameEpoch,freshnessToken})` repeats that read-only source
check and validates `destinationHolder`. It requires synchronous native callbacks
`assertCanTransfer({thingId,count,thing,sourceHolder,destinationHolder})` for every
member and `assertDestination({sourceHolder,destinationHolder,members,things})` for
aggregate destination constraints. Callbacks throw their original actionable
errors or return false to reject; asynchronous callbacks are rejected. They must
not mutate live state. Check actual equipment, installed modules, container cycles,
visibility, ownership and capacity through these native boundaries.

The deeply frozen returned plan contains source/destination, selected members and
one operation per exact member. The host must perform all operations synchronously
under one native transaction and roll back every changed holder, split/merge and
Thing if any later step fails. A successful UI drop is acknowledged only after the
entire commit. Single-target equipment, module, crafting and reload slots require
expanding and choosing a child. Direct barter-ledger commits are rejected because
native trade staging, price and confirmation own those moves.
