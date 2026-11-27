const { parseExactXmlRoot } = require('./TinyBrainPromptParsers.js');
const Utils = require('./Utils.js');
const { ValidationIssueCollector } = require('./ResponseValidation.js');

// Private reasoning checkpoints between the gate and compact synthesis.
const FACTION_HOUSEKEEPING_SECTIONS = Object.freeze([
    'pendingDevelopments',
    'awareness',
    'factionInvolvement',
    'roles',
    'supportAssessment',
    'existingFactionFit',
    'newFactionProposals',
    'futureActivities',
    'continuityCheck'
]);

function children(node) {
    return Array.from(node.childNodes).filter(child => child.nodeType === 1);
}

function fieldPath(node) {
    const parent = node.parentNode;
    if (!parent || parent.nodeType !== 1) return node.tagName;
    const siblings = children(parent).filter(child => child.tagName === node.tagName);
    const suffix = siblings.length > 1 ? `[${siblings.indexOf(node) + 1}]` : '';
    return `${fieldPath(parent)}/${node.tagName}${suffix}`;
}

function requireFields(node, names, optionalNames = [], issues) {
    const elements = children(node);
    const path = fieldPath(node);
    if (node.attributes.length) {
        issues.add(new Error(`${path} has XML attributes. Replace them with the documented child fields.`));
    }
    if (Array.from(node.childNodes).some(child => (
        (child.nodeType === 3 || child.nodeType === 4) && child.nodeValue.trim()
    ))) {
        issues.add(new Error(`${path} has text outside its fields. Put that text inside the appropriate child field.`));
    }
    for (const unexpected of elements.filter(child => !names.includes(child.tagName))) {
        issues.add(new Error(`${path}/${unexpected.tagName} is unexpected. Remove it; allowed fields are ${names.map(name => `<${name}>`).join(', ')}.`));
    }
    for (const name of names) {
        const count = elements.filter(child => child.tagName === name).length;
        if (count > 1) {
            issues.add(new Error(`${path}/${name} is duplicated. Keep exactly one <${name}> field.`));
        }
        if (!optionalNames.includes(name) && count === 0) {
            issues.add(new Error(`${path}/${name} is missing. Add exactly one <${name}> field.`));
        }
    }
    return names.map(name => {
        const matching = elements.filter(child => child.tagName === name);
        return matching.length === 1 ? matching[0] : undefined;
    });
}

function requireText(node, issues, { optional = false } = {}) {
    if (!node) return undefined;
    if (issues) return issues.capture(() => requireText(node, undefined, { optional }));
    const path = fieldPath(node);
    if (node.attributes.length || children(node).length) {
        throw new Error(`${path} must contain text only. Remove attributes and nested elements.`);
    }
    if (!node.textContent.trim()) {
        if (optional) return undefined;
        throw new Error(`${path} is empty. Supply the required text.`);
    }
    return node.textContent.trim();
}

function parseRoot(response, name, options) {
    const parsed = parseExactXmlRoot(response, name, options);
    const root = Utils.parseXmlDocumentStrict(parsed.value, 'text/xml').documentElement;
    if (root.tagName !== name) throw new Error(`Faction housekeeping requires exact root <${name}>.`);
    return { parsed, root };
}

const TRIGGER_STATUSES = ['activated', 'nearly activated', 'not activated', 'missed'];

function readEvidenceReferences(node, allowed, issues) {
    const references = new Set();
    for (const field of requireList(node, 'reference', issues)) {
        const reference = requireText(field, issues);
        if (reference === undefined) continue;
        if (!allowed.has(reference)) {
            issues.add(new Error(`${fieldPath(field)} "${reference}" is unknown. Use an exact reference supplied in the review evidence.`));
        } else if (references.has(reference)) {
            issues.add(new Error(`${fieldPath(field)} "${reference}" is duplicated. Cite each source once per list.`));
        } else {
            references.add(reference);
        }
    }
    return references;
}

