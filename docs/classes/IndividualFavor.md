# IndividualFavor

`IndividualFavor.js` owns the world catalogue of repeatable services independently of character lifetime. `get(id)`, `all()`, and `forProvider(characterId)` return detached copies; `set(definition)` validates and installs one definition. `remove(id, {actors})` retires it and clears its active grants/cooldowns across beneficiaries while keeping historical grant and activation receipts. The default actor set is native `Player.getAll()`.

When the canonical prompt projection is ready, `set`, `replaceProvider` and `remove` capture the current player's native entitlement, provider and repeatable-service rows before an accepted catalogue edit. They queue the final scoped rights change after success; a failed notification retains the same provider operation/version for replay before the next edit. Provider replacement/removal restores the affected catalogue, identity reservations and actor grant/cooldown rows if its native mutation fails. Runtime replacement clears the derived notification versions.

Definitions retain exact `id`, `providerCharacterId`, saved `providerIdentity: {name}`, descriptions, positive whole `cooldownMinutes`, target fields, `presence: provider-presence|anywhere`, shared typed `effect`, and icon metadata. Provider/name pairs are case-insensitively unique. Unknown fields, faction reputation fields, and faction territorial route/travel guarantees reject. `normalize(raw, {register:false, providerCharacterId, providerIdentity})` supports detached preparation without live-global lookup. New registered IDs use sequential `favor` allocation.

`serialize()` returns `{version:1, definitions:[...]}`. `validateState` rejects malformed populated data; missing legacy state means empty. `hydrate` preflights reservations before catalogue installation. Definitions survive death, disappearance and corpse cleanup. An exact restored character can provide them again; same-name replacements cannot.

See [IndividualFavorGrants](IndividualFavorGrants.md), [FavorService](FavorService.md), and [FavorIdentityRegistry](FavorIdentityRegistry.md).

`replaceProvider(providerId, definitions, {actors})` validates a full provider list before allocating missing IDs/installing the union, preserves exact existing IDs and cleans access/usage only for removed definitions. `captureMutationRollback(favorId)` restores only that affected catalogue entry/provider index during entitlement commits.
