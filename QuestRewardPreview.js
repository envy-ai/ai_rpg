'use strict';

const clone = value => JSON.parse(JSON.stringify(value));

/** Public offer projections never expose prepared definitions or private sources. */
function benefit(entry) {
    if (!entry || typeof entry !== 'object') throw new TypeError('Quest reward benefit must be an object.');
    switch (entry.type) {
        case 'technique-learn':
        case 'technique-upgrade':
            return require('./QuestTechniqueRewards.js').preview(entry);
        case 'faction-favor':
            return require('./QuestFactionFavorRewards.js').preview(entry);
        case 'individual-favor':
            return require('./QuestIndividualFavorRewards.js').preview(entry);
        case 'property':
            return require('./QuestPropertyRewards.js').preview(entry);
        case 'party-member':
            return clone({ id: entry.id, type: entry.type, targetId: entry.targetId,
                label: entry.label, description: entry.description || null, role: entry.role || null });
        case 'knowledge':
            if (entry.subtype !== 'route') throw new Error(`Unsupported quest knowledge preview subtype "${entry.subtype}".`);
            return clone({ id: entry.id, type: entry.type, subtype: entry.subtype,
                targetId: entry.targetId, sourceLocationId: entry.sourceLocationId,
                destinationLocationId: entry.destinationLocationId, label: entry.label,
                sourceLocationName: entry.sourceLocationName || entry.sourceLocationId,
                destinationLocationName: entry.destinationLocationName || entry.destinationLocationId,
                description: entry.description || null });
        default:
            throw new Error(`Unsupported quest reward preview type "${entry.type}".`);
    }
}

function largeItem(entry) {
    return require('./QuestLargeItemRewardService.js').previewReward(entry);
}

module.exports = { benefit, largeItem };