function parseFactionHousekeepingGate(response, context) {
    if (!Array.isArray(context?.reviewFactions) || !Array.isArray(context.evidenceReferences)
        || !Array.isArray(context.freshEvidenceReferences)) {
        throw new TypeError('Faction gate parser requires the review roster and allowed and fresh evidence references.');
    }
    const { reviewFactions, evidenceReferences, freshEvidenceReferences, worldTimeMinutes } = context;
    const roster = new Map(reviewFactions.map(faction => [faction.id, faction]));
    const allowed = new Set(evidenceReferences);
    const fresh = new Set(freshEvidenceReferences);
    const { parsed, root } = parseRoot(response, 'factionHousekeepingGate');
    const issues = new ValidationIssueCollector();
    const [factionsNode] = requireFields(root, ['factions'], [], issues);
    const acceptedFactions = new Map();

    for (const node of requireList(factionsNode, 'faction', issues)) {
        const [factionField, evidenceField, referencesNode, triggersNode] = requireFields(
            node, ['factionRef', 'evidence', 'references', 'triggers'], ['references', 'triggers'], issues
        );
        const factionRef = requireText(factionField, issues);
        requireText(evidenceField, issues);
        const references = readEvidenceReferences(referencesNode, allowed, issues);
        if (factionRef === undefined) continue;
        const faction = roster.get(factionRef);
        if (!faction) {
            issues.add(new Error(`${fieldPath(factionField)} "${factionRef}" is unknown. Use an exact faction ID from the trigger inventory.`));
            continue;
        }
        if (acceptedFactions.has(factionRef)) {
            issues.add(new Error(`${fieldPath(factionField)} "${factionRef}" is duplicated. Return exactly one assessment for each faction.`));
            continue;
        }

        const suppliedTriggers = new Map(faction.triggers.map(trigger => [trigger.id, trigger]));
        const consumed = new Set(faction.consumedStandingEvidence);
        const acceptedTriggers = new Map();
        acceptedFactions.set(factionRef, acceptedTriggers);
        for (const triggerNode of requireList(triggersNode, 'trigger', issues)) {
            const [idField, statusField, triggerSourcesNode] = requireFields(
                triggerNode, ['triggerId', 'status', 'references'], ['references'], issues
            );
            const triggerId = requireText(idField, issues);
            const status = requireText(statusField, issues);
            const triggerReferences = readEvidenceReferences(triggerSourcesNode, allowed, issues);
            if (triggerId === undefined) continue;
            const trigger = suppliedTriggers.get(triggerId);
            if (!trigger) {
                issues.add(new Error(`${fieldPath(idField)} "${triggerId}" is unknown for ${factionRef}. Use an exact trigger ID listed for this faction.`));
                continue;
            }
            if (acceptedTriggers.has(triggerId)) {
                issues.add(new Error(`${fieldPath(idField)} "${triggerId}" is duplicated for ${factionRef}. Return exactly one label for each trigger.`));
                continue;
            }
            const standing = trigger.standing === true;
            const row = { factionRef, triggerId, status, condition: trigger.condition, standing };
            acceptedTriggers.set(triggerId, row);
            if (status === undefined) continue;
            if (!TRIGGER_STATUSES.includes(status)) {
                issues.add(new Error(`${fieldPath(statusField)} "${status}" is invalid. Use activated, nearly activated, not activated, or missed.`));
                continue;
            }

            const closingMinute = trigger.closesAtWorldMinute;
            const hasClosingTime = Number.isSafeInteger(closingMinute) && Number.isFinite(worldTimeMinutes);
            const timeElapsed = hasClosingTime && worldTimeMinutes >= closingMinute;
            if (timeElapsed && status !== 'missed') {
                issues.add(new Error(`${fieldPath(statusField)} for ${factionRef}/${triggerId} must be missed because its closing minute ${closingMinute} has arrived or passed at world minute ${worldTimeMinutes}. Cite world_time in the trigger's references and explain the closure in the faction's evidence sentence.`));
            }
            if (status === 'missed') {
                if (standing) {
                    issues.add(new Error(`${fieldPath(statusField)} for ${factionRef}/${triggerId} cannot be missed because the standing trigger has no closing window. Use activated, nearly activated, or not activated according to the evidence.`));
                }
                if (timeElapsed && !triggerReferences.has('world_time')) {
                    issues.add(new Error(`${fieldPath(triggerNode)}/references for this missed trigger must cite world_time to support its elapsed closing minute.`));
                } else if (!triggerReferences.size) {
                    issues.add(new Error(`${fieldPath(triggerNode)}/references is required for missed. Cite a supplied source for this trigger that establishes its opportunity expired or became impossible, or use another supported label.`));
                } else if (hasClosingTime && !timeElapsed && triggerReferences.size === 1 && triggerReferences.has('world_time')) {
                    issues.add(new Error(`${fieldPath(triggerNode)}/references cites only world_time before the closing minute. Cite evidence of a different closure or choose another supported label.`));
                }
            } else if (status !== 'not activated' && !references.size && !triggerReferences.size) {
                issues.add(new Error(`${fieldPath(triggerNode)}/references needs a supplied source for ${status}. Cite evidence in the faction or trigger references, or mark the trigger not activated when evidence is insufficient.`));
            }
            if (standing && status === 'activated') {
                row.freshReferences = [...triggerReferences].filter(reference => fresh.has(reference) && !consumed.has(reference));
                if (!row.freshReferences.length) {
                    issues.add(new Error(`${fieldPath(triggerNode)}/references for the standing trigger needs a fresh, unconsumed source showing direct organizational involvement. Cite that source here or choose another supported label.`));
                }
            }
        }
        for (const triggerId of suppliedTriggers.keys()) {
            if (!acceptedTriggers.has(triggerId)) {
                issues.add(new Error(`${fieldPath(node)}/triggers is missing ${factionRef}/${triggerId}. Return one <trigger> row with that exact ID and its label.`));
            }
        }
    }
    if (factionsNode) {
        for (const factionRef of roster.keys()) {
            if (!acceptedFactions.has(factionRef)) {
                issues.add(new Error(`${fieldPath(factionsNode)} is missing ${factionRef}. Return one <faction> row with that exact ID, even when it has no triggers.`));
            }
        }
    }
    issues.throwIfAny();

    const firstReviewFactionIds = [];
    const triggers = [];
    const standingSources = [];
    for (const faction of reviewFactions) {
        if (faction.firstReview) firstReviewFactionIds.push(faction.id);
        for (const { id } of faction.triggers) {
            const { freshReferences = [], ...row } = acceptedFactions.get(faction.id).get(id);
            if (row.status !== 'activated' && row.status !== 'missed') continue;
            triggers.push(row);
            for (const reference of freshReferences) standingSources.push({ factionRef: faction.id, reference });
        }
    }
    return {
        value: { firstReviewFactionIds, triggers, standingSources, hasWork: firstReviewFactionIds.length > 0 || triggers.length > 0 },
        normalizedResponse: parsed.normalizedResponse
    };
}

