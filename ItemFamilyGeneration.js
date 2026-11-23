const { XMLSerializer } = require('@xmldom/xmldom');
const Utils = require('./Utils.js');
const { XmlClosingTagGuard } = require('./XmlClosingTagGuard.js');

const elementChildren = node => Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
const normalized = value => String(value || '').trim().normalize('NFC').toLowerCase();

function readScalar(root, field, { required = false } = {}) {
    const nodes = elementChildren(root).filter(child => child.tagName === field);
    if (nodes.length > 1 || nodes.some(node => elementChildren(node).length)) {
        throw new Error(`itemFamily.${field} must be one plain-text element; remove duplicate or nested fields.`);
    }
    const value = nodes[0]?.textContent?.trim() || '';
    if (!value && required) throw new Error(`itemFamily.${field} is required.`);
    return value || null;
}

function injectKnownItemField(document, item, field, expected, path) {
    const nodes = elementChildren(item).filter(child => child.tagName === field);
    if (nodes.length > 1 || nodes.some(node => elementChildren(node).length)) {
        throw new Error(`${path}.${field} must be a single plain-text echo or omitted; remove duplicates and nested content.`);
    }
    const supplied = nodes[0]?.textContent?.trim() || '';
    if (supplied && normalized(supplied) !== normalized(expected)) {
        throw new Error(`${path}.${field} conflicts with fixed ${JSON.stringify(expected)}; omit this known field or echo it exactly.`);
    }
    if (nodes[0]) item.removeChild(nodes[0]);
    const child = document.createElement(field);
    child.appendChild(document.createTextNode(String(expected)));
    item.appendChild(child);
}

function prepareChargeTemplate(document, item, path) {
    const pools = elementChildren(item).filter(child => child.tagName === 'chargePool');
    if (pools.length > 1) throw new Error(`${path}.chargePool must occur once; remove duplicate pools.`);
    if (!pools.length) return;
    const pool = pools[0];
    const initial = elementChildren(pool).filter(child => child.tagName === 'initialAmount');
    const amount = elementChildren(pool).filter(child => child.tagName === 'amount');
    if (initial.length !== 1 || !initial[0].textContent.trim()) {
        throw new Error(`${path}.chargePool.initialAmount is required for fresh family copies; provide a valid numeric starting amount.`);
    }
    if (amount.length > 1) throw new Error(`${path}.chargePool.amount must occur at most once.`);
    if (!amount.length || !amount[0].textContent.trim()) {
        if (amount[0]) pool.removeChild(amount[0]);
        const current = document.createElement('amount');
        current.appendChild(document.createTextNode(initial[0].textContent.trim()));
        pool.appendChild(current);
    }
}

