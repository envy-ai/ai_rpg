# LocationThingGenerationPlan

The TinyBrain roster parser forwards `parseContext.withNestedPrompt` through `resolveLocationPlan` and `resolveItemBatchRoster`. Unknown item-family authoring inherits the outer program's retained queue reservation; cached-family resolution keeps it too. Nested work never yields for ordinary internal generation. Same-model children reuse the lease and different-model children use the native single-lease handoff, avoiding self-deadlock at single-request model/global concurrency.

`generateLocationThingsForLocation` owns or joins one native reservation around the complete logical batch: roster, family authoring, expansion, parser corrections, creation, optional uniqueness/banned-name prompts and reuse-session commit. Standard and TinyBrain use the same boundary. No image generation occurs inside it; existing human-input yielding remains owned by the native tool lifecycle.

Location creation starts its Things and NPC work through lazy `runLocationPopulationTasks` callbacks. When it already inherits a parent owner, the complete Things program finishes before the NPC program begins. A shared owner's native request gate serializes individual completions; starting both programs with `Promise.all` otherwise allows NPC/alias/progression requests between roster and family stages despite retaining the same queue slot. Outside an inherited owner, the callbacks retain their existing parallel launch and independent configured concurrency. Ownership is tested before either callback starts. Existing validation, atomic commit and NPC error handling remain unchanged.

`LocationThingGenerationPlan.js` validates location item/scenery planning and final expansion without registering Things or changing world state.

The shared standard and TinyBrain roster instructions describe `relativeLevel` as an integer offset from the location's base level, from -10 through 10 inclusive, and show omission for the default of zero.

- `parseLocationThingsPlan(response, requirements)` requires one strict `<thingsPlan>` root with direct `<item>` entries. Required plain-text fields are name, item/scenery kind and configured rarity. Optional `designIntent` supplies a compact portable form/use/distinguishing-feature cue; production `requireDesignIntent:true` makes it required for free portable proposals. Optional count defaults to one and requires a positive safe integer; relativeLevel defaults to zero and must be an integer from -10 through 10. An optional description hint can guide scenery. Portable descriptions/mechanics are authored through their families. Attributes, nested scalar fields, unknown/duplicate fields and missing required values fail. Repeated portable family names are allowed across variants; scenery names cannot collide with other planned scenery or portable entries. Configured rarity labels and keys normalize to their canonical key. Minimum item/scenery top-level counts and per-kind rarity counts still apply; extra distinct necessary entries remain allowed in the roster.
- `parseLocationThingsDocument(response)` selects and strictly parses a complete `<things>` envelope, requiring direct `<item>` children. Missing closing roots, wrong roots and malformed XML fail before item parsing.
- `normalizeLocationThingRarities(entries, rarityDefinitions)` returns detached entries with canonical rarity keys, including when a configured label differs from its key.
- `validateLocationThingsAgainstPlan(parsedItems, plan)` matches the full approved multiset of name, kind, rarity, count and relative level. This preserves multiple variants of the same portable family. Missing, extra and changed rows fail.
- `bindLocationThingsToPlan(response, plan, {rarityDefinitions,schema})` binds known scenery fields by approved row order before the native full parser. The model omits known name/kind/rarity/count/relativeLevel; blank known scalars are treated consistently as omission, and conflicting populated echoes reject with corrective field guidance. The named nested schema catches unknown/duplicate fields after binding.
- `formatLocationThingsPlanXml` emits XML-safe complete roster context, including kind, count, level offset and any scenery description hint.

The native location base-level calculation is captured for the accepted roster;
absolute levels are frozen before any awaited family authoring. Later candidate
preparation uses those exact levels, retaining native scaling once. The new server
selects versioned standard/TinyBrain includes and `things-plan-v4.schema.xml` /
`location-things-v3.schema.xml`; older live processes continue reading their old
include/schema paths. The shared item specimen has a narrow
`omitRosterOwnedItemFields` option used only for the unresolved scenery stage.

The `location_things_generation` TinyBrain family renders through the existing base-context wrapper. One roster checkpoint is followed by final full `<things>` generation using the ordinary item/mod/hidden-discovery schema. Roster errors retry that checkpoint; final XML, count, roster-match, and whole-Thing validation errors retry only the final stage with the exact error. Each stage has `ai.retryAttempts + 1` domain attempts under the shared runner's log, progress group and queue reservation. No native tools are exposed. Compact planning guidance aims for requested counts and permits only distinct necessary extras; final expansion cannot add entries.

