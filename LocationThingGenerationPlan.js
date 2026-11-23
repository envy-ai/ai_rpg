const Utils = require('./Utils.js');
const { extractTinyBrainXmlResponse } = require('./TinyBrainXmlResponse.js');
const { validateGeneratedLocationThingBatch } = require('./LocationThingGenerationValidation.js');
const { XmlClosingTagGuard } = require('./XmlClosingTagGuard.js');
const { xmlValue } = require('./TechniqueSelectionContext.js');

function validateSchema(xml, schema, path) {
    if (!schema) return;
    const guard = new XmlClosingTagGuard({ mode: true, schema, allowToolCalls: false });
    const violation = guard.inspect(xml);
    if (violation) throw new Error(`${path}.${violation.actualName || 'markup'}: ${violation.message} Correct the offending XML field and return the complete stage response.`);
    if (guard.terminalState(xml).incomplete) throw new Error(`${path} is incomplete; supply all required fields and close the response root.`);
}

function directElements(node) {
    return Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
}

function parseDocument(response, rootName) {
    const xml = extractTinyBrainXmlResponse(response, [rootName]);
    const doc = Utils.parseXmlDocumentStrict(xml, 'text/xml');
    const root = doc.documentElement;
    if (root?.tagName !== rootName) {
        throw new Error(`Location things generation requires one complete <${rootName}>...</${rootName}> root; received <${root?.tagName || 'missing'}>.`);
    }
    return { xml, doc, root };
}

function assertNoAttributes(node, label) {
    if (node.attributes?.length) throw new Error(`${label} must use child elements, not attributes.`);
}

function assertNoBareText(node, label) {
    const text = Array.from(node.childNodes || []).filter(child => child.nodeType === 3 || child.nodeType === 4)
        .map(child => child.nodeValue || '').join('').trim();
    if (text) throw new Error(`${label} must contain only its documented child elements.`);
}

function buildRarityKeys(rarityDefinitions) {
    if (!Array.isArray(rarityDefinitions) || !rarityDefinitions.length) {
        throw new TypeError('Location things planning requires configured rarityDefinitions.');
    }
    const rarityKeys = new Map();
    for (const definition of rarityDefinitions) {
        const label = typeof definition.label === 'string' ? definition.label.trim() : '';
        if (!label) throw new Error('Location things planning rarity definitions require a non-empty label.');
        const key = typeof definition.key === 'string' && definition.key.trim()
            ? definition.key.trim().toLowerCase() : label.toLowerCase();
        rarityKeys.set(label.toLowerCase(), key);
        rarityKeys.set(key, key);
    }
    return rarityKeys;
}

function normalizeLocationThingRarities(entries, rarityDefinitions) {
    const rarityKeys = buildRarityKeys(rarityDefinitions);
    return entries.map((entry, index) => {
        const rarity = rarityKeys.get(String(entry?.rarity || '').trim().toLowerCase());
        if (!rarity) throw new Error(`Location things entry ${index + 1} has unknown rarity "${entry?.rarity || '(blank)'}"; use a configured rarity.`);
        return { ...entry, rarity };
    });
}

function parseLocationThingsPlan(response, requirements = {}) {
    const { xml, root } = parseDocument(response, 'thingsPlan');
    validateSchema(xml, requirements.schema, 'thingsPlan');
    assertNoAttributes(root, '<thingsPlan>');
    assertNoBareText(root, '<thingsPlan>');
    const names = new Map();
    const entries = directElements(root).map((node, index) => {
        const label = `Location things plan entry ${index + 1}`;
        if (node.tagName !== 'item') throw new Error(`${label} must be an <item> child of <thingsPlan>.`);
        assertNoAttributes(node, label);
        assertNoBareText(node, label);
        const fields = new Set(['name', 'itemOrScenery', 'rarity', 'count', 'relativeLevel', 'description', 'designIntent']);
        const values = {};
        for (const child of directElements(node)) {
            if (!fields.has(child.tagName)) throw new Error(`${label} has an unexpected or duplicate <${child.tagName}> field.`);
            fields.delete(child.tagName);
            assertNoAttributes(child, `${label} <${child.tagName}>`);
            if (directElements(child).length) throw new Error(`${label} <${child.tagName}> must contain plain text.`);
            const value = child.textContent.trim();
            values[child.tagName] = value;
        }
        for (const field of ['name', 'itemOrScenery', 'rarity']) {
            if (!values[field]) throw new Error(`${label} requires <${field}>.`);
        }
        values.itemOrScenery = values.itemOrScenery.toLowerCase();
        if (values.itemOrScenery === 'item' && values.description) throw new Error(`${label}.description is not a portable roster field; omit it because the canonical family authors portable descriptions and mechanics. A brief description hint is allowed only for scenery.`);
        if (requirements.requireDesignIntent && values.itemOrScenery === 'item' && !values.designIntent) throw new Error(`${label}.designIntent is required for a newly proposed portable design; briefly describe its form, use or distinguishing feature without full mechanics.`);
        if (!values.designIntent) delete values.designIntent;
        const nameKey = values.name.normalize('NFC').toLowerCase();
        if (names.has(nameKey) && (names.get(nameKey) === 'scenery' || values.itemOrScenery === 'scenery')) {
            throw new Error(`${label}.name "${values.name}" conflicts with another scenery or portable entry; choose a distinct scenery name. Portable family names may repeat across variants.`);
        }
        names.set(nameKey, values.itemOrScenery);
        values.count = values.count ? Number(values.count) : 1;
        if (!Number.isSafeInteger(values.count) || values.count <= 0) throw new Error(`${label}.count must be a positive safe integer; omit it for one unit.`);
        values.relativeLevel = values.relativeLevel ? Number(values.relativeLevel) : 0;
        if (!Number.isInteger(values.relativeLevel) || values.relativeLevel < -10 || values.relativeLevel > 10) throw new Error(`${label}.relativeLevel must be an integer from -10 through 10; omit it for zero.`);
        if (!values.description) delete values.description;
        return values;
    });
    return validateGeneratedLocationThingBatch(normalizeLocationThingRarities(entries, requirements.rarityDefinitions), { ...requirements, requireDescriptions: false });
}

