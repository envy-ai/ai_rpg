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
`designIntent` is optional text in the reusable parser contract. Production
proposal callers set `requireDesignIntent:true`: newly chosen unknown names need
a nonblank form/use/distinguishing-feature cue unless that exact requested seed
already supplies `designIntent`, `shortDescription` or `description`. A fixed
seed name also exempts the row from this requirement. Character descriptions,
world prose and item mentions elsewhere in context do not bind seed fields or
exempt a newly proposed item. The shared standard/TinyBrain v4 multi-item and
single-item prompts explicitly allow briefly restating that prose as the item's
`designIntent`. Known named requests do not need another question for this cue.
For a required intent, omitted, self-closing, empty and whitespace-only elements
all fail with its XML path, item name when available, a request for nonblank
guidance and the exact seed-field exceptions; the parser never infers an intent
from unrelated prose.

Initial grouped item-choice prompts share
`_includes/item-proposal-novelty-guidance.njk`: at least one quarter (25%) of
freely chosen portable entries, rounded up, should be genuinely new designs not
previously encountered in the game context available to the model. More may be
new, including all such entries. Seven freely chosen entries therefore ask for
at least two new designs. Stack quantities, scenery, currency and non-item
benefits do not count; changing only a name, rarity or level is not a new design.
The cue uses the design/description field already requested by each prompt.

The shared guidance covers v4 inventory/container rosters, initial location
rosters, first barter `newStock` selection, quest physical-reward selection,
item-supplying faction-favor definitions, initial portable craft/process/salvage/
harvest outputs and generated separation rosters. It applies only where names
and designs remain free: fixed seed names, prior promises, accepted rosters,
player intent, source materials/physical contents and quantity constraints take
precedence. Empty/no-output/non-item branches stay valid without added items.
Barter passes with no permitted new stock omit the guidance entirely. All
affected stages use their shared standard/TinyBrain prompt paths.

This is prompt guidance only, with no novelty validation, extra retry or runtime
quota. It neither exposes the full catalogue nor changes matching, family/tier
authoring, expansion, success-degree adjustment, names-only repair or event
extraction. Later family matching may still reuse an interchangeable design;
there is no guaranteed quota of newly committed families.

When `seeds` is supplied, rows bind to that exact seed order and the server fills
known name/count/rarity/relativeLevel/designIntent values. Omitted, self-closing, empty and
whitespace-only known scalars all use the fixed seed value, preserving explicit
zero. A fully fixed row may be `<item/>`. Conflicting populated echoes fail with
the field and correction; unknown required name/rarity remain required. Entirely
known rosters are constructed locally without a completion. Roster output never
reauthors descriptions or mechanics.

`describeItemBatchSeedRequirements` supplies the shared standard/TinyBrain v4
roster include with each requested row's known name and the fields still to
choose. The task also lists configured rarity keys. A name or a matching item
elsewhere in context never fixes that row's rarity; only an explicit requested
rarity does. This matters for container requests that specify only name/count:
each such seed row must return `<rarity>`. Additional rows also require name, rarity and compact design intent. The named XML schema keeps these fields optional because fully fixed
seed rows may omit them; the semantic parser enforces each row's actual
requirements. It collects independent missing name/rarity errors across rows
and reports the XML path, known row name, and configured rarity alternatives in
one correction, while malformed structure and populated invalid values remain
strict errors. Retry guidance repeats that known name/count do not imply rarity,
and that newly proposed designs need nonblank intent even when background prose
already describes them. It preserves the fixed-name/explicit-seed-guidance
exceptions and the existing retry limits.
The single portable-item roster states the same rule and lists its still-required
fields; a request that already fixes every field still skips planning locally.
After roster acceptance, every production portable-item session repairs a newly
proposed name containing a banned word through the native logged item-name
correction before family matching or authoring. Fixed named requests and free
roster proposals use the same path. It uses the already prepared base context
when available, changes only detached authoring inputs, and retains the original
roster and seed objects. Names-only correction never changes descriptions,
design intent, mechanics, counts, rarity or frozen levels. Saved canonical family
names remain authoritative; explicit saved IDs/identity-bound requests retain
their native identity validation. No disallowed new name creates a temporary
Thing or family. A replacement matching a saved name still undergoes ordinary
semantic family matching rather than proving interchangeability by spelling.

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
uses the versioned `items-plan-v4.schema.xml`; conditional required fields are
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

Inventory proposal prompts place configured rarities once after the shared base
boundary and expose no full family list. After proposal acceptance,
`resolveItemBatchRoster` calls the session's bounded `resolveBatch` and
`canonicalItemBatchPlan` validates explicit proposed-to-canonical mappings while
preserving row count/order, quantity, rarity and relative level. Container final
minimum checks project these validated rows back to original proposed names;
canonical substitutions do not rewrite the pending seeds or bypass their totals.
Name repairs retain the explicit original proposal as `proposedName`, the
accepted replacement as `repairedName`, and the eventual family as
`canonicalName` in `itemReuseResolution`. Consequently container minimum checks
still project results to the original pending names, while native expansion and
placement use accepted canonical names. An exhausted repair propagates its
original validation/transport cause without requesting another accepted roster.
See [ItemFamilyMatch](ItemFamilyMatch.md) for matching XML and evidence limits.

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

Named item generation plans all portable rows first and resolves them through one
shared session before stable detached native preparation. Container and named
programs retain one native queue owner throughout matching, authoring and commit.
Portable named creation does not reapply narrative seed patches after canonical
resolution: doing so would overwrite the chosen family name/prose. Scenery keeps
its ordinary seed patch path.
