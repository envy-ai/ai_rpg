# ItemContextProjection

`ItemContextProjection.render(items, {useShortDescriptions, rarityDefinitions,
currencyName, currencyNamePlural})` renders one holder without changing live
items. The shared `itemContextXml` Nunjucks filter escapes each scalar. Native
mod-produced `modPromptXml` fragments retain their trusted-markup contract in
full mode.

An optional private `rowTerms: Map` collects each rendered Thing ID's exact formatter terms for native journal deltas, including applied status rows. [BaseContextMarkdownRows](BaseContextMarkdownRows.md) uses the terms to emit affected member fields without repeating other family members.

Visible portable items group by trimmed, NFC-normalized lowercase name. Each
`itemGroup` in full mode has a name and XML `variants` grouped by rarity and
absolute level. With `useShortDescriptions: true`, the same holder groups render
as a compact Markdown list inside the enclosing inventory/items XML section:
one `* Name` heading and indented variant lines. A shared base-context legend
explains the rarity, absolute level, exact Thing IDs and per-record quantities.
Each variant lists its actual Thing IDs and per-record counts, short description,
recorded value in the setting currency, and equipped/charge/ammo/installed-module
state when present. Distinct descriptions and values remain next to their member
IDs; an unrecorded value is omitted, while recorded zero remains explicit.
Containers show separate indented contents lists. `moreInfo({type:'thing'})` can
retrieve full mechanics when needed. Applied status effects use `* Name: Short description`
entries in both modes. The entries omit expired effects, durations and stat modifiers.
The short projection omits on-use and on-equip effect definitions, bonuses and mod XML.

An ordinary player-action turn opts into `itemFamilySummaryOnly`. Its frozen
short context prints `* Name [familyId] (rarity L.level xquantity, …)` per
visible bound family and holder. A summary gives the aggregate count for each
rarity and absolute level. Unbound records, hidden records, and populated
containers retain their exact rows. Eligible items in visible containers can
use summaries within their own holder. The default exact formatter also renders
the [selected family details](ActionItemDetails.md) on demand.

Full XML mode retains every real record's exact ID and count plus equipment,
charge, on-use and on-equip effect definitions, bonuses, module XML/IDs, grants, container contents, properties
and other mapped state. Containers recursively group each separate contents ledger. Installed
module records stay excluded as standalone inventory entries. Hidden items remain
explicit separate `hiddenThing` records, and scenery is never combined with
portable groups. Holder boundaries come from the existing enclosing player,
NPC, party, location and container sections.

In full XML mode, empty scalar, object and list elements use XML's self-closing spelling,
such as `<containerContents/>`. Empty applied status lists are omitted. Populated values,
including `0` and `false`, remain explicit.

Legacy portable records with an unrecorded rarity or absolute level remain
standalone exact-ID item records until review. Their recorded fields and state
stay explicit; the projection does not guess a rarity/level or pretend they form
a proven canonical variant. Populated malformed fields still fail explicitly.

The base-context template selects `_includes/item-context-v3.njk` only when the
new server registers `canonicalItemFamiliesV3`. A still-running older server
continues to use the existing template branches and does not load the new filter.
The new filter is registered using `addItemContextFilter(promptEnv, {
rarityDefinitions: () => Thing.getAllRarityDefinitions() })`.

Regression coverage in `tests/item_family_context_v3.test.js` renders the native
base-context template and checks compact Markdown across player, NPC and party
inventories, location and scene item lists, and nested container contents. These
checks reject verbose per-item XML in short mode while retaining the separate
full-mode XML contract.
