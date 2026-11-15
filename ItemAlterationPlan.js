'use strict';

const { XMLSerializer } = require('@xmldom/xmldom');
const Utils = require('./Utils.js');
const { XmlClosingTagGuard } = require('./XmlClosingTagGuard.js');
const { parseItemFamilyV3 } = require('./ItemFamilyGeneration.js');

const children = node => Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
const populated = value => value !== undefined && value !== null && !(typeof value === 'string' && !value.trim());
const normalized = value => String(value).trim().normalize('NFC').toLowerCase();
function fail(field, message, fix) {
    const error = new Error(`${field}: ${message} ${fix}`);
    error.field = field; error.fix = fix;
    throw error;
}
function documentFor(response, rootName, schema) {
    const xml = Utils.extractFinalXmlRootBlock(response, rootName);
    if (!xml) fail(rootName, 'A complete XML response root is required.', `Wrap the answer in <${rootName}>...</${rootName}>.`);
    if (schema) {
        const guard = new XmlClosingTagGuard({ mode: true, schema, allowToolCalls: false });
        const violation = guard.inspect(xml);
        if (violation) fail(`${rootName}.${violation.actualName || 'markup'}`, violation.message, 'Correct the offending field and return the complete stage response.');
        if (guard.terminalState(xml).incomplete) fail(rootName, 'The XML response is incomplete.', 'Include every unknown required field and close the root.');
    }
    const document = Utils.parseXmlDocumentStrict(xml);
    if (document.documentElement?.tagName !== rootName) fail(rootName, 'The response root is incorrect.', `Use <${rootName}>.`);
    const root = document.documentElement;
    if (root.attributes.length || Array.from(root.childNodes || []).some(child => [3, 4].includes(child.nodeType) && child.textContent.trim())) {
        fail(rootName, 'Use documented child elements without attributes or bare text.', 'Place scalar values inside their XML fields.');
    }
    return { document, root };
}
function scalar(root, tag) {
    const matches = children(root).filter(child => child.tagName === tag);
    if (matches.length > 1 || matches.some(child => child.attributes.length || children(child).length)) {
        fail(`${root.tagName}.${tag}`, 'Use one plain-text scalar or omit it.', 'Remove duplicate fields, attributes and nested markup.');
    }
    return matches[0]?.textContent.trim() || undefined;
}
function rarityKey(value, definitions, field) {
    const found = definitions.find(definition => [definition.key, definition.label].some(alias => populated(alias) && normalized(alias) === normalized(value)));
    if (!found) fail(field, `Unknown rarity ${JSON.stringify(value)}.`, `Choose ${definitions.map(definition => definition.key).join(', ')}.`);
    return found.key;
}
function parseItemAlterationPlan(response, { rarityDefinitions = [], fixed = {}, schema = null } = {}) {
    const { root } = documentFor(response, 'itemAlterationPlan', schema);
    const allowed = new Set(['level', 'rarity', 'additionalChanges']);
    for (const child of children(root)) if (!allowed.has(child.tagName)) fail(`itemAlterationPlan.${child.tagName}`, 'This is not a decision field.', 'Return only unknown level, rarity and additionalChanges; do not author mechanics yet.');
    const parsers = {
        level(value) {
            const level = Number(value);
            if (!Number.isSafeInteger(level) || level < 1) fail('itemAlterationPlan.level', 'Absolute item level must be a positive safe integer.', 'Supply the resulting absolute level without a relative offset or level badge prefix.');
            return level;
        },
        rarity: value => rarityKey(value, rarityDefinitions, 'itemAlterationPlan.rarity'),
        additionalChanges(value) {
            if (value === true || value === 'true') return true;
            if (value === false || value === 'false') return false;
            fail('itemAlterationPlan.additionalChanges', 'Use the boolean true or false.', 'Use true only when the request adds permanent changes beyond level and rarity; ordinary instance state alone does not require a new design.');
        }
    };
    const result = {};
    for (const field of allowed) {
        const supplied = scalar(root, field);
        const known = populated(fixed[field]);
        if (!known && !populated(supplied)) fail(`itemAlterationPlan.${field}`, 'This unknown decision is required.', `Supply <${field}> or preserve its known request value.`);
        const expected = known ? parsers[field](fixed[field]) : undefined;
        if (populated(supplied) && known && parsers[field](supplied) !== expected) fail(`itemAlterationPlan.${field}`, `The request fixes this value to ${expected}.`, 'Omit the known field or echo its fixed value exactly.');
        result[field] = known ? expected : parsers[field](supplied);
    }
    return result;
}

async function parseItemModification(response, { originalName, targetRarity, rarityDefinitions = [],
    fixedName, parseItems, schema = null, familySchema = null } = {}) {
    if (typeof originalName !== 'string' || !originalName.trim()) throw new TypeError('Modified item generation requires the original exact item name.');
    const { document, root } = documentFor(response, 'itemModification', schema);
    for (const child of children(root)) if (!['name', 'item'].includes(child.tagName)) fail(`itemModification.${child.tagName}`, 'This is not a modification field.', 'Return a distinct name and one item containing the unknown permanent design fields.');
    const suppliedName = scalar(root, 'name');
    if (populated(fixedName) && (typeof fixedName !== 'string' || !fixedName.trim())) throw new TypeError('The fixed modified item name must be nonblank text.');
    if (populated(fixedName) && suppliedName && normalized(suppliedName) !== normalized(fixedName)) fail('itemModification.name', `The request fixes the new name to ${JSON.stringify(fixedName)}.`, 'Omit the known name or preserve it exactly.');
    const name = populated(fixedName) ? fixedName.trim() : suppliedName;
    if (!name) fail('itemModification.name', 'A distinct resulting item name is required.', 'Name this permanent design without changing its supplied facts.');
    if (normalized(name) === normalized(originalName)) fail('itemModification.name', 'Further permanent changes require a different name.', 'Choose a name distinct from the original family; level and rarity alone would not require a rename.');
    const items = children(root).filter(child => child.tagName === 'item');
    if (items.length !== 1) fail('itemModification.item', 'Exactly one complete intrinsic item design is required.', 'Return one item; count, level, rarity and new name are already supplied.');
    const familyRoot = document.createElement('itemFamily');
    const variants = document.createElement('variants');
    variants.appendChild(items[0].cloneNode(true)); familyRoot.appendChild(variants);
    return parseItemFamilyV3(new XMLSerializer().serializeToString(familyRoot), {
        request: { name, requestedRarity: rarityKey(targetRarity, rarityDefinitions, 'itemModification.rarity'), renamedDesign: true },
        rarityDefinitions, parseItems, schema: familySchema
    });
}

module.exports = { parseItemAlterationPlan, parseItemModification };
