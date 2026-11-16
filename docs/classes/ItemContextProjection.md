# ItemContextProjection

`ItemContextProjection.render(items, {useShortDescriptions, rarityDefinitions,
currencyName, currencyNamePlural})` renders one holder without changing live
items. The shared `itemContextXml` Nunjucks filter escapes each scalar. Native
mod-produced `modPromptXml` fragments retain their trusted-markup contract in
full mode.

An optional private `rowTerms: Map` collects each rendered Thing ID's exact formatter terms for native journal deltas: name, rarity/level, ID/count, value, description, keyed equipment/charge/ammo/module/container state, charge subterms, and the full XML record. It does not alter prompt output. [BaseContextMarkdownRows](BaseContextMarkdownRows.md) uses the terms to emit affected member fields without repeating other family members.

Visible portable items group by trimmed, NFC-normalized lowercase name. Each
`itemGroup` in full mode has a readable summary such as
`* Widget (common L.2 x4, rare L.5 x2)` and XML `variants` grouped by rarity and
absolute level. With `useShortDescriptions: true`, the same holder groups render
as a compact Markdown list inside the enclosing inventory/items XML section:
one `* Name (rarity L.level xquantity, …)` heading and indented variant lines.
Each variant lists its actual Thing IDs and per-record counts, short description,
recorded value in the setting currency, and equipped/charge/ammo/installed-module
state when present. Distinct descriptions and values remain next to their member
IDs; an unrecorded value is omitted, while recorded zero remains explicit.
Containers show separate indented contents lists. `moreInfo({type:'thing'})` can
retrieve full mechanics when needed. The short projection omits full effect,
bonus and mod XML payloads, matching the existing short-context policy.

Full XML mode retains every real record's exact ID and count plus equipment,
charge, effects, bonuses, module XML/IDs, grants, container contents, properties
and other mapped state. Containers recursively group each separate contents ledger. Installed
module records stay excluded as standalone inventory entries. Hidden items remain
explicit separate `hiddenThing` records, and scenery is never combined with
portable groups. Holder boundaries come from the existing enclosing player,
NPC, party, location and container sections.

In full XML mode, empty scalar, object and list elements use XML's self-closing spelling, such as
`<statusEffects/>` and `<containerContents/>`, instead of an opening and closing
tag pair with no content. These are the same empty XML values; populated values,
including `0` and `false`, remain explicit. The projection retains all item
records and fields while reducing repeated markup in large inventories.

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