function requireList(node, itemName, issues) {
    if (!node) return [];
    const elements = children(node);
    if (node.attributes.length || elements.some(child => child.tagName !== itemName)
        || Array.from(node.childNodes).some(child => (
            (child.nodeType === 3 || child.nodeType === 4) && child.nodeValue.trim()
        ))) {
        issues.add(new Error(`${fieldPath(node)} has invalid list content. Use only <${itemName}> children, or leave the list empty.`));
    }
    return elements.filter(child => child.tagName === itemName);
}

/** Strict syntax boundary for one qualitative worksheet section; no world effects. */
function parseFactionHousekeepingSection(response, sectionName) {
    if (!FACTION_HOUSEKEEPING_SECTIONS.includes(sectionName)) {
        throw new Error(`Unknown faction housekeeping section: ${sectionName}`);
    }
    const { parsed, root } = parseRoot(response, sectionName);
    const issues = new ValidationIssueCollector();
    const [assessment, entries] = requireFields(root, ['assessment', 'entries'], ['entries'], issues);
    requireText(assessment, issues);
    for (const entry of requireList(entries, 'entry', issues)) {
        const [references, finding, recommendation] = requireFields(
            entry, ['references', 'finding', 'recommendation'], ['references'], issues
        );
        for (const reference of requireList(references, 'reference', issues)) {
            requireText(reference, issues);
        }
        requireText(finding, issues);
        requireText(recommendation, issues);
    }
    issues.throwIfAny();
    return parsed;
}

