function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireText(value, path) {
    if (typeof value !== 'string' || !value.trim()) {
        throw new TypeError(`${path} requires nonblank text.`);
    }
    return value.trim();
}

function requireFactionId(value, path, knownIds) {
    const factionId = requireText(value, path);
    if (factionId.startsWith('draft:') || knownIds.has(factionId)) {
        throw new Error(`${path} requires a unique actual faction ID. Replace ${factionId} with the canonical ID or remove the duplicate.`);
    }
    knownIds.add(factionId);
    return factionId;
}

const GUIDANCE_FIELDS = ['role', 'plan', 'nextSteps', 'awarenessConstraints'];

function normalizeGuidance(value, path) {
    const role = requireText(value.role, `${path}.role`);
    const plan = requireText(value.plan, `${path}.plan`);
    if (!Array.isArray(value.nextSteps) || !value.nextSteps.length) {
        throw new TypeError(`${path}.nextSteps requires a list with at least one nonblank next step.`);
    }
    const nextSteps = value.nextSteps.map((step, index) => requireText(step, `${path}.nextSteps[${index}]`));
    const awarenessConstraints = requireText(value.awarenessConstraints, `${path}.awarenessConstraints`);
    return { role, plan, nextSteps, awarenessConstraints };
}

function normalizeActivity(activity, path, triggerIds) {
    if (!isRecord(activity)) throw new TypeError(`${path} requires an activity object.`);
    const id = requireText(activity.id, `${path}.id`);
    if (id !== activity.id || !/^faction_trigger_[1-9]\d*$/.test(id)
        || !Number.isSafeInteger(Number(id.slice('faction_trigger_'.length))) || triggerIds.has(id)) {
        throw new Error(`${path}.id requires a unique allocated faction trigger ID. Use its original faction_trigger_N ID and remove duplicates.`);
    }
    triggerIds.add(id);
    const condition = requireText(activity.condition, `${path}.condition`);
    const result = { id, condition };
    if (Object.hasOwn(activity, 'closingCondition')) {
        result.closingCondition = requireText(activity.closingCondition, `${path}.closingCondition`);
    }
    if (Object.hasOwn(activity, 'closesAtWorldMinute')) {
        if (!Number.isSafeInteger(activity.closesAtWorldMinute) || activity.closesAtWorldMinute < 0) {
            throw new TypeError(`${path}.closesAtWorldMinute requires a nonnegative safe integer. Supply the canonical world minute or omit the field.`);
        }
        result.closesAtWorldMinute = activity.closesAtWorldMinute;
    }
    if (GUIDANCE_FIELDS.some(key => Object.hasOwn(activity, key))) {
        Object.assign(result, normalizeGuidance(activity, path));
    }
    return result;
}

function normalizeFactionHousekeepingState(value = null) {
    if (value === null || value === undefined) {
        value = { factionPlans: [] };
    }
    if (!isRecord(value) || !Array.isArray(value.factionPlans)) {
        throw new TypeError('Faction housekeeping state requires a factionPlans array.');
    }
    const planFactionIds = new Set();
    const triggerIds = new Set();
    const factionPlans = value.factionPlans.map((plan, index) => {
        const path = `factionPlans[${index}]`;
        if (!isRecord(plan)) throw new TypeError(`${path} requires a plan object.`);
        const factionRef = requireFactionId(plan.factionRef, `${path}.factionRef`, planFactionIds);
        if (!Object.hasOwn(plan, 'activities')) return { factionRef, ...normalizeGuidance(plan, path) };
        if (!Array.isArray(plan.activities) || GUIDANCE_FIELDS.some(key => Object.hasOwn(plan, key))) {
            throw new TypeError(`${path} requires either a legacy plan or an activities array. Put trigger-specific guidance inside each activity.`);
        }
        return { factionRef, activities: plan.activities.map((activity, index) => normalizeActivity(activity, `${path}.activities[${index}]`, triggerIds)) };
    });
    const reviewMarkers = Object.hasOwn(value, 'reviewedFactionIds') ? value.reviewedFactionIds : [];
    if (!Array.isArray(reviewMarkers)) throw new TypeError('Faction review markers require a reviewedFactionIds array.');
    const reviewedIds = new Set();
    const reviewedFactionIds = reviewMarkers.map((id, index) => requireFactionId(id, `reviewedFactionIds[${index}]`, reviewedIds));
    const evidence = Object.hasOwn(value, 'consumedStandingEvidence') ? value.consumedStandingEvidence : {};
    if (!isRecord(evidence)) throw new TypeError('Consumed standing evidence requires a map keyed by canonical faction ID.');
    const evidenceFactionIds = new Set();
    const consumedStandingEvidence = Object.fromEntries(Object.entries(evidence).map(([id, entries]) => {
        const path = `consumedStandingEvidence.${id}`;
        const factionId = requireFactionId(id, path, evidenceFactionIds);
        if (!Array.isArray(entries) || !entries.length) {
            throw new TypeError(`${path} requires a nonempty list of source receipts. Omit the faction key when no receipts are pending.`);
        }
        const references = new Set();
        const receipts = entries.map((receipt, index) => {
            const receiptPath = `${path}[${index}]`;
            if (!isRecord(receipt)) throw new TypeError(`${receiptPath} requires a source receipt object.`);
            const reference = requireText(receipt.reference, `${receiptPath}.reference`);
            if (references.has(reference)) throw new Error(`${receiptPath}.reference duplicates ${reference}. Keep one receipt per source reference.`);
            references.add(reference);
            const turnId = requireText(receipt.turnId, `${receiptPath}.turnId`);
            return { reference, turnId };
        });
        return [factionId, receipts];
    }));
    const lastReviewedTurnId = value.lastReviewedTurnId ?? null;
    const lastReviewedTurnTimestamp = value.lastReviewedTurnTimestamp ?? null;
    if (lastReviewedTurnId !== null && (typeof lastReviewedTurnId !== 'string' || !lastReviewedTurnId.trim())) {
        throw new TypeError('Faction review boundary requires a nonblank turn ID or null.');
    }
    if (lastReviewedTurnTimestamp !== null && (typeof lastReviewedTurnTimestamp !== 'string'
        || !Number.isFinite(Date.parse(lastReviewedTurnTimestamp)))) {
        throw new TypeError('Faction review boundary requires a valid timestamp or null.');
    }
    return { factionPlans, reviewedFactionIds, consumedStandingEvidence, lastReviewedTurnId, lastReviewedTurnTimestamp };
}

function retainFactionHousekeepingRecords(state, keepFaction) {
    return {
        ...state,
        factionPlans: state.factionPlans.filter(plan => keepFaction(plan.factionRef)),
        reviewedFactionIds: state.reviewedFactionIds.filter(keepFaction),
        consumedStandingEvidence: Object.fromEntries(Object.entries(state.consumedStandingEvidence)
            .filter(([factionRef]) => keepFaction(factionRef)))
    };
}

function isNarrativeFactionPlan(plan) {
    return Boolean(plan) && (Array.isArray(plan.activities)
        ? plan.activities.some(activity => Boolean(activity.plan)) : Boolean(plan.plan));
}

class FactionHousekeepingPublicationError extends Error {
    constructor(cause) {
        super(`Faction housekeeping committed. Its context notification failed: ${cause.message}`, { cause });
        this.name = 'FactionHousekeepingPublicationError';
        if (cause.committedOperationId) this.committedOperationId = cause.committedOperationId;
    }
}

module.exports = {
    normalizeFactionHousekeepingState, retainFactionHousekeepingRecords,
    isNarrativeFactionPlan, FactionHousekeepingPublicationError
};
