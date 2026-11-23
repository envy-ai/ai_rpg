# ItemFamilyMigrationService

Monetary value differences alone do not create competing design fingerprints or
block automatic canonical comparison. Converted family/rarity anchors use the
lowest-level valid selected copy, retaining deterministic keeper/canonical/ID tie
rules. Saved reviews permit narrowly verified derived-price rebasing in addition
to forward presentation completion: existing variants and anchors stay exact,
missing anchors must match observations in the verified old source, and values
and reuse fingerprints must match the deterministic formula transform. Keeper,
lock and accepted rename/attempt state survive; unrelated edits remain stale.
See [ItemValueService](ItemValueService.md).

`ItemFamilyMigrationService.js` is the pure reviewed legacy-item migration
program. Its static methods return detached draft data or a deeply frozen commit
plan; they do not mutate Things, holders, the catalogue or a save, and never call
a model. The API owns durable draft storage, logged XML naming completions,
reference indexing and atomic live commit/rollback.

`audit({things,families,rarityDefinitions,resolveHolder,catalogue,gameEpoch,
sourceSaveFingerprint,scaleBonuses,validateAutomaticCandidate})` snapshots portable Things with an authoritative
real holder, their original ID/count/mechanics/state and the family catalogue. A
migration-only resolver may return a typed `unplaced` or `ambiguous` ownership
classification for a saved item with zero or multiple real holder memberships.
Those items appear in `skippedItems` and the optional raw `source.skippedMembers`
snapshot. The same per-record disposition applies when a saved item has no usable
name or description, no positive absolute level, an invalid count, an
unconfigured rarity, or a typed native blueprint/charge-template error. The
public diagnostic is `{thingId,name,kind,matchCount,field,reason,fix}`;
invalid data uses `kind: "legacy-invalid"` and `matchCount: null`. These records
remain unchanged and out of cohorts, artwork, normalization and physical
merging; their usable existing names remain reserved. Raw skipped records
participate in source freshness and the receipt lists `skippedThingIds`.
Unexpected resolver failures and invalid classifications still stop the audit.
Clean source snapshots omit `skippedMembers`, retaining their prior fingerprint
shape. Forward-only background artwork completion on a skipped item can be
rebased under the same strict presentation-only rule as a reviewed item. It
returns a SHA-256 `sourceFingerprint`, exact name+absolute-level+rarity cohorts,
physical-merge protection reasons, raw-template uncertainty and conflicting
family/rarity artwork. Ordinary instance fields are excluded from mechanical
design comparison. Source narrative descriptions do not alone distinguish
mechanical designs. Raw bonuses come only from explicitly saved unscaled data
or a saved canonical binding; rounded observed bonuses and current charge never
supply an inferred raw template or fresh `initialAmount`.

Migration comparison projections treat absent/null `weight` as the same unset
field, while preserving explicit numeric zero and every populated weight.
Absent/null/empty/whitespace-only `properties` likewise mean no properties;
nonblank text stays exact. This narrow normalization covers design fingerprints,
native template comparison and automatic intrinsic-design proof. It changes no
live Thing, stored catalogue blueprint, immutable family template or source
snapshot/fingerprint. Real mechanics, registered mod fields, flags, raw bonuses
and unknown-raw-template handling retain their existing comparisons.

## Migration guard policy

