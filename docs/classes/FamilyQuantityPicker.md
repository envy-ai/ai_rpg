# FamilyQuantityPicker

`public/js/family-quantity-picker.js` exposes
`window.AIRPG_FAMILY_QUANTITY_PICKER`. It composes the existing ModalStack and
form-submit shortcuts; barter keeps its scalar quantity control.

`request({items, rarityDefinitions, title, name, initialMembers, owner, validate,
renderIcon})` returns a Promise resolving to exact `[{thing, quantity}]` allocations
or `null` on cancellation. The caller provides exact visible same-holder records,
ordered native rarity definitions and operation eligibility. `validate()` checks
freshness before apply. Optional `renderIcon(representative)` returns
`{element, dispose}`; Play renders the native ImageFrame and owns its ordinary
Thing tooltip with an abort signal. Close invokes every icon disposer.

When the eligible records contain exactly one available unit in total, `request`
skips the quantity dialog and resolves that unit automatically. It still checks
the active-request guard, source counts/ranks and native service availability,
runs `validate()`, and uses the same exact-source allocator as Apply. The resolved
member retains the caller's original Thing reference without changing inventory.
This path creates no modal or icons and does not move focus. A stack containing
multiple units or a family with multiple available members still opens the table,
including when editing a staged one-unit selection. Automatic selection failures
propagate to the caller's existing error handling.

The table groups by configured rarity and absolute level. Rows sort by that order;
new selections default to one unit in the first row and zero elsewhere. Existing
allocations can supply `initialMembers` to preserve edited amounts. Row shortcuts
are **0**, **1**, **max**; global shortcuts are **All of everything** and **Zero
everything**. Numeric inputs require nonnegative safe integers within their current
row maximum, and Apply requires a positive safe-integer total. Values are never
clamped. Enter submits the form; the shared shortcut supplies Ctrl/Cmd+Enter.
Escape/Cancel/backdrop dismiss and restore focus; the body scrolls independently
of the footer. `cancel(owner)` dismisses only the matching owner; an omitted owner
cancels the active request. Game change and final pagehide cancel it.

Allocation reuses the browser export of `ItemSelectionService.resolve`, selecting
exact row IDs in lexical ID order without mutation, splitting or cross-holder
lookup. Native craft count `0` and omitted count project to one before allocation;
the domain allocator's count semantics remain unchanged. Invalid populated counts
fail clearly. A single unranked legacy record remains selectable by exact ID with
an Unspecified label; multi-record unknown rank data fails with corrective guidance
instead of inventing a rarity/level order.

`views/index.njk` owns crafting/salvage policy, installed-slot snapshots, holder
membership and request serialization. Family actions preserve equipment,
nonempty-container, hidden-item, locked-parent and installed-module exclusions;
ordinary individual unequip remains separate. Installed logical slots flatten
the exact members into existing API slots, repeating the logical `slotIndex` while
never repeating a source `thingId`. Harvest and Modify Location retain their
existing one-unit behavior.

Amounts in the picker are proposed inputs, not inventory totals. Removing a
craft/process assignment clears only that proposal. Adding the family again starts
a new selection at one unit in the first row and zero elsewhere; **Edit quantities**
preserves the staged amounts instead. Each row's **available** value continues to
show its full eligible inventory quantity until a processing/crafting request is
actually submitted and committed.

The isolated process-mode regression stages partial amounts, edits and cancels,
removes the assignment, adds it again by family drag, and closes the interface.
The original inventory and cached source counts remain unchanged, no non-image
mutation request is sent, and reselecting shows the original availability and
family total while resetting the proposed amounts to the new-selection default.

Location sources use native `metadata.locationId` when no explicit holder is
provided. This keeps raw API/cache records and crafting display clones assigned
to the same real location even after a cache refresh removes the display-only
`craftingSourceType`. Mixed-level families therefore remain selectable without a
false holder-change error. Explicit holders and container membership retain
precedence; the live source ledger and freshness fingerprint still reject actual
moves, count changes and stale selections. Rejections identify the failed source
field (such as `items.<id>.holder`, `.visibility` or `.count`) and how to reselect.
The location-holder correction requires a game-server restart and page refresh
because the main view template is cached by the running server.

## Verification and activation

Focused verification passed 53 crafting/backend checks, followed by 16 overlapping
parser/prompt/schema checks after the final batch-inheritance correction. Sixteen
isolated browser checks covered family selection, payloads, tooltips, editing and
badges; an additional 320px check verified long rarity labels, square icons,
overflow and footer access after the final narrow-screen adjustment. Modified
JavaScript/templates passed syntax checks and SCSS was compiled.

The user-authorized restart activated the picker, batch salvage and chat-response
scope correction. The game and Strata restarted using the existing IQ3_S model
and `--ple-io direct`, then loaded manual save
`2026-11-16T03-49-05-853Z_Luminex_Online_-_HD_Anime-Exis-Workshop_District-char_exis-mwiq5519`.
Verification preserved all 2,583 history rows, player state and world clock, and
confirmed the live page capability and exact shared assets. No crafting or
salvage action was performed in the live game. The activation artifact directory
is recorded in `tmp/family-quantity-activation-current.json`.
