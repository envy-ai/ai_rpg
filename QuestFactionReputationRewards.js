const QUEST_FACTION_REPUTATION_TIERS = Object.freeze(['trivial', 'small', 'medium', 'large', 'huge']);

function resolveQuestFactionReputationRewards(config) {
    const path = 'faction_quest_reputation_rewards';
    const configured = config?.[path];
    if (!configured || typeof configured !== 'object' || Array.isArray(configured)) {
        throw new Error(`${path} must be an object containing ${QUEST_FACTION_REPUTATION_TIERS.join(', ')} with non-negative safe integer amounts.`);
    }
    for (const key of Object.keys(configured)) {
        if (!QUEST_FACTION_REPUTATION_TIERS.includes(key)) {
            throw new Error(`${path}.${key} is not a supported tier; use only ${QUEST_FACTION_REPUTATION_TIERS.join(', ')}.`);
        }
    }
    const rewards = {};
    for (const tier of QUEST_FACTION_REPUTATION_TIERS) {
        const amount = configured[tier];
        if (!Object.hasOwn(configured, tier) || !Number.isSafeInteger(amount) || amount < 0) {
            throw new Error(`${path}.${tier} must be a non-negative safe integer; configure a whole numeric amount, including 0 to disable that tier's reward.`);
        }
        rewards[tier] = amount;
    }
    return Object.freeze(rewards);
}

function elementChildren(node) {
    return Array.from(node?.childNodes || []).filter(child => child.nodeType === 1);
}

function assertOnlyFields(node, allowed, path) {
    if (node.attributes?.length) {
        throw new Error(`${path} does not accept attributes; use ${allowed.map(name => `<${name}>`).join(', ')} child elements.`);
    }
    for (const child of Array.from(node.childNodes || [])) {
        if (child.nodeType === 1 && !allowed.includes(child.tagName)) {
            throw new Error(`${path}.${child.tagName} is unsupported; use ${allowed.map(name => `<${name}>`).join(', ')}. Choose a tier instead of numeric points, reputation, or standing.`);
        }
        if ((child.nodeType === 3 || child.nodeType === 4) && child.textContent?.trim()) {
            throw new Error(`${path} contains text outside its fields; put values inside ${allowed.map(name => `<${name}>`).join(', ')}.`);
        }
    }
}

function readScalar(node, name, path, { optional = false } = {}) {
    const matches = elementChildren(node).filter(child => child.tagName === name);
    const fieldPath = `${path}.${name}`;
    if (matches.length > 1) {
        throw new Error(`${fieldPath} is repeated; include at most one <${name}> element.`);
    }
    const field = matches[0];
    if (field && (field.attributes?.length || elementChildren(field).length)) {
        throw new Error(`${fieldPath} must contain only a scalar text value; remove attributes and nested elements.`);
    }
    const value = field?.textContent?.trim() || '';
    if (!value && !optional) throw new Error(`${fieldPath} is required.`);
    return value;
}

function parseQuestFactionReputationRewards(rewardsNode, tierRewards) {
    const containers = elementChildren(rewardsNode).filter(node => (
        node.tagName === 'factionReputation' || node.tagName === 'faction_reputation'
    ));
    const path = 'quest.rewards.factionReputation';
    if (containers.length > 1) {
        throw new Error(`${path} is repeated; include at most one <factionReputation> container.`);
    }
    const container = containers[0];
    if (!container) return {};
    assertOnlyFields(container, ['faction'], path);
    const rewards = {};
    for (const [index, node] of elementChildren(container).entries()) {
        const entryPath = `${path}.faction[${index + 1}]`;
        assertOnlyFields(node, ['name', 'tier', 'direction'], entryPath);
        const name = readScalar(node, 'name', entryPath);
        const tier = readScalar(node, 'tier', entryPath);
        if (!QUEST_FACTION_REPUTATION_TIERS.includes(tier)) {
            throw new Error(`${entryPath}.tier must be one of ${QUEST_FACTION_REPUTATION_TIERS.join(', ')}; replace "${tier}" with the appropriate tier name.`);
        }
        const direction = readScalar(node, 'direction', entryPath, { optional: true }) || 'increase';
        if (!['increase', 'decrease'].includes(direction)) {
            throw new Error(`${entryPath}.direction must be increase or decrease; omit it for an increase, or use decrease only for a grounded reputation penalty.`);
        }
        if (Object.hasOwn(rewards, name)) {
            throw new Error(`${entryPath}.name repeats faction "${name}"; include each faction once and choose one tier for its entire reputation change.`);
        }
        if (!tierRewards || !Object.hasOwn(tierRewards, tier) || !Number.isSafeInteger(tierRewards[tier]) || tierRewards[tier] < 0) {
            throw new Error(`faction_quest_reputation_rewards.${tier} must be a configured non-negative safe integer before generating faction rewards.`);
        }
        Object.defineProperty(rewards, name, {
            value: direction === 'decrease' ? -tierRewards[tier] : tierRewards[tier],
            enumerable: true,
            configurable: true,
            writable: true,
        });
    }
    return rewards;
}

module.exports = {
    QUEST_FACTION_REPUTATION_TIERS,
    resolveQuestFactionReputationRewards,
    parseQuestFactionReputationRewards,
};
