# ThingMutationService

## Purpose

`ThingMutationService.js` is the validation and commit boundary for AI-directed Thing creation, direct field updates, alteration, and recreation. It separates candidate preparation from persistence so malformed XML, conflicting hard constraints, or a whole-Thing invariant cannot partially change live world state.

Within an active native generation readiness scope, a standalone successful `commitCreate` registers its final canonical Thing ID after runtime registration. `commitCreateBatch` waits until the entire batch succeeds before registering any member; rollback discards registered readiness records and removes created Things. Detached candidate preparation and family resolution do not register entities.

Placement may subsequently merge a newly registered incoming stack into an
existing keeper. The native `ItemPlacementContext` boundary retires that exact
deleted source's unpublished readiness record and keeps the survivor's real
quantity notification. Final cohort release therefore resolves live identities
instead of retrying the deleted incoming ID. Neither this reconciliation nor
publication retries rerun creation or merge mechanics.

`commitUpdate`/`commitReplacement` capture only the edited Thing's ordinary item components before canonical replacement and queue the native projection after the accepted mutation. Short-description-only refinement and timestamp changes do not start a mid-turn notification; the next admitted base captures that representation. The adapter reads final holder and compact/full item scope; out-of-scope edits produce no shared line, while departure from a visible holder publishes its loss. A transient revision belongs to each live Thing. If delivery fails after commit, the exact prepared call retries the same notification and returns its prior receipt without replacing the Thing again.

`ThingFieldRegistry.js` supplies the canonical built-in field descriptors and aliases. `itemOrScenery` normalizes to `thingType`, and `type` normalizes to `itemTypeDetail`. Registered mod Thing fields are merged into the same registry for create/update filtering and patch application.

## Candidate Boundary

`Thing.fromJSON(data, { register: false })` creates an isolated candidate. It does not allocate or register an id and does not enter Thing id/name indexes or a runtime map. Candidate preparation clones input data, applies explicit constraints, constructs the unregistered Thing, and runs all whole-entity validators.

The service exposes:

- `prepareCreate(data, { constraints })`
- `prepareCreateBatch(entries)`
- `prepareUpdate(existingThing, patch, options)`
- `prepareReplacement(existingThing, generatedData, constraints, options)`
- `validateCandidate(candidate, context)`
- `commitCreate(prepared, { runtimeRegistry })`
- `commitCreateBatch(preparedEntries, { runtimeRegistry })`
- `commitUpdate(existingThing, prepared, options)`
- `commitReplacement(existingThing, prepared)`
- `audit(things, { warn })`

Batch preparation validates every member before registration. Batch commit validates the complete prepared list again and removes already-registered batch members if materialization unexpectedly fails.

## Validation And Commit

Core validation requires a nonblank name and description, an `item` or `scenery` Thing type, and consistent container state. `ModExtensionRegistry.validateEntity('thing', candidate, context)` then runs every registered whole-Thing validator. The modules mod uses this hook to reject invalid combinations such as module items with their own module slots, slots on scenery, slots on nonequippable items, and unknown module types.

`commitUpdate` and `commitReplacement` call `Thing.replaceStateFrom(...)`, preserving the registered object's id and JavaScript identity while replacing its validated private state and updating the name index once. Receipts include before/after checksums, changed fields, placement metadata, affected ids, commit time, and `committed: true`.

The direct `PUT /api/things/:id` editor now runs its native setters on a detached
candidate, validates the complete result and checks the canonical family before
one `commitUpdate`. The `updateObjectFields` chat tool checks the same canonical
candidate boundary after its registered-field preparation. Invalid later fields
therefore leave earlier fields unchanged; tool-visible errors retain their original
cause plus the rejecting field and corrective guidance.

A permanent direct edit can revise the canonical tier when the target is the
family's sole live unit. The editor and field tool validate the detached item
and family proposal before committing them together. The item and family IDs
are preserved, so future copies at the edited rarity use the revised design.
Other rarity variants retain their designs. A stack of multiple units counts
as multiple family members.

The editor's scenery-to-item transition, including dragging a Thing from
Scenery to Items, prepares a canonical family from that Thing's intrinsic
design without a generation prompt. A new family starts at the converted
Thing's current rarity (the configured default when unset). The conversion
keeps its ID, holder, level, quantity, contents, and artwork, and anchors the
observed price at the current level. For an existing family, the current tier
must match the design and the family supplies the canonical binding and art.
Conflicting or missing tiers identify what needs to change. A failed edit
before live replacement rolls back its newly registered family.

## Generation And Hydration

Single-Thing generation validates parsed XML plus explicit tool constraints inside the configured retry loop. Inventory, container-content, and location-Thing batches prepare every candidate before any member is registered. Callers must not reapply explicit fields after creation.

Character inventory generation also runs its final computed-level, scaled-bonus,
metadata and mod-field `prepareCreate` calls inside the same bounded correction
loop as strict `<items>` parsing and barter-stock counts. Thus an invariant such
as module slots on a nonequippable item returns its exact error to the model,
instead of losing the complete batch after the last completion. Registration,
inventory attachment and other postprocessing occur only after that loop accepts
all prepared entries; corrections never repeat a commit.

Container-content generation similarly validates strict inventory XML, every exact
pending seed name and minimum total count, mod invariants and final scaled
candidates inside one correction conversation. Additional valid items and surplus
counts are accepted inside the destination container; all candidates, including
extras, must pass before commit. Commit, attachment and pending-seed clearing stay
outside the correction conversation. Attachment or name-canonicalization failures
remove the newly committed batch while preserving existing contents and pending
seeds.
Location Things perform final scaled candidate preparation in the active standard
parser or TinyBrain final stage, preserving the approved roster during correction.

After save hydration, the API runs `audit(...)`. Audit failures are printed with Thing id/name and the validator error. Audit is read-only: it does not repair or normalize legacy state.

