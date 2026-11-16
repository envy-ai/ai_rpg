# FactionFavorService

`FactionFavorService.js` computes favor availability and runs activation. Availability helpers have no runtime state; activation delegates to the receipt-backed [FavorService](FavorService.md). callers pass the player, location, world minute, config and dependencies (`findFavor`, `getAllFactions`, `findActorById`, `findLocationById`, `findRegionById`, `getAllLocations`, `generateItemsByNames`, `generateContainerContentsForThing`).

## Config

`resolveConfig(config)` reads `faction_favors` ([config.md](../config.md#faction-favors)): `enabled` (default `true`) and `rival_witness_penalty` (default `1`, whole number ≥ 0). Invalid values throw with the key and valid values.

## Status

`getFavorStatus({ player, faction, favor, location, worldMinute, deps })` returns `{ status, standing, reason, readyAtWorldMinute?, readyInMinutes?, readyIn? }`, checked in this order:

1. `locked`: no matching explicit player grant and no reputation-branch tier access. Quest-grant definitions require earned access regardless of standing; explicit grants remain valid after negative standing. Status includes `accessSource`, requirement text and nullable tier metadata.
2. `cooldown`: `worldMinute < lastUsedWorldMinute + cooldownMinutes`. The cooldown keeps running while locked.
3. `needs-presence`: `presence === 'faction-presence'` and none of: the location or its region has `controllingFactionId` equal to the faction; a living NPC with that `factionId` is in the location or the party.
4. `available`.

`listPlayerFavors(...)` returns rows for every faction (sorted by faction name, then threshold), optionally without locked favors. `buildPromptRows(...)` turns unlocked rows into `{ factionName, name, shortDescription, status }` for the base-context `<factionFavors>` block, with status `available`, `ready in <duration>` or `needs presence`.

## Activation

`activate({ request, player, location, worldMinute, config, deps, beforeApply? })`:

1. Rejects when disabled, the favor is missing, its status is not `available` (`error.code = 'FAVOR_UNAVAILABLE'`), or a required target is blank.
2. Runs the effect's `prepare` with the activation target; failures leave everything unchanged. Then invokes optional synchronous `beforeApply` after validating it is a function. Gameplay uses this boundary to seal reversible quest decisions before any effect, rivalry penalty, or cooldown mutation; unavailable/invalid favors do not seal them.
3. Applies the effect. A failure is rethrown with `favorStage: 'apply'` and the cooldown is not recorded.
4. Applies rival-witness penalties: every other faction whose relation toward this faction is `rival` (penalty) or `hostile` (double penalty) loses standing when one of its living members is in the location or party. No LLM call.
5. Records `player.recordFavorUse(favor.id, worldMinute)`.

It returns `actionText` (`I call in a favor from <Faction>: <Favor>. <target>`), `effectResult`, `rivalPenalties`, `grantGuard` (for [Events](Events.md) double-reward pruning), `fastTravel`, `promptContext` (for the `<favorActivation>` block) and `metadata` (stored on the user chat entry and returned to the client).

Other helpers: `normalizeActivationRequest(raw)` validates `{ favorId, target?, fastTravelLocationId? }` (target ≤ 300 characters, unknown fields rejected); `listFastTravelTargets`; `computeRivalPenalties`; `hasFactionPresence`.

Canonical definitions use `availability.kind`; grouping/sorting only reads a threshold for reputation entries. Rows include provider kind/ID while retaining legacy faction projection fields. Activation request normalization and mutation now delegate to [FavorService](FavorService.md); per-operation receipts are persisted independently from entitlement receipts.
