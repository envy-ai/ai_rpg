const Utils = require('./Utils.js');
const { extractTinyBrainXmlResponse } = require('./TinyBrainXmlResponse.js');

const DEFAULT_CRAFTING_INTERLUDE_THRESHOLD_MINUTES = 30;
const CRAFTING_INTERLUDE_XML_ROOT = 'craftingInterlude';

function getCraftingInterludeParticipants({ actors, locationId, excludedActorIds }) {
    if (!locationId) return [];

    return Array.from(actors)
        .filter(actor => actor?.isNPC === true
            && (actor.isInPlayerParty || actor.currentLocation === locationId)
            && !actor.isDead
            && !actor.isDisabled
            && !actor.hiddenFromPlayer
            && !excludedActorIds.has(actor.id))
        .map(({ id, name }) => ({ id, name }));
}

function getElementChildren(node) {
    return Array.from(node.childNodes).filter(child => child.nodeType === 1);
}

function hasDirectText(node) {
    return Array.from(node.childNodes).some(child => (
        (child.nodeType === 3 || child.nodeType === 4) && child.nodeValue.trim()
    ));
}

function readActivityField(children, path, name) {
    const fields = children.filter(child => child.tagName === name);
    const field = fields[0];
    if (field && (fields.length !== 1 || field.attributes.length || getElementChildren(field).length)) {
        throw new Error(`${path}.${name} must use one plain-text <${name}> element without attributes or nested tags.`);
    }
    const value = field?.textContent.trim();
    if (!value) throw new Error(`${path}.${name} is required.`);
    return value;
}

function parseCraftingInterludeResponse(response, allowedActorIds) {
    const rootName = CRAFTING_INTERLUDE_XML_ROOT;
    const allowed = new Set(allowedActorIds);
    if (typeof response !== 'string' || !response.trim()) {
        throw new Error(`${rootName} is required. Use <${rootName}/> if nothing happened.`);
    }
    const xml = extractTinyBrainXmlResponse(response, rootName);
    let root;
    try {
        root = Utils.parseXmlDocumentStrict(xml, 'text/xml').documentElement;
    } catch (error) {
        throw new Error(`${rootName} contains malformed XML. Return a complete <${rootName}> document. ${error.message}`, { cause: error });
    }
    if (root?.tagName !== rootName || root.attributes.length || hasDirectText(root)) {
        throw new Error(`${rootName} must contain only <activity> elements. Use <${rootName}/> if nothing happened.`);
    }

    const seen = new Set();
    return getElementChildren(root).map((activity, index) => {
        const path = `${rootName}.activity[${index}]`;
        const children = getElementChildren(activity);
        if (activity.tagName !== 'activity' || activity.attributes.length || hasDirectText(activity)
            || children.some(child => !['actorId', 'prose'].includes(child.tagName))) {
            throw new Error(`${path} must use <activity> with only <actorId> and <prose> children.`);
        }
        const actorId = readActivityField(children, path, 'actorId');
        if (!allowed.has(actorId)) {
            throw new Error(`${path}.actorId "${actorId}" is not an eligible character ID. Use an exact ID from the supplied roster or omit this activity.`);
        }
        if (seen.has(actorId)) {
            throw new Error(`${path}.actorId "${actorId}" is repeated. Combine that character's actions into one activity.`);
        }
        seen.add(actorId);
        return { actorId, prose: readActivityField(children, path, 'prose') };
    });
}

function parseWorksheet(response, allowedActorIds, { name, requiredLabel, requiredKey, optionalFields = {} }) {
    if (typeof response !== 'string' || !response.trim()) {
        throw new Error(`${name} is required. Return a Markdown bullet outline or exactly N/A if there are no entries.`);
    }
    if (response.trim() === 'N/A') return [];

    const fields = new Map([[requiredLabel.toLowerCase(), requiredKey], ...Object.entries(optionalFields)]);
    const allowed = new Set(allowedActorIds);
    const seen = new Set();
    const rows = [];
    let current;
    const finishRow = () => {
        if (current && !current[requiredKey]) {
            throw new Error(`${name}.${requiredKey} is required for actorId "${current.actorId}". Add a nonempty indented "${requiredLabel}: ..." bullet.`);
        }
    };
    let usedFields;
    for (const [index, line] of response.split(/\r\n|\n|\r/).entries()) {
        if (!line.trim()) continue;
        const path = `${name} line ${index + 1}`;
        if (/<\/?[a-z_][\w.:-]*(?=[\s/>])[^<>]*>|<!--|<!\[CDATA\[|<\?xml\b/i.test(line)) {
            throw new Error(`${path} contains XML or HTML. Use Markdown bullets with plain-text fields.`);
        }
        const heading = /^[-*+][ \t]+(.+?)[ \t]+\(([^()\s]+)\)[ \t]*$/.exec(line);
        if (heading && heading[1].trim()) {
            finishRow();
            const actorId = heading[2];
            if (!allowed.has(actorId)) {
                throw new Error(`${path} actorId "${actorId}" is not eligible. Use an exact actor ID from the supplied roster or omit this entry.`);
            }
            if (seen.has(actorId)) {
                throw new Error(`${path} actorId "${actorId}" is repeated. Combine the character's details under one heading.`);
            }
            seen.add(actorId);
            current = { actorId };
            usedFields = new Set();
            rows.push(current);
            continue;
        }
        const detail = /^ {2}[-*+][ \t]+([^:]+):(.*)$/.exec(line);
        if (!current || !detail) {
            throw new Error(`${path} must use "* Character name (exact actor ID)" followed by two-space-indented field bullets. Return exactly N/A if there are no entries.`);
        }
        const field = fields.get(detail[1].trim().toLowerCase());
        if (!field) {
            throw new Error(`${path} contains the unsupported field "${detail[1].trim()}". Use only the field labels shown in the worksheet.`);
        }
        if (usedFields.has(field)) {
            throw new Error(`${path} repeats ${field} for actorId "${current.actorId}". Include each field at most once.`);
        }
        usedFields.add(field);
        const value = detail[2].trim();
        if (value) current[field] = value;
    }
    finishRow();
    return rows;
}

function parseCraftingInterludeMotives(response, allowedActorIds) {
    return parseWorksheet(response, allowedActorIds, {
        name: 'craftingMotives', requiredLabel: 'Motivation', requiredKey: 'motivation',
        optionalFields: { 'pressing need': 'pressingNeed' }
    });
}

function parseCraftingInterludeInitiatives(response, allowedActorIds) {
    return parseWorksheet(response, allowedActorIds, {
        name: 'craftingInitiatives', requiredLabel: 'Action', requiredKey: 'action'
    });
}

module.exports = {
    CRAFTING_INTERLUDE_XML_ROOT,
    DEFAULT_CRAFTING_INTERLUDE_THRESHOLD_MINUTES,
    getCraftingInterludeParticipants,
    parseCraftingInterludeResponse,
    parseCraftingInterludeMotives,
    parseCraftingInterludeInitiatives
};
