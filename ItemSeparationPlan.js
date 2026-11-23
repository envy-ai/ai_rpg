'use strict';

const Utils = require('./Utils.js');
const { parseLocationThingsPlan } = require('./LocationThingGenerationPlan.js');

/** The native compact mixed roster with the portable-only kind bound by host. */
function parseItemSeparationPlan(response, { portableOnly, rarityDefinitions, requireDesignIntent = false } = {}) {
    if (typeof portableOnly !== 'boolean') throw new TypeError('Separation planning needs its host-known portableOnly flag.');
    const xml = Utils.extractFinalXmlRootBlock(response, 'thingsPlan');
    const document = Utils.parseXmlDocumentStrict(xml);
    const root = document.documentElement;
    if (root?.tagName !== 'thingsPlan') throw new Error('separation.thingsPlan requires one complete <thingsPlan> root.');
    const children = node => Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
    if (portableOnly) for (const [index, row] of children(root).entries()) {
        const kinds = children(row).filter(child => child.tagName === 'itemOrScenery');
        if (kinds.length > 1 || kinds.some(child => child.attributes?.length || children(child).length
            || child.textContent.trim() && child.textContent.trim().toLowerCase() !== 'item')) {
            throw new Error(`separation.thingsPlan.item[${index + 1}].itemOrScenery is fixed to item; omit it or echo item once. Inventory-bound separation cannot create scenery.`);
        }
        if (kinds[0]) kinds[0].textContent = 'item';
        else { const kind = document.createElement('itemOrScenery'); kind.textContent = 'item'; row.appendChild(kind); }
    }
    return parseLocationThingsPlan(document.toString(), { rarityDefinitions, requireDesignIntent,
        itemCount: 0, sceneryCount: 0, rarityList: { items: {}, scenery: {} }, requireDescriptions: false });
}

module.exports = { parseItemSeparationPlan };
