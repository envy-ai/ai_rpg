# ItemFamilyCollections

`public/js/item-family-collections.js` is Play's portable-item grouping adapter.
It is enabled only when the server renders
`window.itemFamilyCapabilities.familySchemaVersion === 3`. Older running
servers can continue rendering their existing collection UI without probing new
endpoints. `views/index.njk` initializes the adapter with native item builders,
holder resolution, rarity definitions, count rendering, touch gestures, transfer
refreshes and barter staging.

The shared `renderThingCollectionPanel` applies its existing sort, visibility,
installed-module exclusions and search/equipment/slot filters before grouping.
Groups use canonical trim/NFC/lowercase names within one real holder. Barter
stock is a distinct holder ledger, and pending barter copies retain their native
transaction role. The records behind a group remain ordinary Things with their
original IDs, levels, rarity, count and state. A group never enters the Thing
cache or native single-item mutation API as an aggregate Thing. Counts describe
physical units, including when filters are active.

A multi-record parent uses the native `buildThingCollectionEntry` presentation
with its representative image chosen by highest configured rarity. Parent image
and native single-item controls are inert; group actions use the complete exact
member snapshot. Each represented rarity receives one equal-height border band,
independent of its quantity. Its count is the member sum. A parent level badge
shows `L.<level>` for one level or `L.<minimum>-<maximum>` for mixed absolute levels. All ordinary/child item icons have
black, white-outlined `L.<level>` badges immediately left of their counts.
Image refreshes retain the group count and level choice.

Parent hover uses the ordinary tooltip owner with one rarity-colored name,
`(L.<level>) x<count>` line per member and italic “Click to expand.” Mouse/tap,
Enter/Space and the context key/Shift+F10 expand the same control. The aggregate
summary is hidden while expanded.

Expansion composes `AnchoredPopup` and a child `CollectionView`; children use the
original holder's `buildCard` callback. The original collection cell remains in
place. A presentation copy of the aggregate top overlays its exact rectangle;
children follow with native card/table layout and spacing, margin and shadow.
The whole unit portals into the active native dialog, custom ModalStack root,
or body. Horizontal viewport constraints move the child panel independently of
the aggregate; extremely short bottom-edge space permits the approved vertical
repositioning and internal scrolling. Parent toggle, Escape, another parent,
owner rerender/detachment, game change or unload retire listeners and portals.
Native child context menus use their ordinary lifetime and can coexist with the
expansion through a separate `AnchoredPopup.exclusiveGroup`. The expansion
recognizes the portaled child menu before outside-click dismissal. A menu
action starts before the expansion closes, so **Edit** can open the editor for
the selected stack. Escape closes the most recently opened popup first.
Child click/lightbox actions run before close. Drag cancellation/failure retains
the expansion; native successful transfer acknowledgment closes it.

Parent drag captures only visible members. At an ordinary transfer destination,
it begins a read-only `POST /api/things/bulk-transfer/preview` for a server-issued
game epoch and freshness token. Crafting destinations dispatch through the
quantity-selection bridge before any transfer preview. Drop awaits that preview and submits one atomic
`POST /api/things/bulk-transfer` carrying source/destination holder and exact
`{thingId,count}` members. There is no per-child HTTP mutation loop. Equipment and
module/reload targets reject with an instruction to expand. With the separate
server-rendered `familyQuantitySelectionEnabled` capability, crafting slots accept
one exact same-holder family through the native quantity table. Expansion also
offers **Add family** in the crafting picker and **Salvage family** for salvageable
families. Their actions close the expansion before opening the quantity dialog.
See [FamilyQuantityPicker](FamilyQuantityPicker.md).
Container, location and actor destinations retain their real holder identity.
Holder projection recognizes native `metadata.locationId` before collection/source
display context, so raw location cache records and crafting clones agree after
refreshes. Explicit holder and container IDs retain precedence; native transfers
clear the previous holder's metadata, and quantity selection still checks actual
holder-ledger membership.
Barter groups preflight their complete snapshot against current native offer
and cart eligibility before updating the native cart; its price/commit owner
is unchanged. Coarse-input drag composes `wireTouchDragGestureCard`, preserving
the app's narrow-mobile scroll-first gesture and tap expansion.
