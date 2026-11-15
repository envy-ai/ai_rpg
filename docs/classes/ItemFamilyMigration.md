# ItemFamilyMigration

`public/js/item-family-migration.js` presents reviewed legacy conversion inside
the existing `thingStackCombinerModal`. It reuses its native `CollectionView`,
keeper cards, full item tooltips, image lightbox, Lock/Unlock context menu and
modal lifetime. The native migration render branch passes its existing keeper
view to `renderExtras(group, choiceView)`; ordinary stack combining is unchanged.
Review runs only when the server-rendered migration capability is enabled.

## Review pages and working choices

The Items page shows **all remaining genuine design conflicts together**, with
name, absolute level and rarity headings and responsive groups of native cards.
The backend's `requiresKeeperChoice` distinguishes competing base designs from
singletons and equivalent designs. Automatic groups are skipped;
`automaticDisposition: canonicalize | preserve` records whether a proven family
can be used or mechanics must remain unchanged. Unknown raw designs never force
a keeper or rename merely to get through review. Back can revisit already
reviewed conflicting groups without presenting automatic groups as questions.

The progress label counts actual unresolved conflicts, such as `3 items left`,
rather than their positions among every item cohort. Selecting a keeper or
changing a lock updates the working copy immediately and sends no request.
Locking the selected keeper clears its choice; unlocking does not choose it
again. All locked designs need no keeper. Chosen groups stay on the current page
until Continue so the user can revise several decisions before saving.

Continue sends all dirty keeper, lock and artwork choices in one atomic request:

```
POST /api/item-families/migration/draft/choices
{
  draftId, sourceFingerprint,
  keepers: [{ groupId, keeperThingId }],
  locks: [{ thingId, locked }],
  art: [{ familyName, rarity, imageId }]
}
```

A null keeper explicitly stages a cleared, incomplete decision. The backend
validates a detached draft in locks, keepers, artwork order and persists once.
Any failed row preserves the whole prior durable draft. The client retains its
working copy and page on error, keeps choices editable and allows retry. Continue
requires the current page's required decisions; Save Draft & Close may save a
partial draft. Neither action mutates live Things.

Legacy records with invalid saved fields or zero/multiple real holders are
excluded by the backend and remain unchanged. During review, a native expandable
`N legacy items left unchanged` summary lists their names/IDs, exact fields,
reasons and corrective guidance using safe text. This list never disables review
or creates a popup for each record; its expanded state survives local choice
rerenders. It uses `draft.source.skippedMembers`, or the existing audit's compact
`skippedItems` before a source is available, without another request.

When no review is required, the audit instead posts one shared nonblocking
warning notice: `N legacy items left unchanged; review continues.` The per-page
notice fingerprint contains sorted item IDs, kinds, fields and reasons, excluding
images and other presentation state. Repeated unchanged audits cannot flood
notices. Leaving the loaded game clears that notice history; a new page/load has
its own history. Existing working keeper, lock, artwork and naming choices remain
untouched.

## Artwork, names and Apply

The Artwork page shows every unresolved family/rarity conflict together first.
Existing saved selections remain compact summaries inside a collapsed native
details section, such as `21 saved artwork choices`, with Change artwork. That
control moves the selected conflict into the active choices area and uses the
same native full cards, with Keep saved artwork to cancel the
local edit. Selections on this page stay visible until Continue and save in the
same batch contract. No selection is inferred, and original files are preserved.
Explicit shared artwork may apply to preserved legacy records without inventing
a canonical family.

After item and artwork choices are saved, Final review shows proposed names and
saved decision counts. Prepare Names & Review explicitly requests the backend's
whole-original-name batches. Choice clicks never request model work. Successful
preparation retains Final review, or returns to Artwork if newly prepared names
reveal an unresolved image conflict. A separate Apply Reviewed Migration action
is available only when the authoritative draft is ready. Navigation and naming
never apply the migration automatically. Back revisits artwork and item choices.
Successful apply may leave compatible physical stacks separate when their
references cannot safely be redirected. The receipt records each such partition
with its field, reason and corrective guidance; one shared warning notice reports
the number of groups kept separate. Item normalization and reviewed artwork can
still complete, and no extra confirmation or per-stack popup is introduced.

The migration dialog uses the available viewport with responsive group columns.
The native body is the sole vertical scroller; its original action row uses the
native modal footer outside that scroller while review is open. Closing restores
the ordinary stack-combiner structure. Keeper cards retain their native image,
tooltip, lightbox, context menu, level/count badge and reserved footer space for
wrapped proposed names.

## Closing, errors and freshness

Save Draft & Close flushes the entire local batch before closing. X and Escape
close without network writes and retain unsaved choices in memory for Resume
Item Family Review. A browser unload warning protects a dirty working copy;
unsaved choices do not survive an accepted reload or browser close. Durable saved
choices resume after reload. Opening an already active review does not reset it,
and an in-flight initial audit cannot replace an active working copy.

Errors preserve the original server message, field/fix guidance and backtrace in
the persistent native error dialog. `ITEM_MIGRATION_STALE_DRAFT` is classified by
its structured code, never words such as “changed” in an ordinary error. It offers
Refresh Review without disabling local choice controls or retry. Explicit refresh
checks the current draft and reapplies only local locks, keepers and artwork that
still match exact existing groups/members/choices. Incompatible or different-draft
responses leave the entire prior working copy intact with an actionable error.
Game-state notifications also retain a dirty working copy and request this explicit
freshness check instead of silently replacing it.

Discard Review / Start New remains available in the chooser and Item Catalogue.
It uses the native confirmation dialog, initially focused on Keep Review, before
explicitly deleting only the captured draft ID/fingerprint. Its warning includes
saved and local choices. A game/draft change while confirmation is open cancels
discard. Live Things and saves are unaffected by discarding the staged review.

A locked card restricts only keeper selection: its Unlock menu remains available
to mouse, keyboard and assistive technology. Whole-card `aria-disabled` is reserved
for a currently busy request. Migration hides and guards the ordinary combiner's
Clear Selection control so local clearing cannot diverge from staged choices.

The backend owns classification, durable draft/source provenance, naming,
canonical mechanics, compatible same-holder consolidation, reference checks,
atomic live commit and rollback. No keeper, rename, artwork or commit is inferred
from opening this interface.