function readActivityFields(fields, issues) {
    const [conditionField, closingField, closingMinuteField, roleField, planField, stepsNode, constraintsField] = fields;
    const optional = { optional: true };
    const condition = requireText(conditionField, issues, optional);
    const closingCondition = requireText(closingField, issues, optional);
    const minuteText = requireText(closingMinuteField, issues, optional);
    let closesAtWorldMinute;
    if (minuteText !== undefined) {
        closesAtWorldMinute = Number(minuteText);
        if (!/^\+?\d+$/.test(minuteText) || !Number.isSafeInteger(closesAtWorldMinute)) {
            issues.add(new Error(`${fieldPath(closingMinuteField)} must be a nonnegative integer in canonical world minutes. Supply a whole minute, or omit the field when there is no exact time boundary.`));
        }
    }
    const role = requireText(roleField, issues, optional);
    const plan = requireText(planField, issues, optional);
    const awarenessConstraints = requireText(constraintsField, issues, optional);
    const nextSteps = stepsNode && requireList(stepsNode, 'step', issues).map(field => requireText(field, issues));
    if (stepsNode && !nextSteps.length) {
        issues.add(new Error(`${fieldPath(stepsNode)} is empty. Add at least one <step> for a planned activity, or omit all plan guidance for a watch-only activity.`));
    }
    return Object.fromEntries(Object.entries({ condition, closingCondition, closesAtWorldMinute, role, plan, nextSteps, awarenessConstraints })
        .filter(([, value]) => value !== undefined));
}

const ACTIVITY_FIELDS = ['condition', 'closingCondition', 'closesAtWorldMinute', 'role', 'plan', 'nextSteps', 'awarenessConstraints'];
const GUIDANCE_FIELDS = ['role', 'plan', 'nextSteps', 'awarenessConstraints'];

function checkGuidance(node, activity, issues) {
    if (!GUIDANCE_FIELDS.some(name => Object.hasOwn(activity, name))) return;
    const missing = GUIDANCE_FIELDS.filter(name => !Object.hasOwn(activity, name));
    if (missing.length) {
        issues.add(new Error(`${fieldPath(node)} has incomplete plan guidance. Supply ${missing.map(name => `<${name}>`).join(', ')} with the other plan fields, or omit all plan guidance.`));
    }
}

function readBasis(node, firstReviews, eligibleTriggers, issues) {
    if (!node) return undefined;
    const [factionField, triggerField] = requireFields(node, ['factionRef', 'triggerId'], ['triggerId'], issues);
    const factionRef = requireText(factionField, issues);
    const triggerId = requireText(triggerField, issues, { optional: true });
    if (factionRef === undefined) return undefined;
    if (triggerId === undefined) {
        if (!firstReviews.has(factionRef)) {
            issues.add(new Error(`${fieldPath(node)}/factionRef "${factionRef}" has no accepted first review. Use an accepted first-review faction without a triggerId, or name an eligible factionRef and triggerId pair.`));
        }
        return { factionRef };
    }
    if (!eligibleTriggers.get(factionRef)?.has(triggerId)) {
        issues.add(new Error(`${fieldPath(node)}/triggerId "${triggerId}" is out of scope for ${factionRef}. Use an activated or missed trigger listed in the accepted scope.`));
    }
    return { factionRef, triggerId };
}

function requireProspectiveCondition(node, condition, priorCondition, issues) {
    if (condition === undefined) {
        issues.add(new Error(`${fieldPath(node)}/condition is missing. Supply a concrete prospective condition for the next review.`));
        return;
    }
    const compare = text => text.toLowerCase().replace(/\s+/g, ' ');
    if (priorCondition && compare(condition) === compare(priorCondition)) {
        issues.add(new Error(`${fieldPath(node)}/condition repeats the reviewed trigger condition. Specify a fresh prospective condition, or use close to retire the reviewed trigger.`));
    }
}

