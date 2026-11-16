'use strict';
const { normalizeFavorList } = require('./FactionFavor.js');
const Effects = require('./FactionFavorEffectRegistry.js');
const children = node => Array.from(node?.childNodes || []).filter(child => child.nodeType === 1);
const tag = node => node.tagName || node.nodeName;
function fields(node, allowed, path) {
    if (node?.attributes?.length) throw new Error(`${path} forbids attributes; use nested XML elements.`);
    const result = {};
    for (const child of children(node)) {
        const key = tag(child);
        if (!allowed.includes(key)) throw new Error(`${path}.${key} is unknown; valid elements: ${allowed.join(', ')}.`);
        if (result[key]) throw new Error(`${path}.${key} appears more than once; supply one element.`);
        if (child.attributes?.length) throw new Error(`${path}.${key} forbids attributes; use nested XML elements.`);
        result[key] = child;
    }
    return result;
}
function scalar(node, path) {
    if (!node) return '';
    if (children(node).length) throw new Error(`${path} must be scalar text; remove nested elements.`);
    if (node.attributes?.length) throw new Error(`${path} forbids attributes.`);
    return node.textContent.trim();
}
function parseEffectNode(node, path = 'favor.effect') {
    if (!node) return null;
    const all = fields(node, ['type', 'itemName', 'itemDescription', 'contentsSource', 'amount', 'needBars', 'magnitude', 'mode'], path);
    const type = scalar(all.type, `${path}.type`).toLowerCase();
    const allowed = {
        'grant-item': ['type', 'itemName', 'itemDescription', 'contentsSource'],
        'grant-currency': ['type', 'amount'], 'restore-needs': ['type', 'needBars'],
        heal: ['type', 'magnitude'], 'refill-item': ['type', 'mode', 'amount'],
        'reveal-route': ['type'], 'fast-travel': ['type'], none: ['type'], '': ['type']
    };
    if (!Object.hasOwn(allowed, type)) throw new Error(`${path}.type ${type} is unsupported; use none, ${Effects.types.join(', ')}.`);
    for (const key of Object.keys(all)) if (!allowed[type].includes(key)) throw new Error(`${path}.${key} is invalid for ${type || 'none'}; use only ${allowed[type].join(', ')}.`);
    if (!type || type === 'none') return null;
    let params = {};
    if (type === 'grant-item') params = { name: scalar(all.itemName, `${path}.itemName`), description: scalar(all.itemDescription, `${path}.itemDescription`), contentsSource: scalar(all.contentsSource, `${path}.contentsSource`) };
    if (type === 'grant-currency') params = { amount: scalar(all.amount, `${path}.amount`) };
    if (type === 'heal') params = { magnitude: scalar(all.magnitude, `${path}.magnitude`) };
    if (type === 'refill-item') params = { mode: scalar(all.mode, `${path}.mode`), amount: scalar(all.amount, `${path}.amount`) };
    if (type === 'restore-needs') {
        if (!all.needBars) throw new Error(`${path}.needBars is required.`);
        if (all.needBars.attributes?.length) throw new Error(`${path}.needBars forbids attributes.`);
        params = { bars: children(all.needBars).map((bar, index) => {
            if (tag(bar) !== 'needBar') throw new Error(`${path}.needBars.${tag(bar)} is invalid; use needBar elements.`);
            const values = fields(bar, ['name', 'percentage'], `${path}.needBars[${index}]`);
            return { needBar: scalar(values.name, `${path}.needBars[${index}].name`), percentage: scalar(values.percentage, `${path}.needBars[${index}].percentage`) };
        }) };
    }
    return Effects.normalize({ type, params }, path);
}
function parseFavorNode(node, { path = 'favor', availability = null, individual = false } = {}) {
    const keys = ['name', 'shortDescription', 'description', 'cooldown', 'cooldownMinutes', 'requiresTarget', 'targetPrompt', 'presence', 'effect'];
    if (!individual && !availability) keys.push('minThreshold', 'availability');
    const values = fields(node, keys, path), raw = {};
    for (const [key, value] of Object.entries(values)) {
        if (key === 'effect') raw.effect = parseEffectNode(value, `${path}.effect`);
        else if (key === 'availability') {
            const branch = fields(value, ['kind', 'minThreshold'], `${path}.availability`);
            raw.availability = { kind: scalar(branch.kind, `${path}.availability.kind`), ...(branch.minThreshold ? { minThreshold: scalar(branch.minThreshold, `${path}.availability.minThreshold`) } : {}) };
        } else raw[key] = scalar(value, `${path}.${key}`);
    }
    if (availability) raw.availability = availability;
    return raw;
}
function parseFavorDraftsFromFactionNode(node, { factionName = 'faction' } = {}) {
    const containers = children(node).filter(child => tag(child) === 'favors');
    if (containers.length > 1) throw new Error(`Faction ${factionName}.favors appears more than once.`);
    if (!containers.length) return [];
    if (containers[0].attributes?.length) throw new Error(`Faction ${factionName}.favors forbids attributes.`);
    return children(containers[0]).map((child, index) => {
        if (tag(child) !== 'favor') throw new Error(`Faction ${factionName}.favors.${tag(child)} is unknown; use favor elements.`);
        return parseFavorNode(child, { path: `Faction ${factionName}.favors[${index}]` });
    });
}
function parseFavorsFromFactionNode(node, { factionName, tiers }) {
    return normalizeFavorList(parseFavorDraftsFromFactionNode(node, { factionName }), { tiers, factionName, register: false }).map(({ id, imageId, imagePrompt, ...favor }) => favor);
}
/** Shared exact existing/new branch for quest and completed-entitlement events. */
function parseGrantNode(node, { providerKind, path = tag(node), event = false } = {}) {
    const providerKey = providerKind === 'faction' ? 'factionId' : 'providerCharacterId';
    const values = fields(node, [providerKey, 'beneficiaryCharacterId', 'existingFavor', 'newFavor', 'label', 'description', 'reason', ...(event && providerKind === 'individual' ? ['grantReceipt'] : [])], path);
    if (Boolean(values.existingFavor) === Boolean(values.newFavor)) throw new Error(`${path} requires exactly one existingFavor or newFavor branch; supply an exact reference or complete new content.`);
    const raw = { [providerKey]: scalar(values[providerKey], `${path}.${providerKey}`) };
    for (const key of ['beneficiaryCharacterId', 'label', 'description', 'reason']) if (values[key]) raw[key] = scalar(values[key], `${path}.${key}`);
    if (values.grantReceipt) {
        if (!values.existingFavor) throw new Error(`${path}.grantReceipt requires existingFavor with the exact committed favor ID; omit newFavor when referencing an already-applied grant.`);
        const receipt = fields(values.grantReceipt, ['operationId', 'requestFingerprint'], `${path}.grantReceipt`);
        raw.grantReceipt = { operationId: scalar(receipt.operationId, `${path}.grantReceipt.operationId`), requestFingerprint: scalar(receipt.requestFingerprint, `${path}.grantReceipt.requestFingerprint`) };
        for (const key of ['operationId', 'requestFingerprint']) if (!raw.grantReceipt[key]) throw new Error(`${path}.grantReceipt.${key} is required.`);
    }
    if (event && !raw.reason && !raw.grantReceipt) throw new Error(`${path}.reason is required evidence of a completed repeatable entitlement.`);
    if (values.existingFavor) {
        const branch = fields(values.existingFavor, ['favorId'], `${path}.existingFavor`);
        raw.existingFavor = { favorId: scalar(branch.favorId, `${path}.existingFavor.favorId`) };
    } else raw.newFavor = parseFavorNode(values.newFavor, { path: `${path}.newFavor`, individual: providerKind === 'individual', availability: providerKind === 'faction' ? { kind: 'quest-grant' } : null });
    return raw;
}
module.exports = { parseFavorDraftsFromFactionNode, parseFavorsFromFactionNode, parseFavorNode, parseEffectNode, parseGrantNode, fields, scalar };
