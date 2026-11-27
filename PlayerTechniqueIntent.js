'use strict';
const Technique = require('./Technique.js');
const TechniqueService = require('./TechniqueService.js');
const Utils = require('./Utils.js');
const Player = require('./Player.js');
const Thing = require('./Thing.js');
const { parseTechniqueOperation, getTechniqueCreationInstructions, rejectedTechniqueInvocation } = require('./TechniquePrompt.js');
const { compactTechniqueActorFacts } = require('./TechniquePromptContext.js');
const { buildTechniqueCatalogueOutlineGroups } = require('./TechniqueSelectionContext.js');
const elements = node => Array.from(node?.childNodes || []).filter(child => child.nodeType === 1);
const value = (node, key) => elements(node).find(child => child.tagName === key)?.textContent?.trim();

function getPlayerTechniqueAuthoringInstructions({ disciplinePolicy = null } = {}) {
    const parent = disciplinePolicy ? 'the exact profile disciplineId' : 'its existing disciplineId or new metadata';
    return `Identify concrete practiced spells, maneuvers and other discipline techniques in the player's committed action before outcome brainstorming. Ordinary dialogue, movement and ordinary weapon attacks do not become techniques; a detail-selection checkpoint returns an empty techniqueSelections element when no technique facts are needed.
Using an owned capability to manipulate or retrieve an inanimate object outside combat is an ordinary action. If the attempt is uncertain, use an ordinary unopposed skill or attribute check and name the exact intended object in its intent. Respect the capability's established limits and narrate only the supported physical outcome for ordinary event checks to record. Do not send an item or scenery ID as a technique target or substitute a creature for the object.
Resolve a technique through useTechnique (standard) or a technique resolution-plan entry (TinyBrain) before prose; never resolve its effects again as ordinary attacks/checks. For a self technique specify the acting character and omit targets. If an action activates a self buff and then attacks, plan the activation separately before the ordinary attack. An active buff needs no second activation. Reuse available techniques or a relevant public catalogue identity. The catalogue lookup gives exact IDs, names and stored short descriptions only; selecting an exact ID uses full canonical mechanics on the server. Do not invent omitted catalogue mechanics. Catalogue discovery uses discoveryIntent, with no repeated mechanics. Qualified novel attempts use one enclosing discipline group with ${parent}, containing exactly one technique/candidate. Never repeat disciplineId in the child or use sibling candidateDiscipline. The engine assigns new IDs and preserves them through correction retries. Native useTechnique supplies the identical XML group as a disciplineXml string; XML plans contain discipline directly. The engine supplies known provenance and fresh revision 1. A new canonical ID is available only after the engine returns its receipt. In one batch, do not repeat a new candidate to represent another use of that same technique; execute it first, then reference the returned canonical ID for follow-up attempts in a later tool round or plan. A recognized rejected technique cannot be omitted, changed into a different technique or replaced by prose-only effects. An attempted technique remains a technique when the actor is dead/disabled; the engine reports that blocker.\n` + getTechniqueCreationInstructions({ disciplinePolicy });
}

function getPlayerTechniqueAuthoringContext(actors, { sharedTechniqueContext = null } = {}) {
    if (sharedTechniqueContext !== null && (!Array.isArray(sharedTechniqueContext.actors)
        || !Array.isArray(sharedTechniqueContext.formulaVariableSchema) || !sharedTechniqueContext.balancePolicies)) {
        throw new TypeError('Shared technique context requires compact actors, formula variable schema and balance policies.');
    }
    const sharedActors = new Map((sharedTechniqueContext?.actors || []).map(actor => [actor.actorId, actor]));
    const missingActors = actors.filter(actor => !sharedActors.has(actor.id));
    const techniqueContext = TechniqueService.getCompactPromptContext(missingActors);
    const actorContexts = [...actors.filter(actor => sharedActors.has(actor.id)).map(actor => sharedActors.get(actor.id)), ...techniqueContext.actors];
    const accessible = new Set(actorContexts.flatMap(context => context.disciplineAccess.map(entry => entry.id)));
    return {
        actors: actors.map(actor => compactTechniqueActorFacts({ id: actor.id, name: actor.name, class: actor.class, race: actor.race, description: actor.description, health: actor.health, maxHealth: actor.maxHealth, isDead: actor.isDead, isDisabled: actor.isDisabled, abilities: actor.getAbilities(), needBars: actor.getNeedBars({ scope: 'active' }) }, { includeFormulaFacts: false })),
        ...(missingActors.length || sharedTechniqueContext === null ? { techniqueContext } : {}),
        catalog: { disciplines: buildTechniqueCatalogueOutlineGroups({
            definitions: TechniqueService.getDefinitions().filter(definition => !definition.provenance?.private && definition.disciplineIds.some(id => accessible.has(id))),
            disciplines: TechniqueService.getDisciplines().filter(discipline => accessible.has(discipline.id))
        }).filter(group => group.techniques.length) }
    };
}