function parseLocationThingsDocument(response) {
    const parsed = parseDocument(response, 'things');
    assertNoAttributes(parsed.root, '<things>');
    assertNoBareText(parsed.root, '<things>');
    for (const child of directElements(parsed.root)) {
        if (child.tagName !== 'item') throw new Error(`Location things <things> requires direct <item> entries, not <${child.tagName}>.`);
    }
    return parsed;
}

function validateLocationThingsAgainstPlan(parsedItems, plan) {
    if (!Array.isArray(parsedItems) || !Array.isArray(plan)) {
        throw new TypeError('Location things roster matching requires parsed items and an approved plan.');
    }
    const remaining = [...plan];
    for (const entry of parsedItems) {
        const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
        const matches = candidate => candidate.name === name && ['itemOrScenery', 'rarity'].every(field =>
            String(entry[field] || '').trim().toLowerCase() === String(candidate[field] || '').trim().toLowerCase()) &&
            (entry.count ?? 1) === (candidate.count ?? 1) && (entry.relativeLevel ?? 0) === (candidate.relativeLevel ?? 0);
        const index = remaining.findIndex(matches);
        if (index < 0) throw new Error(`Location things expansion entry "${name}" is extra or changed an approved name, kind, rarity, count or relativeLevel; return each approved variant exactly once with its fixed values.`);
        remaining.splice(index, 1);
    }
    const missing = remaining.map(entry => `${entry.name} (${entry.rarity})`);
    if (missing.length) throw new Error(`Location things expansion is missing approved entries: ${missing.join(', ')}.`);
    return parsedItems;
}

/** Bind fixed roster scalars by row before passing through the native full parser. */
function bindLocationThingsToPlan(response, plan, { rarityDefinitions = [], schema = null } = {}) {
    const { doc, root } = parseLocationThingsDocument(response);
    const rows = directElements(root);
    if (rows.length !== plan.length) throw new Error(`Location things expansion requires exactly ${plan.length} unresolved rows in approved order; omit already resolved portable families.`);
    const rarityKeys = buildRarityKeys(rarityDefinitions);
    rows.forEach((row, index) => {
        const expected = plan[index];
        for (const field of ['name', 'itemOrScenery', 'rarity', 'count', 'relativeLevel']) {
            const matches = directElements(row).filter(child => child.tagName === field);
            const label = `Location things expansion item[${index}].${field}`;
            if (matches.length > 1) throw new Error(`${label} appears more than once; omit the known field or supply it exactly once.`);
            const node = matches[0];
            if (node) {
                assertNoAttributes(node, label);
                if (directElements(node).length) throw new Error(`${label} must be plain text; the server already knows this value.`);
            }
            const text = node?.textContent.trim() || '';
            const fixed = expected[field] ?? (field === 'count' ? 1 : field === 'relativeLevel' ? 0 : undefined);
            if (fixed === undefined) throw new Error(`${label} has no approved roster value; accept a complete roster before expansion.`);
            const actual = ['count', 'relativeLevel'].includes(field) ? Number(text)
                : field === 'rarity' ? rarityKeys.get(text.toLowerCase())
                    : field === 'itemOrScenery' ? text.toLowerCase() : text;
            if (text && actual !== fixed) throw new Error(`${label} must remain ${JSON.stringify(fixed)}; omit the known field or echo its exact approved value.`);
            const target = node || doc.createElement(field);
            while (target.firstChild) target.removeChild(target.firstChild);
            target.appendChild(doc.createTextNode(String(fixed)));
            if (!node) row.appendChild(target);
        }
    });
    const xml = doc.toString();
    validateSchema(xml, schema, 'things');
    return xml;
}

function formatLocationThingsPlanXml(plan, rootName = 'approvedThingsPlan') {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(rootName)) throw new Error('Location roster XML requires a valid root element name.');
    return `<${rootName}>${plan.map(entry => xmlValue('item', {
        name: entry.name, itemOrScenery: entry.itemOrScenery, rarity: entry.rarity,
        count: entry.count ?? 1, relativeLevel: entry.relativeLevel ?? 0,
        ...(entry.description ? { descriptionHint: entry.description } : {}),
        ...(entry.designIntent ? { designIntent: entry.designIntent } : {})
    })).join('')}</${rootName}>`;
}

module.exports = { parseLocationThingsPlan, parseLocationThingsDocument, bindLocationThingsToPlan, formatLocationThingsPlanXml, normalizeLocationThingRarities, validateLocationThingsAgainstPlan };
