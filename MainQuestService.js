'use strict';

const MainQuest = require('./MainQuest.js');
const QuestRewardStateGuard = require('./QuestRewardStateGuard.js');
const { BEATS: HERO_JOURNEY_BEATS } = require('./MainQuestHeroJourney.js');
const { isTinyBrainPromptEnabled } = require('./TinyBrainPromptFamilies.js');

const MODES = Object.freeze(['new', 'sequel', 'auto']);
const PROMINENCE_THRESHOLDS = Object.freeze({ normal: 6, high: 15 });
const MAX_GOAL_LENGTH = 500;

const text = value => (typeof value === 'string' ? value.trim() : '');

const generationStageCount = (stageCount, followHeroJourney = false) =>
    followHeroJourney ? HERO_JOURNEY_BEATS.length : stageCount;

const fixedRange = value => ({ min: value, max: value });
const midpoint = ({ min, max }) => min + (max - min) / 2;

function generationStageRange({ stageCount, stageRange, followHeroJourney }) {
    return followHeroJourney ? fixedRange(HERO_JOURNEY_BEATS.length) : stageRange || fixedRange(stageCount);
}

function describeRange({ min, max }) {
    return min === max ? `exactly ${min}` : `between ${min} and ${max}`;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function resolveConfig(config = {}) {
    const section = config?.main_quest;
    const defaults = { enabled: true, stageCount: 8, fullCheckInterval: 12, pressureClockEnabled: true };
    if (section === undefined || section === null) return defaults;
    if (typeof section !== 'object' || Array.isArray(section)) {
        throw new Error('main_quest must be a mapping with enabled, stage_count, full_check_interval and pressure_clock_enabled.');
    }
    const bool = (key, fallback) => {
        const value = section[key] === undefined ? fallback : section[key];
        if (typeof value !== 'boolean') throw new Error(`main_quest.${key} must be true or false.`);
        return value;
    };
    const positiveInt = (key, fallback) => {
        const value = section[key] === undefined ? fallback : section[key];
        if (!Number.isSafeInteger(value) || value < 1) throw new Error(`main_quest.${key} must be a whole number of 1 or more.`);
        return value;
    };
    return {
        enabled: bool('enabled', defaults.enabled),
        stageCount: positiveInt('stage_count', defaults.stageCount),
        fullCheckInterval: positiveInt('full_check_interval', defaults.fullCheckInterval),
        pressureClockEnabled: bool('pressure_clock_enabled', defaults.pressureClockEnabled)
    };
}

// ---------------------------------------------------------------------------
// XML helpers
// ---------------------------------------------------------------------------

function parseRoot(raw, rootTag) {
    const Utils = require('./Utils.js');
    if (typeof raw !== 'string' || !raw.trim()) throw new Error(`Response was empty; return a <${rootTag}> element.`);
    const block = Utils.extractFinalXmlRootBlock(raw, [rootTag]);
    if (!block) throw new Error(`Response is missing the <${rootTag}> element.`);
    const doc = Utils.parseXmlDocumentStrict(block, 'text/xml');
    const root = doc.documentElement;
    if (!root || root.tagName !== rootTag) throw new Error(`Response root must be <${rootTag}>.`);
    return root;
}

const children = (node, tag) => Array.from(node?.childNodes || [])
    .filter(child => child.nodeType === 1 && (!tag || child.tagName === tag));

function child(node, tag) {
    const matches = children(node, tag);
    if (matches.length > 1) throw new Error(`<${node.tagName}> has more than one <${tag}>.`);
    return matches[0] || null;
}

function childText(node, tag) {
    const found = child(node, tag);
    return found ? found.textContent.trim() : '';
}

function requiredChildText(node, tag, label) {
    const value = childText(node, tag);
    if (!value) throw new Error(`${label} needs a non-empty <${tag}>.`);
    return value;
}

function listTexts(node, containerTag, itemTag) {
    const container = child(node, containerTag);
    return container ? children(container, itemTag).map(entry => entry.textContent.trim()).filter(Boolean) : [];
}

function parseStageOutlines(container, label) {
    return children(container, 'stage').map((stageNode, index) => ({
        title: requiredChildText(stageNode, 'title', `${label} ${index + 1}`),
        outline: requiredChildText(stageNode, 'outline', `${label} ${index + 1}`),
        exitCondition: requiredChildText(stageNode, 'exitCondition', `${label} ${index + 1}`)
    }));
}

function parseSubstageOutlines(container, { stage, range, path }) {
    if (!container) throw new Error(`${path} is required. Return the ordered substage outlines inside <substages>.`);
    const nodes = children(container);
    const unexpected = nodes.find(node => node.tagName !== 'substage');
    if (unexpected) throw new Error(`${path} contains <${unexpected.tagName}>. Use one <substage> per outline.`);
    if (nodes.length < range.min || nodes.length > range.max) {
        throw new Error(`${path} must contain ${describeRange(range)} <substage> entries; got ${nodes.length}. Supply the required number of ordered outlines.`);
    }
    return nodes.map((node, index) => {
        const label = `${path}/substage[${index + 1}]`;
        const unexpectedField = children(node).find(field => !['title', 'outline', 'exitCondition'].includes(field.tagName));
        if (unexpectedField) throw new Error(`${label} contains <${unexpectedField.tagName}>. Supply only <title>, <outline> and the applicable <exitCondition>.`);
        const isFinal = index === nodes.length - 1;
        const exitCondition = childText(node, 'exitCondition');
        if (isFinal && exitCondition && exitCondition !== stage.exitCondition) {
            throw new Error(`${label}/exitCondition must match the parent stage's exit condition. Omit the final <exitCondition> to inherit it, or copy the parent wording exactly.`);
        }
        return {
            title: requiredChildText(node, 'title', label),
            outline: requiredChildText(node, 'outline', label),
            exitCondition: isFinal ? stage.exitCondition : requiredChildText(node, 'exitCondition', label)
        };
    });
}

function parseEndings(container) {
    return children(container, 'ending').map((node, index) => ({
        id: `ending_${index + 1}`,
        description: requiredChildText(node, 'description', `Ending ${index + 1}`)
    }));
}

/** Resolves an optional <type>/<name> binding to an existing NPC or faction. */
function resolveBinding(node, label, resolvers) {
    const type = childText(node, 'type').toLowerCase();
    const name = childText(node, 'name');
    if (!type && !name) return null;
    if (!['npc', 'faction'].includes(type)) {
        throw new Error(`${label} <type> must be npc or faction, not "${type}".`);
    }
    if (!name) throw new Error(`${label} needs a <name> of an existing ${type}.`);
    const resolved = type === 'npc' ? resolvers.findNpcByName(name) : resolvers.findFactionByName(name);
    if (!resolved) {
        throw new Error(`${label} names ${type} "${name}", which does not exist. Use an exact existing ${type} name, or leave the binding empty until one exists.`);
    }
    if (type === 'npc' && resolved.isDead === true) {
        throw new Error(`${label} names NPC "${name}", who is dead. Choose a living NPC or leave the binding empty.`);
    }
    return { type, id: resolved.id, name: resolved.name || name };
}

function parsePressure(node, { pressureEnabled, resolvers }) {
    if (!node) return null;
    const playerFacingText = childText(node, 'playerFacingText');
    const deadlineNode = child(node, 'deadline');
    let deadline = null;
    if (deadlineNode && pressureEnabled) {
        const inText = childText(deadlineNode, 'in');
        const event = childText(deadlineNode, 'event');
        const region = childText(deadlineNode, 'region');
        const location = childText(deadlineNode, 'location');
        if (inText || event || region || location) {
            if (!inText || !event || !region || !location) {
                throw new Error('<pressure><deadline> requires <in> (a positive duration such as "3 days"), <event>, <region>, and <location>. Supply all four fields or omit the deadline to keep the current schedule.');
            }
            const Utils = require('./Utils.js');
            try {
                const minutes = Utils.parseDurationToMinutes(inText, { fieldName: 'pressure deadline in' });
                if (!Number.isInteger(minutes) || minutes <= 0) throw new Error('The deadline must be in the future.');
            } catch (error) {
                throw new Error(`<pressure><deadline><in> "${inText}" is not a valid duration. Use a positive duration such as "36 hours" or "4 days".`, { cause: error });
            }
            try {
                resolvers.resolveDeadlineTarget(region, location);
            } catch (error) {
                throw new Error(`<pressure><deadline> <region> "${region}" and <location> "${location}": ${error.message} Use the exact name or ID of an existing location and its region, or omit the deadline to keep the current schedule.`, { cause: error });
            }
            deadline = { in: inText, event, region, location };
        }
    }
    return { playerFacingText, deadline };
}

function parseStageDetailNode(node, label) {
    if (!node) return null;
    return {
        objective: requiredChildText(node, 'objective', label),
        hiddenDirection: requiredChildText(node, 'hiddenDirection', label),
        hooks: listTexts(node, 'hooks', 'hook')
    };
}

// ---------------------------------------------------------------------------
// Prompt parsers
// ---------------------------------------------------------------------------

function parseConcept(root, { mode, resolvers, usesSubstages }) {
    let chosenMode = childText(root, 'modeChosen').toLowerCase();
    if (mode === 'auto') {
        if (!['new', 'sequel'].includes(chosenMode)) {
            throw new Error('<modeChosen> must be "new" or "sequel" when the mode is auto; say which one you chose.');
        }
    } else {
        chosenMode = mode;
    }
    const antagonistNode = child(root, 'antagonist');
    if (!antagonistNode) throw new Error(`<${root.tagName}> needs <antagonist>.`);
    const factionName = childText(antagonistNode, 'factionName');
    const npcName = childText(antagonistNode, 'npcName');
    const faction = factionName ? resolvers.findFactionByName(factionName) : null;
    if (factionName && !faction) throw new Error(`<antagonist><factionName> "${factionName}" is not an existing faction. Use an exact name or leave it empty.`);
    const npc = npcName ? resolvers.findNpcByName(npcName) : null;
    if (npcName && !npc) throw new Error(`<antagonist><npcName> "${npcName}" is not an existing NPC. Use an exact name or leave it empty.`);
    if (usesSubstages && npc?.isDead) throw new Error(`<antagonist><npcName> "${npcName}" is dead. Use the exact name of an existing living NPC or leave it empty.`);

    return {
        mode: chosenMode,
        title: requiredChildText(root, 'title', `<${root.tagName}>`),
        premise: requiredChildText(root, 'premise', `<${root.tagName}>`),
        hiddenTruth: requiredChildText(root, 'hiddenTruth', `<${root.tagName}>`),
        antagonist: {
            description: requiredChildText(antagonistNode, 'description', '<antagonist>'),
            factionId: faction?.id || null,
            npcId: npc?.id || null
        }
    };
}

function parseRoles(root, resolvers) {
    const rolesNode = child(root, 'roles');
    const roles = rolesNode ? children(rolesNode, 'role').map((roleNode, index) => {
        const key = requiredChildText(roleNode, 'key', `Role ${index + 1}`);
        const bindingNode = child(roleNode, 'boundTo');
        return {
            key,
            description: requiredChildText(roleNode, 'description', `Role "${key}"`),
            boundTo: bindingNode ? resolveBinding(bindingNode, `Role "${key}" <boundTo>`, resolvers) : null
        };
    }) : [];
    const roleKeys = new Set();
    for (const role of roles) {
        if (roleKeys.has(role.key.toLowerCase())) throw new Error(`Role key "${role.key}" is listed more than once.`);
        roleKeys.add(role.key.toLowerCase());
    }

    return roles;
}

function parseGenerationStages(root, ctx) {
    const stagesNode = child(root, 'stages');
    if (!stagesNode) throw new Error(`<${root.tagName}> needs <stages>.`);
    const stages = parseStageOutlines(stagesNode, 'Stage');
    const range = generationStageRange(ctx);
    if (stages.length < range.min || stages.length > range.max) {
        throw new Error(`<stages> must contain ${describeRange(range)} <stage> entries${ctx.followHeroJourney ? ', one for each Hero’s Journey beat in order' : ''}; got ${stages.length}. Supply the missing stages or remove extras in the numbered order.`);
    }
    return stages;
}

function parseGenerationClosure(root, ctx) {
    const endings = parseEndings(child(root, 'endings'));
    if (endings.length < 2 || endings.length > 3) {
        throw new Error(`<endings> must contain 2 or 3 <ending> entries; got ${endings.length}.`);
    }
    return { endings, pressure: parsePressure(child(root, 'pressure'), ctx) };
}

function parsePremiseResponse(raw, ctx) {
    const root = parseRoot(raw, 'mainQuestConcept');
    return { ...parseConcept(root, ctx), roles: parseRoles(root, ctx.resolvers) };
}

function parseGenerateResponse(raw, ctx) {
    const root = parseRoot(raw, ctx.premiseDraft ? 'mainQuestDesign' : 'mainQuest');
    const stages = parseGenerationStages(root, ctx);
    const closure = parseGenerationClosure(root, ctx);
    const premise = ctx.premiseDraft || { ...parseConcept(root, ctx), roles: parseRoles(root, ctx.resolvers) };
    return { ...premise, stages, ...closure };
}

function parseSubstagePlanResponse(raw, { stage, substageRange }) {
    const root = parseRoot(raw, 'mainQuestSubstagePlan');
    return parseSubstageOutlines(child(root, 'substages'), {
        stage, range: substageRange, path: '<mainQuestSubstagePlan><substages>'
    });
}

function parseStageResponse(raw, { hasNextStage, mainQuest, resolvers, pressureEnabled, substage = false }) {
    const root = parseRoot(raw, 'mainQuestStage');
    const current = parseStageDetailNode(child(root, 'currentStage'), '<currentStage>');
    if (!current) throw new Error('<mainQuestStage> needs <currentStage>.');
    const nextNode = child(root, 'nextStage');
    if (hasNextStage && !nextNode) throw new Error('<mainQuestStage> needs <nextStage> because another stage follows.');
    if (substage && nextNode) throw new Error('<mainQuestStage><nextStage> is not applicable to substage activation. Return details only in <currentStage> for the current substage.');
    const next = hasNextStage ? parseStageDetailNode(nextNode, '<nextStage>') : null;
    const questNode = child(root, 'quest');
    if (!questNode) throw new Error('<mainQuestStage> needs <quest> with a <summary>.');
    let giver = childText(questNode, 'giver');
    if (substage && giver) {
        const npc = resolvers.findNpcByName(giver);
        if (!npc || npc.isDead) {
            throw new Error(`<mainQuestStage><quest><giver> "${giver}" is not a living NPC. Use the exact name of an existing living NPC, or omit <giver>.`);
        }
        giver = npc.name || giver;
    }
    const roleKeys = new Map(mainQuest.roles.map(role => [role.key.toLowerCase(), role.key]));
    const bindingsNode = child(root, 'roleBindings');
    const bindings = bindingsNode ? children(bindingsNode, 'binding').map((node, index) => {
        const roleName = requiredChildText(node, 'role', `Binding ${index + 1}`);
        const key = roleKeys.get(roleName.toLowerCase());
        if (!key) throw new Error(`Binding role "${roleName}" is not a role of this main quest. Roles: ${[...roleKeys.values()].join(', ') || 'none'}.`);
        const boundTo = resolveBinding(node, `Binding for role "${key}"`, resolvers);
        return boundTo ? { key, boundTo } : null;
    }).filter(Boolean) : [];
    return {
        current,
        next,
        prose: requiredChildText(root, 'prose', '<mainQuestStage>'),
        quest: { summary: requiredChildText(questNode, 'summary', '<quest>'), giver },
        bindings,
        pressure: parsePressure(child(root, 'pressure'), { pressureEnabled, resolvers })
    };
}

const CHECK_PROGRESS = Object.freeze(['none', 'stage-complete', 'ending-reached']);
const SUBSTAGE_CHECK_PROGRESS = Object.freeze(['none', 'substage-complete', 'stage-complete', 'ending-reached']);

function parseCheckProgress(root, mainQuest) {
    const progress = childText(root, 'progress').toLowerCase();
    const validProgress = mainQuest.usesSubstages ? SUBSTAGE_CHECK_PROGRESS : CHECK_PROGRESS;
    if (!validProgress.includes(progress)) {
        throw new Error(`<progress> must be one of: ${validProgress.join(', ')}.`);
    }
    const isLastStage = mainQuest.currentStageIndex === mainQuest.stages.length - 1;
    if (progress === 'stage-complete' && isLastStage) {
        throw new Error('The current stage is the last one; when it is complete, use ending-reached and describe the ending.');
    }
    const stageOutcome = childText(root, 'stageOutcome');
    if ((progress === 'stage-complete' || progress === 'ending-reached') && !stageOutcome) {
        throw new Error('<stageOutcome> is required when progress is stage-complete or ending-reached. Summarise what actually happened.');
    }
    if (mainQuest.usesSubstages && progress === 'none' && stageOutcome) {
        throw new Error('<stageOutcome> applies to stage-complete or ending-reached. Omit it when progress is none.');
    }
    const substageOutcome = childText(root, 'substageOutcome');
    if (progress === 'substage-complete') {
        const stage = mainQuest.currentStage;
        if (!mainQuest.currentSubstage) {
            throw new Error('<progress> cannot be substage-complete without a current substage. Use none, or report stage-complete or ending-reached when the story shows that broader outcome.');
        }
        if (stage.currentSubstageIndex === stage.substages.length - 1) {
            throw new Error('<progress> cannot be substage-complete for the final substage, whose exit is the parent stage exit. Use stage-complete, or ending-reached if the storyline ended.');
        }
        if (stageOutcome) throw new Error('<stageOutcome> applies to stage-complete or ending-reached. For substage-complete, put the actual outcome in <substageOutcome> and omit <stageOutcome>.');
        if (!substageOutcome) throw new Error('<substageOutcome> is required for substage-complete. Summarise what actually happened.');
    }
    if (substageOutcome && (!mainQuest.currentSubstage || progress === 'none')) {
        throw new Error('<substageOutcome> requires an actual completion of the current substage. Omit it if there is no current substage or if it did not complete.');
    }
    return { progress, stageOutcome, ...(mainQuest.usesSubstages ? { substageOutcome } : {}) };
}

function parseRecasts(root, { mainQuest, resolvers }) {
    const roleKeys = new Map(mainQuest.roles.map(role => [role.key.toLowerCase(), role.key]));
    const recastNode = child(root, 'recast');
    return recastNode ? children(recastNode, 'binding').map((node, index) => {
        const roleName = requiredChildText(node, 'role', `Recast ${index + 1}`);
        const key = roleKeys.get(roleName.toLowerCase());
        if (!key) throw new Error(`Recast role "${roleName}" is not a role of this main quest. Roles: ${[...roleKeys.values()].join(', ') || 'none'}.`);
        const boundTo = resolveBinding(node, `Recast for role "${key}"`, resolvers);
        if (!boundTo) throw new Error(`Recast for role "${key}" needs a <type> and <name>.`);
        return { key, boundTo, reason: childText(node, 'reason') };
    }) : [];
}

function parseStageReplan(replanNode, mainQuest) {
    let replan = null;
    if (replanNode) {
        const remainingAfterChange = mainQuest.stages.length - mainQuest.currentStageIndex - 1;
        const stagesNode = child(replanNode, 'stages');
        const stages = stagesNode ? parseStageOutlines(stagesNode, 'Replanned stage') : null;
        if (stages && stages.length !== remainingAfterChange) {
            throw new Error(`<replan><stages> must contain exactly ${remainingAfterChange} stages (the stages after the current one${mainQuest.followHeroJourney ? ', one for each remaining Hero’s Journey beat in order' : ''}); got ${stages.length}. Supply the missing future stages or remove extras without changing past or current stages.`);
        }
        const endingsNode = child(replanNode, 'endings');
        const endings = endingsNode ? parseEndings(endingsNode) : null;
        if (endings && (endings.length < 2 || endings.length > 3)) {
            throw new Error(`<replan><endings> must contain 2 or 3 endings; got ${endings.length}.`);
        }
        if (stages || endings) replan = { stages, endings };
    }
    return replan;
}

function parseSubstageReplan(replanNode, mainQuest, progress) {
    if (!replanNode) return null;
    const stage = mainQuest.currentStage;
    const remaining = mainQuest.currentSubstage ? stage.substages.length - stage.currentSubstageIndex - 1 : 0;
    if (!remaining || (progress !== 'none' && progress !== 'substage-complete')) {
        throw new Error('<substageReplan> can rewrite pending substages only when there are siblings after the current substage and its parent is staying open. Omit this section for parent-stage and storyline completions.');
    }
    return parseSubstageOutlines(child(replanNode, 'substages'), {
        stage, range: fixedRange(remaining), path: '<substageReplan><substages>'
    });
}

function parseEnding(endingNode, mainQuest) {
    if (!endingNode) throw new Error('<ending> is required when progress is ending-reached.');
    const endingId = childText(endingNode, 'endingId');
    if (endingId && !mainQuest.endings.some(entry => entry.id === endingId)) {
        throw new Error(`<endingId> "${endingId}" is not a planned ending. Use one of ${mainQuest.endings.map(entry => entry.id).join(', ')}, or leave it empty for a new ending.`);
    }
    const outcomeNode = child(endingNode, 'outcome');
    const outcome = text(outcomeNode?.textContent).toLowerCase();
    if (children(outcomeNode).length || !['success', 'failure'].includes(outcome)) {
        throw new Error(`<${endingNode.tagName}>/<outcome> must contain success or failure. Use success if the player achieved the main-quest goal or decisively resolved the central conflict in their favor. Use failure if the storyline conclusively ended without that result.`);
    }
    return { endingId: endingId || null, description: requiredChildText(endingNode, 'description', `<${endingNode.tagName}>`), outcome };
}

function parseCheckResponse(raw, ctx) {
    const root = parseRoot(raw, 'mainQuestCheck');
    const { mainQuest } = ctx;
    const decision = parseCheckProgress(root, mainQuest);
    const endingReached = decision.progress === 'ending-reached';
    const replan = parseStageReplan(child(root, 'replan'), mainQuest);
    if (replan && endingReached) {
        throw new Error('<replan> applies while the quest is ongoing. Omit it when progress is ending-reached.');
    }
    const substageReplan = parseSubstageReplan(child(root, 'substageReplan'), mainQuest, decision.progress);
    const endingNode = child(root, 'ending');
    if (!endingReached && childText(endingNode, 'outcome')) {
        throw new Error('<ending>/<outcome> applies only when progress is ending-reached. Omit it or leave it empty while the storyline continues.');
    }
    const ending = endingReached ? parseEnding(endingNode, mainQuest) : null;
    const pressure = parsePressure(child(root, 'pressure'), ctx);
    if (endingReached && (pressure?.playerFacingText || pressure?.deadline)) {
        throw new Error('<pressure> updates apply while the storyline continues. Omit this section or leave it empty when progress is ending-reached.');
    }
    return {
        ...decision,
        newLockedFacts: listTexts(root, 'newLockedFacts', 'fact'),
        recasts: parseRecasts(root, ctx),
        replan,
        ...(mainQuest.usesSubstages ? { substageReplan } : {}),
        ending,
        pressure
    };
}

const PROGRESS_SIGNAL_KINDS = Object.freeze(['stage-complete', 'ending']);

/** Parser for the event checker's <mainQuestProgress> element (raw is the registry's JSON payload). */
function parseProgressSignal(raw) {
    let payload;
    try {
        payload = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (error) {
        throw new Error('<mainQuestProgress> must contain <value> and <evidence> child elements.', { cause: error });
    }
    const value = text(payload?.value).toLowerCase();
    if (!PROGRESS_SIGNAL_KINDS.includes(value)) {
        throw new Error(`<mainQuestProgress><value> must be one of: ${PROGRESS_SIGNAL_KINDS.join(', ')}. Omit the element when the main quest did not progress.`);
    }
    const evidence = text(payload?.evidence);
    if (!evidence) throw new Error('<mainQuestProgress> needs <evidence>: one sentence quoting or summarising what happened in the text.');
    return { kind: value, evidence };
}

const PROGRESS_SIGNAL_SCHEMA = Object.freeze({
    name: 'mainQuestProgress',
    description: 'Only when the text shows an exitCondition in <mainQuest> becoming true by any route, or the main quest storyline concluding. Use <substageExitCondition> for the current substage and <stageExitCondition> for its parent or a stage with no substages. Omit this event for partial progress, plans, or talk about the goal. Use stage-complete for either exit condition and ending for the storyline concluding.',
    xml: '<mainQuestProgress><value>stage-complete|ending</value><evidence>One sentence on what happened in the text.</evidence></mainQuestProgress>'
});

function parseWrapupResponse(raw) {
    const root = parseRoot(raw, 'mainQuestWrapUp');
    return { prose: requiredChildText(root, 'prose', '<mainQuestWrapUp>') };
}

// ---------------------------------------------------------------------------
// TinyBrain staged sections
// ---------------------------------------------------------------------------

const TINY_BRAIN_SECTIONS = Object.freeze({
    concept: { root: 'mainQuestConcept', target: null },
    plan: { root: 'mainQuestPlan', target: null },
    closure: { root: 'mainQuestClosure', target: null },
    progress: { root: 'mainQuestProgress', target: null },
    updates: { root: 'mainQuestUpdates', target: null },
    replan: { root: 'mainQuestReplan', target: 'replan' },
    substageReplan: { root: 'mainQuestSubstageReplan', target: 'substageReplan' },
    ending: { root: 'mainQuestEnding', target: 'ending' },
    pressure: { root: 'mainQuestPressure', target: 'pressure' }
});

function innerXml(node) {
    return children(node).map(entry => entry.toString()).join('\n');
}

/**
 * Validates one staged TinyBrain section with the same rules as the full
 * parsers and returns { xml, progress? } for the result builder.
 * ctx: { stageCount, stageRange, mode, mainQuest, resolvers, pressureEnabled }
 */
function parseTinyBrainSection(raw, sectionName, ctx) {
    const section = TINY_BRAIN_SECTIONS[sectionName];
    if (!section) throw new Error(`Unknown main quest TinyBrain section "${sectionName}".`);
    const root = parseRoot(raw, section.root);
    const wrap = tag => `<${tag}>${innerXml(root)}</${tag}>`;
    switch (sectionName) {
        case 'concept':
            parseConcept(root, ctx);
            return { xml: innerXml(root) };
        case 'plan':
            parseRoles(root, ctx.resolvers);
            parseGenerationStages(root, ctx);
            return { xml: innerXml(root) };
        case 'closure':
            parseGenerationClosure(root, ctx);
            return { xml: innerXml(root) };
        case 'progress': {
            const { progress } = parseCheckProgress(root, ctx.mainQuest);
            return { xml: innerXml(root), progress };
        }
        case 'updates':
            listTexts(root, 'newLockedFacts', 'fact');
            parseRecasts(root, ctx);
            return { xml: innerXml(root) };
        case 'replan':
            parseStageReplan(root, ctx.mainQuest);
            return { xml: wrap('replan') };
        case 'substageReplan':
            parseSubstageReplan(root, ctx.mainQuest, 'none');
            return { xml: wrap('substageReplan') };
        case 'ending':
            parseEnding(root, ctx.mainQuest);
            return { xml: wrap('ending') };
        case 'pressure':
            parsePressure(root, ctx);
            return { xml: wrap('pressure') };
        default:
            throw new Error(`Unhandled main quest TinyBrain section "${sectionName}".`);
    }
}

function buildTinyBrainGenerateResult({ assignments }) {
    const parts = ['concept', 'plan', 'closure'].map(key => {
        const value = assignments?.[key];
        if (!value?.xml) throw new Error(`Main quest TinyBrain generation is missing its ${key} section.`);
        return value.xml;
    });
    return `<mainQuest>\n${parts.join('\n')}\n</mainQuest>`;
}

function buildTinyBrainCheckResult({ assignments }) {
    const progress = assignments?.progress;
    const updates = assignments?.updates;
    if (!progress?.xml || !updates?.xml) throw new Error('Main quest TinyBrain check is missing its progress or updates section.');
    const parts = [progress.xml, updates.xml];
    for (const key of ['replan', 'substageReplan', 'ending', 'pressure']) {
        if (assignments?.[key]?.xml) parts.push(assignments[key].xml);
    }
    return `<mainQuestCheck>\n${parts.join('\n')}\n</mainQuestCheck>`;
}

// ---------------------------------------------------------------------------
// Prompt views
// ---------------------------------------------------------------------------

function prominenceFor(turnsSinceProgress) {
    if (turnsSinceProgress >= PROMINENCE_THRESHOLDS.high) return 'high';
    if (turnsSinceProgress >= PROMINENCE_THRESHOLDS.normal) return 'normal';
    return 'low';
}

/** Compact block for ordinary base-context prompts: no hidden truth, future stages or endings. */
function buildBaseContextBlock(mainQuest) {
    if (!mainQuest || mainQuest.status !== 'active' || mainQuest.pendingEnding) return null;
    const stage = mainQuest.currentStage;
    const substage = mainQuest.currentSubstage;
    const step = substage || stage;
    return {
        title: mainQuest.title,
        premise: mainQuest.premise,
        prominence: prominenceFor(mainQuest.turnsSinceProgress),
        currentStage: step?.detail?.objective || step?.title || '',
        exitCondition: stage?.exitCondition || '',
        ...(mainQuest.usesSubstages ? {
            usesSubstages: true,
            stageTitle: stage?.title || '',
            substageTitle: substage?.title || '',
            substageExitCondition: substage?.exitCondition || ''
        } : {}),
        hiddenDirection: step?.detail?.hiddenDirection || step?.outline || '',
        hooks: step?.detail?.hooks || [],
        lockedFacts: mainQuest.lockedFacts.slice(),
        pressure: mainQuest.pressure.playerFacingText || '',
        roles: mainQuest.roles.filter(role => role.boundTo).map(role => ({ key: role.key, name: role.boundTo.name || role.boundTo.id, type: role.boundTo.type })),
        factionRoles: [
            ...(mainQuest.antagonist.factionId ? [{ factionId: mainQuest.antagonist.factionId, role: `antagonist: ${mainQuest.antagonist.description}` }] : []),
            ...mainQuest.roles.filter(role => role.boundTo?.type === 'faction')
                .map(role => ({ factionId: role.boundTo.id, role: `${role.key}: ${role.description}` }))
        ]
    };
}

/** Full GM view for main-quest prompts. */
function buildFullPromptView(mainQuest, { getQuestById = () => null } = {}) {
    if (!mainQuest) return null;
    const stages = mainQuest.stages.map((stage, index) => {
        const isCurrent = index === mainQuest.currentStageIndex;
        const quest = stage.questId ? getQuestById(stage.questId) : null;
        return {
            ...stage,
            number: index + 1,
            heroJourneyBeat: mainQuest.followHeroJourney ? HERO_JOURNEY_BEATS[index] : null,
            isCurrent,
            questName: quest?.name || null,
            questCompleted: quest ? Boolean(quest.completed) : null,
            ...(mainQuest.usesSubstages ? {
                substages: stage.substages?.map((substage, substageIndex) => {
                    const linkedQuest = substage.questId ? getQuestById(substage.questId) : null;
                    return {
                        ...substage,
                        number: substageIndex + 1,
                        isCurrent: isCurrent && substageIndex === stage.currentSubstageIndex,
                        questName: linkedQuest?.name || null,
                        questCompleted: linkedQuest ? Boolean(linkedQuest.completed) : null
                    };
                }) || []
            } : {})
        };
    });
    const currentSubstage = mainQuest.usesSubstages
        ? stages[mainQuest.currentStageIndex].substages[mainQuest.currentStage.currentSubstageIndex] || null : null;
    return {
        ...mainQuest.toJSON(),
        stageCount: mainQuest.stages.length,
        heroJourneyBeats: mainQuest.followHeroJourney ? HERO_JOURNEY_BEATS : [],
        stages,
        ...(mainQuest.usesSubstages ? { usesSubstages: true, currentSubstage, currentSubstageNumber: currentSubstage?.number || null } : {})
    };
}

/** Ensures plot analysis always lists the active main quest as a pinned thread. */
function applyPlotAnalysisPin(state, mainQuest) {
    if (!state || typeof state !== 'object') return state;
    const threads = Array.isArray(state.plotThreads) ? state.plotThreads : [];
    if (!mainQuest || mainQuest.status !== 'active' || mainQuest.pendingEnding) {
        state.plotThreads = threads.map(thread => ({ description: thread.description, isCurrentFocus: thread.isCurrentFocus === true }));
        return state;
    }
    const stage = mainQuest.currentQuestStep || mainQuest.currentStage;
    const pinned = threads.find(thread => thread.isMainQuest === true || thread.source === 'main-quest');
    const others = threads.filter(thread => thread !== pinned);
    const description = pinned?.description
        || `Main quest — ${mainQuest.title}: ${stage?.detail?.objective || stage?.title || mainQuest.premise}`;
    state.plotThreads = [
        { description, isCurrentFocus: pinned?.isCurrentFocus === true, pinned: true, source: 'main-quest' },
        ...others.map(thread => ({ description: thread.description, isCurrentFocus: thread.isCurrentFocus === true }))
    ];
    return state;
}

function normalizeStartRequest(raw = {}) {
    const allowedFields = ['goal', 'mode', 'followHeroJourney', 'stageRange', 'substageRange'];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Start request must be an object.');
    for (const key of Object.keys(raw)) {
        if (!allowedFields.includes(key)) throw new Error(`Start request has unknown field "${key}". Valid fields: ${allowedFields.join(', ')}.`);
    }
    if (raw.goal !== undefined && raw.goal !== null && typeof raw.goal !== 'string') throw new Error('goal must be a string when provided.');
    const goal = text(raw.goal);
    if (goal.length > MAX_GOAL_LENGTH) throw new Error(`goal must be ${MAX_GOAL_LENGTH} characters or fewer.`);
    const mode = raw.mode === undefined || raw.mode === null || raw.mode === '' ? null : text(raw.mode);
    if (mode !== null && !MODES.includes(mode)) throw new Error(`mode must be one of: ${MODES.join(', ')}.`);
    if (raw.followHeroJourney !== undefined && typeof raw.followHeroJourney !== 'boolean') {
        throw new Error('followHeroJourney must be true or false when provided.');
    }
    const request = { goal, mode, followHeroJourney: raw.followHeroJourney === true };
    for (const key of ['stageRange', 'substageRange']) {
        if (raw[key] !== undefined) request[key] = MainQuest.normalizeRange(raw[key], key);
    }
    return request;
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

/**
 * Lifecycle orchestration. Every dependency is injected so tests can drive it
 * without a server:
 *  assertCurrent() validates the caller's admitted gameplay operation,
 *  getConfig(), getPlayer(), getWorldMinute(), getWorldTime(),
 *  runPrompt({ promptType, label, variables, parse }) -> parsed result,
 *  resolvers: { findNpcByName, findFactionByName, resolveDeadlineTarget },
 *  createStageQuest({ mainQuest, stage, substage?, summary, giver }) -> Quest,
 *  createEndingRewardQuest({ mainQuest, stage, ending, stageOutcome }) -> Quest,
 *  completeEndingRewardQuest({ mainQuest, quest, stageOutcome }),
 *  getQuestById(id), removePlayerQuest(questId),
 *  scheduleEvent({ event, region, location, in }) -> { id },
 *  ScheduledEvent, Tracker,
 *  storeWrapUp({ mainQuest, prose }), storeStageProse({ mainQuest, stage, substage?, quest, prose }),
 *  emitUpdate(reason)
 * The runtime never writes saves; all changes, including a declined offer,
 * are saved with the game's next ordinary save or autosave.
 */
function createMainQuestRuntime(deps) {
    if (typeof deps?.assertCurrent !== 'function') {
        throw new TypeError('Main quest runtime requires assertCurrent().');
    }
    let chain = Promise.resolve();
    let pendingCompletedTurnPublication = null;
    let completedTurnReceipt = null;
    const flushCompletedTurnPublication = () => {
        if (!pendingCompletedTurnPublication) return;
        pendingCompletedTurnPublication.publish();
        completedTurnReceipt = pendingCompletedTurnPublication;
        pendingCompletedTurnPublication = null;
    };
    const exclusive = (operation) => {
        const perform = () => {
            deps.assertCurrent();
            flushCompletedTurnPublication();
            return typeof deps.withContextUpdates === 'function'
                ? deps.withContextUpdates(operation) : operation();
        };
        const run = chain.then(perform, perform);
        chain = run.catch(() => {});
        return run;
    };

    const settings = () => resolveConfig(deps.getConfig());
    const requirePlayer = () => {
        const player = deps.getPlayer();
        if (!player) throw new Error('A loaded game with a current player is required for the main quest.');
        return player;
    };

    const requireOngoingStory = mainQuest => {
        if (mainQuest.pendingEnding) {
            throw new Error(`Main quest "${mainQuest.title}" already has an accepted ending. Use /mainquest action=resume to finish it.`);
        }
    };

    async function applyPressure(mainQuest, pressure) {
        deps.assertCurrent();
        if (!pressure) return;
        if (pressure.playerFacingText) mainQuest.pressure.playerFacingText = pressure.playerFacingText;
        if (!pressure.deadline || !settings().pressureClockEnabled) {
            mainQuest.touch();
            return;
        }
        const worldMinute = deps.getWorldMinute();
        const worldTime = deps.getWorldTime();
        for (const eventId of mainQuest.pressure.scheduledEventIds) {
            const existing = deps.ScheduledEvent.getById(eventId);
            if (existing && existing.status === 'pending') existing.markSkipped({ worldMinute, worldTime });
        }
        const scheduled = await deps.scheduleEvent({
            event: pressure.deadline.event,
            region: pressure.deadline.region,
            location: pressure.deadline.location,
            in: pressure.deadline.in
        });
        deps.assertCurrent();
        const scheduledEvent = deps.ScheduledEvent.getById(scheduled.id);
        if (scheduledEvent) scheduledEvent.sourceMainQuestId = mainQuest.id;
        mainQuest.pressure.scheduledEventIds = [...mainQuest.pressure.scheduledEventIds, scheduled.id];

        const description = `Hidden main-quest deadline for "${mainQuest.title}". When it runs out: ${pressure.deadline.event}`;
        const trackerId = mainQuest.pressure.trackerIds[0];
        const tracker = trackerId ? deps.Tracker.getById(trackerId) : null;
        if (tracker) {
            tracker.description = description;
            tracker.updateValue(pressure.deadline.in, { worldMinute });
        } else {
            const created = new deps.Tracker({
                name: `${mainQuest.title} deadline`,
                type: 'countdown',
                value: pressure.deadline.in,
                hiddenFromPlayer: true,
                description,
                lastUpdatedWorldMinute: worldMinute,
                deriveCountdownUntilWorldMinute: true,
                sourceMainQuestId: mainQuest.id
            });
            mainQuest.pressure.trackerIds = [created.id];
        }
        mainQuest.touch();
    }

    function stopPressure(mainQuest) {
        deps.assertCurrent();
        const worldMinute = deps.getWorldMinute();
        const worldTime = deps.getWorldTime();
        for (const eventId of mainQuest.pressure.scheduledEventIds) {
            const event = deps.ScheduledEvent.getById(eventId);
            if (event && event.status === 'pending' && event.sourceMainQuestId === mainQuest.id) {
                event.markSkipped({ worldMinute, worldTime });
            }
        }
        for (const trackerId of mainQuest.pressure.trackerIds) {
            const tracker = deps.Tracker.getById(trackerId);
            if (tracker && tracker.sourceMainQuestId === mainQuest.id) deps.Tracker.removeById(trackerId);
        }
        mainQuest.pressure.trackerIds = [];
        mainQuest.touch();
    }

    const questStepPath = (stage, substage) => `mainQuest.stages.${stage.id}${substage ? `.substages.${substage.id}` : ''}`;
    const questStepId = (stage, substage) => substage ? `${stage.id}/${substage.id}` : stage.id;

    function getLinkedStepQuest(mainQuest, stage, substage) {
        const step = substage || stage;
        if (!step.questId) return null;
        const quest = deps.getQuestById(step.questId);
        assertLinkedStepQuest(quest, mainQuest, stage, substage);
        return quest;
    }

    function assertLinkedStepQuest(quest, mainQuest, stage, substage) {
        if (!quest || quest.questLineId !== mainQuest.id || quest.stageId !== stage.id
            || (quest.substageId || null) !== (substage?.id || null)) {
            throw new Error(`${questStepPath(stage, substage)}.questId (${(substage || stage).questId}) does not resolve to its linked stage quest; repair the saved linkage before continuing.`);
        }
    }

    function hasCommittedQuestState(quest) {
        return quest.completed || quest.rewardClaimed || quest.rewardNotesPresented
            || quest.appliedRewardBenefitIds?.length || Object.keys(quest.rewardBenefitResults || {}).length
            || Object.keys(quest.largeItemDeliveries || {}).length
            || (quest.rewardBenefits || []).some(benefit => QuestRewardStateGuard.committed(quest, benefit, { player: requirePlayer() }));
    }

    function requireReplaceableStageQuest(mainQuest, stage, substage) {
        const step = substage || stage;
        if (!['pending', 'active'].includes(step.status)) {
            throw new Error(`${questStepPath(stage, substage)}.status must be pending or active to generate its quest; completed/skipped stages cannot be regenerated. Use action=check to evaluate current progress.`);
        }
        const quest = getLinkedStepQuest(mainQuest, stage, substage);
        if (quest && hasCommittedQuestState(quest)) {
            throw new Error(`${questStepPath(stage, substage)}.questId (${quest.id}) is completed or has committed rewards/deliveries and cannot be replaced; resolve pending rewards or deliveries through their normal controls, then use action=check to advance the main quest. Only an unfinished quest without reward receipts can be regenerated.`);
        }
        return quest;
    }

    function partialQuestFailure(error, { mainQuest, stage, substage, questId }) {
        const linked = (substage || stage).questId === questId;
        const resumeHint = substage
            ? 'Inspect /mainquest action=status and the quest list. Use action=resume for pending activation.'
            : 'Inspect /mainquest action=status and the quest list before explicitly regenerating again.';
        const failure = new Error(`Main quest stage-quest generation created quest ${questId} for ${mainQuest.id}/${questStepId(stage, substage)}, but a later step failed: ${error.message} ${linked ? 'The quest is linked.' : 'Stage linkage did not complete.'} ${resumeHint}`, { cause: error });
        failure.code = error.code || error.cause?.code || 'MAIN_QUEST_STAGE_PARTIALLY_COMMITTED';
        failure.stageGeneration = { mainQuestId: mainQuest.id, stageId: stage.id, ...(substage ? { substageId: substage.id } : {}), questId, linked };
        return failure;
    }

    async function installStepQuest({ mainQuest, stage, substage, summary, giver, existingQuest = null, resetProgress = false }) {
        const step = substage || stage;
        let quest;
        let nativeError;
        try {
            quest = await deps.createStageQuest({ mainQuest, stage, ...(substage ? { substage } : {}), summary, giver });
        } catch (error) {
            if (!error.attachedQuestId) throw error;
            nativeError = error;
            try {
                deps.assertCurrent();
                quest = deps.getQuestById(error.attachedQuestId);
                if (!quest || quest.questLineId !== mainQuest.id || quest.stageId !== stage.id
                    || (quest.substageId || null) !== (substage?.id || null)) {
                    throw new Error(`Attached quest ${error.attachedQuestId} could not be resolved to ${mainQuest.id}/${questStepId(stage, substage)}.`);
                }
            } catch (linkError) {
                const cause = new AggregateError([error, linkError], `${error.message} ${linkError.message}`, { cause: error });
                throw partialQuestFailure(cause, { mainQuest, stage, substage, questId: error.attachedQuestId });
            }
        }
        if (!quest?.id) throw new Error(`Quest for ${questStepId(stage, substage)} was not created.`);
        try {
            deps.assertCurrent();
            step.questId = quest.id;
            step.status = 'active';
            stage.status = 'active';
            if (resetProgress) mainQuest.turnsSinceProgress = 0;
            mainQuest.touch();
            if (existingQuest && deps.removePlayerQuest(existingQuest.id) !== true) {
                throw new Error(`The previous stage quest ${existingQuest.id} could not be removed from the player; inspect the old and replacement quest ownership before continuing.`);
            }
        } catch (error) {
            const cause = nativeError ? new AggregateError([nativeError, error], `${nativeError.message} ${error.message}`, { cause: nativeError }) : error;
            throw partialQuestFailure(cause, { mainQuest, stage, substage, questId: quest.id });
        }
        if (nativeError) throw partialQuestFailure(nativeError, { mainQuest, stage, substage, questId: quest.id });
        return quest;
    }

    /** previousStage: { title, outcome, questCompleted } when advancing from an earlier stage, else null. */
    async function startStage(mainQuest, { previousStage = null } = {}) {
        deps.assertCurrent();
        const stage = mainQuest.currentStage;
        const next = mainQuest.nextStage;
        const result = await deps.runPrompt({
            promptType: 'main-quest-stage',
            label: 'main_quest_stage',
            variables: {
                mainQuestFull: buildFullPromptView(mainQuest, deps),
                mainQuestStageNumber: mainQuest.currentStageIndex + 1,
                mainQuestHasNextStage: Boolean(next),
                mainQuestPreviousStage: previousStage,
                mainQuestPressureEnabled: settings().pressureClockEnabled
            },
            parse: raw => parseStageResponse(raw, {
                hasNextStage: Boolean(next),
                mainQuest,
                resolvers: deps.resolvers,
                pressureEnabled: settings().pressureClockEnabled
            })
        });
        deps.assertCurrent();
        mainQuest.setStageDetail(stage.id, result.current);
        if (next && result.next) mainQuest.setStageDetail(next.id, result.next);
        for (const binding of result.bindings) mainQuest.bindRole(binding.key, binding.boundTo, `Bound when stage ${mainQuest.currentStageIndex + 1} began.`);
        await applyPressure(mainQuest, result.pressure);
        deps.assertCurrent();
        const quest = await deps.createStageQuest({ mainQuest, stage, summary: result.quest.summary, giver: result.quest.giver });
        deps.assertCurrent();
        if (!quest?.id) throw new Error(`Stage ${mainQuest.currentStageIndex + 1} quest was not created.`);
        stage.questId = quest.id;
        stage.status = 'active';
        mainQuest.turnsSinceProgress = 0;
        mainQuest.touch();
        await deps.storeStageProse({ mainQuest, stage, quest, prose: result.prose });
        return quest;
    }

    function previousStepView(step, questStep = step) {
        if (step?.status !== 'completed') return null;
        const quest = questStep?.questId ? deps.getQuestById(questStep.questId) : null;
        return { title: step.title, outcome: step.outcome, questCompleted: Boolean(quest?.completed) };
    }

    async function activateSubstage(mainQuest, { previousStage = null, previousSubstage = null } = {}) {
        deps.assertCurrent();
        const stage = mainQuest.currentStage;
        if (!stage.substages) {
            const substageRange = mainQuest.substageRange;
            const outlines = await deps.runPrompt({
                promptType: 'main-quest-substage-plan',
                label: 'main_quest_substage_plan',
                variables: {
                    mainQuestFull: buildFullPromptView(mainQuest, deps),
                    mainQuestStageNumber: mainQuest.currentStageIndex + 1,
                    mainQuestPreviousStage: previousStage
                },
                parse: raw => parseSubstagePlanResponse(raw, { stage, substageRange })
            });
            deps.assertCurrent();
            mainQuest.setSubstagePlan(outlines);
        }

        const substage = mainQuest.currentSubstage;
        if (!substage || !['pending', 'active'].includes(substage.status)) {
            throw new Error(`Stage ${stage.id} must have a pending or active current substage. Use action=check to review progress.`);
        }
        let quest = getLinkedStepQuest(mainQuest, stage, substage);
        if (!substage.detail) {
            if (quest) {
                throw new Error(`${questStepPath(stage, substage)}.detail is missing for linked quest ${quest.id}. Restore its saved substage detail before resuming.`);
            }
            const pressureEnabled = settings().pressureClockEnabled;
            const result = await deps.runPrompt({
                promptType: 'main-quest-substage',
                label: 'main_quest_substage',
                variables: {
                    mainQuestFull: buildFullPromptView(mainQuest, deps),
                    mainQuestStageNumber: mainQuest.currentStageIndex + 1,
                    mainQuestSubstageNumber: stage.currentSubstageIndex + 1,
                    mainQuestPreviousStage: previousStage,
                    mainQuestPreviousSubstage: previousSubstage,
                    mainQuestPressureEnabled: pressureEnabled
                },
                parse: raw => parseStageResponse(raw, { hasNextStage: false, mainQuest, resolvers: deps.resolvers, pressureEnabled, substage: true })
            });
            deps.assertCurrent();
            await applyPressure(mainQuest, result.pressure);
            deps.assertCurrent();
            for (const binding of result.bindings) mainQuest.bindRole(binding.key, binding.boundTo, `Bound when ${questStepId(stage, substage)} began.`);
            mainQuest.setSubstageDetail({
                ...result.current,
                questSummary: result.quest.summary,
                giver: result.quest.giver,
                introProse: result.prose
            });
        }

        if (!quest) {
            const { questSummary, objective, giver } = substage.detail;
            quest = await installStepQuest({ mainQuest, stage, substage, summary: questSummary || objective, giver, resetProgress: true });
        }
        if (substage.detail.introProse) {
            try {
                await deps.storeStageProse({ mainQuest, stage, substage, quest, prose: substage.detail.introProse });
                deps.assertCurrent();
                substage.detail.introProse = '';
                mainQuest.touch();
            } catch (error) {
                throw partialQuestFailure(error, { mainQuest, stage, substage, questId: quest.id });
            }
        }
        return { mainQuest, stage, substage, quest };
    }

    async function activateSubstageWithRecovery(mainQuest, previous) {
        try {
            return await activateSubstage(mainQuest, previous);
        } catch (error) {
            if (error.stageGeneration) throw error;
            const failure = new Error(`Main quest "${mainQuest.title}" could not activate the current substage: ${error.message} Use /mainquest action=resume to complete activation.`, { cause: error });
            failure.code = error.code || 'MAIN_QUEST_ACTIVATION_INCOMPLETE';
            throw failure;
        }
    }

    async function resumeCurrentStage() {
        return exclusive(async () => {
            if (!settings().enabled) throw new Error('The main quest is disabled (main_quest.enabled is false).');
            requirePlayer();
            const mainQuest = MainQuest.getActive();
            if (!mainQuest) throw new Error('There is no active main quest to resume.');
            if (mainQuest.pendingEnding) return settlePendingEnding(mainQuest);
            if (!mainQuest.usesSubstages) throw new Error('This main quest uses one ordinary quest per stage. Use action=stage to recover its linked quest from its saved detail.');
            const stage = mainQuest.currentStage;
            const substage = mainQuest.currentSubstage;
            if (substage?.questId && substage.detail && !substage.detail.introProse) {
                throw new Error('The current substage has already been activated. Use action=stage to regenerate its ordinary quest or action=check to evaluate progress.');
            }
            const previousParent = mainQuest.stages[mainQuest.currentStageIndex - 1];
            const previousStage = stage.currentSubstageIndex === 0
                ? previousStepView(previousParent, previousParent?.substages?.at(-1)) : null;
            const previousSubstage = previousStepView(stage.substages?.[stage.currentSubstageIndex - 1]);
            const result = await activateSubstageWithRecovery(mainQuest, { previousStage, previousSubstage });
            deps.assertCurrent();
            deps.emitUpdate('stage-resumed');
            return result;
        });
    }

    async function generateCurrentStageQuest() {
        return exclusive(async () => {
            if (!settings().enabled) throw new Error('The main quest is disabled (main_quest.enabled is false).');
            requirePlayer();
            const mainQuest = MainQuest.getActive();
            if (!mainQuest) throw new Error('There is no active main quest; use action=start before generating a stage.');
            requireOngoingStory(mainQuest);
            const stage = mainQuest.currentStage;
            const substage = mainQuest.currentSubstage;
            if (mainQuest.usesSubstages && !substage) {
                throw new Error(`Stage ${stage.id} has no current substage plan. Use action=resume to finish its activation.`);
            }
            const existingQuest = requireReplaceableStageQuest(mainQuest, stage, substage);
            const summary = text((substage || stage).detail?.objective);
            if (!summary) {
                const guidance = substage ? 'Use action=resume to finish its activation.' : 'Restore the existing detailed stage definition first.';
                throw new Error(`${questStepPath(stage, substage)}.detail.objective is required to generate its quest. ${guidance}`);
            }
            // Regenerate only the ordinary tracking quest from the already saved
            // objective. Native base context supplies the established storyline.
            const quest = await installStepQuest({ mainQuest, stage, substage, summary, giver: existingQuest?.giverName || '', existingQuest });
            try {
                deps.emitUpdate('stage-quest-generated');
                return { mainQuest, stage, ...(substage ? { substage } : {}), quest };
            } catch (error) {
                throw partialQuestFailure(error, { mainQuest, stage, substage, questId: quest.id });
            }
        });
    }

    async function start(request = {}) {
        const { goal, mode: requestedMode, followHeroJourney, stageRange: requestedStageRange, substageRange: requestedSubstageRange } = normalizeStartRequest(request);
        return exclusive(async () => {
            const gameConfig = deps.getConfig();
            const config = resolveConfig(gameConfig);
            if (!config.enabled) throw new Error('The main quest is disabled (main_quest.enabled is false).');
            requirePlayer();
            const active = MainQuest.getActive();
            if (active) {
                requireOngoingStory(active);
                throw new Error(`Main quest "${active.title}" is already active. Abandon it before starting another.`);
            }
            const offer = MainQuest.getOffer();
            const previous = offer.followUpOf ? MainQuest.getById(offer.followUpOf)
                : (MainQuest.getAll().filter(entry => entry.status !== 'active').sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))[0] || null);
            const requested = requestedMode || 'new';
            if (requested === 'sequel' && !previous) throw new Error('A sequel needs an earlier main quest; there is none in this save.');
            const mode = requested === 'auto' && !previous ? 'new' : requested;
            const stageCount = generationStageCount(config.stageCount, followHeroJourney);
            const stageRange = generationStageRange({ stageCount, stageRange: requestedStageRange, followHeroJourney });
            const substageRange = requestedSubstageRange || fixedRange(1);
            const usesSubstages = substageRange.max > 1;
            const generation = {
                playerGoal: goal,
                mode,
                stageCount,
                stageRange,
                substageRange,
                usesSubstages,
                scopeEstimate: midpoint(stageRange) * midpoint(substageRange),
                followHeroJourney,
                heroJourneyBeats: followHeroJourney ? HERO_JOURNEY_BEATS : [],
                pressureEnabled: config.pressureClockEnabled,
                previous: mode === 'new' || !previous ? null : buildFullPromptView(previous, deps)
            };
            const parseContext = {
                mode, resolvers: deps.resolvers, pressureEnabled: config.pressureClockEnabled,
                stageCount, stageRange, followHeroJourney, usesSubstages
            };
            let premiseDraft;
            if (usesSubstages && !isTinyBrainPromptEnabled(gameConfig, 'main_quest_generate')) {
                premiseDraft = await deps.runPrompt({
                    promptType: 'main-quest-premise',
                    label: 'main_quest_premise',
                    variables: { mainQuestGeneration: generation },
                    parse: raw => parsePremiseResponse(raw, parseContext)
                });
                deps.assertCurrent();
            }

            const generated = await deps.runPrompt({
                promptType: 'main-quest-generate',
                label: 'main_quest_generate',
                variables: { mainQuestGeneration: { ...generation, ...(premiseDraft ? { premiseDraft } : {}) } },
                parse: raw => parseGenerateResponse(raw, { ...parseContext, premiseDraft })
            });
            deps.assertCurrent();
            if (MainQuest.getActive()) throw new Error('Another main quest became active while this one was generated; nothing was changed.');
            const mainQuest = new MainQuest({
                title: generated.title,
                playerGoal: goal || null,
                premise: generated.premise,
                hiddenTruth: generated.hiddenTruth,
                antagonist: generated.antagonist,
                roles: generated.roles,
                stages: generated.stages,
                stageRange: requestedStageRange ? stageRange : undefined,
                substageRange: requestedSubstageRange,
                followHeroJourney,
                endings: generated.endings,
                mode: generated.mode,
                previousMainQuestId: generated.mode === 'sequel' ? previous?.id || null : null
            });
            let preserveForResume = false;
            try {
                await applyPressure(mainQuest, generated.pressure);
                deps.assertCurrent();
                if (mainQuest.usesSubstages) {
                    MainQuest.setOffer({ state: 'started' });
                    preserveForResume = true;
                    await activateSubstageWithRecovery(mainQuest);
                } else {
                    await startStage(mainQuest);
                }
            } catch (error) {
                if (preserveForResume) throw error;
                try {
                    stopPressure(mainQuest);
                    mainQuest.status = 'abandoned';
                    mainQuest.completedAt = new Date().toISOString();
                    MainQuest.removeById(mainQuest.id);
                } catch (cleanupError) {
                    throw new AggregateError([error, cleanupError],
                        'Main quest start failed and its cleanup could not complete.', { cause: error });
                }
                throw error;
            }
            deps.assertCurrent();
            if (!preserveForResume) MainQuest.setOffer({ state: 'started' });
            deps.emitUpdate('started');
            return mainQuest;
        });
    }

    async function storeEndingWrapUp(mainQuest, ending) {
        deps.assertCurrent();
        const wrapUp = await deps.runPrompt({
            promptType: 'main-quest-wrapup',
            label: 'main_quest_wrapup',
            variables: { mainQuestFull: { ...buildFullPromptView(mainQuest, deps), status: 'completed', reachedEnding: ending } },
            parse: parseWrapupResponse
        });
        deps.assertCurrent();
        await deps.storeWrapUp({ mainQuest, prose: wrapUp.prose });
    }

    function skipUnfinishedStep(step) {
        if (step.status !== 'pending' && step.status !== 'active') return;
        step.status = 'skipped';
    }

    function retireUnfinishedQuest(quest, endingStep = null) {
        if (!quest || hasCommittedQuestState(quest)) return null;
        let removed;
        let notificationError = null;
        try {
            removed = deps.removePlayerQuest(quest.id);
        } catch (error) {
            const player = deps.getPlayer();
            if (typeof player?.getQuestById !== 'function' || player.getQuestById(quest.id)) throw error;
            // The native actor commits removal before publishing the context update.
            notificationError = new Error(`Main quest ordinary quest ${quest.id} was removed, but its notification failed: ${error.message}`, { cause: error });
            if (error.code) notificationError.code = error.code;
        }
        if (removed !== true && !notificationError) throw new Error(`Main quest ordinary quest ${quest.id} could not be removed from the player. Repair the quest ownership before continuing.`);
        if (endingStep) endingStep.questId = null;
        return notificationError;
    }

    function recordEndingProgress(mainQuest, stage, pending) {
        if (stage.status === 'completed') return;
        const substage = mainQuest.currentSubstage;
        const step = substage || stage;
        const linkedQuest = step.questId ? requirePlayer().getQuestById(step.questId) : null;
        if (linkedQuest) assertLinkedStepQuest(linkedQuest, mainQuest, stage, substage);
        else step.questId = null;
        const isFinalSubstage = substage && stage.currentSubstageIndex === stage.substages.length - 1;
        const substageOutcome = pending.substageOutcome || (isFinalSubstage && linkedQuest?.completed ? pending.stageOutcome : '');
        const worldMinute = deps.getWorldMinute();
        const notificationError = retireUnfinishedQuest(linkedQuest, step);
        deps.assertCurrent();
        if (substage && substageOutcome && substage.status !== 'completed') {
            mainQuest.recordOutcome(stage.id, substageOutcome, worldMinute, substage.id);
            substage.status = 'completed';
            substage.outcome = substageOutcome;
        }
        mainQuest.recordOutcome(stage.id, pending.stageOutcome, worldMinute);
        stage.outcome = pending.stageOutcome;
        stage.status = 'completed';
        for (const entry of mainQuest.stages) {
            skipUnfinishedStep(entry);
            for (const childStep of entry.substages || []) skipUnfinishedStep(childStep);
        }
        if (mainQuest.usesSubstages) mainQuest.turnsSinceProgress = 0;
        if (notificationError) throw notificationError;
    }

    async function acquireEndingRewardQuest(mainQuest, stage, { ending, stageOutcome }) {
        if (!mainQuest.endingRewardQuestId) {
            let questId;
            let authoringError;
            try {
                const quest = await deps.createEndingRewardQuest({ mainQuest, stage, ending, stageOutcome });
                questId = quest?.id;
            } catch (error) {
                if (!error.attachedQuestId) throw error;
                questId = error.attachedQuestId;
                authoringError = error;
            }
            try {
                deps.assertCurrent();
            } catch (error) {
                if (!authoringError) throw error;
                throw new AggregateError([authoringError, error], `${authoringError.message} Ending reward attachment could not be recorded: ${error.message}`, { cause: authoringError });
            }
            if (!questId) throw new Error(`Native ending reward generation returned no quest for "${mainQuest.title}".`);
            mainQuest.endingRewardQuestId = questId;
            mainQuest.touch();
            if (authoringError) throw authoringError;
        }
        const questId = mainQuest.endingRewardQuestId;
        const quest = requirePlayer().getQuestById(questId);
        if (!quest || quest.questLineId !== mainQuest.id || quest.stageId !== stage.id || quest.substageId
            || questId === stage.questId || questId === mainQuest.currentSubstage?.questId) {
            throw new Error(`mainQuest.endingRewardQuestId (${questId}) does not identify the player's ending reward quest for ${mainQuest.id}/${stage.id}. Restore its native quest linkage before continuing.`);
        }
        return quest;
    }

    function pendingEndingError(error, mainQuest, quest) {
        const guidance = [];
        if (mainQuest.pendingEnding) guidance.push('Use /mainquest action=resume to finish the accepted ending.');
        if (quest?.completed && !quest.rewardClaimed) {
            guidance.push(`Use Retry Pending Rewards on the completed ending reward quest (${quest.id}).`);
        }
        const failure = new Error(`Main quest "${mainQuest.title}" ending settlement failed: ${error.message}${guidance.length ? ` ${guidance.join(' ')}` : ''}`, { cause: error });
        failure.code = error.code || error.cause?.code || (mainQuest.pendingEnding ? 'MAIN_QUEST_ENDING_INCOMPLETE' : 'MAIN_QUEST_ENDING_COMMITTED');
        return failure;
    }

    async function settlePendingEnding(mainQuest) {
        const pending = mainQuest.pendingEnding;
        const { ending, stageOutcome } = pending;
        const stage = mainQuest.currentStage;
        let quest = null;
        let rewardError = null;
        try {
            stopPressure(mainQuest);
            recordEndingProgress(mainQuest, stage, pending);
            if (ending.outcome === 'success') {
                quest = await acquireEndingRewardQuest(mainQuest, stage, pending);
                deps.assertCurrent();
                if (!quest.completed) {
                    try {
                        await deps.completeEndingRewardQuest({ mainQuest, quest, stageOutcome });
                    } catch (error) {
                        if (!quest.completed) throw error;
                        // Native reward retries own delivery after objective completion commits.
                        rewardError = error;
                    }
                    deps.assertCurrent();
                    if (!quest.completed) throw new Error(`Native ending reward quest ${quest.id} did not complete its objective.`);
                }
            }
            await storeEndingWrapUp(mainQuest, ending);
            deps.assertCurrent();
            MainQuest.setOffer({ state: 'pending', followUpOf: mainQuest.id });
            mainQuest.reachedEnding = ending;
            mainQuest.completedAt = new Date().toISOString();
            mainQuest.pendingEnding = null;
            mainQuest.status = 'completed';
            mainQuest.touch();
            deps.emitUpdate('ending-reached');
        } catch (error) {
            const cause = rewardError
                ? new AggregateError([rewardError, error], `${rewardError.message} Main quest closure also failed: ${error.message}`, { cause: rewardError })
                : error;
            throw pendingEndingError(cause, mainQuest, quest);
        }
        if (rewardError) throw pendingEndingError(rewardError, mainQuest, quest);
        return { mainQuest, ending, quest };
    }

    async function settleAfterQuestRetirement(notificationError, settle) {
        try {
            await settle();
        } catch (error) {
            if (!notificationError) throw error;
            throw new AggregateError([notificationError, error], `${notificationError.message} Main quest settlement also failed: ${error.message}`, { cause: notificationError });
        }
        if (notificationError) throw notificationError;
    }

    function requireRetirementForNextActivation(notificationError) {
        if (!notificationError) return;
        const failure = new Error(`${notificationError.message} The previous outcome was recorded. Use /mainquest action=resume to activate the current substage.`, { cause: notificationError });
        failure.code = notificationError.cause?.code || 'MAIN_QUEST_ACTIVATION_INCOMPLETE';
        throw failure;
    }

    async function advanceSubstages(mainQuest, result) {
        if (result.progress === 'none') return;
        const stage = mainQuest.currentStage;
        const substage = mainQuest.currentSubstage;
        const quest = substage ? getLinkedStepQuest(mainQuest, stage, substage) : null;
        const isFinalSubstage = Boolean(substage && stage.currentSubstageIndex === stage.substages.length - 1);
        const substageOutcome = result.substageOutcome
            || (isFinalSubstage && result.progress === 'stage-complete' ? result.stageOutcome : '');
        const worldMinute = deps.getWorldMinute();
        const notificationError = retireUnfinishedQuest(quest);
        deps.assertCurrent();
        if (substage && substageOutcome) {
            substage.status = 'completed';
            substage.outcome = substageOutcome;
            mainQuest.recordOutcome(stage.id, substageOutcome, worldMinute, substage.id);
        }
        mainQuest.turnsSinceProgress = 0;
        if (result.progress === 'substage-complete') {
            stage.currentSubstageIndex += 1;
            requireRetirementForNextActivation(notificationError);
            await activateSubstageWithRecovery(mainQuest, {
                previousSubstage: { title: substage.title, outcome: substageOutcome, questCompleted: Boolean(quest?.completed) }
            });
            return;
        }

        stage.status = 'completed';
        stage.outcome = result.stageOutcome;
        mainQuest.recordOutcome(stage.id, result.stageOutcome, worldMinute);
        for (const childStep of stage.substages || []) skipUnfinishedStep(childStep);
        mainQuest.currentStageIndex += 1;
        requireRetirementForNextActivation(notificationError);
        await activateSubstageWithRecovery(mainQuest, {
            previousStage: { title: stage.title, outcome: stage.outcome, questCompleted: Boolean(isFinalSubstage && quest?.completed) }
        });
    }

    async function runCheck({ reason = 'interval', signal = null } = {}) {
        return exclusive(async () => {
            if (!settings().enabled) return null;
            const mainQuest = MainQuest.getActive();
            if (!mainQuest) return null;
            requirePlayer();
            requireOngoingStory(mainQuest);
            const config = settings();
            const result = await deps.runPrompt({
                promptType: 'main-quest-check',
                label: 'main_quest_check',
                variables: {
                    mainQuestFull: buildFullPromptView(mainQuest, deps),
                    mainQuestCheckReason: reason,
                    mainQuestCheckSignal: signal ? { kind: signal.kind, evidence: signal.evidence } : null,
                    mainQuestPressureEnabled: config.pressureClockEnabled
                },
                parse: raw => parseCheckResponse(raw, { mainQuest, resolvers: deps.resolvers, pressureEnabled: config.pressureClockEnabled })
            });
            deps.assertCurrent();
            if (MainQuest.getActive() !== mainQuest) return null;

            if (result.newLockedFacts.length) mainQuest.addLockedFacts(result.newLockedFacts);
            for (const recast of result.recasts) mainQuest.bindRole(recast.key, recast.boundTo, recast.reason);
            if (result.progress === 'ending-reached') {
                mainQuest.pendingEnding = {
                    ending: result.ending,
                    stageOutcome: result.stageOutcome,
                    ...(result.substageOutcome && { substageOutcome: result.substageOutcome })
                };
                mainQuest.touch();
                await settlePendingEnding(mainQuest);
                return result;
            }
            if (result.replan?.stages) mainQuest.replanFutureStages(result.replan.stages);
            if (result.replan?.endings) mainQuest.replaceEndings(result.replan.endings);
            if (result.substageReplan) mainQuest.replanFutureSubstages(result.substageReplan);
            await applyPressure(mainQuest, result.pressure);
            deps.assertCurrent();

            if (mainQuest.usesSubstages) {
                await advanceSubstages(mainQuest, result);
                deps.assertCurrent();
                mainQuest.touch();
                deps.emitUpdate(result.progress === 'none' ? 'checked' : result.progress);
                return result;
            }

            let previousStage = null;
            if (result.progress !== 'none') {
                const stage = mainQuest.currentStage;
                const stageQuest = stage.questId ? deps.getQuestById(stage.questId) : null;
                previousStage = { title: stage.title, outcome: result.stageOutcome, questCompleted: Boolean(stageQuest?.completed) };
                stage.status = 'completed';
                stage.outcome = result.stageOutcome;
                mainQuest.recordOutcome(stage.id, result.stageOutcome, deps.getWorldMinute());
                if (stage.questId) {
                    // The stage was resolved another way; its unfinished quest no longer applies.
                    const quest = deps.getQuestById(stage.questId);
                    if (quest && !quest.completed) deps.removePlayerQuest(stage.questId);
                }
            }
            if (result.progress === 'stage-complete') {
                mainQuest.currentStageIndex += 1;
                await startStage(mainQuest, { previousStage });
            }
            deps.assertCurrent();
            mainQuest.touch();
            deps.emitUpdate(result.progress === 'none' ? 'checked' : result.progress);
            return result;
        });
    }

    async function abandon() {
        return exclusive(async () => {
            const mainQuest = MainQuest.getActive();
            if (!mainQuest) throw new Error('There is no active main quest to abandon.');
            requireOngoingStory(mainQuest);
            const stage = mainQuest.currentStage;
            const substage = mainQuest.currentSubstage;
            let notificationError = null;
            if (substage) {
                notificationError = retireUnfinishedQuest(getLinkedStepQuest(mainQuest, stage, substage));
            } else if (stage?.questId) {
                const quest = deps.getQuestById(stage.questId);
                if (quest && !quest.completed) deps.removePlayerQuest(stage.questId);
            }
            await settleAfterQuestRetirement(notificationError, () => {
                deps.assertCurrent();
                for (const entry of mainQuest.stages) {
                    skipUnfinishedStep(entry);
                    for (const childStep of entry.substages || []) skipUnfinishedStep(childStep);
                }
                stopPressure(mainQuest);
                mainQuest.status = 'abandoned';
                mainQuest.completedAt = new Date().toISOString();
                MainQuest.setOffer({ state: 'declined' });
                mainQuest.touch();
                deps.emitUpdate('abandoned');
            });
            return mainQuest;
        });
    }

    async function declineOffer() {
        return exclusive(async () => {
            if (MainQuest.getOffer().state !== 'pending') return MainQuest.getOffer();
            MainQuest.setOffer({ state: 'declined' });
            deps.emitUpdate('declined');
            return MainQuest.getOffer();
        });
    }

    let pendingSignal = null;

    /**
     * Records the event checker's cheap <mainQuestProgress> gate. The full
     * check runs at the end of the turn; several signals in one turn merge.
     */
    function noteProgressSignal({ kind, evidence }) {
        deps.assertCurrent();
        const mainQuest = MainQuest.getActive();
        if (!settings().enabled || !mainQuest || mainQuest.pendingEnding) return false;
        const prior = pendingSignal?.mainQuestId === mainQuest.id ? pendingSignal : null;
        pendingSignal = {
            mainQuestId: mainQuest.id,
            kind: kind === 'ending' || prior?.kind === 'ending' ? 'ending' : 'stage-complete',
            evidence: [...(prior?.evidence || []), text(evidence)].filter(Boolean)
        };
        return true;
    }

    /**
     * Called once per completed player-action turn. Returns { reason, signal }
     * for the full check to run, or null. A completed stage quest needs no
     * model call to detect; an event-checker signal or the full-check interval
     * triggers the rest.
     */
    function noteCompletedTurn() {
        deps.assertCurrent();
        const turnToken = typeof deps.getTurnToken === 'function' ? deps.getTurnToken() : null;
        if (pendingCompletedTurnPublication) {
            const previous = pendingCompletedTurnPublication;
            flushCompletedTurnPublication();
            if (turnToken === null || previous.turnToken === turnToken) return previous.result;
        }
        if (turnToken !== null && completedTurnReceipt?.turnToken === turnToken) return completedTurnReceipt.result;
        const config = settings();
        const mainQuest = MainQuest.getActive();
        const signal = pendingSignal?.mainQuestId === mainQuest?.id ? pendingSignal : null;
        pendingSignal = null;
        if (!config.enabled || !mainQuest || mainQuest.pendingEnding) return null;
        const nextTurns = mainQuest.turnsSinceProgress + 1;
        const step = mainQuest.currentQuestStep;
        const quest = step?.questId ? deps.getQuestById(step.questId) : null;
        const result = quest && quest.completed ? { reason: 'stage-quest-completed', signal }
            : signal ? { reason: 'event-signal', signal }
                : nextTurns % config.fullCheckInterval === 0 ? { reason: 'interval', signal: null } : null;
        const publish = prominenceFor(nextTurns) !== prominenceFor(mainQuest.turnsSinceProgress)
            && typeof deps.prepareCompletedTurnContext === 'function'
            ? deps.prepareCompletedTurnContext(mainQuest) : null;
        mainQuest.turnsSinceProgress = nextTurns;
        if (publish) {
            pendingCompletedTurnPublication = { publish, result, turnToken };
            flushCompletedTurnPublication();
        } else completedTurnReceipt = { result, turnToken };
        return result;
    }

    return { start, runCheck, generateCurrentStageQuest, resumeCurrentStage, abandon, declineOffer, noteCompletedTurn, noteProgressSignal, applyPressure, stopPressure };
}

module.exports = {
    MODES,
    HERO_JOURNEY_BEATS,
    PROMINENCE_THRESHOLDS,
    resolveConfig,
    parsePremiseResponse,
    parseGenerateResponse,
    parseSubstagePlanResponse,
    parseStageResponse,
    parseCheckResponse,
    parseWrapupResponse,
    parseProgressSignal,
    PROGRESS_SIGNAL_SCHEMA,
    prominenceFor,
    buildBaseContextBlock,
    buildFullPromptView,
    applyPlotAnalysisPin,
    normalizeStartRequest,
    TINY_BRAIN_SECTIONS,
    parseTinyBrainSection,
    buildTinyBrainGenerateResult,
    buildTinyBrainCheckResult,
    createMainQuestRuntime
};