/** Parse compact, unapplied writes bound to the accepted review scope. */
function parseFactionHousekeepingProposal(response, knownFactions, scope) {
    if (!Array.isArray(knownFactions)) {
        throw new TypeError('Known factions must be an array of faction IDs or records with IDs.');
    }
    if (!Array.isArray(scope?.firstReviewFactionIds) || !Array.isArray(scope.triggers)) {
        throw new TypeError('Faction proposal parser requires the accepted gate scope.');
    }
    const knownIds = new Set(knownFactions.map(faction => {
        const id = typeof faction === 'string' ? faction : faction?.id;
        if (typeof id !== 'string' || !id.trim()) {
            throw new TypeError('Every known faction requires a nonblank ID.');
        }
        return id.trim();
    }));
    const firstReviews = new Set(scope.firstReviewFactionIds);
    const eligibleTriggers = new Map();
    for (const trigger of scope.triggers) {
        if (!eligibleTriggers.has(trigger.factionRef)) eligibleTriggers.set(trigger.factionRef, new Map());
        eligibleTriggers.get(trigger.factionRef).set(trigger.triggerId, trigger);
    }
    const { parsed, root } = parseRoot(response, 'factionHousekeepingProposal', { allowEmptyRoot: true });
    const issues = new ValidationIssueCollector();
    const names = ['newFactions', 'triggerDispositions', 'activities'];
    const [newFactionsNode, dispositionsNode, activitiesNode] = requireFields(root, names, names, issues);
    const drafts = new Map();
    const draftPattern = /^draft:[A-Za-z0-9][A-Za-z0-9_-]*$/;
    let draftIdentitiesComplete = children(root).filter(node => node.tagName === 'newFactions').length <= 1;
    const newFactions = requireList(newFactionsNode, 'faction', issues).map(node => {
        const fields = requireFields(node, ['localRef', 'name', 'concept', 'basis'], [], issues);
        const [localRef, name, concept] = fields.slice(0, 3).map(field => requireText(field, issues));
        const basis = readBasis(fields[3], firstReviews, eligibleTriggers, issues);
        if (localRef === undefined) draftIdentitiesComplete = false;
        const draft = { localRef, name, concept, basis };
        if (localRef !== undefined && !draftPattern.test(localRef)) {
            issues.add(new Error(`${fieldPath(node)}/localRef has an invalid draft reference. Use draft:label with letters, digits, hyphens or underscores, starting the label with a letter or digit.`));
        } else if (localRef !== undefined && (drafts.has(localRef) || knownIds.has(localRef))) {
            issues.add(new Error(`${fieldPath(node)}/localRef "${localRef}" is duplicate or conflicts with an existing faction. Use a unique draft:label reference.`));
        } else if (localRef !== undefined) {
            drafts.set(localRef, draft);
        }
        return draft;
    });

    const disposedTriggers = new Map();
    const dispositions = requireList(dispositionsNode, 'triggerDisposition', issues).map(node => {
        const fields = requireFields(node, ['factionRef', 'triggerId', 'disposition', ...ACTIVITY_FIELDS], ACTIVITY_FIELDS, issues);
        const [factionRef, triggerId, disposition] = fields.slice(0, 3).map(field => requireText(field, issues));
        const activity = readActivityFields(fields.slice(3), issues);
        const eligible = eligibleTriggers.get(factionRef)?.get(triggerId);
        if (factionRef !== undefined && triggerId !== undefined) {
            if (!eligible) {
                issues.add(new Error(`${fieldPath(node)}/triggerId "${triggerId}" is out of scope for ${factionRef}. Include a disposition only for an activated or missed trigger listed in the accepted scope.`));
            } else {
                if (!disposedTriggers.has(factionRef)) disposedTriggers.set(factionRef, new Set());
                const used = disposedTriggers.get(factionRef);
                if (used.has(triggerId)) {
                    issues.add(new Error(`${fieldPath(node)}/triggerId "${triggerId}" is duplicated for ${factionRef}. Give each reviewed trigger exactly one disposition.`));
                }
                used.add(triggerId);
            }
        }
        if (disposition === 'close') {
            if (Object.keys(activity).length) {
                issues.add(new Error(`${fieldPath(node)} closes the trigger. Remove condition, closing fields and plan guidance, or use retain or replace with a fresh condition.`));
            }
        } else if (disposition === 'replace' || disposition === 'retain') {
            if (eligible?.standing) {
                issues.add(new Error(`${fieldPath(node)}/disposition for ${factionRef}/${triggerId} must be close. Use a separate activity with this trigger as its basis to add a specific prospective condition.`));
            }
            requireProspectiveCondition(node, activity.condition, eligible?.condition, issues);
            checkGuidance(node, activity, issues);
        } else if (disposition !== undefined) {
            issues.add(new Error(`${fieldPath(node)}/disposition "${disposition}" is invalid. Use close, replace, or retain.`));
        }
        return { factionRef, triggerId, disposition, ...activity };
    });
    if (children(root).filter(node => node.tagName === 'triggerDispositions').length <= 1) {
        for (const { factionRef, triggerId } of scope.triggers) {
            if (!disposedTriggers.get(factionRef)?.has(triggerId)) {
                issues.add(new Error(`${fieldPath(root)}/triggerDispositions is missing ${factionRef}/${triggerId}. Give this reviewed trigger one close, replace or retain disposition.`));
            }
        }
    }

    const plannedDrafts = new Set();
    const activities = requireList(activitiesNode, 'activity', issues).map(node => {
        const fields = requireFields(node, ['factionRef', 'basis', ...ACTIVITY_FIELDS], ACTIVITY_FIELDS.slice(1), issues);
        const factionRef = requireText(fields[0], issues);
        const basis = readBasis(fields[1], firstReviews, eligibleTriggers, issues);
        const activity = readActivityFields(fields.slice(2), issues);
        const origin = eligibleTriggers.get(basis?.factionRef)?.get(basis?.triggerId);
        if (activity.condition !== undefined) requireProspectiveCondition(node, activity.condition, origin?.condition, issues);
        else if (fields[2]) requireProspectiveCondition(node, undefined, undefined, issues);
        checkGuidance(node, activity, issues);
        const draft = drafts.get(factionRef);
        if (draft?.basis && basis) {
            if (basis.factionRef !== draft.basis.factionRef || basis.triggerId !== draft.basis.triggerId) {
                issues.add(new Error(`${fieldPath(node)}/basis must match the basis declared for ${factionRef}. Copy its accepted factionRef and optional triggerId.`));
            } else if (activity.plan !== undefined) {
                plannedDrafts.add(factionRef);
            }
        } else if (knownIds.has(factionRef) && basis && factionRef !== basis.factionRef) {
            issues.add(new Error(`${fieldPath(node)}/basis names ${basis.factionRef}, but the activity is for ${factionRef}. Use an accepted basis for the faction that owns the activity.`));
        } else if (factionRef !== undefined && !draft && !knownIds.has(factionRef) && (draftIdentitiesComplete || !factionRef.startsWith('draft:'))) {
            issues.add(new Error(`${fieldPath(node)}/factionRef "${factionRef}" is unknown. Use an exact supplied faction ID or a localRef declared in newFactions.`));
        }
        return { factionRef, basis, ...activity };
    });
    if (children(root).filter(node => node.tagName === 'activities').length <= 1) {
        for (const [localRef, draft] of drafts) {
            if (draft.basis && !plannedDrafts.has(localRef)) {
                issues.add(new Error(`${fieldPath(root)}/activities has no matching initial plan for ${localRef}. Add an <activity> with that factionRef, the same basis and complete plan guidance.`));
            }
        }
    }
    issues.throwIfAny();
    return { ...parsed, proposal: { newFactions, dispositions, activities } };
}