World Profiles **Location Item Generation Notes** (`SettingInfo.locationItemGenerationNotes`) supplies optional guidance to the shared `location-generator-things.njk` include. When nonblank, each standard/TinyBrain roster and unresolved-entry expansion prompt ends with `Additional instructions:`, a newline, and the authored notes. This guides roster choices before their names/kinds/rarities become fixed and remains available during mechanics expansion. Missing or whitespace-only notes add no block. XML text escaping protects the surrounding template without altering saved text. The TinyBrain wrapper already includes the shared prompt at both stages; no separate guidance request or log path is introduced.

Standard mode also begins with the compact roster and its original minimum-count and rarity checks. Both standard and TinyBrain resolve that approved roster through an item-reuse session before requesting full Thing XML. Portable proposals are independently chosen without the full catalogue, then bounded semantic matching resolves interchangeable families or new distinct designs. Accepted item entries are supplied by their canonical families; only unresolved item and scenery entries reach full expansion. Expansion preserves the unresolved names, kinds and rarities exactly. The server restores the original approved order, combines both sources, and then applies the original full-batch count, rarity, roster and whole-Thing validation before native preparation and atomic creation. Cached raw bonuses use the location's existing level calculation and scaler exactly once.

The shared v4 initial roster prompt asks for at least 25% of freely chosen portable entries,
rounded up, to be genuinely new item designs not previously encountered in the
game context available to the model. More may be new, including the entire
portable roster. This counts entries rather than stack quantities or scenery;
renaming an existing design or changing its rarity/level does not qualify.
Fixed requested/established designs, player intent and source constraints remain
authoritative. The model expresses the distinguishing design in `designIntent`.
The [shared item-proposal guidance](ItemBatchGenerationPlan.md) also covers other
initial grouped item choices. This is prompt
guidance only: no novelty quota is validated, no extra retry is triggered, and
family matching retains its ordinary interchangeability rules and may still
reuse an interchangeable design. Scenery expansion
does not ask for additional novel items after the roster has been accepted.

When every approved entry is reusable, standard mode skips expansion. TinyBrain's approved checkpoint returns an empty unresolved roster and the template terminates through `location_things_catalogue_result`, also skipping the final completion. The assembled XML log records the accepted catalogue roster. Mixed rosters continue through the ordinary final schema and parser-feedback stage. Planning uses the existing `location_things_generation` metadata label and AI configuration; audit prefixes/stages distinguish roster work.

Each completion stage has bounded correction retries. Recoverable failures remain quiet, actual correction retries are counted, and terminal exhaustion emits a failure notification through the existing logical owner. Both paths disable inner completion XML/root validation so domain errors reach the responsible parser rather than triggering blind nested retries. Exhausted transport/completion errors propagate directly through `throwOnError: true`.

Only a fully validated batch reaches the existing Thing preparation and atomic batch-commit path. Registered fields, hidden discovery data and pending container contents remain handled by the ordinary parser and mutation service. Generation itself does not restart services or load saves.

The reuse session rejects a changed game immediately before committing live Things. Newly authored families are persisted only after native placement and canonicalization succeed. Standard copies receive verified catalogue provenance before duplicate-name handling so ordinary copies retain their reusable family name.

The versioned flow selects things-plan-v4.schema.xml for the TinyBrain
roster and location-things-v3.schema.xml for final standard/TinyBrain expansion. Shared item
fields/mod fragments and empty-batch/cardinality rules are documented in
[ThingGenerationSchema](ThingGenerationSchema.md). Final business validation is
unchanged.

Shared `server.js` Thing XML parsing treats blank optional `<count>` as omitted (one), blank `<relativeLevel>` as omitted (null), and blank `<hiddenFromPlayer>` as omitted (false). Explicit zero counts/relative levels and false flags remain explicit values. Required hidden-target discovery difficulty and populated invalid values retain validation. This also applies to standard generation using the same parser; see the [validation audit](../superpowers/plans/2026-11-01-tinybrain-validation-guidance.md).

The final full-batch roster check uses `canonicalItemBatchPlan` to validate
canonical-name substitutions against the explicit original-proposal mapping.
The original proposal remains unchanged for counts, rarity and frozen levels.
Exact name overlap from a free proposal never bypasses semantic novelty review;
see [ItemReuseService](ItemReuseService.md) and [ItemFamilyMatch](ItemFamilyMatch.md).

Disallowed portable names are repaired inside the shared item session after the
roster is accepted and before matching/authoring. The roster and frozen levels
remain unchanged; explicit original/repaired/canonical name mappings support the
final full-batch validation. Standard and TinyBrain retain the same owner during
bounded native naming, and a terminal naming failure propagates without asking
TinyBrain to repeat its accepted roster checkpoint.
