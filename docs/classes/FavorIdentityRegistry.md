# FavorIdentityRegistry

`FavorIdentityRegistry.js` reserves globally unique favor IDs across factions, individual providers, detached promises and retired definitions. Each reservation records provider kind/ID, favor ID, canonical name, source path and installation state. Errors identify both conflicting providers/paths; saved IDs are never silently rewritten.

`reserve(row)` is used for detached promises and historical reservations. `replaceProvider(kind,id,favors)` preflights the incoming union before replacing a provider's installation entries; intentional edits can rename an installed definition, while retired/detached identities cannot be reused for a different definition. Removed entries remain retired. `get(id)` supports constant-time faction provider lookup; `retire(id)` and `retireProvider` keep historical reservations.

`rebuild({factions,individualFavors,reservations})` validates a full incoming union before changing the index. Full runtime replacement clears the old index, installs hydrated catalogues and restores historical reservations; ordinary turns never scan the world to rebuild it. `snapshot`/`restore` support focused rollback and persistence; `clear` resets runtime state only. All reserved IDs are registered with the shared ID generator.
