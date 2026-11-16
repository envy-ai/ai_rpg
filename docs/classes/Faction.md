# Faction

Live server-installed faction name, description, tags, goals and home-region label setters capture the affected ordinary faction component before mutation and queue the canonical projection after success. Short-description refinement waits for the next turn base. Static registration alone is insufficient: creation waits for installation in the authoritative server map. A transient accepted-result revision retains failed context delivery for retry before another relevant edit.

Missing faction IDs use the first three name words through shared `IdGenerator`, with `_2`, `_3`, and later collision suffixes. Detached validation retains its explicit temporary ID; existing saved identities remain unchanged.

## Purpose

`Faction` models an active-game organization. It stores faction identity, goals, tags, assets, inter-faction relations, reputation tiers, its physical-violence level, and its generated emblem state. Player-specific standing values live on `Player`; `Faction` supplies the faction registry record and tier lookup for those standing values.

Active-game factions are stored in the server-level `factions` map by id and are also registered in `Faction` static indexes for lookup by id and lowercased exact name.

## Key State

- Identity: `#id`, `#name`.
- Prompt/UI descriptors: `#description`, `#shortDescription`, `#homeRegionName`.
- Physical violence: `#violenceLevel`, an integer from `1` through `5` that is kept separate from player standing.
- Lists: `#tags`, `#goals`.
- Relations: `#relations`, a sparse directed `Map<factionId, { status, notes }>` where `status` is `allied`, `neutral`, `hostile`, or `rival`. An absent edge means no explicit relationship; `getRelation()` returns `null`. A neutral edge records an established arrangement or history, with notes explaining it.
- Assets: `#assets`, an array of asset objects. The model accepts string assets as `{ name }`; HTTP routes require asset objects with names.
- Reputation tiers: `#reputationTiers`, sorted by numeric `threshold`, with `{ threshold, label, perks, penalties }`.
- Favors: `#favors`, activatable services validated by [FactionFavor](FactionFavor.md) against the tiers. Each favor's `minThreshold` must equal a tier threshold above 0. Older saves load an empty list.
- Emblem state: `#imageId` and `#imagePrompt`; both persist with the faction.
- Timestamps: `#createdAt`, `#lastUpdated`.
- Static indexes: `#indexById`, `#indexByName`.

## Construction And Hydration

- `new Faction(options)` requires a non-empty string `name`.
- Missing `id` values come from `IdGenerator.next('faction')`; provided ids are registered with `IdGenerator.register('faction', id)`.
- The name `"None"` is reserved for no-faction selections. The constructor and `name` setter reject it unless `allowReservedName: true` is supplied.
- `fromJSON(data)` hydrates a saved faction through the constructor with `allowReservedName: true`, defaults a missing legacy `violenceLevel` to `1`, then restores string `createdAt` and `lastUpdated` values when present.
- The constructor registers the instance in both static indexes. The server also inserts active-game instances into its `factions` map.
- Internal detached authoring may pass `register: false` with an explicit temporary `id`. This validates a complete faction without static-index or `IdGenerator` registration; [FactionHousekeepingService](FactionHousekeepingService.md) allocates actual name-derived IDs only at commit.

## Normalization And Validation

- `tags`, `goals`, tier `perks`, and tier `penalties` accept arrays; the model also splits string list values on newlines.
- `description` and `shortDescription` are `null` or non-empty strings. Empty strings throw through the model setters.
- `violenceLevel` must be a numeric integer from `1` through `5`. The model rejects strings, fractions, and out-of-range values without coercion or clamping.
- `homeRegionName` is a free-form region label, not a region id. The setter accepts `null`/`undefined` or a non-empty string; the constructor stores a trimmed string or `null`.
- Relation maps accept either a `Map` or plain object. Relation keys must be non-empty strings.
- Relation values require an allowed `status` and non-empty `notes`. Status values are trimmed and lowercased.
- The model validates relation shape but does not require target ids to exist. API routes, chat tools, settings draft validation, and load reconciliation enforce target existence where needed.
- Reputation tier thresholds must be finite numbers. Tiers are sorted ascending by threshold.
- Numeric standing values are not stored on `Faction` and are not clamped by the faction APIs.
- `imageId` is a non-empty string or `null`; `imagePrompt` is a string.

## Accessors

