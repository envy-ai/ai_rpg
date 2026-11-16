function requireTrimmedString(value, fieldName) {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`Quest reward benefit ${fieldName} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalTrimmedString(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

class QuestRewardBenefitRegistry {
    constructor() {
        this.handlers = new Map();
    }

    register(type, handler) {
        const normalizedType = requireTrimmedString(type, 'type');
        if (!handler || typeof handler !== 'object') {
            throw new Error(`Quest reward benefit handler "${normalizedType}" must be an object.`);
        }
        for (const methodName of ['normalize', 'validate', 'isSatisfied', 'apply', 'summarize']) {
            if (typeof handler[methodName] !== 'function') {
                throw new Error(`Quest reward benefit handler "${normalizedType}" is missing ${methodName}().`);
            }
        }
        if (this.handlers.has(normalizedType)) {
            throw new Error(`Quest reward benefit handler "${normalizedType}" is already registered.`);
        }
        this.handlers.set(normalizedType, Object.freeze({ ...handler }));
        return this;
    }

    get(type) {
        const normalizedType = typeof type === 'string' ? type.trim() : '';
        const handler = normalizedType ? this.handlers.get(normalizedType) : null;
        if (!handler) {
            throw new Error(`Unsupported quest reward benefit type "${normalizedType || String(type)}".`);
        }
        return handler;
    }

    normalize(entry, context = {}) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new Error('Quest reward benefits must be objects.');
        }
        const type = requireTrimmedString(entry.type, 'type');
        const id = requireTrimmedString(entry.id, 'id');
        const normalized = this.get(type).normalize({ ...entry, id, type }, context);
        if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
            throw new Error(`Quest reward benefit handler "${type}" returned an invalid normalized value.`);
        }
        return { ...normalized, id, type };
    }

    normalizeAll(entries, context = {}) {
        if (entries === null || entries === undefined || entries === '') {
            return [];
        }
        if (!Array.isArray(entries)) {
            throw new Error('rewardBenefits must be an array.');
        }
        const seenIds = new Set();
        const techniqueTargets = new Set();
        const favorTargets = new Set();
        for (const entry of entries) if (entry && typeof entry.id === 'string' && entry.id.trim()) require('./RewardIdAllocator.js').reserve(entry.id);
        return entries.map((entry) => {
            const normalized = this.normalize(entry, context);
            if (seenIds.has(normalized.id)) {
                throw new Error(`Duplicate quest reward benefit id "${normalized.id}".`);
            }
            seenIds.add(normalized.id);
            if (normalized.type.startsWith('technique-')) {
                if (techniqueTargets.has(normalized.targetId)) throw new Error(`rewardBenefits contains duplicate technique target ${normalized.targetId}; promise only one learn or upgrade benefit per technique.`);
                techniqueTargets.add(normalized.targetId);
            }
            if (['faction-favor', 'individual-favor'].includes(normalized.type)) {
                const key = JSON.stringify([normalized.type, normalized.factionId || normalized.providerCharacterId, normalized.targetId, normalized.beneficiaryCharacterId]);
                if (favorTargets.has(key)) throw new Error(`rewardBenefits contains duplicate ${normalized.type} provider/favor/beneficiary target ${key}; promise one exact favor entitlement per recipient.`);
                favorTargets.add(key);
            }
            return normalized;
        });
    }

    validate(entry, context = {}) {
        const normalized = this.normalize(entry, context);
        this.get(normalized.type).validate(normalized, context);
        return normalized;
    }

    validateAll(entries, context = {}) {
        return this.normalizeAll(entries, context).map(entry => this.validate(entry, context));
    }

    isSatisfied(entry, context = {}) {
        const normalized = this.validate(entry, context);
        return Boolean(this.get(normalized.type).isSatisfied(normalized, context));
    }

    summarize(entry, result = {}, context = {}) {
        const normalized = this.normalize(entry, context);
        return this.get(normalized.type).summarize(normalized, result, context);
    }

    apply(entry, context = {}) {
        const normalized = this.validate(entry, context);
        const handler = this.get(normalized.type);
        if (handler.isSatisfied(normalized, context)) {
            return {
                entry: normalized,
                alreadySatisfied: true,
                result: null,
                summary: handler.summarize(normalized, { alreadySatisfied: true }, context)
            };
        }
        const result = handler.apply(normalized, context);
        if (!handler.isSatisfied(normalized, context)) {
            throw new Error(`Quest reward benefit "${normalized.id}" did not reach its required state.`);
        }
        return {
            entry: normalized,
            alreadySatisfied: false,
            result,
            summary: handler.summarize(normalized, result, context)
        };
    }
}

function resolveActorById(targetId, context) {
    if (typeof context?.findActorById === 'function') {
        const resolved = context.findActorById(targetId);
        if (resolved) {
            return resolved;
        }
    }
    const Player = require('./Player.js');
    return typeof Player.getById === 'function' ? Player.getById(targetId) : null;
}

function resolveLocationById(targetId, context) {
    if (typeof context?.findLocationById !== 'function') {
        throw new Error('Quest route-knowledge rewards require findLocationById context.');
    }
    return context.findLocationById(targetId) || null;
}

const partyMemberHandler = {
    normalize(entry) {
        return {
            id: entry.id,
            type: 'party-member',
            targetId: requireTrimmedString(entry.targetId, 'targetId'),
            label: requireTrimmedString(entry.label, 'label'),
            description: optionalTrimmedString(entry.description),
            role: optionalTrimmedString(entry.role)
        };
    },

    validate(entry, context) {
        const player = context?.player || null;
        if (!player || typeof player.getPartyMembers !== 'function' || typeof player.addPartyMember !== 'function') {
            throw new Error(`Quest reward benefit "${entry.id}" requires a party-owning player.`);
        }
        const target = resolveActorById(entry.targetId, context);
        if (!target) {
            throw new Error(`Quest reward benefit "${entry.id}" references missing NPC "${entry.targetId}".`);
        }
        if (target === player || target.id === player.id || target.isNPC !== true) {
            throw new Error(`Quest reward benefit "${entry.id}" target "${entry.targetId}" is not an eligible NPC.`);
        }
        if (target.isDead === true) {
            throw new Error(`Quest reward benefit "${entry.id}" cannot recruit dead NPC "${target.name || entry.targetId}".`);
        }
        return target;
    },

    isSatisfied(entry, context) {
        const partyMemberIds = context.player.getPartyMembers();
        return Array.isArray(partyMemberIds) && partyMemberIds.includes(entry.targetId);
    },

    apply(entry, context) {
        const target = this.validate(entry, context);
        const added = context.player.addPartyMember(target.id);
        if (!added && !context.player.getPartyMembers().includes(target.id)) {
            throw new Error(`Quest reward benefit "${entry.id}" could not add "${target.name || target.id}" to the party.`);
        }
        return {
            targetId: target.id,
            targetName: target.name || entry.label,
            added: Boolean(added)
        };
    },

    summarize(entry, result, context) {
        const target = resolveActorById(entry.targetId, context);
        return {
            id: entry.id,
            type: entry.type,
            label: entry.label,
            description: entry.description,
            targetId: entry.targetId,
            targetName: target?.name || result?.targetName || entry.label,
            alreadySatisfied: Boolean(result?.alreadySatisfied),
            rewardLine: `${target?.name || entry.label} joins the party`,
            refresh: {
                party: true,
                actorIds: [entry.targetId]
            }
        };
    }
};

const knowledgeHandler = {
    normalize(entry) {
        const subtype = requireTrimmedString(entry.subtype, 'subtype');
        if (subtype !== 'route') {
            throw new Error(`Unsupported quest reward knowledge subtype "${subtype}".`);
        }
        const targetId = requireTrimmedString(entry.targetId, 'targetId');
        const sourceLocationId = requireTrimmedString(entry.sourceLocationId, 'sourceLocationId');
        const destinationLocationId = requireTrimmedString(entry.destinationLocationId, 'destinationLocationId');
        const canonicalId = `knowledge-route:${sourceLocationId}:${targetId}`;
        if (entry.id !== canonicalId) {
            throw new Error(`Quest route-knowledge benefit id must be "${canonicalId}".`);
        }
        return {
            id: entry.id,
            type: 'knowledge',
            subtype,
            targetId,
            sourceLocationId,
            destinationLocationId,
            label: requireTrimmedString(entry.label, 'label'),
            description: optionalTrimmedString(entry.description)
        };
    },

    validate(entry, context) {
        const player = context?.player || null;
        if (!player || typeof player !== 'object' || typeof player.id !== 'string' || !player.id.trim()) {
            throw new Error(`Quest reward benefit "${entry.id}" requires an active quest-owning player.`);
        }
        const sourceLocation = resolveLocationById(entry.sourceLocationId, context);
        if (!sourceLocation || sourceLocation.isStub === true
            || typeof sourceLocation.getAvailableDirections !== 'function'
            || typeof sourceLocation.getExit !== 'function') {
            throw new Error(
                `Quest reward benefit "${entry.id}" references missing or unhydrated source location "${entry.sourceLocationId}".`
            );
        }
        let exit = null;
        let direction = null;
        for (const candidateDirection of sourceLocation.getAvailableDirections()) {
            const candidate = sourceLocation.getExit(candidateDirection);
            if (!candidate) {
                throw new Error(`Source location "${sourceLocation.id}" reports missing exit "${candidateDirection}".`);
            }
            if (candidate.id === entry.targetId) {
                exit = candidate;
                direction = candidateDirection;
                break;
            }
        }
        if (!exit) {
            throw new Error(
                `Quest reward benefit "${entry.id}" source location "${entry.sourceLocationId}" has no outgoing exit "${entry.targetId}".`
            );
        }
        const actualDestinationId = typeof exit.destination === 'string' ? exit.destination.trim() : '';
        if (actualDestinationId !== entry.destinationLocationId) {
            throw new Error(
                `Quest reward benefit "${entry.id}" source location "${entry.sourceLocationId}" exit "${entry.targetId}" targets "${actualDestinationId || 'missing'}", not pinned destination "${entry.destinationLocationId}".`
            );
        }
        const destinationLocation = resolveLocationById(entry.destinationLocationId, context);
        if (!destinationLocation) {
            throw new Error(
                `Quest reward benefit "${entry.id}" references missing destination location "${entry.destinationLocationId}".`
            );
        }
        return { sourceLocation, exit, direction, destinationLocation };
    },

    isSatisfied(entry, context) {
        const { exit } = this.validate(entry, context);
        return exit.hiddenFromPlayer === false && exit.discoveryDifficulty === null;
    },

    apply(entry, context) {
        const { sourceLocation } = this.validate(entry, context);
        const { revealHiddenExit } = require('./HiddenDiscovery.js');
        return revealHiddenExit({
            sourceLocation,
            exitId: entry.targetId,
            expectedDestinationLocationId: entry.destinationLocationId,
            allowAlreadyVisible: true,
            findLocationById: context.findLocationById
        });
    },

    summarize(entry, result, context) {
        const resolved = this.validate(entry, context);
        const sourceLocationName = resolved.sourceLocation.name || entry.sourceLocationId;
        const destinationLocationName = resolved.destinationLocation.name || entry.destinationLocationId;
        const alreadySatisfied = Boolean(result?.alreadySatisfied || result?.alreadyVisible);
        return {
            id: entry.id,
            type: 'knowledge',
            subtype: 'route',
            label: entry.label,
            description: entry.description,
            sourceLocationId: entry.sourceLocationId,
            sourceLocationName,
            targetId: entry.targetId,
            destinationLocationId: entry.destinationLocationId,
            destinationLocationName,
            direction: result?.direction || resolved.direction,
            alreadySatisfied,
            rewardLine: alreadySatisfied
                ? `Route already known: ${sourceLocationName} → ${destinationLocationName}`
                : `Route learned: ${sourceLocationName} → ${destinationLocationName}`,
            refresh: {
                locationIds: [entry.sourceLocationId],
                regionMap: true,
                worldMap: true,
                favorites: true
            }
        };
    }
};

const questRewardBenefitRegistry = new QuestRewardBenefitRegistry();
questRewardBenefitRegistry.register('party-member', partyMemberHandler);
questRewardBenefitRegistry.register('knowledge', knowledgeHandler);
for (const type of ['technique-learn', 'technique-upgrade']) {
    questRewardBenefitRegistry.register(type, {
        normalize: entry => require('./QuestTechniqueRewards.js').normalize(entry),
        validate: (entry, context) => (context.techniqueRewards || require('./QuestTechniqueRewards.js')).validate(entry, context),
        isSatisfied: (entry, context) => context.quest ? (context.techniqueRewards || require('./QuestTechniqueRewards.js')).isSatisfied(entry, context) : false,
        apply: (entry, context) => (context.techniqueRewards || require('./QuestTechniqueRewards.js')).apply(entry, context),
        summarize: (entry, result, context) => (context.techniqueRewards || require('./QuestTechniqueRewards.js')).summarize(entry, result, context)
    });
}

// Lazy adapters avoid Quest -> registry -> Player -> Quest initialization cycles.
for (const [type, modulePath] of [
    ['faction-favor', './QuestFactionFavorRewards.js'],
    ['individual-favor', './QuestIndividualFavorRewards.js']
]) {
    questRewardBenefitRegistry.register(type, Object.fromEntries(
        ['normalize', 'validate', 'isSatisfied', 'apply', 'summarize'].map(method => [
            method, (...args) => require(modulePath)[method](...args)
        ])
    ));
}
function propertyAdapter(context = {}) {
    const service = context.ownershipService || require('./Globals.js').characterOwnershipService;
    return require('./QuestPropertyRewards.js').createHandler(service ? { ownershipService: service } : {});
}
questRewardBenefitRegistry.register('property', {
    normalize: (entry, context) => propertyAdapter(context).normalize(entry, context),
    validate: (entry, context) => propertyAdapter(context).validate(entry, context),
    isSatisfied: (entry, context) => propertyAdapter(context).isSatisfied(entry, context),
    apply: (entry, context) => propertyAdapter(context).apply(entry, context),
    summarize: (entry, result, context) => propertyAdapter(context).summarize(entry, result, context)
});


module.exports = {
    QuestRewardBenefitRegistry,
    questRewardBenefitRegistry
};
