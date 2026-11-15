'use strict';

const Utils = require('./Utils.js');
const { ValidationIssueCollector } = require('./ResponseValidation.js');

const populated = value => value !== undefined && value !== null && !(typeof value === 'string' && !value.trim());

function describeItemBatchSeedRequirements(seeds = []) {
    return seeds.map((seed, index) => ({
        index: index + 1,
        name: populated(seed.name) ? String(seed.name).trim() : '',
        needsName: !populated(seed.name),
        needsRarity: !populated(seed.rarity)
    }));
}

function parseItemBatchPlan(response, { rarityDefinitions = [], seeds = null,
    allowAdditionalEntries = false, minimumSeedCounts = false } = {}) {
    const xml = Utils.extractFinalXmlRootBlock(response, 'itemsPlan');
    const root = Utils.parseXmlDocumentStrict(xml, 'text/xml').documentElement;
    const children = node => Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
    const assertContainer = (node, label) => {
        if (node.attributes?.length || Array.from(node.childNodes || []).some(child =>
            [3, 4].includes(child.nodeType) && child.nodeValue.trim())) {
            throw new Error(`${label} must contain only documented XML child elements, without attributes or bare text.`);
        }
    };
    if (root?.tagName !== 'itemsPlan') throw new Error('Item planning requires one complete <itemsPlan> root.');
    assertContainer(root, '<itemsPlan>');
    const rarities = new Map();
    for (const definition of rarityDefinitions) {
        const key = String(definition.key || definition.label).trim().toLowerCase();
        rarities.set(key, key);
        rarities.set(String(definition.label || key).trim().toLowerCase(), key);
    }
    const rows = children(root);
    if (seeds !== null && (!Array.isArray(seeds) || (allowAdditionalEntries ? rows.length < seeds.length : rows.length !== seeds.length))) {
        throw new Error(`itemsPlan.item requires ${allowAdditionalEntries ? 'at least' : 'exactly'} ${Array.isArray(seeds) ? seeds.length : 'the requested'} rows in seed order; use an empty <item/> for known rows${allowAdditionalEntries ? ', then append any additional item rows' : ''}.`);
    }
    const missingIssues = new ValidationIssueCollector();
    const rarityKeys = [...new Set(rarityDefinitions.map(definition =>
        String(definition.key || definition.label).trim().toLowerCase()))];
    const plan = rows.map((node, index) => {
        const label = `Item plan entry ${index + 1}`;
        if (node.tagName !== 'item') throw new Error(`${label} must be an <item>.`);
        assertContainer(node, label);
        const values = {};
        const allowed = new Set(['name', 'rarity', 'count', 'relativeLevel']);
        for (const child of children(node)) {
            if (!allowed.delete(child.tagName)) throw new Error(`${label} has an unknown or duplicate <${child.tagName}> field.`);
            if (child.attributes?.length || children(child).length) throw new Error(`${label} <${child.tagName}> must contain plain text only.`);
            values[child.tagName] = child.textContent.trim();
        }
        const seed = seeds?.[index] || {};
        for (const field of ['name', 'rarity', 'count', 'relativeLevel']) {
            if (!populated(values[field]) && populated(seed[field])) values[field] = String(seed[field]).trim();
        }
        if (!values.name) {
            missingIssues.add(new Error(`itemsPlan.item[${index + 1}].name is required because this row has no fixed name; supply a canonical item name.`));
        }
        if (!values.rarity) {
            missingIssues.add(new Error(`itemsPlan.item[${index + 1}].rarity${values.name ? ` for "${values.name}"` : ''} is required because this row has no fixed rarity; choose a configured rarity key${rarityKeys.length ? `: ${rarityKeys.join(', ')}` : ''}.`));
        }
        if (!values.name || !values.rarity) return null;
        const rarity = rarities.get(values.rarity.toLowerCase());
        if (!rarity) throw new Error(`${label} <rarity> "${values.rarity}" is unknown; use a configured rarity key or label.`);
        const count = values.count ? Number(values.count) : 1;
        if (!Number.isSafeInteger(count) || count < 0) throw new Error(`${label} <count> must be a safe integer zero or greater; omit it for one item.`);
        const relativeLevel = values.relativeLevel ? Number(values.relativeLevel) : 0;
        if (!Number.isInteger(relativeLevel) || relativeLevel < -10 || relativeLevel > 10) {
            throw new Error(`${label} <relativeLevel> must be an integer from -10 through 10; omit it for zero.`);
        }
        return { name: values.name, rarity, count, relativeLevel, itemOrScenery: 'item' };
    });
    missingIssues.throwIfAny();
    if (seeds !== null) validateItemBatchPlanAgainstSeeds(plan.slice(0, seeds.length), seeds, { rarityDefinitions, minimumCounts: minimumSeedCounts });
    return plan;
}

