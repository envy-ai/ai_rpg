'use strict';

const IdGenerator = require('./IdGenerator.js');
const { BEATS: HERO_JOURNEY_BEATS } = require('./MainQuestHeroJourney.js');

const STATUSES = Object.freeze(['active', 'completed', 'abandoned']);
const STAGE_STATUSES = Object.freeze(['pending', 'active', 'completed', 'skipped']);
const OFFER_STATES = Object.freeze(['pending', 'declined', 'started']);
const ROLE_BINDING_TYPES = Object.freeze(['npc', 'faction']);

const text = (value) => (typeof value === 'string' ? value.trim() : '');

function requireText(value, label) {
    const normalized = text(value);
    if (!normalized) {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return normalized;
}

function optionalText(value, label) {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'string') throw new Error(`${label} must be a string.`);
    return value.trim();
}

function textList(value, label) {
    if (value === null || value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(`${label} must be an array of strings.`);
    return value.map((entry, index) => requireText(entry, `${label}[${index}]`));
}

function nonNegativeInteger(value, label, fallback = 0) {
    if (value === null || value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0) {
        throw new Error(`${label} must be a whole number of 0 or more.`);
    }
    return number;
}

function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function normalizeBinding(value, label) {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label} must be null or { type, id, name }.`);
    }
    const type = text(value.type);
    if (!ROLE_BINDING_TYPES.includes(type)) {
        throw new Error(`${label}.type "${value.type}" is invalid. Use one of: ${ROLE_BINDING_TYPES.join(', ')}.`);
    }
    return { type, id: requireText(value.id, `${label}.id`), name: optionalText(value.name, `${label}.name`) };
}

function normalizeRole(raw, index) {
    const label = `Main quest role ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be an object.`);
    const key = requireText(raw.key, `${label}.key`);
    return {
        key,
        description: requireText(raw.description, `Main quest role "${key}".description`),
        boundTo: normalizeBinding(raw.boundTo, `Main quest role "${key}".boundTo`),
        history: Array.isArray(raw.history) ? clone(raw.history) : []
    };
}

function normalizeStageDetail(raw, label) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be null or an object.`);
    return {
        objective: requireText(raw.objective, `${label}.objective`),
        hiddenDirection: requireText(raw.hiddenDirection, `${label}.hiddenDirection`),
        hooks: textList(raw.hooks, `${label}.hooks`)
    };
}

function normalizeRange(range, label) {
    if (!range || typeof range !== 'object' || Array.isArray(range)
        || Object.keys(range).some(key => key !== 'min' && key !== 'max')
        || !Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max)
        || range.min < 1 || range.max < range.min) {
        throw new Error(`${label} must contain positive whole-number min and max values with min no greater than max.`);
    }
    return { min: range.min, max: range.max };
}

function normalizeSubstageDetail(raw, label) {
    const detail = normalizeStageDetail(raw, label);
    if (!detail) return null;
    return {
        ...detail,
        questSummary: optionalText(raw.questSummary, `${label}.questSummary`),
        giver: optionalText(raw.giver, `${label}.giver`),
        introProse: optionalText(raw.introProse, `${label}.introProse`)
    };
}

function normalizeSubstage(raw, index, parent, count, id) {
    const label = `Main quest stage "${parent.id}".substages[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be an object.`);
    const status = text(raw.status) || 'pending';
    if (!STAGE_STATUSES.includes(status)) {
        throw new Error(`${label}.status "${raw.status}" is invalid. Use one of: ${STAGE_STATUSES.join(', ')}.`);
    }
    return {
        id: id || requireText(raw.id, `${label}.id`),
        title: requireText(raw.title, `${label}.title`),
        outline: requireText(raw.outline, `${label}.outline`),
        exitCondition: index === count - 1 ? parent.exitCondition : requireText(raw.exitCondition, `${label}.exitCondition`),
        detail: normalizeSubstageDetail(raw.detail, `${label}.detail`),
        questId: text(raw.questId) || null,
        status,
        outcome: optionalText(raw.outcome, `${label}.outcome`)
    };
}

