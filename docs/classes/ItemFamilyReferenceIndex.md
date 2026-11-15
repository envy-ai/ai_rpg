# ItemFamilyReferenceIndex

`ItemFamilyReferenceIndex.js` prepares reference edits for explicit legacy stack
retirement and distinct-name mappings. It receives a complete detached
`Utils.serializeGameState`-equivalent snapshot, freezes its own JSON copy, and
never changes the supplied snapshot or live game. The migration API owns capture,
transaction freshness, edit application, checked Thing retirement and rollback.

Native investigation found `DomainIdMigration`'s existing private rewrite walker
covers every identity and remaps broad exact strings/map keys. Physical stack
consolidation needs narrower reference semantics, protected live-state refusal
and holder-order preservation. This index therefore uses the same saved domain
shape while deliberately exposing only explicit Thing-reference edit plans.
It does not invoke a world-ID migration or allocate IDs.

Construct with `new ItemFamilyReferenceIndex(snapshot,{holderLedgers})`. The
optional extra descriptors are `{holder:{type,id},path:[segments],thingIds?}`;
values must agree exactly with their path in the captured snapshot. Default
native authoritative ledgers are:

| Snapshot path | Holder |
| --- | --- |
| `players.<actorId>.inventory` | player/NPC according to `isNPC` |
| `players.<actorId>.barterInventory` | distinct NPC barter stock |
| `gameWorld.locations.<locationId>.thingIds` | location |
| `things.<containerId>.containedThingIds` | container |

A source and survivor each require exactly one membership and the same real
holder. Multiple authoritative lists for one holder, duplicate ledger entries,
cross-holder redirects and survivor-retirement chains fail with a path and fix.
Explicit extra ledger descriptors cannot replace the native membership checks
with guessed ownership metadata.

`assertRedirectSafe(fromThingId,toThingId)` validates known exact reference leaves
such as `thingId`, `itemId`, source/target/selected Thing or item IDs, weapon/ammo/
base/module/container item IDs, typed `entityId`/`sourceId`/`targetId` selectors,
the exact `generatedImages.<imageId>.entityId` slot,
known item-ID lists and embedded Thing DTO IDs. The native salvage writer stores
`chatHistory[index].metadata.salvageRecoveredItemIds[index]` as ordered historical
output IDs, so this exact path also supports redirects. Native
`container-transfer` chat entries store positional
`metadata.itemIds[index]` beside parallel `metadata.itemNames[index]` labels;
the exact path supports the same treatment only when those arrays have equal
length. Their positions, labels, narrative text and quantity wording are
preserved even if two past outputs now refer to the same surviving stack. No
current quantity is inferred from repeated IDs. Other selection arrays still
refuse duplicate survivor references. Canonical `things.<id>.id` and
registry keys are identities handled by the transaction's retirement operation,
not redirects. Current gear, installed-module/host and container-owner references
block retirement even if a serialized Thing omits a derived equipped flag.
Unknown exact ID fields, ID-keyed maps, compound references and selection-array
collisions refuse the merge before any edit. Opaque receipt keys and encoded XML
are not substring-rewritten; an unresolved structured reference requires an
explicit native mapping or preserving the original stack.
Expected protected, unsupported, or selection-collision redirect refusals carry
`code: ITEM_REDIRECT_UNSAFE` plus their exact field and repair guidance. Holder
staleness, invalid identities, malformed ledgers and invalid redirect topology
remain ordinary fatal errors. `assertSupportedLiveEdit(edit)` checks that the
prepared path has a native commit adapter before an optional physical merge is
accepted; explicit rename edits remain strict.

`assertNameMappingSafe(originalName,newName,thingId)` checks the exact original
record and supported name selectors (`itemName`, `thingName`, source/target/ammo/
weapon/selected names, native item/weapon selectors and typed entity names).
Multiple existing same-name Things require the selector's associated exact ID.
Source, target, weapon and ammunition roles use their matching ID fields rather
than guessing from another item in the same request. Unknown item-name fields or
name-keyed item maps reject with concrete repair guidance. Ordinary entity names,
status names, narrative descriptions and prose never become item references just
because their text happens to match.

`prepareRedirects([{fromThingId,toThingId}])` returns a deeply frozen array of
`{op:'replace',path:[segments],before,after}` edits. Holder edits replace the whole
ledger with the retired IDs removed, preserving the survivor's original ordering;
the survivor already belongs to that same ledger. Other known leaves receive
exact scalar replacements. Edits inside records the transaction will retire are
omitted. Combined redirects recheck list collisions so two sources cannot create
duplicate survivor selections with unknown quantity meaning. Migration checks
the cumulative edit plan after each optional holder-local partition, preserving
prior safe partitions when a later one has a typed unsafe reference.

`prepareNameMappings([{originalName,newName,thingId}])` returns the equivalent
frozen exact-selector edits. It refuses two names targeting the same unresolved
reference. Canonical Thing renames remain the migration service's explicit
`operations.rename`, not a broad name replacement.

The index excludes `itemCatalogue` archives, migration-draft roots and allocator
metadata. It preserves prose, descriptions, messages, prompts, summaries,
memories, notes, filenames and URLs. Every other structured value is inspected
for exact or compound retiring-ID references; unsupported fields stop unchanged.
Apply each returned edit only after matching its exact `before` value inside the
same native transaction that changes counts, redirects IDs and persists the save.
