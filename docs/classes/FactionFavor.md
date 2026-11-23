# FactionFavor

`FactionFavor.js` validates the favors stored on a [Faction](Faction.md). It is a normalizer module, not a registry: favors live inside their faction record and are saved with it in `factions.json`. Design background: [faction_favors_brainstorm.md](../ideas/faction_favors_brainstorm.md).

## Favor record

| Field | Rule |
|---|---|
| `id` | `favor_...` from `IdGenerator.nextSequential('favor')` when registered. Supplied ids are kept and reserved. Detached drafts (`register: false`) may have no id. |
| `name` | Required, unique within the faction (case-insensitive). |
| `shortDescription` | Required one sentence; used in the compact base-context row and favor menus. |
| `description` | Required full text; shown in the Factions tab and in the `<favorActivation>` block. |
| `availability` | Strict `{kind: reputation, minThreshold}` matching a positive faction tier, or `{kind: quest-grant}` without a populated threshold. Legacy flat `minThreshold` input normalizes to the reputation branch; canonical saves use only availability. |
| `cooldownMinutes` | Positive whole minutes. Input may instead be `cooldown`: whole minutes or a duration string parsed by `Utils.parseDurationToMinutes` (hours/days/minutes; weeks are not accepted). |
| `requiresTarget` | Boolean; `"true"`/`"false"` strings accepted from XML. |
| `targetPrompt` | Required when `requiresTarget` is true; blank otherwise. |
| `presence` | `anywhere` (default) or `faction-presence`. |
| `effect` | `null` or `{ type, params }` validated by [FactionFavorEffectRegistry](FactionFavorEffectRegistry.md). `type: "none"` normalizes to `null`. |
| `imageId`, `imagePrompt` | Icon presentation metadata; blank by default. |

Errors name the faction, favor and field and list the valid values, for example `Faction "Ashen Guild" favor "Safe Lodging".minThreshold 40 does not match a reputation tier above 0. Valid thresholds: 20, 60.`

For `grant-item`, optional `effect.params.contentsSource: 'target'` requires `requiresTarget: true` and a nonblank `targetPrompt`. The activated target becomes a pending container-content seed, hydrated before the cooldown is recorded. Fixed-item favors continue to omit `contentsSource`.

## API

Grouped favor generation applies shared
[item-proposal novelty guidance](ItemBatchGenerationPlan.md) only to freely
chosen portable designs in `grant-item` effects: at least 25%, rounded up,
should be new designs, and more may be new. Favor counts and non-item effect
types do not count. The prompt preserves promised supplies and does not add
item effects or invent a player's eventual target to meet the guidance.
Definition/activation validation and later family matching are unchanged.

- `normalizeFavor(raw, { tiers, factionName, index, register })`
- `normalizeFavorList(value, { tiers, factionName, register })`: validates every favor and rejects duplicate ids or names.
- `cloneFavor(favor)`: deep copy used by `Faction` getters.
- `PRESENCE_VALUES`

[FactionFavorXml](../../FactionFavorXml.js) parses the `<favors>` XML returned by the base-context favor generation prompt: `parseFavorDraftsFromFactionNode` reads drafts without validation; `parseFavorsFromFactionNode` validates them against a faction's tiers and strips ids and image fields.

Faction installation and detached quest promises reserve IDs through [FavorIdentityRegistry](FavorIdentityRegistry.md). Player-specific grants bypass standing only for the exact granted favor; activation requirements remain native. The shared registry also supports living-beneficiary `heal` and exact-owned-item `refill-item`, whose definitions require native item target selection. Strict XML effects use nested magnitude/mode/amount elements and reject duplicate/unknown fields and nested scalar content.
