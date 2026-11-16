# ItemValueService

Canonical per-unit prices derive from an immutable observed price and its actual
absolute level, separately for every family rarity. The default expression is
`base_price * (5 + level) / (5 + base_level)`: 100 observed at level 5 gives 60
at level 1 and 150 at level 10. Preserve floating intermediates and round only
the final per-unit price with `Math.round`; multiply stack quantity afterward.

`observedAnchor(record)` recognizes non-negative numeric metadata values and
positive safe absolute levels. Unambiguous legacy comma-grouped values are
accepted without rewriting the source. `selectAnchor(records, options)` chooses
the lowest-level valid copy; equal-level ties prefer the selected keeper, then
the existing canonical variant value, then stable item ID ordering.
`withFamilyAnchors(family, records, {preferredThingIds})` returns a detached family
with missing `valueAnchors[rarity]` filled. Existing anchors remain immutable.
Anchors contain exactly `{basePrice,baseLevel}`; no source item IDs or references
are persisted, so consuming the original cannot affect future copies.

`applyAnchor(data, anchor, config)` writes `metadata.itemValueAnchor` and derived
`metadata.value` using the [shared formula helper](../utils/item-value-formula.md).
New shared standard/TinyBrain family prompts ask for values at the already-known
frozen absolute generation level. They never ask the model to repeat that level
or solve a level-1 coefficient. Sessions commit anchors with their native family
proposals only after validated items are placed.

At load, an old canonical family's lowest valid bound live copy supplies each
missing rarity anchor. Unbound legacy records remain usable without migration.
An old unused tier preserves its flat price until first real known-level
materialization anchors that price at that actual level; no unknown historical
level-1 provenance is invented. Detached previews do not publish anchors. Direct
canonical edit commits publish first-use tier anchors after preflight.

`ItemCatalogue.prepareValueAnchors(things,{config})` buckets copies once, prepares
detached families and evaluates affected prices before returning `commit()`.
`initializeValueAnchors` performs both steps. Hydration uses this boundary; config
reload preflights with candidate config before installing Player caches, then
commits. Rollback snapshots keep their exact saved state. Ordinary reads perform
no repricing or world scans. Copies, splits, saves and level/rarity changes always
derive from the saved anchor, preventing compounding and rounding drift.

Repricing advances an item-reuse fingerprint only if it matched the original
blueprint; unrelated intrinsic drift stays visible. Migration excludes monetary
differences from design conflicts. Saved reviews accept only exact verified
pricing transforms: unchanged intrinsic variants/existing anchors, missing anchors
proven from their saved source copies, and precise formula-derived values and
conditional fingerprints. Existing keeper, lock and accepted rename choices
survive. Other mechanics, quantity, placement and references remain strict.

Merchant stock uses the quoted merchant's frozen level with zero relative offset.
Canonical standard values remain authoritative; stock estimates cannot overwrite
them. Explicit asking prices are actual merchant quotes at that level. Existing
inventory pricing and haggling consume actual standard values without another
formula application. Rarity remains model-authored per tier; the dormant rarity
`value_multiplier` is not activated.

Activation requires a separately authorized server restart. File edits do not
reprice, reload, save or otherwise change the running game.