| Boundary | Saved-data issue | Result |
| --- | --- | --- |
| `sourceState` holder resolution | Zero or multiple real ledger memberships | Typed `unplaced` or `ambiguous` skip; strict crafting and transfer holder lookup is unchanged. |
| `sourceState` item fields | Missing or invalid name, description, absolute level, count, or configured rarity | Typed `legacy-invalid` skip. No default level, quantity, rarity, or invented text is supplied. |
| `ItemCatalogue.blueprintFrom` during `sourceState` | Known invalid saved name, description, or charge template | Tagged `ITEM_BLUEPRINT_INVALID`; migration skips only this record and preserves its original cause and field. |
| `classifyGroups` automatic family proof | An otherwise eligible record cannot safely match a saved raw template, retain current contents/modules, or pass native candidate validation | Preserve the affected automatic name group with a nonblocking field-specific issue. An explicit keeper remains subject to strict validation. |
| `prepareCommit` optional physical merge | A protected or unsupported exact reference, unknown-quantity selection collision, reference inside a skipped item, missing live edit adapter, or unrepresentable combined count | Keep only that holder-local partition separate and report `receipt.unmergedPartitions`; valid normalization and other partitions continue. Exact salvage and well-formed container-transfer history lists preserve their positions when redirected. |
| `ItemFamilyReferenceIndex` source construction | Malformed or duplicate native holder ledger, conflicting holder descriptor or invalid saved graph shape | Stop; never invent a membership or silently rewrite the source graph. |
| `prepareCommit` and `ItemFamilyMigrationCommit` | Source fingerprint, changed holder/state, unresolved choice, explicit keeper incompatibility, invalid proposed family, unsafe explicit rename, or transaction failure | Stop without silently accepting the change; native rollback restores objects, order, timestamps and references after an interrupted commit. |

Skipped raw records are present in the source fingerprint and may rebase only
the same forward-only background artwork completion as eligible records.
Changing a skipped item's ownership or other state makes the review stale.
Only known saved-data validation failures become skips; unexpected code,
catalogue, registry, resolver and transaction errors remain visible.
Migration receives hydrated live `Thing` records: `Thing.fromJSON` normalizes
status effects to an array, and `ItemCatalogue` validates every saved family's
variant array on hydration. Those native shape guarantees keep status-effect
iteration and variant lookup outside the per-record skip classifier. Charge
template parsing is the isolated native domain validator whose original error
remains attached to the tagged blueprint error.

Each cohort exposes `requiresKeeperChoice`: only competing base designs at the
same name, absolute level and rarity need a human keeper. Other cohorts expose
`automaticDisposition` as `canonicalize` when the complete name-wide raw
family and every intermediate tier are proven, or `preserve` when that proof is
missing. With the native scaler and detached candidate validator supplied, the
audit also materializes each proposed automatic item and checks its intrinsic
design, current-state retention and current setting rules before classifying it.
The state check uses every eligible source member, including installed modules
outside the automatic name group; an invalid or skipped dependent module keeps
the automatic group preserved instead of becoming a later whole-commit error.
An incompatible saved
item stays `preserve`, with `automaticPreserveReason` identifying the field and
native failure and one nonblocking group issue in the audit data;
the complete same-name automatic set stays unchanged rather
than applying only some tiers. `reclassifyDraft` repeats this read-only check for
an already saved review without removing its keeper, lock, name or art choices.
`prepareCommit` repeats the check using its native validation callback, so a
stale automatic disposition cannot bypass it. Explicitly selected competing
designs still undergo strict commit validation. Preserved records keep their name, mechanics, ID and holder without a
keeper prompt. They appear in `receipt.preservedThingIds`; their mere presence
does not make the review required again. A read-only GET reclassifies older
saved drafts for display without dropping existing keeper, lock, accepted name
or artwork choices. Later draft edits persist that classification.
Reclassification recalculates each member's derived design fingerprint from its
unchanged Thing snapshot, so saved reviews no longer retain false conflicts
caused only by these unset field representations. A rename candidate whose old
context hash matched receives the updated derived hash while retaining its
accepted name and attempt state. Original source snapshots, source fingerprints
and all exact-state/holder/catalogue freshness checks remain authoritative.
`rebasePresentationChanges(draft,currentAudit)` also permits a completed
background artwork or short description to appear while a saved review is open. It first
verifies both recorded source fingerprints, then requires identical item IDs,
holders, families and all non-presentation Thing fields. Only an absent image
ID, image prompt or top-level short description may gain a nonblank value;
populated values cannot be replaced. `lastUpdated` may change by itself when
every other saved field is identical, or alongside one of these forward
completions. The native `Thing.shortDescription` setter updates the top-level
field and timestamp, so a changed metadata short-description mirror remains
strict. Existing artwork replacement or any mechanical, count or holder edit
remains stale. The detached rebase updates source, group
and naming snapshots plus newly needed artwork conflicts, while retaining
valid keeper, lock, name and artwork choices. It never changes live Things.
The stored source snapshot contains only members, families, game epoch and
source-save fingerprint; its own derived hash is kept beside it. A previous
saved draft that accidentally embedded its own hash is accepted only when that
nested hash exactly matches the declared hash, removing the nested field
reproduces that hash, and the independent base-source hash also matches.
`repairSourceSnapshot` makes this narrow correction on a detached view.
When competing designs all lack a raw template, an explicit keeper may still
authorize copying its observed base mechanics within that one absolute level
and rarity. This makes no family proposal and saves no inferred unscaled
bonuses; affected IDs remain in `receipt.unresolvedThingIds`. Native detached
validation still refuses incompatible current charge, equipment, module or
container state before any live update.
If an unlocked member in that reviewed observed-keeper cohort retains
instantiated children or pending content seeds, the effective selected design
becomes a container for every unlocked receiver. Detached candidates carry
`isContainer: true`, the native `container` flag and its metadata mirror, while
retaining each source's exact child IDs or seeds. Other selected keeper flags
remain intact. Locked records do not force this promotion and stay unchanged;
saved immutable family variants and ordinary canonical edits still reject
incompatible contents. The source snapshot is never repaired or mutated during
review.
Automatic canonicalization also compares the complete observed intrinsic
blueprint before and after native materialization. A meaningful stat,
description, effect or other base change leaves that automatic group preserved
rather than applying an unchosen design change.
Saved family variants and proven keeper templates are compared through a
detached native Thing projection, including normalized empty fields, equipment
slot rules, structured effects, raw bonuses, charge templates, registered mod
fields and all native flags. The comparison uses a fixed detached ID and never
rewrites the existing variant. A real conflict reports the differing fields
and distinguishes an immutable saved-family mismatch from unrelated selected
winner templates.