function validateSubstageCount(substages, range, stageId) {
    if (!Array.isArray(substages) || substages.length < range.min || substages.length > range.max) {
        throw new Error(`Main quest stage "${stageId}".substages must contain ${range.min}–${range.max} substages.`);
    }
}

function normalizeStage(raw, index) {
    const label = `Main quest stage ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be an object.`);
    const status = text(raw.status) || 'pending';
    if (!STAGE_STATUSES.includes(status)) {
        throw new Error(`${label}.status "${raw.status}" is invalid. Use one of: ${STAGE_STATUSES.join(', ')}.`);
    }
    return {
        id: text(raw.id) || `stage_${index + 1}`,
        title: requireText(raw.title, `${label}.title`),
        outline: requireText(raw.outline, `${label}.outline`),
        exitCondition: requireText(raw.exitCondition, `${label}.exitCondition`),
        detail: normalizeStageDetail(raw.detail, `${label}.detail`),
        questId: text(raw.questId) || null,
        status,
        outcome: optionalText(raw.outcome, `${label}.outcome`)
    };
}

function normalizeEnding(raw, index) {
    const label = `Main quest ending ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be an object.`);
    return {
        id: text(raw.id) || `ending_${index + 1}`,
        description: requireText(raw.description, `${label}.description`)
    };
}

