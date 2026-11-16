'use strict';

const State = require('./CharacterOwnershipState.js');

/** Public projections deliberately omit operation journals and private source evidence. */
function ownership(entity, { findCharacter = null } = {}) {
    if (!entity || typeof entity !== 'object') throw new TypeError('Ownership presentation requires a location, region or canonical pending-region record.');
    const raw = typeof entity.getCharacterOwnershipSummary === 'function'
        ? entity.getCharacterOwnershipSummary()
        : entity.characterOwnership;
    if (raw !== undefined) State.object(raw, 'characterOwnership');
    const summary = raw === undefined
        ? { ownerCharacterId: null, ownerIdentity: null, revision: 0 }
        : { ownerCharacterId: raw.ownerCharacterId, ownerIdentity: State.identity(raw.ownerIdentity, 'characterOwnership.ownerIdentity'), revision: State.revision(raw.revision, 'characterOwnership.revision') };
    if (summary.ownerCharacterId !== null) State.text(summary.ownerCharacterId, 'characterOwnership.ownerCharacterId');
    if ((summary.ownerCharacterId === null) !== (summary.ownerIdentity === null)) throw new Error('characterOwnership.ownerIdentity must match its owner ID before presentation.');
    let display = null;
    if (summary.ownerCharacterId) {
        const lookup = findCharacter || (id => require('./Player.js').getById(id));
        const actor = lookup(summary.ownerCharacterId);
        display = {
            id: summary.ownerCharacterId,
            name: actor?.name || summary.ownerIdentity.name,
            isNPC: actor ? Boolean(actor.isNPC) : summary.ownerIdentity.isNPC,
            status: actor ? (actor.isDead ? 'deceased' : 'living') : 'archived owner'
        };
    }
    return { ...summary, ownerIdentity: State.clone(summary.ownerIdentity), ownerDisplay: display };
}

function location(payload, entity, { region = null, targetRegion = null, findCharacter = null } = {}) {
    State.object(payload, 'location public payload');
    payload.characterOwnership = ownership(entity, { findCharacter });
    payload.ownerCharacterId = payload.characterOwnership.ownerCharacterId;
    payload.regionCharacterOwnership = region ? ownership(region, { findCharacter }) : null;
    if (targetRegion) payload.targetRegionCharacterOwnership = ownership(targetRegion, { findCharacter });
    if (payload.region && typeof payload.region === 'object' && region) {
        payload.region = { ...payload.region, characterOwnership: ownership(region, { findCharacter }) };
    }
    if (payload.stubMetadata?.characterOwnership !== undefined) {
        payload.stubMetadata = { ...payload.stubMetadata,
            characterOwnership: ownership({ characterOwnership: payload.stubMetadata.characterOwnership }, { findCharacter }) };
    }
    return payload;
}

function region(payload, entity, options = {}) {
    State.object(payload, 'region public payload');
    payload.characterOwnership = ownership(entity, options);
    payload.ownerCharacterId = payload.characterOwnership.ownerCharacterId;
    return payload;
}

module.exports = { ownership, location, region };