/** Strict outer XML and server-bound item identity before native item parsing. */
async function parseItemFamilyV3(response, { request, rarityDefinitions, parseItems, schema = null }) {
    if (typeof parseItems !== 'function') throw new TypeError('parseItemFamilyV3 requires native parseItems.');
    const xml = Utils.extractFinalXmlRootBlock(response, 'itemFamily');
    if (!xml) throw new Error('Return one complete <itemFamily>...</itemFamily> XML root.');
    const document = Utils.parseXmlDocumentStrict(xml);
    const root = document.documentElement;
    if (!root || root.tagName !== 'itemFamily') throw new Error('itemFamily must be the outer XML root.');
    if (root.attributes?.length) throw new Error('itemFamily root attributes are not allowed; use nested XML fields.');
    const children = elementChildren(root);
    const allowed = new Set(['minimumRarity', 'maximumRarity', 'variants']);
    const unknown = children.find(child => !allowed.has(child.tagName));
    if (unknown) throw new Error(`itemFamily.${unknown.tagName} is not supported; use only minimumRarity, maximumRarity and variants. Do not return reusable classification.`);
    const variantsNodes = children.filter(child => child.tagName === 'variants');
    if (variantsNodes.length !== 1 || variantsNodes[0].attributes?.length) {
        throw new Error('itemFamily.variants requires one plain collection without attributes.');
    }
    const configured = rarityDefinitions.map(entry => entry.key);
    const normalizeRarity = (value, path) => {
        const key = rarityDefinitions.find(entry => normalized(entry.key) === normalized(value)
            || normalized(entry.label) === normalized(value))?.key;
        if (!key) throw new Error(`${path} must be a configured rarity: ${configured.join(', ')}.`);
        return key;
    };
    const target = request.requestedRarity ? normalizeRarity(request.requestedRarity, 'itemFamily.requestedRarity') : null;
    const existing = request.existingFamily || null;
    const fixedRange = Boolean(existing || request.renamedDesign);
    const minimumEcho = readScalar(root, 'minimumRarity', { required: !fixedRange });
    const maximumEcho = readScalar(root, 'maximumRarity', { required: !fixedRange });
    const minimumRarity = existing ? (target && configured.indexOf(target) < configured.indexOf(existing.minimumRarity)
        ? target : existing.minimumRarity) : request.renamedDesign ? target : normalizeRarity(minimumEcho, 'itemFamily.minimumRarity');
    const maximumRarity = existing ? (target && configured.indexOf(target) > configured.indexOf(existing.maximumRarity)
        ? target : existing.maximumRarity) : request.renamedDesign ? target : normalizeRarity(maximumEcho, 'itemFamily.maximumRarity');
    if (!minimumRarity || !maximumRarity) throw new Error('itemFamily.requestedRarity is required for fixed single-tier family authoring.');
    if (minimumEcho && normalizeRarity(minimumEcho, 'itemFamily.minimumRarity') !== minimumRarity) {
        throw new Error(`itemFamily.minimumRarity is already fixed to ${minimumRarity}; omit it or echo that value.`);
    }
    if (maximumEcho && normalizeRarity(maximumEcho, 'itemFamily.maximumRarity') !== maximumRarity) {
        throw new Error(`itemFamily.maximumRarity is already fixed to ${maximumRarity}; omit it or echo that value.`);
    }
    const low = configured.indexOf(minimumRarity);
    const high = configured.indexOf(maximumRarity);
    if (high < low || target && (configured.indexOf(target) < low || configured.indexOf(target) > high)) {
        throw new Error(`itemFamily rarity range must be ordered and contain requested ${target}; choose configured min/max including it.`);
    }
    const range = configured.slice(low, high + 1);
    const missing = existing ? range.filter(rarity => !existing.rarities.includes(rarity)) : range;
    const itemNodes = elementChildren(variantsNodes[0]);
    if (itemNodes.some(node => node.tagName !== 'item' || node.attributes?.length) || itemNodes.length !== missing.length) {
        throw new Error(`itemFamily.variants requires exactly ${missing.length} <item> entries in this order: ${missing.join(', ')}; omit existing tiers.`);
    }
    for (const [index, item] of itemNodes.entries()) {
        const path = `itemFamily.variants.item[${index + 1}].shortDescription`;
        const summaries = elementChildren(item).filter(child => child.tagName === 'shortDescription');
        if (!summaries.length || !summaries[0].textContent.trim()) throw new Error(`${path} is required.`);
        if (summaries.length !== 1 || summaries[0].attributes?.length || elementChildren(summaries[0]).length) {
            throw new Error(`${path} must be one plain-text element; remove duplicate, attributed or nested content.`);
        }
    }
    if (schema) {
        const guard = new XmlClosingTagGuard({ mode: true, schema, allowToolCalls: false });
        const violation = guard.inspect(xml);
        if (violation) throw new Error(`itemFamily XML schema rejects ${violation.actualName || 'markup'}: ${violation.message} Correct that field and return one complete family.`);
        if (guard.terminalState(xml).incomplete) throw new Error('itemFamily XML schema requires one complete root and every required variant field; close the root and supply missing fields.');
    }
    const serializer = new XMLSerializer();
    for (let index = 0; index < itemNodes.length; index++) {
        const item = itemNodes[index];
        const path = `itemFamily.variants.item[${index + 1}]`;
        injectKnownItemField(document, item, 'name', request.name, path);
        injectKnownItemField(document, item, 'rarity', missing[index], path);
        injectKnownItemField(document, item, 'count', 1, path);
        injectKnownItemField(document, item, 'itemOrScenery', 'item', path);
        prepareChargeTemplate(document, item, path);
    }
    const parsedItems = await parseItems(`<items>${itemNodes.map(node => serializer.serializeToString(node)).join('')}</items>`);
    if (!Array.isArray(parsedItems) || parsedItems.length !== missing.length) {
        throw new Error(`itemFamily.variants parser returned the wrong number of items; expected ${missing.length}.`);
    }
    return { name: request.name, minimumRarity, maximumRarity, variants: parsedItems };
}

module.exports = { parseItemFamilyV3 };
