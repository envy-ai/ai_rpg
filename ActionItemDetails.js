'use strict';

const ItemContextProjection = require('./ItemContextProjection.js');
const { escapeXmlText } = require('./nunjucks_filters.js');
const { extractTinyBrainXmlResponse } = require('./TinyBrainXmlResponse.js');
const { parseTechniqueXmlValue } = require('./TechniqueXml.js');
const { formatAutomaticPlayerMovementSummary } = require('./public/js/player-movement-summary.js');

const MAX_FAMILIES = 10;

function getExitTravelDestinationName(destinationLocation, destinationId) {
    return destinationLocation.name || destinationLocation.stubMetadata?.blueprintDescription || destinationId;
}

function isAutomaticExitTravelAction({ action, travelMode, travelContext, currentPlayer, players }) {
    if ((travelMode !== 'event' && travelMode !== 'direct') || travelContext?.isCurrentLocationExit !== true) {
        return false;
    }
    // Authored actions can use the same exit metadata.
    const { destinationLocation, exit } = travelContext;
    const expectedAction = formatAutomaticPlayerMovementSummary({
        currentPlayer: { name: currentPlayer.name, partyMembers: currentPlayer.getPartyMembers() },
        destinationName: getExitTravelDestinationName(destinationLocation, exit.destination),
        characters: players
    });
    return action === expectedAction;
}

function indexActionItemFamilies(context) {
    const families = new Map();
    if (!context.itemFamilySummaryOnly || !(Number(context.Globals.saveFileSaveVersion) >= 1)) return families;
    const scene = context.sharedLocationScope || context;
    const visited = new Set();
    function visit(items, holder) {
        for (const item of items || []) {
            if (!item?.id || visited.has(item.id) || item.hiddenFromPlayer) continue;
            if (!['', 'n/a', 'none', 'null'].includes(String(item.moduleInstalledOnItemId || '').trim().toLowerCase())) continue;
            visited.add(item.id);
            if (ItemContextProjection.isSummarizableFamilyItem(item)) {
                const id = item.itemFamilyId.trim();
                if (!families.has(id)) families.set(id, new Map());
                const holders = families.get(id);
                if (!holders.has(holder)) holders.set(holder, []);
                holders.get(holder).push(item);
            } else if (item.containerContents?.length) {
                visit(item.containerContents, `${holder} / ${item.name} [${item.id}]`);
            }
        }
    }
    if (!context.omitInventoryItems || context.config?.prompt_uses_caching === true) {
        const party = context.party || [];
        const characterIds = new Set(party.map(member => member.id));
        for (const actor of [context.currentPlayer, ...party, ...(scene.npcs || []).filter(npc => !characterIds.has(npc.id))]) {
            if (!actor || actor.hiddenFromPlayer) continue;
            const holder = `${actor.name}'s inventory${actor.id ? ` [${actor.id}]` : ''}`;
            visit(actor.inventory, holder);
        }
    }
    if (scene.currentLocation) {
        const portable = (scene.itemsInScene || []).filter(item => !item.isScenery);
        visit([...(scene.currentLocation.items || []), ...portable], `${scene.currentLocation.name} scene`);
    }
    return families;
}

function validateItemFamilyIds(ids, available = null) {
    if (!Array.isArray(ids) || ids.length > MAX_FAMILIES) {
        throw new Error(`itemFamilySelection.familyId must contain at most ${MAX_FAMILIES} IDs. Keep only the families most relevant to the intended action.`);
    }
    const seen = new Set();
    ids.forEach((id, index) => {
        const field = `itemFamilySelection.familyId[${index}]`;
        if (typeof id !== 'string' || !id.trim() || available && !available.has(id)) {
            throw new Error(`${field} is not a listed family ID. Copy an exact family ID from the item summaries or omit that selection.`);
        }
        if (seen.has(id)) throw new Error(`${field} repeats ${id}. List each family only once.`);
        seen.add(id);
    });
    return ids;
}

