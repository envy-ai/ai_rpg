# CharacterOwnershipPresentation

This module builds public ownership projections without exposing operation history or private source evidence. `ownership(entity,{findCharacter?})` returns `{ownerCharacterId,ownerIdentity,revision,ownerDisplay}`. The display retains exact ID, live or saved name, NPC flag, and `living`, `deceased` or `archived owner` status. Unowned properties have null identity/display.

Native Location/Region `getCharacterOwnershipSummary()` copies only the small owner/identity/revision fields; presentation does not clone or validate the historical operation journal on each render. Pending-region records use the same presentation contract. Canonical model normalization still validates full persisted state at construction/mutation/hydration boundaries.

`location(payload,entity,{region?,targetRegion?,findCharacter?})` decorates a public Location payload with safe direct characterOwnership and optional regionCharacterOwnership/targetRegionCharacterOwnership. Region context remains explicitly separate from direct ownership. `region(payload,entity,options)` supplies safe direct ownership on a public Region payload. Both replace an existing ownership field so private journals cannot leak through a preceding native serialization.

Location `getDetails({includeOwnershipHistory:false})` and Region `toJSON({includeOwnershipHistory:false})` allow public adapters to avoid allocating the journal. Their defaults retain full private save state; ordinary save and authoritative prompt/entity access remain unchanged. Host API builders call this helper only at their public boundary.
