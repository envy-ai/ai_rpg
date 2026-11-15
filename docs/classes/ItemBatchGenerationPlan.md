# ItemBatchGenerationPlan

Compact inventory and container rosters separate item selection from complete
mechanics generation. `parseItemBatchPlan(response, { rarityDefinitions, seeds })`
requires strict `<itemsPlan>` XML with direct `<item>` entries. Each entry has
nonblank plain-text `name` and configured `rarity`; labels and
keys normalize to canonical rarity keys. Optional `count` defaults to one and
accepts safe integers zero or greater; container validation additionally requires
positive quantities. Optional `relativeLevel` defaults to zero and accepts
integers from -10 through 10. Blank optional scalars count as omitted, while zero
remains explicit. Portable-item kind is already known and is not requested. Unknown fields,
duplicate fields, attributes and nested field content fail explicitly.

When `seeds` is supplied, rows bind to that exact seed order and the server fills
known name/count/rarity/relativeLevel values. Omitted, self-closing, empty and
whitespace-only known scalars all use the fixed seed value, preserving explicit
zero. A fully fixed row may be `<item/>`. Conflicting populated echoes fail with
the field and correction; unknown required name/rarity remain required. Entirely
known rosters are constructed locally without a completion. Roster output never
reauthors descriptions or mechanics.

`describeItemBatchSeedRequirements` supplies the shared standard/TinyBrain v3
roster include with each requested row's known name and the fields still to
choose. The task also lists configured rarity keys. A name or a matching item
elsewhere in context never fixes that row's rarity; only an explicit requested
rarity does. This matters for container requests that specify only name/count:
each such seed row must return `<rarity>`. Additional rows also require name and
rarity. The named XML schema keeps these fields optional because fully fixed
seed rows may omit them; the semantic parser enforces each row's actual
requirements. It collects independent missing name/rarity errors across rows
and reports the XML path, known row name, and configured rarity alternatives in
one correction, while malformed structure and populated invalid values remain
strict errors. Retry guidance repeats that known name/count do not imply rarity.
The single portable-item roster states the same rule and lists its still-required
fields; a request that already fixes every field still skips planning locally.
When a fixed newly authored name contains a configured banned item-name word,
the server runs the native logged item-name correction against a detached request
before rendering the roster. It reuses the already prepared base context and
updates the fixed seed to the accepted replacement. An unnamed roster's proposed
name gets the same detached correction before family resolution. Existing saved
item and family names remain authoritative. No disallowed name creates a
temporary Thing or family; the final name guard still checks the accepted name.

Container callers additionally select `allowAdditionalEntries` and
`minimumSeedCounts`: the first requested seed rows retain known fields, while
larger quantities and appended fully named rows remain valid. Omitted counts use
the known minimum; populated lower counts fail. Fixed-cardinality inventory and
barter callers retain the default exact row/count constraints.

`validateItemBatchPlanAgainstSeeds` preserves barter-stock entry count, order,
exact names and supplied quantity, rarity and relative-level constraints.
`validateItemBatchExpansion` requires complete mechanics only for unresolved
roster entries, preserving their order, names, rarity, quantity and relative
level. `combineItemBatchEntries` restores the original approved roster order
after combining reusable catalogue entries and generated entries.
`formatItemBatchPlanXml` emits XML-safe compact rosters for expansion prompts.

The server's `runItemBatchPlanningPrompt` logs every accepted or rejected roster
through `LLMClient.logPrompt`, uses the existing caller metadata label and AI
profile, and applies the configured bounded parser-feedback retries. The roster
uses the versioned `items-plan-v3.schema.xml`; conditional required fields are
enforced by the semantic parser. Planning prompts request XML without tools and
only ask unknown values. Full portable mechanics come from canonical families.

Inventory generation resolves every portable roster entry through one canonical
family session; an unresolved portable entry fails explicitly. Barter reasons remain placement
metadata. Container planning retains every pending seed name and minimum total
count, allowing surplus quantities, split/combined stacks and additional item
names in the approved roster. Both paths validate and prepare the complete batch before creating
Things. Cached entries supply raw bonuses and use the native caller's existing
level calculation and scaling exactly once. Full catalogue hits skip the
complete-mechanics completion entirely.

Inventory roster prompts place configured rarities and reusable-family references once in the task portion immediately after the shared base-context end marker, before mutable task-location and character inputs. The inventory and item-plan includes honor that rendered-reference flag, while standalone inventory includes still supply it themselves. The reference remains task-specific and adds no bulk to ordinary shared context.

Location Things invoke this roster/reuse path within one retained logical generation owner through optional naming prompts and commit. Their parent location creator sequences complete Things/NPC programs only when both would otherwise share one owner; ordinary independent population retains parallel launch. See [LocationThingGenerationPlan](LocationThingGenerationPlan.md). This does not introduce a global batch lock.

Each session checks the current game immediately before the native live batch
commit and commits newly authored families only after placement and ordinary
canonicalization succeed. New standard copies receive catalogue provenance
before duplicate-name canonicalization. Container rollback retains pending
seeds and removes only newly created entries through the existing native path.

`generateInventoryForCharacter` now owns or joins the same native queue
reservation for its complete roster, family resolution, unresolved expansion,
correction, preparation, placement, optional equipment/name prompts and family
commit. Region and location NPC population supply lazy inventory callbacks to
`runNpcInventoryTasks`. An inherited parent owner first finishes its already
started ability/alias work, then completes one inventory before starting the
next. Without a shared parent, independent inventories still launch together and
use the configured model/global capacity; a single serving slot stays with one
complete inventory. Existing inventory error/placement behavior remains intact.
