# FavorRuntime

`FavorRuntime.create({getPlayer,getFactions,getLocation,getWorldMinute,getConfig,getDeps,beforeApply?,emit?})` binds native host context without importing live-global state. Host getters are evaluated per request. The caller owns gameplay admission/mutation locks and runtime freshness.

The instance exposes mixed `list`/`listPayload`, compact `promptRows`, exact provider-qualified `resolve`, owned charged-item `targetOptions`, `activationContext`, and `activateForTurn`. Mixed list payloads retain `enabled` and legacy faction row fields while adding independent `providerEnabled: {faction,individual}` and explicit enable flags. Refill targets show exact item IDs, native pool/unit/cost, available uses and reasons for incompatible discrete amounts or overfill. Installed modules reuse native ownership links.

Static `availability`, `threshold`, and `isReputationFavor` read canonical discriminated availability. `needsReputationBackfill` ignores existing quest-grant definitions; `appendReputationBackfill` rechecks before appending generated reputation favors to the latest list, preserving concurrent quest installations. `normalizeRegeneration(original,draft,faction)` preserves exact ID/availability/threshold and clears only icon presentation metadata. `serializeRow` retains access source, requirements, cooldown and provider identity.

See [FavorApi](FavorApi.md), [FavorService](FavorService.md), and [FactionFavorService](FactionFavorService.md).
