# ItemCatalogue

## Scope and implementation plan

Remember item definitions per game independently of live item instances. Normalize accepted registered items, retain definitions when the last copy is removed, persist a versioned catalogue, seed surviving items from older saves, and reset when changing games. Validate before replacing catalogue state. Verify normalization, consumption, rollback, save round trips, malformed input and world isolation.

## Records and lifecycle

`ItemCatalogue` is a process-local static catalogue reset with `Thing.clear()`. New definitions receive shared counter IDs such as `itemdef_1`; older saved IDs remain intact. Observed archive records retain their historical `reusable: false` field and a canonical `blueprint`. That archival field is not an authored portable-item classification. Exact blueprints deduplicate; names alone never merge differing observed definitions. Name lookup returns all matching definitions. Getters return detached copies.

Blueprints retain core fields, recorded rarity when present (including native unclassified/null rarity), recorded level, raw bonuses when actually known, structural target/equipper effects and registered mod definition fields and permanent intrinsic item statuses (duration -1), with instance bindings removed. Owner/location/count, temporary statuses on the item, hidden/discovery state, contents, installed module bindings, source/grant identities and harvest history are excluded. Value, weight and properties are preserved from metadata. Observed archives omit images and remain level-specific snapshots; they do not prove unobserved raw scaling. Authored families separately own canonical raw templates and per-rarity artwork.

Legacy Thing metadata may store value or weight as a display-formatted number such as `"1,200"`. Observed blueprint projection recognizes valid comma thousands grouping and records the numeric value (`1200`), including signed values, decimal fractions and explicit zero. The original Thing metadata, identities and references remain unchanged. Malformed grouping, unit-bearing text and arbitrary prose are not guessed or defaulted. Ordinary numeric strings retain their existing representation so previously saved definition identities remain stable. Saved catalogue records and standard-family variants retain strict canonical numeric validation; this compatibility conversion applies only when projecting live/loaded Things into archival definitions.

Family comparisons use `normalizeOptionalDesignFields` on a copy of the
blueprint. Equivalent number and numeric-text weights and prices compare equal.
Missing, null and blank optional weight, price or properties compare as unset.
Zero remains a value. This comparison also handles older items whose family
materializes an empty field that the original item omitted.

Registered construction tracks a provisional definition. Save capture retains current live definitions; normal deletion retains the final definition. Accepted replacement retains the old definition before tracking the replacement. Provisional snapshots superseded during initial generation are discarded. Rollback deletion uses `delete({ remember: false })` and removes unretained orphan definitions. Validation candidates never enter the catalogue. No recurring gameplay scans or LLM calls are added.

Blueprint projection requests static field metadata through `ThingFieldRegistry.getFields({}, { resolveDynamicText: false })`. It needs field names/storage rather than descriptive text, so construction, hydration and capture do not evaluate mod description/XML-placeholder providers. Schema consumers retain the registry's default dynamic descriptions. See [ThingFieldRegistry](ThingFieldRegistry.md).

## API and saves

`validateThing(thing)` performs pure blueprint preflight without IDs or catalogue changes. Candidate preparation and live replacement use it before mutation. `remember(thing, { retain })`, `capture(iterableOrMap)`, `forget(thing)`, `getById(id)`, `getByName(name)`, `getAll()`, `toJSON()`, `validateState(payload)`, `hydrate(payload)` and `clear()` own the catalogue. `itemCatalogue.json` contains `{ version: 3, definitions: [...], families: [...], migrationDraft }`; versions 1 and 2 remain readable, with saved IDs preserved. Missing legacy files initialize empty and loaded live items seed observed records. Present malformed data fails explicitly before world replacement. Definitions and families survive with no remaining instances.

`blueprintFrom` tags known invalid saved item records with
`code: ITEM_BLUEPRINT_INVALID`, an offending `field`, a repair `fix`, and the
original charge-template cause when relevant. Reviewed legacy migration can
leave only that record unchanged and report it. Ordinary candidate creation and
catalogue validation still reject the same invalid blueprint.

## Canonical portable-item families