function parseActionItemSelection(response, available) {
    const xml = extractTinyBrainXmlResponse(response, ['itemFamilySelection']);
    const root = require('./Utils.js').parseXmlDocumentStrict(xml, 'text/xml').documentElement;
    const ids = parseTechniqueXmlValue(root, { tag: 'familyId', item: 'text' }, 'itemFamilySelection');
    return validateItemFamilyIds(ids, available);
}

function indexRemoteActionItemFamilies(localFamilies, rows) {
    const families = new Map();
    const seen = new Set();
    for (const { locationId, locationName, holder, item } of rows) {
        if (!locationId || !locationName || !item?.id || seen.has(item.id)
            || !ItemContextProjection.isSummarizableFamilyItem(item)) continue;
        const id = item.itemFamilyId;
        if (localFamilies.has(id)) continue;
        seen.add(item.id);
        if (!families.has(id)) families.set(id, new Map());
        const byLocation = families.get(id);
        if (!byLocation.has(locationId)) byLocation.set(locationId, { name: locationName, holders: new Map() });
        const { holders } = byLocation.get(locationId);
        if (!holders.has(holder)) holders.set(holder, []);
        holders.get(holder).push(item);
    }
    return families;
}

function renderOptions(context) {
    return { useShortDescriptions: true, rarityDefinitions: context.rarityDefinitions || [],
        currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural };
}

function appendLocationToHeading(outline, locationName) {
    const location = escapeXmlText(locationName.replace(/\s+/g, ' ').trim());
    return outline.replace(/^[^\n]+/, heading => `${heading} (Location: ${location})`);
}

function renderRemoteActionItemLines(context, remoteFamilies) {
    const options = { ...renderOptions(context), itemFamilySummaryOnly: true };
    return [...remoteFamilies.values()].flatMap(byLocation => [...byLocation.values()].map(({ name, holders }) =>
        appendLocationToHeading(ItemContextProjection.render([...holders.values()].flat(), options), name))).join('\n');
}

function buildActionItemSelectionTask(action, remoteLines = '') {
    const remote = remoteLines ? `\n<remoteItemFamilies>\n${remoteLines}\n</remoteItemFamilies>` : '';
    return `<itemFamilyLookup>
Read the intended action and select up to ${MAX_FAMILIES} different item family IDs from the shared item summaries or listed remote matches. Include items clearly referred to indirectly by description, use, or context. Prioritize families actually involved in the action. Remote matches are in their listed locations, away from the current scene. Leave the list empty if no listed family is relevant. Use the exact shown family IDs and return only XML in this format: <itemFamilySelection><familyId>exact-listed-id</familyId></itemFamilySelection>. For an empty list return <itemFamilySelection/>.
<intendedAction>${escapeXmlText(action)}</intendedAction>${remote}
</itemFamilyLookup>`;
}

function renderActionItemDetails(context, families, selectedIds, remoteFamilies = new Map()) {
    validateItemFamilyIds(selectedIds, { has: id => families.has(id) || remoteFamilies.has(id) });
    if (!selectedIds.length) return '';
    const options = renderOptions(context);
    const renderHolder = (holder, items, locationName = null) => {
        const outline = ItemContextProjection.render(items, options);
        const details = locationName ? appendLocationToHeading(outline, locationName) : outline;
        return `<holder><name>${escapeXmlText(holder)}</name>${details}</holder>`;
    };
    const blocks = selectedIds.map(id => {
        const local = families.get(id);
        const holders = local ? Array.from(local, ([holder, items]) => renderHolder(holder, items))
            : [...remoteFamilies.get(id).values()].flatMap(({ name, holders }) =>
                Array.from(holders, ([holder, items]) => renderHolder(holder, items, name)));
        return `<family><id>${escapeXmlText(id)}</id>\n${holders.join('\n')}\n</family>`;
    });
    return `<expandedItemDetails>\nExpanded records for item families relevant to the intended action. Refer to the exact Thing IDs below when a particular stack matters.\n${blocks.join('\n')}\n</expandedItemDetails>`;
}

module.exports = { indexActionItemFamilies, validateItemFamilyIds, parseActionItemSelection,
    indexRemoteActionItemFamilies, renderRemoteActionItemLines, buildActionItemSelectionTask, renderActionItemDetails,
    getExitTravelDestinationName, isAutomaticExitTravelAction };
