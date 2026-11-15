# ItemFamilyMigrationCommit

`commitReviewedItemFamilyMigration` applies only a saved, user-reviewed draft. It
rechecks the current runtime epoch and independently computed source fingerprint,
then builds a detached `ItemFamilyReferenceIndex` from the complete serialized
game state. Unsupported structured references on an optional physical merge
leave that partition separate with a receipt diagnostic; explicit rename
references and unexpected or stale reference failures still stop before any
write. Narrative text is never rewritten as an item reference.

The commit prepares all normalized candidates and family proposals before
changing Things. It applies the selected canonical designs to unlocked records,
renames locked records while retaining their mechanics, and physically combines
only compatible unlocked stacks in the same real holder. It redirects checked
structured references for retired source IDs, including exact generated-image
`entityId` metadata and ordered salvage/container-transfer output IDs in chat
metadata, and assigns the explicitly selected family/rarity artwork. Those
historical entries keep every position and their narrative/quantity context
even when two positions redirect to the same surviving stack. Other selection
lists still refuse duplicate targets.
Image files, URLs and prompts are left intact.
When a competing same-level/rarity cohort has no provable raw template, an
explicit keeper choice may apply its observed intrinsic design without creating
a family or saving inferred raw bonuses. The receipt lists those IDs as
unresolved. Nonconflicting records with unknown raw templates remain unchanged
and appear in `preservedThingIds`.
An explicit artwork choice updates every surviving same-name/rarity copy,
including unbound legacy items. If a family exists, its rarity artwork slot is
updated as well; the choice does not invent a family for unbound copies.
Items skipped from the read-only review because they have zero or multiple
authoritative holder memberships remain unchanged, even when their name and
rarity match an explicit art choice or an existing shared family. Optional
physical consolidation stays separate when it would need to rewrite a
structured reference inside a skipped item. An explicit rename whose reference
edit would change a skipped item fails before writes with the affected path.
`receipt.unmergedPartitions` reports optional holder-local source/survivor IDs
and the field, reason and repair guidance for every unsafe partition left
physically separate. An optional sum exceeding safe integer precision also
leaves its source stacks separate. Normalization and safe partitions still
commit without clamping any quantity. Holder receipt totals use numbers in the
safe range and exact decimal strings above it.
Approved family-bound records receive the configured rarity key, so saved
display casing such as `Common` resolves the same `common` family variant and
shared artwork. Read-only review retains the exact saved rarity and source
fingerprint; locked records without a proven family keep their original value.
Family-bound locked renames retain their populated mechanics and instance state;
absent optional value, weight and properties mirrors use the native canonical
`null` representation. Each detached candidate must pass the native canonical
base check before its live Thing update.

Failure restores the catalogue, original live Thing objects and IDs, exact
counts/fields/timestamps, holder membership, artwork and edited structured
references. Native `captureDeletionRollback` revives an actually retired Thing
without replacing its JavaScript identity. Before any mutation the commit also
captures each affected holder's private ordered membership and raw timestamp in
a native rollback closure. After revival, narrow closures on `Player`, `Thing`
containers and `Location` verify exact membership and live object identities,
then restore order/timestamp without
replaying equip, mod, transfer or merge hooks. An incomplete rollback raises an
`AggregateError` with the original cause. The API clears the durable draft only
after a successful receipt.

`ItemFamilyMigrationApi` exposes read-only audit, draft choices, logged XML
name batches, explicit draft discard and commit under `/api/item-families/migration`.
The read-only GET reclassifies an older saved draft in its response so automatic
cohorts no longer require keeper clicks. Existing keeper, lock, accepted name
and artwork choices remain in the draft; a later draft edit persists the
classification. Only competing base designs in an exact cohort require a
keeper choice.
New draft IDs come from the shared sequential allocator. Discard requires the
current saved draft ID and source fingerprint, so a delayed old request cannot
erase a newer review.
The persisted local catalogue draft provides provenance across save reloads. It
rebases to a new runtime epoch only if the complete current item, holder and
family source matches the reviewed snapshot; a direct stale commit never uses
the draft's old epoch as the current value. A stale draft is never silently
replaced by a new one.
If background artwork completes after review starts, read-only GET can project
the compatible absent-to-generated image/prompt change without saving the
draft. `POST /api/item-families/migration/draft` persists that checked
projection before continuing, including when the runtime epoch is unchanged.
All previous keeper and valid artwork choices remain staged; new artwork
conflicts, if any, still need explicit selection. A preexisting image replaced
by another or a non-art state edit still fails freshness checks.
`POST /api/item-families/migration/draft/choices` receives the exact draft ID
and source fingerprint plus optional `locks`, `keepers` and `art` arrays. It
applies locks, then keepers, then artwork to a detached draft and saves once
only after every choice validates. Duplicate targets and stale fingerprints
return field-specific errors without a partial save. A client may submit the
exact stored baseline fingerprint after a background image completion only if
the server has proved and projected that narrow compatible rebase. Staleness
errors include `code: ITEM_MIGRATION_STALE_DRAFT` for client recovery.