Saved rarity display casing is preserved verbatim in the source snapshot and
fingerprint. Cohort, family-tier and artwork comparisons use the native rarity
key normalization and require a configured key; an unknown rarity is reported
with its Thing ID and is never mapped to the default tier. An approved commit
may write the canonical key to a family-bound item.

`createDraft(audit,{id,gameEpoch,sourceSaveFingerprint})` freezes that source
contract into durable JSON-compatible data, recomputing its fingerprint when the
API supplies epoch/save identity. The API should supply its persisted draft ID;
the pure default is `item_migration_1`. `setKeeper(draft,groupId,thingId|null)`
accepts only an unlocked member of that exact cohort; null clears a staged
keeper and leaves a partial draft that cannot enter naming or final commit
until the conflict is resolved. `setLock(draft,thingId,boolean)` clears a newly
locked keeper and invalidates that record's proposed rename/reservation. Other
still-valid accepted siblings remain reserved. All-locked groups are rename
only. These methods return new drafts rather than modifying their arguments.

`planRenameBatches(draft,{targetSize:30})` packs complete original normalized-name
groups in stable order. Stack/design records count once regardless of physical
quantity. A single oversized group runs alone without truncation. It returns
exact `candidateIds`, output candidates, full original-name cohort/sibling
context, accepted sibling names and the protected/reserved namespace. Thus
12+12+12 becomes 24/12, 25+10 becomes 25/10, and 40 remains 40.

`applyRenameResponse(draft,batch,xml,{attempt})` parses the native versioned
`<itemRenames><item><thingId>…</thingId><name>…</name></item></itemRenames>`
contract with the existing strict XML parser. Rows validate independently;
unknown/duplicate IDs, populated malformed fields, missing rows and normalized
global-name collisions retain field-specific repair guidance. Stable candidate
order determines which duplicate proposal is accepted. Valid names are reserved
immediately and never re-requested merely because a sibling failed. A malformed
whole envelope trusts no row and consumes one attempt. Each unresolved record
gets at most two attempts total, after which the approved deterministic name is
`Original Name, L2, Common`, followed by the first available ` v2`, ` v3`, etc.
The UI badge still uses `L.2`. Attempt counters, feedback, accepted names and
reservations remain in the draft across reload/resume.