function validateItemBatchPlanAgainstSeeds(plan, seeds, { rarityDefinitions = [], minimumCounts = false } = {}) {
    if (plan.length !== seeds.length) throw new Error(`Item plan has ${plan.length} entries; return exactly ${seeds.length}, in requested order.`);
    for (const [index, seed] of seeds.entries()) {
        const planned = plan[index];
        if (populated(seed.name) && planned.name !== String(seed.name).trim()) throw new Error(`Item plan entry ${index + 1} <name> must be exactly "${String(seed.name).trim()}"; omit the known name or preserve it exactly in requested order.`);
        if (populated(seed.count) && (minimumCounts ? planned.count < Number(seed.count) : planned.count !== Number(seed.count))) {
            throw new Error(`Item plan entry ${index + 1} <count> must ${minimumCounts ? 'be at least' : 'remain'} ${seed.count}; omit the known ${minimumCounts ? 'minimum' : 'count'} or preserve ${minimumCounts ? 'at least that quantity' : 'it exactly'}.`);
        }
        const seedRarity = String(seed.rarity || '').trim().toLowerCase();
        const seedRarityDefinition = rarityDefinitions.find(definition =>
            [definition.key, definition.label].some(value => String(value || '').trim().toLowerCase() === seedRarity));
        const expectedRarity = seedRarityDefinition
            ? String(seedRarityDefinition.key || seedRarityDefinition.label).trim().toLowerCase() : seedRarity;
        if (seedRarity && expectedRarity !== planned.rarity) {
            throw new Error(`Item plan "${seed.name}" <rarity> must remain "${seed.rarity}".`);
        }
        if (populated(seed.relativeLevel) && planned.relativeLevel !== Number(seed.relativeLevel)) {
            throw new Error(`Item plan entry ${index + 1} <relativeLevel> must remain ${seed.relativeLevel}; omit the known offset or preserve it exactly.`);
        }
    }
    return plan;
}

function validateItemBatchExpansion(items, plan) {
    if (items.length !== plan.length) throw new Error(`Item expansion returned ${items.length} entries; return exactly the ${plan.length} unresolved roster entries in their approved order.`);
    for (const [index, expected] of plan.entries()) {
        const actual = items[index];
        for (const field of ['name', 'rarity', 'count', 'relativeLevel']) {
            const value = field === 'relativeLevel' ? (actual[field] ?? 0) : actual[field];
            if (value !== expected[field]) throw new Error(`Item expansion entry ${index + 1} <${field}> must remain ${JSON.stringify(expected[field])}; preserve the approved roster and order.`);
        }
    }
    return items;
}

function combineItemBatchEntries(plan, resolvedEntries, expandedItems) {
    if (resolvedEntries.length !== plan.length) throw new Error('Resolved item batch does not match the approved plan length.');
    let cursor = 0;
    const combined = resolvedEntries.map(entry => entry || expandedItems[cursor++]);
    if (cursor !== expandedItems.length || combined.some(entry => !entry)) throw new Error('Item batch expansion does not fill exactly the unresolved approved roster entries.');
    return combined;
}

function formatItemBatchPlanXml(plan, rootName = 'approvedItemsPlan') {
    const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char]));
    return `<${rootName}>\n${plan.map(entry => '<item>' + ['name', 'rarity', 'count', 'relativeLevel']
        .filter(field => entry[field] !== undefined && entry[field] !== null)
        .map(field => `<${field}>${escape(entry[field])}</${field}>`).join('') + '</item>').join('\n')}\n</${rootName}>`;
}

module.exports = { parseItemBatchPlan, describeItemBatchSeedRequirements, validateItemBatchPlanAgainstSeeds, validateItemBatchExpansion, combineItemBatchEntries, formatItemBatchPlanXml };
