'use strict';

// Public historical snapshots only. Domain journals remain the mutation authority.
const text = (value, path) => {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} is required in a committed reward event result.`);
    return value.trim();
};
const nullableText = (value, path) => value === null ? null : text(value, path);
const choice = (value, allowed, path) => {
    if (!allowed.includes(value)) throw new Error(`${path} must be ${allowed.join(' or ')} in a committed reward event result.`);
    return value;
};
const revision = (value, path) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${path} must be a nonnegative safe integer from the committed receipt.`);
    return value;
};
function identity(value, id, path) {
    if (id === null) {
        if (value !== null) throw new Error(`${path} must be null when the historical owner is unowned.`);
        return null;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.isNPC !== 'boolean') throw new Error(`${path} must contain the committed owner name and isNPC flag.`);
    return { name: text(value.name, `${path}.name`), isNPC: value.isNPC };
}
function safeOwnership(value) {
    if (!value || typeof value !== 'object' || value.version !== 1) throw new Error('ownershipChanges entries must be version 1 committed ownership receipts.');
    const beforeOwnerCharacterId = nullableText(value.beforeOwnerCharacterId, 'ownershipChanges.beforeOwnerCharacterId');
    const afterOwnerCharacterId = nullableText(value.afterOwnerCharacterId, 'ownershipChanges.afterOwnerCharacterId');
    const result = {
        version: 1,
        operationId: text(value.operationId, 'ownershipChanges.operationId'),
        fingerprint: text(value.fingerprint, 'ownershipChanges.fingerprint'),
        command: choice(value.command, ['gain', 'transfer', 'release'], 'ownershipChanges.command'),
        targetKind: choice(value.targetKind, ['location', 'region'], 'ownershipChanges.targetKind'),
        targetId: text(value.targetId, 'ownershipChanges.targetId'),
        targetName: text(value.targetName, 'ownershipChanges.targetName'),
        beforeOwnerCharacterId, afterOwnerCharacterId,
        beforeOwnerIdentity: identity(value.beforeOwnerIdentity, beforeOwnerCharacterId, 'ownershipChanges.beforeOwnerIdentity'),
        afterOwnerIdentity: identity(value.afterOwnerIdentity, afterOwnerCharacterId, 'ownershipChanges.afterOwnerIdentity'),
        beforeRevision: revision(value.beforeRevision, 'ownershipChanges.beforeRevision'),
        afterRevision: revision(value.afterRevision, 'ownershipChanges.afterRevision'),
        outcome: choice(value.outcome, ['applied', 'already-satisfied'], 'ownershipChanges.outcome'),
        committedAt: text(value.committedAt, 'ownershipChanges.committedAt')
    };
    const changed = beforeOwnerCharacterId !== afterOwnerCharacterId;
    if (result.afterRevision !== result.beforeRevision + (changed ? 1 : 0) || changed !== (result.outcome === 'applied')) throw new Error('ownershipChanges outcome/revisions must describe the exact historical committed owner change.');
    return result;
}
function safeIndividualFavor(value) {
    if (!value || typeof value !== 'object') throw new Error('individualFavorChanges entries must be committed favor grant results.');
    return {
        operationId: text(value.operationId, 'individualFavorChanges.operationId'),
        requestFingerprint: text(value.requestFingerprint, 'individualFavorChanges.requestFingerprint'),
        outcome: choice(value.outcome, ['granted', 'already-unlocked'], 'individualFavorChanges.outcome'),
        providerKind: choice(value.providerKind, ['individual', 'faction'], 'individualFavorChanges.providerKind'),
        providerId: text(value.providerId, 'individualFavorChanges.providerId'),
        providerName: text(value.providerName, 'individualFavorChanges.providerName'),
        beneficiaryCharacterId: text(value.beneficiaryCharacterId, 'individualFavorChanges.beneficiaryCharacterId'),
        beneficiaryName: text(value.beneficiaryName, 'individualFavorChanges.beneficiaryName'),
        favorId: text(value.favorId, 'individualFavorChanges.favorId'),
        favorName: text(value.favorName, 'individualFavorChanges.favorName')
    };
}
function projectList(value, project, path) {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new Error(`${path} must be a list of committed domain results.`);
    const records = new Map();
    for (const entry of value) {
        const record = project(entry), previous = records.get(record.operationId);
        if (previous && JSON.stringify(previous) !== JSON.stringify(record)) throw new Error(`${path}.${record.operationId} has conflicting historical results; preserve the authoritative operation receipt.`);
        records.set(record.operationId, record);
    }
    return [...records.values()];
}
const safeOwnershipChanges = value => projectList(value, safeOwnership, 'ownershipChanges');
const safeIndividualFavorChanges = value => projectList(value, safeIndividualFavor, 'individualFavorChanges');
function summaryRows({ ownershipChanges, individualFavorChanges } = {}) {
    const rows = [];
    for (const change of safeOwnershipChanges(ownershipChanges)) {
        const target = `${change.targetKind === 'region' ? 'Region' : 'Location'} "${change.targetName}"`;
        const before = change.beforeOwnerIdentity?.name;
        const after = change.afterOwnerIdentity?.name;
        const description = change.outcome === 'already-satisfied'
            ? after ? `${target} was already directly owned by ${after}.` : `${target} was already unowned.`
            : change.command === 'release' ? `${before} released direct ownership of ${target}.`
                : change.command === 'transfer' ? `${before} transferred direct ownership of ${target} to ${after}.`
                    : `${after} gained direct ownership of ${target}.`;
        rows.push({ icon: '🏠', text: description, category: 'location_world', severity: 'normal', sourceType: 'character_ownership_change',
            entityRefs: [{ type: change.targetKind, id: change.targetId, name: change.targetName },
                ...(change.beforeOwnerCharacterId ? [{ type: change.beforeOwnerIdentity.isNPC ? 'npc' : 'player', id: change.beforeOwnerCharacterId, name: before }] : []),
                ...(change.afterOwnerCharacterId && change.afterOwnerCharacterId !== change.beforeOwnerCharacterId ? [{ type: change.afterOwnerIdentity.isNPC ? 'npc' : 'player', id: change.afterOwnerCharacterId, name: after }] : [])],
            metadata: { ownershipChange: change, operation: { domain: 'ownership', operationId: change.operationId } } });
    }
    for (const change of safeIndividualFavorChanges(individualFavorChanges)) {
        const provider = `${change.providerName} (${change.providerKind === 'individual' ? 'individual' : 'faction'} provider)`;
        const description = change.outcome === 'already-unlocked'
            ? `${change.beneficiaryName} already had repeatable access to "${change.favorName}" from ${provider}.`
            : `${change.beneficiaryName} gained repeatable access to "${change.favorName}" from ${provider}.`;
        rows.push({ icon: '🤝', text: description, category: 'character', severity: 'normal', sourceType: 'individual_favor_grant',
            entityRefs: [{ type: 'npc', id: change.beneficiaryCharacterId, name: change.beneficiaryName }, { type: change.providerKind === 'individual' ? 'npc' : 'faction', id: change.providerId, name: change.providerName }, { type: 'favor', id: change.favorId, name: change.favorName }],
            metadata: { individualFavorChange: change, operation: { domain: 'favor-grant', operationId: change.operationId } } });
    }
    return rows;
}
// Traverse only the native result-envelope links, never arbitrary metadata/prose/structured intent.
function publicEventResult(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('A public event result must be an object.');
    const projected = { ...value };
    if (Object.hasOwn(value, 'ownershipChanges')) projected.ownershipChanges = safeOwnershipChanges(value.ownershipChanges);
    if (Object.hasOwn(value, 'individualFavorChanges')) projected.individualFavorChanges = safeIndividualFavorChanges(value.individualFavorChanges);
    for (const key of ['followupResults', 'followupEventChecks', 'npcTurns']) {
        if (!Object.hasOwn(value, key) || value[key] === null || value[key] === undefined) continue;
        if (!Array.isArray(value[key])) throw new Error(`Public event result.${key} must be a list of native result envelopes.`);
        projected[key] = value[key].map(publicEventResult);
    }
    for (const key of ['eventResult', 'eventChecks', 'eventChecksOrigin', 'eventChecksDestination']) {
        if (value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) projected[key] = publicEventResult(value[key]);
    }
    return projected;
}
function copyChanges(target, source) {
    for (const [key, project] of [['ownershipChanges', safeOwnershipChanges], ['individualFavorChanges', safeIndividualFavorChanges]]) {
        const incoming = project(source?.[key]);
        if (incoming.length) { target[key] = project([...(target[key] || []), ...incoming]); target.locationRefreshRequested = true; }
    }
    return target;
}
module.exports = { safeOwnership, safeIndividualFavor, safeOwnershipChanges, safeIndividualFavorChanges, summaryRows, copyChanges, publicEventResult };