Optional immutable `valueAnchors[rarity]` pairs are saved separately from unchanged
intrinsic variants and participate in family freshness fingerprints. Anchor data
survives extension, rollback and hydration. `prepareValueAnchors` stages repricing;
`initializeValueAnchors` commits at load/reload boundaries. `publishValueAnchor`
checks first-use tier anchors at native item commits. See [ItemValueService](ItemValueService.md).

`getFamilies()`, `getFamiliesByName(name)`, `getFamilyById(id)`, `validateFamilyCommit(families)` and `commitFamilies(families)` manage every portable item's family independently of observed snapshots. New families receive counter IDs such as `itemfamily_1`. Each has an exact canonical name, minimum/maximum rarity, inclusive ordered `rarities`, complete raw parsed `variants` retaining original unscaled bonuses, and optional `imageByRarity`. Effects may differ between tiers. Family name matching trims, normalizes NFC and lowercases. Family getters return detached copies.

A family commit validates the entire proposal set before allocation or persistence.
Fingerprint-checked extension keeps the same family ID, preserves every existing
immutable tier and fills missing intermediate tiers. Competing proposals in one
commit or stale sessions reject atomically. `familyFingerprint` covers mechanics,
excluding artwork, so independent rarity art completions do not conflict.
`setFamilyImage(id,rarity,imageId,{expectedFingerprint,expectedImageId})` checks
the exact family mechanics and affected art slot; explicit null clears that slot.
Family extensions preserve artwork assigned while authoring was in flight.
Extending an existing family that had no artwork map keeps that field absent
until an image is actually assigned; an empty map is not inserted merely by
committing an otherwise unchanged variant.

An explicit singleton-family edit can revise the existing rarity variant
under the same family ID. The commit verifies the saved family fingerprint
and the sole live unit, then updates the catalogue's revision and search index.
The native caller commits the edited item with the family so future copies use
the revised variant. The existing price anchor is preserved unless the edit
explicitly changes the tier's price.

Loading validates family ranges against the configured rarity order, including every intermediate tier. Unknown or missing variants reject before world reset. Historical observed snapshots still preserve their recorded rarity keys. Live observations never overwrite family templates. `generation` increments on clear/hydration so asynchronous sessions cannot commit into a replacement game.

`getFamiliesByName` uses a direct normalized-name index and clones only matching
families. `searchFamilies(query, { limit = 8, stagedFamilies = [] })` owns the
incremental [ItemFamilySearchIndex](ItemFamilySearchIndex.md), searching weighted
name/short/full text with the required local
[ItemFamilySynonyms](ItemFamilySynonyms.md) resource. `familyCount` exposes saved
family count without copying records. Queries return only a bounded detached
shortlist; staging overlays remain operation-local.

`familyRevision` is a monotonic process-local mutation counter independent of
world `generation`. Successful family commits, rollback, transactional restore,
clear/hydration and value-anchor publication advance it. Name and search postings
update at the same text-mutation boundaries. Artwork-only updates do not advance
it or reindex text. Search results resolve saved IDs back to current families so
fresh anchors and artwork remain visible without text reindexing. Neither
revision nor any derived index is serialized; hydration reconstructs indices
from validated saved families and preserves all existing IDs.

See [ItemReuseService](ItemReuseService.md) for all-item family authoring, reuse and
contiguous extension. There is no standard/nonstandard decision in model output.
`getMigrationDraft`/`setMigrationDraft` persist reviewed choices independently of
live Things. `captureTransactionalState`/`restoreTransactionalState` support scoped
synchronous native commit rollback; never restore such a snapshot across awaits
or a game reset. Recipe knowledge remains separate.

[ItemCatalogueApi](ItemCatalogueApi.md) exposes detached stored definitions and
families without live-world scans. [ItemCataloguePanel](ItemCataloguePanel.md)
browses them under Play → Story Tools while distinguishing observed recorded-level
mechanics from raw family templates.

## Charge definitions

Blueprints include structural `chargePool` fields and loose `ammoType` but omit `chargePool.amount`. Depleting a live item therefore does not create another mechanical definition or change a standard family. An observed amount is never promoted into an implicit default. Family templates require an explicit `initialAmount`, validate it against mode/capacity, and omit current amount. Fresh reuse initializes only from that declared value; copying an existing Thing retains its current amount instead.
