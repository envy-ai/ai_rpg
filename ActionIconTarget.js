'use strict';

const Player = require('./Player.js');
const TechniqueService = require('./TechniqueService.js');
const Faction = require('./Faction.js');

/** Presentation adapter: icon writes never rewrite an ability or technique's mechanics. */
function resolveActionIconTarget(entityType, entityId, { players } = {}) {
    if (!['ability', 'technique', 'discipline', 'favor'].includes(entityType)) throw new Error(`Unsupported action icon type '${entityType}'.`);
    if (typeof entityId !== 'string' || !entityId.trim()) throw new TypeError('Action icon entityId is required.');
    const id = entityId.trim();
    let read, update;
    if (entityType === 'ability') {
        const parts = id.split(':');
        if (parts.length !== 2 || parts.some(part => !part)) throw new Error('Ability image entityId must be actorId:abilityId.');
        const [actorId, abilityId] = parts;
        const actor = players ? players.get(actorId) : Player.getById(actorId);
        if (!actor) throw new Error(`Ability icon actor '${actorId}' was not found.`);
        read = () => {
            const current = players ? players.get(actorId) : Player.getById(actorId);
            if (current !== actor) throw new Error(`Ability icon actor '${actorId}' changed during image generation.`);
            const ability = actor.getAbilityById(abilityId);
            if (!ability) throw new Error(`Ability '${abilityId}' was not found on '${actorId}'.`);
            return ability;
        };
        update = values => { read(); actor.updateAbilityImage(abilityId, values); };
    } else if (entityType === 'favor') {
        const parts = id.split(':');
        if (parts[0] === 'individual') {
            if (parts.length !== 3 || parts.some(part => !part)) throw new Error('Individual favor image entityId must be individual:providerCharacterId:favorId.');
            const [, providerId, favorId] = parts;
            const catalogue = require('./IndividualFavor.js');
            const epoch = TechniqueService.getRuntimeEpoch();
            read = () => {
                if (TechniqueService.getRuntimeEpoch() !== epoch) throw new Error(`Individual favor icon target '${id}' changed because the game was reloaded.`);
                const favor = catalogue.get(favorId);
                if (!favor || favor.providerCharacterId !== providerId) throw new Error(`Individual favor '${favorId}' was not found on provider '${providerId}'.`);
                const provider = players ? players.get(providerId) : Player.getById(providerId);
                return { ...favor, providerKind: 'individual', providerId, providerName: provider?.name || favor.providerIdentity.name };
            };
            update = values => {
                const { providerKind, providerId: ignoredId, providerName, ...favor } = read();
                catalogue.set({ ...favor, ...values });
            };
        } else {
        if (parts.length !== 1) throw new Error('Faction favor image entityId must be its exact favor ID; individual favors use individual:providerCharacterId:favorId.');
        const found = Faction.findFavor(id);
        if (!found) throw new Error(`Favor '${id}' was not found.`);
        const faction = found.faction;
        read = () => {
            if (Faction.getById(faction.id) !== faction) throw new Error(`Favor icon target '${id}' changed because its faction was removed or the game was reloaded.`);
            const favor = faction.getFavor(id);
            if (!favor) throw new Error(`Favor '${id}' was not found on faction '${faction.name}'.`);
            return { ...favor, factionId: faction.id, factionName: faction.name, factionShortDescription: faction.shortDescription || '' };
        };
        update = values => { read(); faction.setFavor(id, values); };
        }
    } else {
        const epoch = TechniqueService.getRuntimeEpoch();
        const discipline = entityType === 'discipline';
        const label = discipline ? 'Discipline' : 'Technique';
        read = () => {
            if (TechniqueService.getRuntimeEpoch() !== epoch) throw new Error(`${label} icon target changed because the game runtime was reset or loaded.`);
            const definition = discipline ? TechniqueService.getDiscipline(id) : TechniqueService.getDefinition(id);
            if (!definition) throw new Error(`${label} '${id}' was not found.`);
            return { ...definition, ...(discipline ? TechniqueService.getDisciplineIcon(id) : TechniqueService.getIcon(id)) };
        };
        update = values => {
            read();
            if (discipline) TechniqueService.setDisciplineIcon(id, values);
            else TechniqueService.setIcon(id, values);
        };
    }
    read();
    return {
        id,
        entityType,
        get name() { return read().name; },
        get description() { return read().description; },
        get shortDescription() { return read().shortDescription || ''; },
        get imageId() { return read().imageId; },
        set imageId(value) { update({ imageId: value }); },
        get imagePrompt() { return read().imagePrompt; },
        set imagePrompt(value) { update({ imagePrompt: value }); },
        toJSON: () => read()
    };
}

module.exports = { resolveActionIconTarget };