- Getters: `id`, `name`, `tags`, `goals`, `description`, `shortDescription`, `violenceLevel`, `homeRegionName`, `relations`, `assets`, `reputationTiers`, `favors`, `imageId`, `imagePrompt`, `createdAt`, `lastUpdated`.
- Setters: `name`, `tags`, `goals`, `description`, `shortDescription`, `violenceLevel`, `homeRegionName`, `relations`, `assets`, `reputationTiers`, `favors`, `imageId`, `imagePrompt`. Setting `reputationTiers` revalidates existing favors and throws if any favor's threshold would disappear; setting `favors` validates against the current tiers and allocates ids for new favors.
- Array, asset, relation, and tier getters return cloned values or copied maps so callers do not mutate private state by reference.
- Setters refresh `lastUpdated`.

## Instance API

- `update(updates)`: applies recognized setter-backed fields, skips `id`, `createdAt`, `lastUpdated`, and `undefined` values, then returns the faction.
- `getRelation(factionId)`: returns a cloned relation or `null`.
- `setRelation(factionId, relation)`: validates and stores one relation edge.
- `removeRelation(factionId)`: removes one relation edge and returns whether anything was removed.
- `setReputationTiersAndFavors(tiers, favors)`: replaces both together so each is validated against the other.
- `getFavor(id)`, `setFavor(id, updates)` (id cannot change; a `cooldown` update replaces `cooldownMinutes`), `removeFavor(id)`.
- `resolveReputationTier(value)`: converts `value` to a number and returns the highest tier whose threshold is less than or equal to it, or `null`.
- `toJSON()`: serializes model fields, relation maps as plain objects, and cloned arrays.

## Static API

- `fromJSON(data)`, `create(options)`.
- `getById(id)`, `getByName(name)`, `getAll()`.
- `findFavor(favorId)`: `{ faction, favor }` across all registered factions, or `null`.
- `exists(id)`, `delete(id)`, `clear()`.
- `indexById`, `indexByName`: copy getters for the static indexes.

## Runtime API Surfaces

- `GET /api/factions` returns active-game factions sorted by name plus the current player's faction standings.
- `POST /api/factions` creates an active-game `Faction`, rejects blank, reserved, or duplicate names, validates relation targets against existing factions, and asks which existing factions have meaningful inbound relationships toward the created faction when existing factions are present. Only explicit generated ties are stored. That prompt is logged through `LLMClient.logPrompt()` with `faction_inbound_relationship_generation`.
- `POST /api/factions/fill-missing` normalizes a partial active-game faction payload and fills missing required fields with the shared faction autofill prompt. It preserves a supplied `violenceLevel`; otherwise strict generation must supply a value from `1` through `5`. It returns a payload for creation; it does not create the faction.
- `PUT /api/factions/:id` mutates present fields only, including `violenceLevel`. Relation, asset, and tier fields are whole-field replacements.
- `DELETE /api/factions/:id` removes the faction, deletes relation edges pointing to it, clears matching player `factionId` and player standing entries, clears matching location/region `controllingFactionId` values, and removes the model from static indexes.
- `PUT /api/player/factions/:id/standing` writes or removes the current player's numeric standing for a valid faction id.

## Chat Tool Surface

`upsertFactionFields({ operation, faction?, fields })` is available to prompt/tool loops and scheduled-event tool execution.

- `operation` is `create` or `update`.
- `create` requires `fields.name`, rejects a non-blank top-level `faction`, rejects duplicate names, creates a real `Faction`, and inserts it into the active factions map.
- `update` resolves `faction` by id or exact name and rejects duplicate renames before mutation.
- Allowed fields are `name`, `description`, `shortDescription`, `tags`, `goals`, `violenceLevel`, `homeRegionName`, `relations`, `assets`, `reputationTiers`, and `favors`. Null violence resets to `1`; other values must be numeric integers from `1` through `5`.
- Tool relation entries must reference existing faction ids. Self-relations are rejected on update.
- Every explicit tool relation requires a valid `status` and non-empty `notes`; omitted edges remain absent.
- The tool does not run inbound relationship generation; reciprocal relation edges must be supplied explicitly when desired.

## Settings And Generation

