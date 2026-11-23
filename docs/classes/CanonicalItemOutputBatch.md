# CanonicalItemOutputBatch

`CanonicalItemOutputBatch.prepare(entries, options)` prepares generated crafting
and separation outputs without allocating live Things or committing families.
It composes the retained native item-family session and ThingMutationService.

Options supply `session`, `mutationService`, native `resolveLevel(entry,index)` /
`scaleBonuses(raw,{level,rarity})`, and placement `metadataFor(entry,index)`.
Optional synchronous `validateName` rejects invalid roster names before authoring.
Every accepted absolute level is frozen before the first awaited family request.
Portable entries are resolved together through `session.resolveBatch`, retaining
the approved description/shortDescription/designIntent and supplied structural
seed fields. Each canonical result keeps the original proposal mapping; source
quantities, rarity and frozen levels remain host-owned. Portable entries must resolve a family; unresolved null results throw instead of
falling through to arbitrary item mechanics. Scenery uses its complete native data.

The result contains `roster`, `preparedEntries`, and `resolvedEntries`. Raw bonuses
are scaled once at the frozen absolute level, saved family rarity art is reused,
and fresh charged quantities expand into individual count-one candidates using
the declared initial charge. Pending contents and mod fields retain native
candidate validation. The native registered-field patch applies metadata storage
and `clearThingSlotWhenPresent` before candidate construction; no feature-local
implant/module classification is added. The caller rechecks actual source/level/holder freshness
and commits the prepared list and family session atomically.
