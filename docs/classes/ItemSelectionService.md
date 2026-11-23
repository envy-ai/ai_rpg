# ItemSelectionService

`ItemSelectionService.resolve(options)` performs read-only deterministic selection
over **one authoritative holder ledger**. The caller supplies resolved `items`
and native ordered `rarityDefinitions` from `Thing.getAllRarityDefinitions()`.
The helper never looks up other holders, splits records, or mutates quantities.

Select by `name`, `thingId`, `thingIds`, or `reference`. A `reference` can be
an exact Thing ID, a saved item family ID, or the human-readable item name.
Explicit instance IDs resolve before family IDs, and family IDs before names.
Optional `rarity`, absolute `level`, `thingType` and synchronous boolean
`eligible(item)` narrow that selection.
Names use trim, Unicode NFC and lowercase normalization. Exact IDs never spill
into other records. Omitted `quantity` selects one unit; populated quantity must
be a positive safe integer. Explicit zero for a level remains a level constraint.

The result is an ordered array of `{thingId,count}` allocations: lowest configured
rarity, then lowest absolute level, then stable lexical Thing ID. Complete eligible
availability is checked before any allocation is returned. For common x1 and
rare x2, quantity two returns common x1 and rare x1; quantity four throws with
all records unchanged. Unknown rarities, invalid counts and stale selected IDs
produce errors containing the rejecting `field`, explanation and corrective `fix`.

The same source is available to the family quantity picker through the explicit
read-only `/js/item-selection-service.js` asset route as
`window.ItemSelectionService`; CommonJS exports are unchanged. The browser caller
projects crafting's omitted/zero native count to one before allocation without
changing the service's domain count rules. See [FamilyQuantityPicker](FamilyQuantityPicker.md).

An exact single selected Thing ID with no tier or level constraint remains
usable when an unmigrated saved item lacks rank data; the explicit ID resolves
the ambiguity without inventing rarity or level. Name-only selections still
require known ranking. Generic event moves additionally preflight total
availability and place unranked legacy/scenery records after ranked portable
ones in stable ID order. Native event consumption explicitly enables
`allowUnrankedLegacy:true` so saved items can be consumed before a reviewed
migration; ranked canonical variants still go first, and unranked records
including native scenery containers follow by stable ID without guessed rarity
or level. Other name-only callers
remain strict by default.

Callers remain responsible for current holder lookup, hidden/installed-module and
ownership filters, operation-specific eligibility, and transactional preflight and
commit of all returned allocations. Recheck freshness before asynchronous work
commits; the helper’s result is a selection rather than a mutation reservation.