- `SettingInfo.defaultFactions` stores setting-local faction drafts. Drafts are validated by `SettingInfo`, have unique ids/names, reject `"None"`, keep relation targets inside the draft set, and persist `violenceLevel` with a legacy default of `1`.
- `/api/settings/factions/generate` returns draft factions for a world profile. It does not create live factions.
- `/api/settings/factions/fill-missing` uses the same autofill machinery for one setting-local draft, with sibling drafts as valid relation targets.
- During game creation, setting drafts are loaded first with `Faction.fromJSON()`, then any remaining target count is generated. One shared relationship stage considers the complete preconfigured/generated roster, including entirely preconfigured rosters, while core data and reputation tiers are generated only for new factions. A roster with fewer than two factions skips relationship generation. After the complete roster and new player both exist, a separate atomic prompt generates the player's initial standing with every faction; the result is persisted only on `Player`.
- Combined preconfigured and generated factions must have unique names. Generation adds meaningful explicit directed ties only, preserving authored edges and leaving unrelated pairs absent. References to drafts excluded by the target count are removed without filling gaps.
- World Profile draft generation uses the same sparse relationship stage. Autofill considers an empty relation map complete and may add meaningful ties while filling required identity fields. Both editors save only explicitly selected relations.
- Relationship XML accepts omitted sources and an empty root; each included source requires its name and a relations container. Every explicit edge requires a known non-self target, valid status and non-empty notes. Duplicate sources/targets, malformed XML and unknown references retry with exact feedback before generated factions or edges are committed. Standard and TinyBrain model configurations share these prompts and validators; there is no separate faction TinyBrain family.
- Core and World Profile faction generation require `violenceLevel` from `1` through `5` and return exact validation errors to the prompt retry conversation. Base prompt context includes explicit active faction summaries sorted by name, excludes the reserved `"None"` name, and intentionally omits `violenceLevel`. The rating feeds the private player-standing behavior matrix documented in [LocationDanger.md](LocationDanger.md).
- Faction image requests render `prompts/_includes/faction-emblem-prompt.njk`, apply the active profile's faction prefix and prompt-writer instructions, and persist the final prompt. The generated file is an ellipse-masked PNG; its default `1024 × 1024` dimensions make that ellipse circular.
- [`/regen_faction_emblems`](../slashcommands/RegenFactionEmblemsCommand.md) regenerates every active-game faction emblem through the same helper with `force: true`. It joins native active jobs, subscribes the invoking client, and reports queued/joined/skipped results without changing World Profile drafts.
- NPC cards show their faction emblem in the portrait's lower-left corner above need bars. The current location shows its controlling faction emblem in the location image's lower-left corner. A controlled Region Map shows the region's emblem at twice the normal size as a fixed upper-left overlay. Pointer hover and keyboard focus expose the faction name, description, home region, violence level, player standing, and goals in the shared formatted tooltip. The Factions tab and creation modal edit `violenceLevel` with a 1–5 numeric field. That tooltip floats a 132px (three-times-standard) emblem beside the wrapping name and description, and clears its divider plus detail rows below the image.

## Event And Quest Effects

- `faction_reputation_change` event parsing resolves factions by id or name and maps `a little` to `1` point and `a lot` to `4` points. Increase/decrease controls the sign.
- The event handler applies the standing delta only when a witness from that faction is in the scene: the player, a party member, or an NPC in the current location with that `factionId`.
- Applied event entries are emitted on `context.factionReputationChanges`.
- Quest faction reputation rewards resolve faction ids through the registry and apply deltas with the player's faction standing helpers.

## Persistence And Reconciliation

- `Utils.serializeGameState()` writes active factions to `factions.json` using `Faction.toJSON()`.
- `Utils.hydrateGameState()` clears faction indexes, hydrates saved records with `Faction.fromJSON()`, inserts them into the runtime faction map, and participates in compact id migration.
- Game-load reconciliation removes stale faction references from player membership, player standings, location/region/pending-stub controlling faction fields, and invalid/self relation edges. It leaves absent edges absent and preserves existing saved relationships, including older neutral boilerplate edges; this change performs no pruning migration.

## Relevant Tests

- `tests/chat_tool_upsert_faction_fields.test.js`: tool schema, create/update behavior, relation defaults, duplicate-name rejection.
- `tests/utils.counter_id_migration.test.js`: compact faction id allocation, save migration, relation id rewrites.
- `tests/events.xml_event_parser.test.js`: XML event parser coverage for faction reputation entries.
- `tests/faction_emblem_images.test.js`: emblem persistence, dimensions, oval alpha masking, configuration controls, and UI wiring.
