'use strict';

const { createHash } = require('node:crypto');
const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const fingerprint = value => createHash('sha256').update(JSON.stringify(canonical(value)) ?? 'undefined').digest('hex');

function identity(entry) {
    const { label, description, role, ...mechanics } = entry;
    return fingerprint(mechanics);
}

function committed(quest, entry, context = {}) {
    if (quest.appliedRewardBenefitIds?.includes(entry.id) || quest.rewardBenefitResults?.[entry.id]) return true;
    if (entry.type === 'technique-learn' || entry.type === 'technique-upgrade') {
        return Boolean(require('./QuestTechniqueRewards.js').getReceipt(entry, { ...context, quest }));
    }
    if (entry.type === 'faction-favor' || entry.type === 'individual-favor') {
        const adapter = require(entry.type === 'faction-favor' ? './QuestFactionFavorRewards.js' : './QuestIndividualFavorRewards.js');
        return Boolean(adapter.receipt(entry, { ...context, quest }));
    }
    if (entry.type === 'property' && entry.prepared) {
        const service = context.ownershipService || require('./Globals.js').characterOwnershipService
            || new (require('./CharacterOwnershipService.js'))();
        return Boolean(service.getOperationReceipt(entry.prepared));
    }
    return false;
}

/** Read-only guard also protects the interval between domain commit and applied-ID recording. */
function assertEditable(quest, changes = {}, context = {}) {
    if (!quest || typeof quest.id !== 'string') throw new TypeError('Quest reward editing requires a canonical quest.');
    const before = quest.rewardBenefits || [];
    const after = changes.rewardBenefits === undefined ? before : changes.rewardBenefits;
    if (!Array.isArray(after)) throw new TypeError('rewardBenefits must be an array.');
    const proposed = new Map(after.map(entry => [entry.id, entry]));
    for (const entry of before) {
        if (!committed(quest, entry, context)) continue;
        const replacement = proposed.get(entry.id);
        if (!replacement || identity(entry) !== identity(replacement)) {
            throw new Error(`quest.rewardBenefits.${entry.id} is already committed; retain its identity and prepared reward.`);
        }
    }
    const previousLarge = quest.rewardLargeItems || [];
    const nextLarge = changes.rewardLargeItems === undefined ? previousLarge : changes.rewardLargeItems;
    if (!Array.isArray(nextLarge)) throw new TypeError('rewardLargeItems must be an array.');
    const nextById = new Map(nextLarge.map(entry => [entry.id, entry]));
    for (const entry of previousLarge) {
        if (!quest.largeItemDeliveries?.[entry.id]) continue;
        const replacement = nextById.get(entry.id);
        if (!replacement || fingerprint(entry) !== fingerprint(replacement)) {
            throw new Error(`quest.rewardLargeItems.${entry.id} already has a delivery entitlement; retain its identity and definition.`);
        }
    }
    for (const field of ['rewardBenefitResults', 'largeItemDeliveries', 'appliedRewardBenefitIds']) {
        if (Object.hasOwn(changes, field) && fingerprint(changes[field]) !== fingerprint(quest[field])) {
            throw new Error(`quest.${field} is server-owned; resolve rewards through their canonical application or delivery APIs.`);
        }
    }
    return true;
}

module.exports = { assertEditable, committed };
