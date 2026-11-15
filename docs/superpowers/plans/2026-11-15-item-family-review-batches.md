# Item family review: batched choices and consolidated pages

Implemented and verified; runtime activation requires the user's restart approval.

## Scope and acceptance

Keep review edits in a browser working copy. Keeper, lock and artwork clicks
must respond immediately without a request. Continue and explicit Save Draft &
Close submit one atomic batch of pending choices. Applying item migration remains
a separate explicit final action; saving review choices never applies it.

Render all remaining genuine item conflicts together in the existing native
modal, independently of their positions in the full legacy audit. Use available
viewport space, responsive group sections, native keeper cards, full item
tooltips/lightbox/context menus and one scroll owner. Artwork has its own page
with all outstanding artwork conflicts. Counters report decisions remaining,
never positions among automatic/preserved legacy records.

Local choices remain editable after a failed request. Retrying or refreshing
retains pending choices and validates them against the refreshed draft. Escape
or the close control retains the browser working copy for resume; explicit
Save Draft & Close flushes it first. A page reload warns about unsent choices.
Game changes must not carry an old working copy into a different review.

## Legacy ownership inconsistencies

Optional migration must not make an otherwise loaded game unusable because an
old item has no authoritative holder or appears in several holder ledgers.
Migration leaves those records untouched and reports skipped IDs for inspection;
it does not invent an owner, delete the record, or require a repair before other
items can be reviewed. Their names remain reserved, and commit artwork fanout
must exclude them as well as excluding them from normalization and merges.
Direct transfer, crafting and separation retain strict holder validation because
those operations actually move or consume items. Unexpected implementation
errors must still surface rather than being swallowed as legacy inconsistencies.

## Data and validation

Add `POST /api/item-families/migration/draft/choices` accepting the existing
draft ID and source fingerprint, plus keeper, lock and artwork choice lists.
Validate source ownership once, stage locks, keepers and artwork on a detached
draft, and persist once only after all rows validate. Reject unknown or duplicate
targets with field-specific repair guidance. Preserve old draft state on failure.
Use structured error codes for actual stale source conflicts rather than
classifying error message words and permanently disabling the chooser.

Fix the checked-artwork rebase snapshot: an audit result includes its own
derived fingerprint, which must not become part of the fingerprinted draft
source. Construct source snapshots from the explicit source fields. Repair the
already-deployed erroneous nested-fingerprint shape only when removing that
one matching field proves the original declared hash and the independent base
source proof is valid. Preserve staged choices and all unsafe-change checks.

## Implementation sequence

1. Reproduce the deployed nested-fingerprint failure from the read-only draft.
2. Implement canonical source snapshot handling and the atomic choice endpoint.
3. Check a consolidated layout mockup, then extend the native chooser render slot
   and browser working-copy controller. Update SCSS and compile its CSS.
4. Verify native backend and browser behavior, including failure recovery and
   saving/reloading a repeatedly rebased draft. Update class docs and the index.
5. Present the completed change before requesting any needed server restart.
   Do not reset or commit the user's live review while implementing it.

## Verification

Use the existing isolated Node/browser fixtures under the prescribed 16 GB,
no-swap systemd scopes. Backend cases cover atomic batch application, invalid
last-row rollback, stale ownership, narrowly repaired deployed snapshots and two
successive image completions across persistence. Browser cases cover three
conflicts far apart among hundreds of automatic groups displayed together,
correct live counts, no per-click requests, one batch per Continue/Save, local
keeper/lock/art editing, native inspection, retry after errors, retained working
copies and explicit final Apply. Verify desktop/mobile geometry and the ordinary
stack combiner. Reuse unaffected prior full-suite passes.

## Verification results

The affected backend suite passed 45 cases. The final focused API suite passed
13 cases, including two delayed choice batches across successive artwork
completions and persisted source repair. The native browser fixture passed 10
cases covering the all-conflicts page, staging, stale refresh, retry, saving,
desktop/mobile layout and the ordinary combiner after closing migration.
Desktop screenshots confirm all three sparse conflicts fit together and all
outstanding artwork precedes the collapsed saved-choice section. SCSS is
compiled, JavaScript syntax checks pass, and the native template/inline scripts
were parsed. No live review choices or game state were changed during this work.