`setArtChoice(draft,{familyName,rarity,imageId})` accepts only an explicitly
selected original image card. Conflicts follow the final reviewed identity:
locked records receiving distinct names no longer conflict under their old
shared name. Explicit selections are retained in `artSelections`; no image is
chosen automatically and no image file is deleted. Where no raw family can be
proven, the selected image is applied to existing same-name/rarity legacy
records directly after approved commit, without inventing a family or changing
their mechanics.

`prepareCommit(draft,{things,catalogue,resolveHolder,referenceIndex,gameEpoch,
sourceSaveFingerprint,scaleBonuses,validateCandidate})` rechecks the entire source
fingerprint, cohort membership, lock/keeper/name/art disposition, global
namespace and exact state. `scaleBonuses` is the native level/rarity scaler;
`validateCandidate(candidate,source)` can additionally run native detached Thing
and mod invariants. Canonical candidates use `CanonicalItemFamilyService` and
retain exact charge amount, temporary effects, holder/count, equipment, module
links and contents. Incompatible current state fails unchanged with the
original cause and explicit repair guidance for explicit keeper changes.
Observed-only adoption remains unresolved rather than inventing a raw family.
Proven family mappings still reject incompatible selected raw winners or
unprovable intermediate tiers; automatic groups that cannot safely adopt a
family remain preserved.

The immutable result contains:

- `familyProposals`: only proven contiguous raw families, preserving existing
  family IDs and their optimistic `expectedFingerprint` when extending.
- `operations.normalize`: exact Thing/keeper IDs, family ID or pending
  `familyName`, absolute level and rarity.
- `operations.rename`, `operations.merge`, and `operations.art`: explicit names,
  same-holder survivor/source IDs and summed quantities, and manual artwork.
- `redirects`: source-ID to holder-local survivor mappings, preflighted through
  `referenceIndex.assertRedirectSafe(from,to)`. Name changes likewise require
  `assertNameMappingSafe(originalName,newName,thingId)`. Missing reference
  authority refuses the affected operation.
- `receipt`: original/survivor/retired/renamed/unresolved IDs, before/after holder
  quantities and exact physical-consolidation counts, plus IDs skipped for
  missing or ambiguous ownership. `unmergedPartitions` records the holder,
  proposed survivor/source IDs and field/reason/fix for optional physical
  consolidations left separate by a typed unsafe structured reference or an
  unrepresentable combined count.

Physical consolidation requires unlocked same-cohort, same-holder records with
compatible prepared state. Charged/equipped/container/installed-module/temporary
state stays separate. The chosen keeper ID survives where it is in that eligible
partition; otherwise the stable local representative survives. No cross-holder,
level or rarity merge occurs. New family IDs are allocated by the API only after
preflight, then substituted for pending `familyId:null` plus `familyName` entries.
The receipt is preparation evidence; success and persistence belong to the API's
single atomic commit transaction.
Each optional partition preflights its cumulative redirect edits and native live
edit adapters before retirement. `ITEM_REDIRECT_UNSAFE` from protected or
unsupported references or unknown-quantity selection-list collisions preserves
that partition unchanged; accepted normalization and other partitions continue.
A combined count beyond safe integer precision likewise leaves its original
stacks separate. Individual invalid counts are classified during source audit;
neither path clamps quantities. Receipt `holderQuantities.previousCount` and
`newCount` are exact numbers while safe and decimal strings for larger totals,
computed with integer arithmetic; they are reporting values, not mutation
instructions.
Historical salvage and validated container-transfer output IDs are explicit
positional lists whose entries remain in order even when several past outputs
share one survivor. Unexpected
reference-index failures, changed holders, invalid redirect topology and
explicit rename failures remain fatal.

The frozen commit plan also exposes `candidateStates:[{thingId,candidate}]` for
the exact detached normalized DTOs already validated during preflight. The API
applies these through the native mutation service rather than recomputing them.
[ItemFamilyReferenceIndex](ItemFamilyReferenceIndex.md) supplies the authoritative
saved-graph reference checks and exact edit plans used by that transaction.
