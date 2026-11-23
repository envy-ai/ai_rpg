'use strict';

const Utils = require('./Utils.js');
const { xmlValue } = require('./TechniqueSelectionContext.js');

const children = node => Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
function container(node, path) {
    if (node.attributes?.length || Array.from(node.childNodes || []).some(child =>
        [3, 4].includes(child.nodeType) && child.nodeValue.trim())) {
        throw new Error(`${path} requires documented child elements only, without attributes or bare text.`);
    }
}

function parseItemFamilyMatches(response, requests) {
    const xml = Utils.extractFinalXmlRootBlock(response, 'itemFamilyMatches');
    const root = Utils.parseXmlDocumentStrict(xml, 'text/xml').documentElement;
    if (root?.tagName !== 'itemFamilyMatches') throw new Error('itemFamilyMatches requires one complete XML root.');
    container(root, 'itemFamilyMatches');
    if (children(root).length !== requests.length) throw new Error(`itemFamilyMatches.match requires exactly ${requests.length} decisions, one per supplied row.`);
    const result = new Array(requests.length);
    for (const node of children(root)) {
        if (node.tagName !== 'match') throw new Error('itemFamilyMatches requires direct match children.');
        container(node, 'itemFamilyMatches.match');
        const fields = new Set(['row', 'familyReference', 'createNew', 'newName']), values = {};
        for (const field of children(node)) {
            if (!fields.delete(field.tagName) || field.attributes?.length || children(field).length) {
                throw new Error(`itemFamilyMatches.match.${field.tagName} is unknown, duplicated or nested; use each documented plain-text field once.`);
            }
            const value = field.textContent.trim();
            if (value) values[field.tagName] = value;
        }
        const row = Number(values.row);
        if (!Number.isSafeInteger(row) || row < 1 || row > requests.length || result[row - 1]) {
            throw new Error(`itemFamilyMatches.match.row must identify each supplied row from 1 to ${requests.length} exactly once.`);
        }
        const path = `itemFamilyMatches.match[row=${row}]`;
        if (values.createNew !== undefined && !['true', 'false'].includes(values.createNew)) throw new Error(`${path}.createNew must be true or false; omit it when selecting a candidate.`);
        if (values.familyReference) {
            if (values.createNew === 'true' || values.newName) throw new Error(`${path} must select familyReference or createNew, not both; omit createNew/newName when reusing.`);
            if (!requests[row - 1].candidates.some(candidate => candidate.reference === values.familyReference)) {
                throw new Error(`${path}.familyReference must be one of this row's supplied candidate references, or use createNew=true.`);
            }
            result[row - 1] = { familyReference: values.familyReference };
        } else {
            if (values.createNew !== 'true') throw new Error(`${path} requires familyReference for reuse or createNew=true for a distinct new design.`);
            if (requests[row - 1].collision && !values.newName) throw new Error(`${path}.newName is required because the proposed name already belongs to a family; choose a distinct name or select an interchangeable candidate.`);
            result[row - 1] = { familyReference: null, ...(values.newName ? { newName: values.newName } : {}) };
        }
    }
    return result;
}

function candidateSummary(family, rarity) {
    const exact = family.variants.find(variant => variant.rarity === rarity);
    const variants = exact ? [exact] : [family.variants[0], family.variants.at(-1)].filter((variant, index, all) => variant && all.indexOf(variant) === index);
    return { id: family.id, name: family.name, rarities: family.rarities,
        requestedTierMissing: Boolean(rarity && !exact),
        variants: variants.map(variant => {
            const { description, shortDescription, ...mechanics } = variant;
            return { ...mechanics,
                ...(shortDescription ? { shortDescription } : {}),
                ...(description ? { description } : {}) };
        }) };
}

function formatItemFamilyMatchRequests(requests) {
    return xmlValue('itemFamilyMatchRequests', requests.map((request, index) => ({ row: index + 1,
        proposal: request.proposal, proposedNameCollision: request.collision,
        candidates: request.candidates.map(candidate => ({ reference: candidate.reference,
            family: candidateSummary(candidate.family, request.proposal.rarity) })) })));
}

module.exports = { parseItemFamilyMatches, formatItemFamilyMatchRequests, candidateSummary };
