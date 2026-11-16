# FactionFavorEffectRegistry

Typed, engine-guaranteed effects that a [faction favor](FactionFavor.md) may carry. Each handler has `description` (used in generation prompts), `normalize(params)`, `prepare(effect, context)` (validates activation-time state and must not mutate) and `apply(effect, plan, context)` (mutates and returns `{ summary, details, grantGuard? }`).

| Type | Params | Prepare / apply |
|---|---|---|
| `reveal-route` | none | Picks one hidden exit leaving a non-stub location the faction controls (directly or through its region), preferring the player's current region, then reveals it with `HiddenDiscovery.revealHiddenExit`. No candidate throws before anything changes. |
| `grant-item` | `name`, `description`, optional `contentsSource: 'target'` | Generates exactly one item into the player's inventory through `generateItemsByNames` with `mergeStacks: false` and `creationMetadata.factionFavorId`. Omitted, null or blank `contentsSource` retains the fixed-item behavior and stored parameter shape. `target` requires the favor's `requiresTarget` setting, seeds the granted item as a container with one requested target item, then hydrates it through `generateContainerContentsForThing` before activation succeeds. Unknown populated values are rejected. The guard includes requested and canonical crate and content names. |
| `grant-currency` | `amount` (positive whole number) | `player.adjustCurrency(amount)`. Returns a grant guard with the amount. |
| `fast-travel` | none | Validates that `fastTravelLocationId` is a visited, non-stub location controlled by the faction (excluding the current one). Movement itself runs through the ordinary map fast-travel turn and teleport flow; see [faction favors API](../api/factions.md#faction-favors). |
| `restore-needs` | `bars: [{ needBar, percentage 0-100 }]` | Resolves each bar by id or name among the player's active need bars (unknown bars list the active ones), then `player.setNeedBarPercentages`. |

Static API: `types`, `has(type)`, `get(type)`, `describeAll()`, `normalize(effect, label)`.

For target-sourced deliveries, native generation reports the newly committed crate and contents to the effect through optional `onCreated` callbacks. If generation or hydration fails, the effect deletes only those owned Things, contents first, without starting cooldown. The contents generator also rolls back its batch and restores pending seeds if its post-commit bookkeeping fails. A failed cleanup raises an `AggregateError` with the original failure and cleanup errors.

## Shared healing and refill guarantees

The single registry serves faction and individual providers. `heal` requires `{magnitude: small|medium|large|all}`, snapshots living beneficiary health/max-health, rechecks before native `modifyHealth`, and reports requested/calculated/actual healing. `HealingAmount.js` contains the native magnitude calculation shared with Events. Full-health zero-change recovery is valid; no resurrection/status removal occurs.

`refill-item` requires `{mode: full}` or `{mode: amount, amount: positiveNumber}` plus the activation's exact owned `itemId`. Native ownership includes correctly linked installed modules. Preparation snapshots the existing single charge pool and parent identity, uses checked native decimal addition, and rejects over-capacity/discrete fractional requests. Commit calls native absolute `ItemChargeService.adjust`; it creates no pool/capacity and consumes no loose ammo. Receipts expose exact native operation, actor/item, before/after, units and actual delta.

Item creation metadata carries `providerKind`, `providerId`, and `favorId`, retaining faction metadata for faction providers. Other service effects remain ordinary permitted LLM/event/tool outcomes. [FavorService](FavorService.md) owns activation receipts, cooldown and rollback across all guarantees.