function createPlayerTechniqueSession({ resolveActor, resolveAttackOperation = null, disciplinePolicy = null }) {
    if (typeof resolveActor !== 'function') throw new TypeError('Player technique session requires an actor resolver.');
    const slots = new Map();
    let planSeen = null;
    const slotFor = (key, actor) => {
        let slot = slots.get(key);
        if (!slot) { slot = { key, actorId: actor.id, actor, committed: false }; slots.set(key, slot); }
        if (slot.actorId !== actor.id) {
            if (slot.techniqueId) throw new Error('A recognized technique attempt cannot change acting characters during correction.');
            slot.actorId = actor.id;
            slot.actor = actor;
        }
        return slot;
    };
    const assertIdentity = (slot, id, operationId) => {
        if (slot.techniqueId && slot.techniqueId !== id) {
            const cause = slot.targetRejection?.cause;
            throw new Error(`The intended technique ${slot.techniqueId} cannot be replaced after rejected preparation.${cause ? ` Original preparation error. ${cause.message}` : ''}`, cause ? { cause } : undefined);
        }
        const reference = operationId && TechniqueService.getReceipt(operationId);
        const committedReference = reference?.kind === 'use' && reference.actorId === slot.actorId && reference.techniqueId === id;
        if (slot.reserved?.techniqueId !== id && !TechniqueService.getDefinition(id) && !committedReference) {
            throw new Error(`technique.techniqueId: Unknown technique ${id}. Use an existing canonical technique ID from the supplied technique catalogue; if no technique is intended, use an ordinary check or attack as appropriate. Ability IDs are not technique IDs.`);
        }
    };
    const identify = (slot, id, operationId) => {
        assertIdentity(slot, id, operationId);
        slot.techniqueId = id;
    };
    const requireTargetRejection = key => {
        const slot = slots.get(key);
        if (!slot?.targetRejection || slot.committed) throw new Error('Technique rejection requires a pending attempt that failed target eligibility. Correct the original operation or declare a genuine new attempt.');
        TechniqueService.getStartBlocker(slot.actor); // Ensure the original actor still belongs to this world.
        return slot;
    };
    const parseNode = (node, key) => {
        const actor = resolveActor(value(node, 'actor'));
        const slot = slotFor(key, actor);
        const referenceId = value(node, 'operationId');
        planSeen?.add(key);
        try {
            const rawParent = elements(node).find(child => child.tagName === 'discipline');
            const child = elements(elements(rawParent || {}).find(entry => entry.tagName === 'techniques') || {}).find(entry => entry.tagName === 'technique');
            const childId = child && !elements(child).some(entry => entry.tagName === 'candidate') ? value(child, 'techniqueId') : undefined;
            if (rawParent && !childId) {
                slot.reserved ||= {};
            }
            const operation = parseTechniqueOperation(node, {
                disciplinePolicy,
                candidateDefaults: slot.reserved ? Object.assign(slot.reserved, { provenance: { kind: 'discovery', reason: value(node, 'discoveryIntent') || value(node, 'intent') } }) : null,
                onIdentifiedTechnique: id => {
                    // Novel reservations survive malformed mechanics. An inferred
                    // catalogue reference becomes intent only after its operation
                    // is fully parsed; readable IDs alone are speculative.
                    if (slot.reserved?.techniqueId === id) identify(slot, id);
                    else assertIdentity(slot, id, referenceId);
                }
            });
            // A speculative known-technique mapping must not lock an ordinary
            // object action into character-target mechanics during correction.
            if (!slot.techniqueId && !operation.candidate && !operation.operationId) {
                const itemId = operation.targetIds?.find(id => Thing.getById(id) && !Player.getById(id));
                if (itemId) {
                    throw new Error(`technique.targets.targetId ${JSON.stringify(itemId)} identifies an inanimate Thing. Keep that exact object in the intended action. If noncombat manipulation or retrieval is uncertain, use an ordinary unopposed skill or attribute check with the object in its intent; no technique cast or attack is needed. Do not substitute a creature.`);
                }
            }
            identify(slot, operation.techniqueId, operation.operationId);
            // Keep the mutable reservation across failures and subsequent corrections.
            if (operation.candidate) {
                if (slot.semanticKey && operation.candidate.semanticKey !== slot.semanticKey) throw new Error('A recognized novel technique cannot change semantic identity during correction.');
                slot.semanticKey = operation.candidate.semanticKey;
            }
            slot.error = null;
            return operation;
        } catch (error) { slot.error = error; throw error; }
    };
    return {
        parseNode,
        attackOperation(name, args) {
            if (!['resolveAttack', 'resolveAreaAttack'].includes(name) || !resolveAttackOperation) return null;
            return resolveAttackOperation(name, args);
        },
        nativeKey(raw, operationId) {
            const pending = [...slots.values()].find(slot => slot.key.startsWith('native:') && !slot.committed && slot.techniqueId);
            if (!Object.hasOwn(raw, 'reject') || raw.reject === false) resolveActor(raw.actor || raw.actorId);
            if (pending) return pending.key;
            return `native:${operationId}`;
        },
        normalizeNative(raw, key) {
            if (Object.hasOwn(raw, 'reject')) {
                if (typeof raw.reject !== 'boolean') throw new Error('useTechnique.reject must be true or false. Omit it for an ordinary technique operation.');
                if (raw.reject) {
                    if (Object.keys(raw).length !== 1) throw new Error('useTechnique.reject requires exactly {"reject":true}. Omit all operation fields and reasons.');
                    requireTargetRejection(key);
                    return { reject: true };
                }
                raw = { ...raw };
                delete raw.reject;
            }
            const actor = resolveActor(raw.actor || raw.actorId);
            const slot = slotFor(key, actor);
            try {
                Technique.assertKeys(raw, ['actor', 'techniqueId', 'sourceId', 'targetIds', 'weaponItemId', 'utilitySelections', 'operationId', 'newAttempt', 'intent', 'disciplineXml', 'discoveryIntent'], 'useTechnique');
                const document = Utils.parseXmlDocumentStrict('<technique/>', 'text/xml');
                for (const [name, content] of Object.entries(raw)) {
                    const field = document.createElement(name === 'targetIds' ? 'targets' : name);
                    if (name === 'targetIds' && Array.isArray(content)) {
                        for (const id of content) { const target = document.createElement('targetId'); target.textContent = String(id); field.appendChild(target); }
                    } else if (name === 'utilitySelections') {
                        if (!content || typeof content !== 'object' || Array.isArray(content)) throw new Error('useTechnique.utilitySelections must be an object keyed by effect ID.');
                        for (const [effectId, selection] of Object.entries(content)) {
                            Technique.assertKeys(selection, ['destinationId', 'actorId', 'templateId'], `useTechnique.utilitySelections.${effectId}`);
                            const entry = document.createElement('selection');
                            const identity = document.createElement('effectId');
                            identity.textContent = effectId;
                            entry.appendChild(identity);
                            for (const [selector, value] of Object.entries(selection)) {
                                if (value === undefined || value === null) continue;
                                if (typeof value !== 'string') throw new Error(`useTechnique.utilitySelections.${effectId}.${selector} must be a text ID.`);
                                const child = document.createElement(selector);
                                child.textContent = value;
                                entry.appendChild(child);
                            }
                            field.appendChild(entry);
                        }
                    } else if (name === 'disciplineXml') {
                        if (typeof content !== 'string' || !content.trim()) throw new Error('useTechnique.disciplineXml requires a nonempty XML discipline group string.');
                        const authored = Utils.parseXmlDocumentStrict(content, 'text/xml').documentElement;
                        if (authored.tagName !== 'discipline') throw new Error('useTechnique.disciplineXml requires exactly one discipline root.');
                        document.documentElement.appendChild(document.importNode(authored, true));
                        continue;
                    } else field.textContent = String(content);
                    document.documentElement.appendChild(field);
                }
                return parseNode(document.documentElement, key);
            } catch (error) {
                slot.error = error; throw error;
            }
        },
        parsePlan(response, { checkpointId, completedCount = 0 }) {
            if (!Number.isInteger(checkpointId) || !Number.isInteger(completedCount) || completedCount < 0) throw new Error('Technique resolution planning requires a checkpoint identity and completed count.');
            const { parsePlayerActionResolutionPlan } = require('./PlayerActionResolutionPlan.js');
            const prefix = `plan:${checkpointId}:`;
            const checkpointSlots = [...slots.values()].filter(slot => slot.key.startsWith(prefix));
            // Ordinary actions can be removed or moved during correction. Only
            // unresolved technique attempts own these slots; committed attempts
            // remain settled even when the execution ledger requests a suffix.
            const pending = checkpointSlots.filter(slot => slot.techniqueId && !slot.committed);
            const unrecognized = checkpointSlots.filter(slot => !slot.techniqueId && !slot.committed);
            let nextOrdinal = checkpointSlots.length;
            const nextAttemptKey = () => pending.shift()?.key || unrecognized.shift()?.key || `${prefix}${nextOrdinal++}`;
            this.beginPlan();
            try {
                const parsed = parsePlayerActionResolutionPlan(response, {
                    parseTechnique: node => {
                        const attemptKey = nextAttemptKey();
                        const rejection = elements(node).filter(child => child.tagName === 'reject');
                        if (rejection.length) {
                            const flag = value(node, 'reject');
                            if (rejection.length !== 1 || elements(rejection[0]).length || (flag && !['true', 'false'].includes(flag))) {
                                throw new Error('Technique reject must be a single text-only true or false value. Omit it for an ordinary technique operation.');
                            }
                            if (flag === 'true') {
                                if (elements(node).length !== 1 || Array.from(node.childNodes).some(child => [3, 4].includes(child.nodeType) && child.nodeValue.trim())) {
                                    throw new Error('Technique rejection requires only <technique><reject>true</reject></technique>. Omit all operation fields and reasons.');
                                }
                                const slot = requireTargetRejection(attemptKey);
                                planSeen.add(attemptKey);
                                return { operation: { reject: true, intent: slot.targetRejection.operation.intent }, attemptKey };
                            }
                            node = node.cloneNode(true);
                            node.removeChild(elements(node).find(child => child.tagName === 'reject'));
                        }
                        return { operation: parseNode(node, attemptKey), attemptKey };
                    },
                    normalizeAttack: action => {
                        const operation = this.attackOperation(action.functionName, action.argumentsObject);
                        if (!operation) return action;
                        const attemptKey = nextAttemptKey();
                        const { attackCircumstances, ...raw } = operation;
                        const argumentsObject = this.normalizeNative({ ...raw, intent: action.intent || raw.intent }, attemptKey);
                        return { ...action, argumentsObject, functionName: 'useTechnique', techniqueAttemptKey: attemptKey,
                            ...(attackCircumstances ? { attackCircumstances } : {}) };
                    }
                });
                this.finishPlan(prefix);
                return parsed;
            } finally {
                planSeen = null;
            }
        },
        beginPlan() { planSeen = new Set(); },
        finishPlan(prefix) {
            const seen = planSeen;
            planSeen = null;
            for (const slot of slots.values()) if (slot.key.startsWith(prefix) && slot.techniqueId && !slot.committed && !seen?.has(slot.key)) {
                throw new Error(`The intended technique ${slot.techniqueId} cannot be omitted from the corrected resolution plan. Retain that technique attempt and correct its preparation.${slot.error ? ` Previous preparation error: ${slot.error.message}` : ''}`, slot.error ? { cause: slot.error } : undefined);
            }
        },
        reject(key, error, operation) {
            const slot = slots.get(key);
            if (!slot) return error;
            if (operation && operation.techniqueId === slot.techniqueId && !slot.committed
                && !error.fatalToolExecution && !error.fatalTinyBrainExecution && TechniqueService.isTargetEligibilityError(error)) {
                slot.targetRejection ??= { operation, cause: error };
                const reject = key.startsWith('native:') ? 'call useTechnique with exactly {"reject":true}' : 'return <technique><reject>true</reject></technique> in this attempt’s position';
                slot.error = new Error(`${error.message} Correct the intended target when the original action supports one. If the original action has no eligible target, ${reject}. The engine reports the blocked attempt without applying changes.`, { cause: error });
            } else slot.error = error;
            return slot.error;
        },
        validateRejection(key) { requireTargetRejection(key); },
        rejectionResult(key, operationId) {
            const slot = requireTargetRejection(key);
            return rejectedTechniqueInvocation({ actor: slot.actor, operationId, ...slot.targetRejection });
        },
        commit(key) { const slot = slots.get(key); if (slot) { slot.committed = true; slot.error = null; } },
        assertComplete() {
            for (const slot of slots.values()) if (slot.techniqueId && !slot.committed) throw slot.error || new Error(`The intended technique ${slot.techniqueId} was not resolved; prose cannot replace its mechanics.`);
        }
    };
}
module.exports = { createPlayerTechniqueSession, getPlayerTechniqueAuthoringContext, getPlayerTechniqueAuthoringInstructions };
