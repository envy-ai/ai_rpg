# ItemFamilyMigrationApi

`registerItemFamilyMigrationApiRoutes` composes the pure migration service with
native holder lookup, durable catalogue drafts, logged tool-free naming and the
checked commit adapter. Keepers, locks and conflicting artwork require user choices.

| Method/path | Purpose/body |
| --- | --- |
| GET `/api/item-families/capabilities` | Reports family schema version 3, migration review and aggregate transfer support. |
| GET `/api/item-families/migration` | Read-only audit: required flag, saved draft, cohorts, art conflicts and blocking issues. |
| POST `/api/item-families/migration/draft` | Creates or resumes the local durable draft; rejects changed source without overwriting choices. |
| DELETE `/api/item-families/migration/draft` | Explicit discard requires current `draftId` and `sourceFingerprint`; live Things remain unchanged. |
| PUT `/api/item-families/migration/draft/groups/:groupId` | Stages `keeperThingId` for that exact cohort. |
| PUT `/api/item-families/migration/draft/locks/:thingId` | Stages boolean `locked` for one original stack. |
| POST `/api/item-families/migration/draft/art` | Stages `familyName`, `rarity`, and an existing `imageId`. |
| POST `/api/item-families/migration/draft/choices` | Atomically stages local keeper, lock and artwork decisions from `{draftId,sourceFingerprint,locks:[{thingId,locked}],keepers:[{groupId,keeperThingId}],art:[{familyName,rarity,imageId}]}`; arrays may be omitted or empty. Explicit `keeperThingId:null` clears a choice for a partial saved review. |
| POST `/api/item-families/migration/draft/names` | Names whole-original-name batches, retains valid rows, retries unresolved rows once, then stages approved fallback names. |
| POST `/api/item-families/migration/draft/commit` | Explicitly applies the reviewed checked plan and returns its receipt. |

Choice/naming responses return `{success:true,draft}`. Errors retain message,
stack and available field/fix guidance. The batch applies locks, then keepers,
then artwork to detached draft copies, validates every row, rejects duplicate
targets and persists once only after all choices succeed. One invalid row
leaves the stored draft untouched. Partial choices can be saved before all
conflicts are resolved; naming and final commit still require complete keeper
decisions. Staleness responses include `code: ITEM_MIGRATION_STALE_DRAFT` for
client recovery. Responses disable caching. Overlapping
write/name/commit operations reject while a review operation is busy.

Read-only draft responses classify existing cohorts without modifying the stored
draft or its source fingerprint. `requiresKeeperChoice` is true only for competing
designs; other cohorts have an explicit `automaticDisposition` of `canonicalize`
or `preserve`. The route supplies the native bonus scaler and detached Thing/mod
validator to the read-only audit. If the current setting rejects an otherwise
unchanged automatic candidate, its group reports `automaticPreserveReason` and
stays preserved. Saved drafts are reclassified on each read, including drafts
that already carry an older automatic disposition. Existing keeper, lock, naming and artwork choices survive this
classification. Subsequent draft edits persist it. A missing original scaling
template alone does not require a keeper or a rename.

Player/NPC inventories, barter inventories, containers and location ledgers prove
holders; metadata alone does not. Migration indexes those native ledgers once
per audit and reports saved portable items with no unique real holder in
`skippedItems` (`thingId`, name, `unplaced` or `ambiguous`, membership count and
reason). Such records are left untouched, excluded from review choices and art
changes, and included as raw records in freshness checks. Other items can still
be reviewed and committed. The exported holder resolver used by crafting,
separation and bulk transfer remains strict; those actions never guess a holder.
Installed modules retain their native raw holder.

The same `skippedItems` list reports eligible-holder records with unusable saved
name, description, absolute level, count, configured rarity or a typed native
blueprint/charge-template error. These have `kind: "legacy-invalid"`,
`matchCount: null`, and exact `field`, `reason`, and `fix` values. The raw record
stays in the reviewed source fingerprint but receives no family, rename, merge
or artwork mutation. An unrelated valid record can still be reviewed and
committed. Unexpected resolver/registry errors, stale source, unsafe references
and invalid explicit choices continue to fail visibly.

The draft in the currently loaded catalogue is persisted saved-lineage proof;
requests never accept an arbitrary client-supplied draft. Its independently
computed full reviewed-item/holder/family fingerprint permits intentional reload
resume only when that source is unchanged. Resume rebases the local draft to the
current epoch; direct commit always supplies current authoritative values and
rechecks structured references. This is reviewed-content ownership, not a unique
global game-origin ID. Changed source preserves choices until explicit discard.

An absent image, image prompt or top-level short description that completes
during review can be projected
into the same saved draft after checking both original fingerprints and every
item, holder and family. GET remains read-only; POST resume persists the checked
source update even when the runtime epoch is unchanged. Existing art selections
remain selected, and a newly introduced art conflict requires a choice. Replacing
existing artwork or a populated short description, or changing item mechanics,
quantity or ownership, stays stale. A timestamp-only update is also accepted
when all other saved state is identical; background short-description generation
may update that timestamp without changing art.
The batch route also accepts the exact stored baseline fingerprint when a
forward-only artwork completion occurred after the client loaded the review,
but only after the server independently proves that rebase. Other stale
fingerprints reject. Source snapshots omit their derived self-hash. A previously
saved draft with an accidental nested self-hash is repaired only when the
nested hash equals the declared hash, dropping it reproduces that hash, and
the independent base-source fingerprint still matches; GET projects the repair
without saving and the next approved POST persists it.

Naming uses the versioned legacy-rename prompt/schema with full original designs,
reserved names and accepted siblings as read-only context. Only unresolved IDs
are requested. Parser failures consume the bounded attempts; cancellation, game
changes and host failures remain separate without live item mutation. Both model
configurations share the XML contract, semantic parser and native queue ownership.
Existing `itemCatalogue.json` saves persist choices and naming progress.