/** Return the accepted synthesis, or the local empty result after a gate-only review. */
function buildFactionHousekeepingProposal({ assignments, checkpointValues } = {}) {
    const scope = assignments?.factionHousekeepingScope;
    if (typeof scope?.hasWork !== 'boolean' || !Array.isArray(checkpointValues)) {
        throw new Error('Faction housekeeping finalization requires an accepted gate assessment.');
    }
    if (!scope.hasWork) {
        if (checkpointValues.length !== 1) throw new Error('An empty faction review scope must stop after its gate assessment.');
        return '<factionHousekeepingProposal/>';
    }
    if (checkpointValues.length !== FACTION_HOUSEKEEPING_SECTIONS.length + 2) {
        throw new Error('A scoped faction review requires a gate, nine worksheet answers and a final synthesis.');
    }
    const synthesis = checkpointValues.at(-1)?.value;
    if (typeof synthesis !== 'string' || !synthesis.trim()) {
        throw new Error('Faction housekeeping finalization requires the accepted synthesis XML.');
    }
    return synthesis;
}

module.exports = {
    FACTION_HOUSEKEEPING_SECTIONS,
    parseFactionHousekeepingGate,
    parseFactionHousekeepingSection,
    parseFactionHousekeepingProposal,
    buildFactionHousekeepingProposal
};
