# ThingGenerationSchema

`ThingGenerationSchema.js` supplies named mod fragments for the item-generation
schema pilot. Core field layouts are in `schemas/xml/item.schema.xml`, reviewed
against the canonical item prompt, ThingFieldRegistry and `parseThingsXml`.
Complete generated item definitions require name, description and a nonblank
shortDescription. Other optional scalars, collections and empty status-effect
containers retain their contracts. Manual XML import does not opt into the new
generation-only summary requirement; Thing/save hydration remains unchanged.
Business counts, nonempty text, mechanics and conditional requirements remain in
the existing generation parsers/validators.
The shared item and status-effect schema descriptions now name the numeric charge,
discrete-only ammo, duration and module-slot conditions used by those validators.

Both `item.schema.xml` and `item-family-variant-v3.schema.xml` require the
short-description element. Family-v3 explicitly requests a 5–10 word essence
summary without the item name, stats or rarity for every newly authored normal,
renamed or missing-tier variant. Its domain parser checks nonblank plain text
with an exact variant path even without a schema; omitted, self-closing, empty
and whitespace-only summaries all reject. Word count/style are prompt guidance,
not additional validators. Existing saved/reused family tiers remain readable.

`parseThingsXml({requireShortDescription:true})` adds required/structure errors
to its existing per-item validation collector. All fresh generated server
definitions and full craft/scenery outputs opt in; full separation outputs do
too, while physical stack splits retain the original summary. The option
defaults to false for manual import and other non-generation readers. Missing
summaries therefore return ordinary correction feedback before Thing creation,
alongside independent charge/mod errors instead of being accepted for later
automatic backfill.

Family-v3 variants reuse the shared registered-field specimen from ordinary item
generation. Configured module IDs and conditional slot-type instructions therefore
reach both standard/TinyBrain family authoring. A sole module type is omitted from
generator child descriptors and inferred at native parsing/write boundaries;
multiple types remain explicit semantic requirements. The named module fragment
allows an omitted type child, preserving an empty slot entry as one slot and an
empty slot collection as zero. Populated invalid IDs still reject with alternatives.

| Generation path | Named file |
| --- | --- |
| Character inventory and container compact roster | `items-plan.schema.xml` |
| Character inventory and container contents | `items.schema.xml` (empty batches allowed) |
| Shared single-Thing generation | `single-item.schema.xml` (exactly one item) |
| New/renamed/missing-tier portable-family variants | `item-family-v3.schema.xml` / `item-family-variant-v3.schema.xml` |
| Location standard/TinyBrain final expansion | `things.schema.xml` |
| Location TinyBrain compact roster | `things-plan.schema.xml` |

`getThingGenerationSchemaExtensions({ registry, baseDirectory })` reads the active
Thing fields from the shared registry and enables corresponding named fragments
at `mods/<modName>/schemas/xml/item-fields.schema.xml`. Modules and Implants ship
these files. The helper verifies optional scalar/collection declarations and the
registered collection item/child names and required flags; it never constructs a
new field tree in JavaScript. Disabled/unregistered fields do not become allowed
merely because they exist in a fragment. Missing or contradictory active-mod
fragments fail explicitly before generation when the schema guard is enabled.
Future mods exposing generated Thing XML add this small named fragment alongside
their existing canonical field registration.

The server passes the extension helper lazily with explicit file references.
Location TinyBrain chooses its roster file for the planning checkpoint and its
full-Thing wrapper only for the final stage; that final schema cannot leak into
its preceding shape. No item objects are created until the unchanged parser and
atomic preparation/commit pipeline validates the full batch.

`getRegisteredEntityGenerationSchemaExtensions({ fields, fragmentFile, extensionName, baseDirectory })` shares the same checked file-fragment composition with NPC/player generation. Server NPC generation supplies active XML player fields and named `player-fields.schema.xml` fragments under each owning mod; current NSFW Boost fields use its own fragment. Registered layout declarations stay in files, and missing/mismatched fragments fail explicitly.
