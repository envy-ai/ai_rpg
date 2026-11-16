# CanonicalItemFamilyService

Materialization clears inherited price anchors before selecting the target
family rarity's `valueAnchors` entry and deriving its price at `absoluteLevel`.
Missing old anchors may initialize on detached actual-level candidates; native
commits publish them. `initializeValueAnchor:false` preserves an unanchored flat
value during structural comparisons and unchanged legacy validation. Canonical
checks validate exact anchor provenance as well as present value. See
[ItemValueService](ItemValueService.md).

`materialize({family,rarity,absoluteLevel,instance,scaleBonuses})` derives one
portable Thing record from the saved intrinsic rarity variant. It scales raw
attribute bonuses through the native rule and retains compatible ordinary
instance state: current absolute charge, temporary statuses, contents,
installed links, discovery and holder metadata. It rejects incompatible
charge mode/unit/capacity or contents before mutation. A newly added charge
pool requires one candidate per selected unit and starts at the variant's
explicit `initialAmount`. The native `ThingFieldRegistry` applies registered
extension rules such as clearing an ordinary slot when an implant slot exists.

`assertCanonicalCandidate` is the prewrite gate for direct item edits and
object field tools. A bound item must match its exact saved name, rarity and
level design; permanent differences require a distinct authored family name.
`prepareCanonicalUpdate` rematerializes level/rarity-only edits rather than
leaving stale scaled bonuses or effects on the old variant. Unreviewed legacy
items cannot acquire a guessed family by editing their metadata.

The service prepares plain records or detached Things. Callers own native
validation, holder/selection freshness, family proposal commit and rollback.
