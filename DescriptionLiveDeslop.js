const SCHEMALESS_ENTITY_ROOTS = new Set([
    'ability', 'abilities', 'abilityAttachments',
    'character', 'characters', 'npc', 'npcs', 'npcInfo', 'hostile', 'hostiles', 'npcsPlan',
    'discipline', 'disciplines', 'technique', 'techniques', 'startingTechniquePlan',
    'item', 'items', 'itemFamily', 'things', 'thingsPlan',
    'location', 'locations', 'locationNames', 'region', 'regions', 'regionNames', 'remoteExit', 'entrance',
    'faction', 'factions', 'favor', 'factionFavors',
    'quest', 'quests', 'setting', 'skills', 'statusEffects', 'statusEffectRepairs',
    'housekeeping'
].map(name => name.toLowerCase()));

// These generators use a generic wrapper, or let the strict parser select the
// response root. An explicit checkpoint root always narrows their eligibility.
const SCHEMALESS_DESCRIPTION_ROOTS_BY_PROMPT = new Map([
    ['craft_plausibility', ['response']],
    ['event_checks', ['events', 'final']],
    ['faction_housekeeping', ['factionHousekeeping', 'factionHousekeepingProposal']],
    ['hostile_presence', ['response']],
    ['location_npc_generation', ['response']],
    ['region_npc_generation', ['response']],
    ['player_action', ['resolutionPlan']],
    ['status_effect_repair', ['effect']],
    ['main_quest_premise', ['mainQuestConcept']],
    ['main_quest_generate', ['mainQuest', 'mainQuestConcept', 'mainQuestDesign', 'mainQuestPlan', 'mainQuestClosure']],
    ['main_quest_stage', ['mainQuestStage']],
    ['main_quest_substage_plan', ['mainQuestSubstagePlan']],
    ['main_quest_substage', ['mainQuestStage', 'mainQuestSubstage']],
    ['main_quest_check', ['mainQuestCheck', 'mainQuestReplan', 'mainQuestSubstageReplan', 'mainQuestEnding', 'mainQuestPressure']]
].map(([label, roots]) => [label, new Set(roots.map(name => name.toLowerCase()))]));

const SCHEMALESS_DESCRIPTION_TAGS = Object.freeze([
    'description', 'shortDescription', 'longDescription', 'physicalDescription',
    'defaultPlayerDescription', 'interiorDescription', 'vegetationDescription', 'timeDescription',
    'regionDescription', 'locationDescription', 'itemDescription', 'statusDescription',
    'weatherDescription', 'seasonDescription'
]);

const NON_DESCRIPTION_TEXT_FIELDS = new Set([
    'sourcedescription', 'sourcelocationdescription', 'destinationlocationdescription',
    'effectdescription', 'othereffectdescription', 'changedescription'
]);

function isDescriptionField(name) {
    const normalized = name.toLowerCase().replace(/[-_]/g, '');
    return normalized.endsWith('description') && !NON_DESCRIPTION_TEXT_FIELDS.has(normalized);
}

function resolveDescriptionLiveDeslopTags({ schema = null, expectedRootTags = [], metadataLabel = '' } = {}) {
    if (schema) {
        const descriptions = new Map();
        const visit = node => {
            if (!node.children.length && isDescriptionField(node.name)) {
                descriptions.set(node.name.toLowerCase(), node.name);
            }
            for (const child of node.children) visit(child);
        };
        visit(schema);
        return Array.from(descriptions.values());
    }

    const fallbackRoots = SCHEMALESS_DESCRIPTION_ROOTS_BY_PROMPT.get(metadataLabel);
    const hasEntityRoot = expectedRootTags.some(tag => {
        const normalized = tag.toLowerCase();
        return fallbackRoots?.has(normalized)
            || (metadataLabel !== 'quest_check' && SCHEMALESS_ENTITY_ROOTS.has(normalized));
    });
    const usesUnspecifiedEntityRoot = expectedRootTags.length === 0
        && fallbackRoots && metadataLabel.startsWith('main_quest_');
    return hasEntityRoot || usesUnspecifiedEntityRoot
        ? SCHEMALESS_DESCRIPTION_TAGS.slice()
        : [];
}

module.exports = { resolveDescriptionLiveDeslopTags };
