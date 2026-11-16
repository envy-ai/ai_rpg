'use strict';

const Technique = require('./Technique.js');
const clone = Technique.clone;
const text = Technique.text;
const keys = Technique.assertKeys;
function object(value, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError(`${path} must be an object map.`);
    return value;
}
function named(value, path, allowed = ['id', 'name']) {
    keys(object(value, path), allowed, path);
    const result = {};
    for (const [key, child] of Object.entries(value)) result[key] = text(child, `${path}.${key}`);
    text(result.id, `${path}.id`);
    return result;
}
function normalize(value, expected = {}) {
    const path = `rewardBenefitResults.${expected.benefitId || value?.benefitId || '?'}`;
    keys(object(value, path), ['version', 'benefitId', 'type', 'questId', 'actorId', 'requestFingerprint', 'operation', 'outcome', 'display'], path);
    if (value.version !== 1) throw new Error(`${path}.version must be 1; restore a supported reward result snapshot.`);
    const result = { version: 1 };
    for (const key of ['benefitId', 'type', 'questId', 'actorId', 'requestFingerprint']) {
        result[key] = text(value[key], `${path}.${key}`);
        if (expected[key] !== undefined && result[key] !== expected[key]) throw new Error(`${path}.${key} does not match its canonical reward identity; restore the original receipt projection.`);
    }
    keys(object(value.operation, `${path}.operation`), ['domain', 'operationId'], `${path}.operation`);
    result.operation = { domain: text(value.operation.domain, `${path}.operation.domain`), operationId: text(value.operation.operationId, `${path}.operation.operationId`) };
    if (!['applied', 'already-satisfied'].includes(value.outcome)) throw new Error(`${path}.outcome must be applied or already-satisfied.`);
    result.outcome = value.outcome;
    const display = object(value.display, `${path}.display`);
    const common = ['label', 'summary', 'domainOutcome', 'refresh'];
    const typed = result.type.startsWith('technique-') ? ['technique'] : ['faction-favor', 'individual-favor', 'favor', 'service'].includes(result.type) ? ['provider', 'favorId', 'favorName', 'recipient'] : result.type === 'property' ? ['property', 'recipient'] : [];
    keys(display, [...common, ...typed], `${path}.display`);
    result.display = { label: text(display.label, `${path}.display.label`), summary: text(display.summary, `${path}.display.summary`) };
    if (display.domainOutcome !== undefined) result.display.domainOutcome = text(display.domainOutcome, `${path}.display.domainOutcome`);
    if (display.refresh !== undefined) {
        keys(object(display.refresh, `${path}.display.refresh`), ['player', 'quests', 'factions', 'techniques', 'catalogue', 'party', 'favors', 'properties', 'regionMap', 'worldMap', 'favorites', 'actorIds', 'locationIds', 'regionIds', 'factionIds'], `${path}.display.refresh`);
        result.display.refresh = {};
        for (const [key, child] of Object.entries(display.refresh)) {
            if (key.endsWith('Ids')) {
                if (!Array.isArray(child)) throw new Error(`${path}.display.refresh.${key} must be an array of IDs.`);
                result.display.refresh[key] = child.map(id => text(id, `${path}.display.refresh.${key}`));
            } else {
                if (typeof child !== 'boolean') throw new Error(`${path}.display.refresh.${key} must be boolean.`);
                result.display.refresh[key] = child;
            }
        }
    }
    for (const key of ['favorId', 'favorName']) if (display[key] !== undefined) result.display[key] = text(display[key], `${path}.display.${key}`);
    for (const key of ['provider', 'recipient', 'property']) if (display[key] !== undefined) result.display[key] = named(display[key], `${path}.display.${key}`, key === 'provider' || key === 'property' ? ['kind', 'id', 'name'] : ['id', 'name']);
    if (display.technique !== undefined) {
        const t = display.technique;
        keys(object(t, `${path}.display.technique`), ['id', 'name', 'disciplineId', 'disciplineName', 'disciplineAccessAdded', 'alreadyLearned', 'catalogueInstalled', 'before', 'after', 'improvement'], `${path}.display.technique`);
        result.display.technique = {};
        for (const key of ['id', 'name', 'disciplineId', 'disciplineName']) result.display.technique[key] = text(t[key], `${path}.display.technique.${key}`);
        for (const key of ['disciplineAccessAdded', 'alreadyLearned', 'catalogueInstalled']) {
            if (typeof t[key] !== 'boolean') throw new Error(`${path}.display.technique.${key} must be boolean.`);
            result.display.technique[key] = t[key];
        }
        for (const key of ['before', 'after']) if (t[key] !== undefined && t[key] !== null) result.display.technique[key] = Technique.normalizeRevision(t[key], `${path}.display.technique.${key}`);
        if (t.improvement !== undefined) {
            keys(t.improvement, ['stepId', 'effectId', 'reason'], `${path}.display.technique.improvement`);
            result.display.technique.improvement = {};
            for (const [key, child] of Object.entries(t.improvement)) result.display.technique.improvement[key] = text(child, `${path}.display.technique.improvement.${key}`);
        }
    }
    if (result.type.startsWith('technique-') && !result.display.technique) throw new Error(`${path}.display.technique is required.`);
    if (typed.includes('favorId') && (!result.display.provider || !result.display.favorId || !result.display.recipient)) throw new Error(`${path}.display requires provider, favorId and recipient for a favor result.`);
    if (result.type === 'property' && (!result.display.property || !result.display.recipient)) throw new Error(`${path}.display requires property and recipient for an ownership result.`);
    if (result.display.property && !['location', 'region'].includes(result.display.property.kind)) throw new Error(`${path}.display.property.kind must be location or region.`);
    if (result.display.provider && !['faction', 'individual'].includes(result.display.provider.kind)) throw new Error(`${path}.display.provider.kind must be faction or individual.`);
    const providerKind = result.type === 'faction-favor' ? 'faction' : result.type === 'individual-favor' ? 'individual' : null;
    if (providerKind && result.display.provider.kind !== providerKind) throw new Error(`${path}.display.provider.kind must match its ${providerKind} favor type.`);
    const domain = result.type.startsWith('technique-') ? 'technique' : providerKind ? 'favor-grant' : result.type === 'property' ? 'character-ownership' : null;
    if (domain && result.operation.domain !== domain) throw new Error(`${path}.operation.domain must be ${domain} for this reward type.`);
    return clone(result);
}
function normalizeMap(value, { questId, actorId, benefits } = {}) {
    if (value === undefined) return {};
    object(value, 'rewardBenefitResults');
    const result = {};
    for (const [benefitId, entry] of Object.entries(value)) {
        const benefit = benefits?.find(candidate => candidate.id === benefitId);
        if (benefits && !benefit) throw new Error(`rewardBenefitResults.${benefitId} has no matching reward benefit; retain committed benefit identities.`);
        Object.defineProperty(result, benefitId, { enumerable: true, configurable: true, writable: true, value: normalize(entry, { benefitId, ...(questId ? { questId } : {}), ...(actorId ? { actorId } : {}), ...(benefit ? { type: benefit.type } : {}) }) });
    }
    return result;
}
function set(quest, record) {
    const result = normalize(record, { questId: quest.id });
    const map = normalizeMap(quest.rewardBenefitResults, { questId: quest.id });
    const previous = map[result.benefitId];
    if (previous && JSON.stringify(previous) !== JSON.stringify(result)) throw new Error(`rewardBenefitResults.${result.benefitId} is immutable; repair it only from its matching authoritative receipt.`);
    Object.defineProperty(map, result.benefitId, { enumerable: true, configurable: true, writable: true, value: result });
    quest.rewardBenefitResults = map;
    return clone(result);
}
function get(quest, benefitId) {
    const value = quest.rewardBenefitResults?.[benefitId];
    return value === undefined ? null : normalize(value, { questId: quest.id, benefitId });
}
module.exports = { normalize, normalizeMap, set, get };