function normalizeReachedEnding(raw, label) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label} must be an object.`);
    const outcome = optionalText(raw.outcome, `${label}.outcome`);
    if (outcome && !['success', 'failure'].includes(outcome)) {
        throw new Error(`${label}.outcome must be success or failure.`);
    }
    return {
        endingId: text(raw.endingId) || null,
        description: requireText(raw.description, `${label}.description`),
        ...(outcome && { outcome })
    };
}

function normalizePressure(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const ids = (value, label) => {
        if (value === null || value === undefined) return [];
        if (!Array.isArray(value)) throw new Error(`Main quest pressure.${label} must be an array of ids.`);
        return value.map((entry, index) => requireText(entry, `Main quest pressure.${label}[${index}]`));
    };
    return {
        playerFacingText: optionalText(source.playerFacingText, 'Main quest pressure.playerFacingText'),
        trackerIds: ids(source.trackerIds, 'trackerIds'),
        scheduledEventIds: ids(source.scheduledEventIds, 'scheduledEventIds')
    };
}

class MainQuest {
    static #instances = new Map();
    static #offer = { state: 'pending', followUpOf: null };

    constructor(options = {}) {
        if (!options || typeof options !== 'object' || Array.isArray(options)) {
            throw new Error('MainQuest requires an options object.');
        }
        const title = requireText(options.title, 'Main quest title');
        const status = text(options.status) || 'active';
        if (!STATUSES.includes(status)) {
            throw new Error(`Main quest status "${options.status}" is invalid. Use one of: ${STATUSES.join(', ')}.`);
        }
        if (!Array.isArray(options.stages) || !options.stages.length) {
            throw new Error(`Main quest "${title}" needs at least one stage.`);
        }
        const stages = options.stages.map(normalizeStage);
        const stageRange = options.stageRange === undefined ? null : normalizeRange(options.stageRange, 'Main quest stageRange');
        const substageRange = options.substageRange === undefined ? null : normalizeRange(options.substageRange, 'Main quest substageRange');
        const usesSubstages = substageRange?.max > 1;
        const followHeroJourney = options.followHeroJourney === undefined ? false : options.followHeroJourney;
        if (typeof followHeroJourney !== 'boolean') {
            throw new Error('Main quest followHeroJourney must be true or false.');
        }
        if (followHeroJourney && stages.length !== HERO_JOURNEY_BEATS.length) {
            throw new Error(`MainQuest.stages needs exactly ${HERO_JOURNEY_BEATS.length} stages for a Hero’s Journey, one in each numbered reference beat’s position; got ${stages.length}. Supply one stage per beat in order.`);
        }
        if (stageRange && (stages.length < stageRange.min || stages.length > stageRange.max)) {
            throw new Error(`MainQuest.stages needs ${stageRange.min}–${stageRange.max} stages to match stageRange; got ${stages.length}.`);
        }
        const stageIds = new Set();
        for (const stage of stages) {
            if (stageIds.has(stage.id)) throw new Error(`Main quest "${title}" has duplicate stage id "${stage.id}".`);
            stageIds.add(stage.id);
        }
        const currentStageIndex = nonNegativeInteger(options.currentStageIndex, 'Main quest currentStageIndex');
        if (currentStageIndex >= stages.length) {
            throw new Error(`Main quest "${title}" currentStageIndex ${currentStageIndex} is past its ${stages.length} stages.`);
        }
        const substageIds = new Set();
        if (usesSubstages) {
            for (const [index, stage] of stages.entries()) {
                const raw = options.stages[index];
                stage.substages = null;
                stage.currentSubstageIndex = 0;
                if (stage.questId) throw new Error(`Main quest stage "${stage.id}".questId must link through its substages.`);
                if (raw.substages == null) continue;
                validateSubstageCount(raw.substages, substageRange, stage.id);
                stage.substages = raw.substages.map((entry, offset) => {
                    const substage = normalizeSubstage(entry, offset, stage, raw.substages.length);
                    if (!/^substage_[1-9]\d*$/.test(substage.id) || substageIds.has(substage.id)) {
                        throw new Error(`Main quest stage "${stage.id}".substages[${offset}].id must be a unique substage ID (substage_N); got "${substage.id}".`);
                    }
                    substageIds.add(substage.id);
                    return substage;
                });
                stage.currentSubstageIndex = nonNegativeInteger(raw.currentSubstageIndex, `Main quest stage "${stage.id}".currentSubstageIndex`);
                if (stage.currentSubstageIndex >= stage.substages.length) {
                    throw new Error(`Main quest stage "${stage.id}".currentSubstageIndex must refer to a saved substage.`);
                }
            }
        }
        const endings = Array.isArray(options.endings) ? options.endings.map(normalizeEnding) : [];
        if (!endings.length) throw new Error(`Main quest "${title}" needs at least one possible ending.`);
        const antagonist = options.antagonist && typeof options.antagonist === 'object' ? options.antagonist : {};

        const id = text(options.id) || IdGenerator.next('mainQuest', title);
        if (status === 'active') {
            const active = MainQuest.getActive();
            if (active && active.id !== id) {
                throw new Error(`Main quest "${active.title}" is already active. Complete or abandon it before starting another.`);
            }
        }

        this.id = id;
        this.title = title;
        this.playerGoal = optionalText(options.playerGoal, 'Main quest playerGoal') || null;
        this.premise = requireText(options.premise, 'Main quest premise');
        this.hiddenTruth = requireText(options.hiddenTruth, 'Main quest hiddenTruth');
        this.antagonist = {
            description: requireText(antagonist.description, 'Main quest antagonist.description'),
            factionId: text(antagonist.factionId) || null,
            npcId: text(antagonist.npcId) || null
        };
        this.roles = Array.isArray(options.roles) ? options.roles.map(normalizeRole) : [];
        this.stages = stages;
        this.stageRange = stageRange;
        this.substageRange = substageRange;
        this.followHeroJourney = followHeroJourney;
        this.currentStageIndex = currentStageIndex;
        this.lockedFacts = textList(options.lockedFacts, 'Main quest lockedFacts');
        this.endings = endings;
        this.reachedEnding = options.reachedEnding ? normalizeReachedEnding(options.reachedEnding, 'Main quest reachedEnding') : null;
        this.pendingEnding = null;
        if (options.pendingEnding) {
            const ending = normalizeReachedEnding(options.pendingEnding.ending, 'Main quest pendingEnding.ending');
            if (status !== 'active' || this.reachedEnding || !ending.outcome) {
                throw new Error('Main quest pendingEnding requires an active record and an explicit outcome.');
            }
            const substageOutcome = optionalText(options.pendingEnding.substageOutcome, 'Main quest pendingEnding.substageOutcome');
            this.pendingEnding = {
                ending,
                stageOutcome: requireText(options.pendingEnding.stageOutcome, 'Main quest pendingEnding.stageOutcome'),
                ...(substageOutcome && { substageOutcome })
            };
        }
        this.endingRewardQuestId = text(options.endingRewardQuestId) || null;
        this.pressure = normalizePressure(options.pressure);
        this.status = status;
        this.mode = text(options.mode) || 'new';
        this.previousMainQuestId = text(options.previousMainQuestId) || null;
        this.turnsSinceProgress = nonNegativeInteger(options.turnsSinceProgress, 'Main quest turnsSinceProgress');
        this.outcomeLog = Array.isArray(options.outcomeLog) ? clone(options.outcomeLog) : [];
        this.createdAt = text(options.createdAt) || new Date().toISOString();
        this.updatedAt = text(options.updatedAt) || this.createdAt;
        this.completedAt = text(options.completedAt) || null;

        IdGenerator.register('mainQuest', id);
        for (const substageId of substageIds) IdGenerator.registerSequential(substageId);
        MainQuest.#instances.set(id, this);
    }

    get currentStage() {
        return this.stages[this.currentStageIndex] || null;
    }

    get nextStage() {
        return this.stages[this.currentStageIndex + 1] || null;
    }

    get usesSubstages() {
        return Boolean(this.substageRange && this.substageRange.max > 1);
    }

    get currentSubstage() {
        const stage = this.currentStage;
        return stage?.substages?.[stage.currentSubstageIndex] || null;
    }

    get currentQuestStep() {
        return this.usesSubstages ? this.currentSubstage : this.currentStage;
    }

    touch() {
        this.updatedAt = new Date().toISOString();
    }

    setStageDetail(stageId, detail) {
        const stage = this.stages.find(entry => entry.id === stageId);
        if (!stage) throw new Error(`Main quest "${this.title}" has no stage "${stageId}".`);
        stage.detail = normalizeStageDetail(detail, `Main quest stage "${stageId}".detail`);
        this.touch();
    }

    setSubstagePlan(outlines) {
        const stage = this.currentStage;
        if (!this.usesSubstages || stage.substages) {
            throw new Error(`Main quest stage "${stage.id}" cannot accept a new substage plan. Resume its saved plan or replan its unstarted substages.`);
        }
        validateSubstageCount(outlines, this.substageRange, stage.id);
        stage.substages = outlines.map(({ title, outline, exitCondition }, index) =>
            normalizeSubstage({ title, outline, exitCondition }, index, stage, outlines.length, IdGenerator.nextSequential('substage')));
        stage.currentSubstageIndex = 0;
        this.touch();
    }

    setSubstageDetail(detail) {
        const substage = this.currentSubstage;
        if (!substage) throw new Error('The current main quest stage needs a substage plan before accepting quest details.');
        substage.detail = normalizeSubstageDetail(detail, `Main quest substage "${substage.id}".detail`);
        this.touch();
    }

    replanFutureSubstages(outlines) {
        const stage = this.currentStage;
        if (!stage.substages) throw new Error(`Main quest stage "${stage.id}" needs a substage plan before it can replan later substages.`);
        const firstUnstarted = stage.currentSubstageIndex + 1;
        const future = stage.substages.slice(firstUnstarted);
        if (!Array.isArray(outlines) || outlines.length !== future.length) {
            throw new Error(`Main quest stage "${stage.id}".substages needs exactly ${future.length} replacement outlines for the unstarted substages.`);
        }
        const replacements = future.map((substage, index) => {
            if (substage.status !== 'pending' || substage.questId || substage.detail) {
                throw new Error(`Main quest substage "${substage.id}" has already started. Replan only unstarted substages.`);
            }
            const { title, outline, exitCondition } = outlines[index];
            return normalizeSubstage({ title, outline, exitCondition }, firstUnstarted + index, stage, stage.substages.length, substage.id);
        });
        stage.substages = [...stage.substages.slice(0, firstUnstarted), ...replacements];
        this.touch();
    }

    /** Replaces pending (not yet started) stages after the current one, keeping completed history. */
    replanFutureStages(stages) {
        if (!Array.isArray(stages)) throw new Error('Replanned main quest stages must be an array.');
        const kept = this.stages.slice(0, this.currentStageIndex + 1);
        if (this.followHeroJourney && kept.length + stages.length !== HERO_JOURNEY_BEATS.length) {
            throw new Error(`MainQuest.replanFutureStages.stages needs exactly ${HERO_JOURNEY_BEATS.length - kept.length} future stages for the remaining Hero’s Journey beats; got ${stages.length}. Keep past and current stages, and supply one stage for each remaining beat in order.`);
        }
        if ((this.usesSubstages || this.stageRange) && stages.length !== this.stages.length - kept.length) {
            throw new Error(`MainQuest.replanFutureStages.stages needs exactly ${this.stages.length - kept.length} future stages. Keep past and current stages, and supply one outline per remaining stage in order.`);
        }
        const replanned = stages.map((stage, offset) => normalizeStage({
            ...stage,
            id: `stage_${kept.length + offset + 1}`,
            status: 'pending',
            questId: null
        }, kept.length + offset));
        if (this.usesSubstages) {
            for (const stage of replanned) {
                stage.substages = null;
                stage.currentSubstageIndex = 0;
            }
        }
        this.stages = [...kept, ...replanned];
        this.touch();
    }

    replaceEndings(endings) {
        const normalized = endings.map(normalizeEnding);
        if (!normalized.length) throw new Error(`Main quest "${this.title}" needs at least one possible ending.`);
        this.endings = normalized;
        this.touch();
    }

    addLockedFacts(facts) {
        for (const fact of textList(facts, 'Main quest lockedFacts')) {
            if (!this.lockedFacts.some(existing => existing.toLowerCase() === fact.toLowerCase())) {
                this.lockedFacts.push(fact);
            }
        }
        this.touch();
    }

    bindRole(key, boundTo, reason = '') {
        const role = this.roles.find(entry => entry.key === key);
        if (!role) {
            throw new Error(`Main quest "${this.title}" has no role "${key}". Roles: ${this.roles.map(entry => entry.key).join(', ') || 'none'}.`);
        }
        const binding = normalizeBinding(boundTo, `Main quest role "${key}".boundTo`);
        role.history.push({ from: role.boundTo, to: binding, reason: text(reason), at: new Date().toISOString() });
        role.boundTo = binding;
        this.touch();
    }

    recordOutcome(stageId, summary, worldMinute, substageId = null) {
        this.outcomeLog.push({ stageId, ...(substageId && { substageId }), summary: requireText(summary, 'Main quest outcome summary'), worldMinute: nonNegativeInteger(worldMinute, 'worldMinute') });
        this.touch();
    }

    toJSON() {
        return clone({
            id: this.id,
            title: this.title,
            playerGoal: this.playerGoal,
            premise: this.premise,
            hiddenTruth: this.hiddenTruth,
            antagonist: this.antagonist,
            roles: this.roles,
            stages: this.stages,
            ...(this.stageRange && { stageRange: this.stageRange }),
            ...(this.substageRange && { substageRange: this.substageRange }),
            followHeroJourney: this.followHeroJourney,
            currentStageIndex: this.currentStageIndex,
            lockedFacts: this.lockedFacts,
            endings: this.endings,
            reachedEnding: this.reachedEnding,
            ...(this.pendingEnding && { pendingEnding: this.pendingEnding }),
            ...(this.endingRewardQuestId && { endingRewardQuestId: this.endingRewardQuestId }),
            pressure: this.pressure,
            status: this.status,
            mode: this.mode,
            previousMainQuestId: this.previousMainQuestId,
            turnsSinceProgress: this.turnsSinceProgress,
            outcomeLog: this.outcomeLog,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt,
            completedAt: this.completedAt
        });
    }

    /** What the player may see: no hidden truth, future stages, endings or stage count. */
    toPlayerView() {
        const stage = this.currentStage;
        const substage = this.currentSubstage;
        const currentStage = this.status === 'active' && stage && !this.pendingEnding
            ? { id: stage.id, title: stage.title, objective: stage.detail?.objective || stage.title, questId: this.currentQuestStep?.questId || null }
            : null;
        if (currentStage && this.usesSubstages) {
            currentStage.currentSubstage = substage
                ? { id: substage.id, title: substage.title, objective: substage.detail?.objective || substage.title, questId: substage.questId }
                : null;
        }
        return {
            id: this.id,
            title: this.title,
            premise: this.premise,
            playerGoal: this.playerGoal,
            followHeroJourney: this.followHeroJourney,
            status: this.status,
            currentStage,
            completedStages: this.stages
                .filter(entry => entry.status === 'completed' || (!this.usesSubstages && entry.status === 'skipped'))
                .map(entry => ({ id: entry.id, title: entry.title, outcome: entry.outcome })),
            pressure: this.status === 'active' ? this.pressure.playerFacingText : '',
            reachedEnding: this.reachedEnding ? this.reachedEnding.description : null,
            previousMainQuestId: this.previousMainQuestId,
            createdAt: this.createdAt,
            completedAt: this.completedAt
        };
    }

    static get statuses() { return [...STATUSES]; }
    static get offerStates() { return [...OFFER_STATES]; }
    static normalizeRange(range, label) { return normalizeRange(range, label); }

    static getById(id) {
        return MainQuest.#instances.get(text(id)) || null;
    }

    static getAll() {
        return Array.from(MainQuest.#instances.values());
    }

    static removeById(id) {
        return MainQuest.#instances.delete(text(id));
    }

    static getActive() {
        return MainQuest.getAll().find(entry => entry.status === 'active') || null;
    }

    static findByQuestId(questId) {
        const id = text(questId);
        if (!id) return null;
        for (const mainQuest of MainQuest.#instances.values()) {
            if (mainQuest.endingRewardQuestId === id) return { mainQuest, stage: mainQuest.currentStage, endingReward: true };
            for (const stage of mainQuest.stages) {
                if (stage.questId === id) return { mainQuest, stage };
                const substage = stage.substages?.find(entry => entry.questId === id);
                if (substage) return { mainQuest, stage, substage };
            }
        }
        return null;
    }

    static getOffer() {
        return { ...MainQuest.#offer };
    }

    static setOffer({ state, followUpOf = null } = {}) {
        if (!OFFER_STATES.includes(state)) {
            throw new Error(`Main quest offer state "${state}" is invalid. Use one of: ${OFFER_STATES.join(', ')}.`);
        }
        const followUp = text(followUpOf) || null;
        if (followUp && !MainQuest.getById(followUp)) {
            throw new Error(`Main quest offer followUpOf "${followUp}" does not match a saved main quest.`);
        }
        MainQuest.#offer = { state, followUpOf: followUp };
    }

    /** New game: no main quests, and the start popup is due. */
    static reset() {
        MainQuest.#instances.clear();
        MainQuest.#offer = { state: 'pending', followUpOf: null };
    }

    static clear() {
        MainQuest.reset();
    }

    static serializeAll() {
        return {
            offer: MainQuest.getOffer(),
            mainQuests: Object.fromEntries(MainQuest.getAll().map(entry => [entry.id, entry.toJSON()]))
        };
    }

    /** Older saves have no payload: the popup is due once, as for a new game. */
    static loadAll(payload = null) {
        MainQuest.reset();
        if (payload === null || payload === undefined) {
            return;
        }
        if (typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('mainQuests.json must be an object with offer and mainQuests.');
        }
        const records = payload.mainQuests ?? {};
        if (!records || typeof records !== 'object' || Array.isArray(records)) {
            throw new Error('mainQuests.json mainQuests must be an object map keyed by main quest id.');
        }
        const ordered = Object.entries(records).sort(([, left], [, right]) =>
            (left?.status === 'active' ? 1 : 0) - (right?.status === 'active' ? 1 : 0));
        for (const [id, record] of ordered) {
            if (!record || typeof record !== 'object' || Array.isArray(record)) {
                throw new Error(`mainQuests.json entry "${id}" must be an object.`);
            }
            new MainQuest({ ...record, id: text(record.id) || id });
        }
        const offer = payload.offer ?? { state: 'pending', followUpOf: null };
        MainQuest.setOffer(offer);
    }
}

module.exports = MainQuest;
