# ItemBulkTransferApi

The aggregate item drag endpoints are `POST /api/things/bulk-transfer/preview`
and `POST /api/things/bulk-transfer`. Preview returns the current game epoch and
`ItemBulkTransferPlan` freshness token for exact visible member IDs/counts in
one authoritative holder. Commit repeats the full preflight, including native
source membership, visibility, equipment/module restrictions and destination
container cycles. A player holder must identify the current player; NPC and
barter ledgers remain distinct. Direct barter movement uses its priced trade
workflow and is rejected here.

Commit moves each complete member stack through native holder methods with
stack merging disabled. A later failure restores every moved member to its
original holder and reports incomplete rollback with the original cause.
Successful responses return each original Thing ID, quantity and surviving ID.
The endpoint never selects additional items by shared name.
