'use strict';

const Technique = require('./Technique.js');
const BalancePolicy = require('./TechniqueBalancePolicy.js');
const ChargePool = require('./ItemChargePool.js');
const { resolveDamageEffectivenessMultiplier, applyDamageEffectiveness } = require('./DamageEffectiveness.js');
const TechniqueFormulaVariables = require('./public/js/technique-formula-variables.js');
const { isWeaponThing } = require('./public/js/item-equipment.js');
const IdGenerator = require('./IdGenerator.js');
const { ValidationIssueCollector, withValidationContext } = require('./ResponseValidation.js');
const { createHash } = require('crypto');
const clone = Technique.clone;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const same = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const actorList = actors => actors instanceof Map ? [...actors.values()] : Array.from(actors ?? []);
const worldMinute = () => require('./Globals.js').getTotalWorldMinutes();
const getActor = id => require('./Player.js').getById(id);
const locationId = actor => actor.isInPlayerParty ? require('./Globals.js').currentPlayer?.location?.id : actor.location?.id;
const usesWeaponDamage = mechanics => mechanics.effects.some(effect => effect.kind === 'damage' && effect.damageMode === 'weapon');
const assertFiniteJson = (value, label) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${label} contains a nonfinite number.`);
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') throw new Error(`${label} must contain serializable JSON data.`);
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) assertFiniteJson(child, `${label}.${key}`);
};

class TechniqueTargetEligibilityError extends Error {}

/** Saved-world catalogue, acquisition and exact-once execution boundary. */
class TechniqueService {
    static #disciplines = new Map();
    static #automaticDisciplinePolicy = null;
    static #definitions = new Map();
    static #icons = new Map();
    static #disciplineIcons = new Map();
    static #receipts = new Map();
    static #pending = new Map();
    static #prepared = new WeakMap();
    static #preparedLearning = new WeakMap();
    static #epoch = 0;
    static #disciplineEditWorldId = IdGenerator.nextSequential('technique_world');
    static #receiptObserver = null;
    static #undeliveredReceipts = new Set();
    static #pendingContextReceipts = new Map();
    static #pendingAttachmentContext = new Map();

    static #captureActorTechniqueContext(operationId, actor) {
        const Globals = require('./Globals.js');
        if (!Globals.contextPublicationReady) return null;
        const input = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
            operationId, operationVersion: '1',
            changes: [{ type: 'entity', projection: 'actor', id: actor.id,
                set: [{ path: 'techniques', value: [] }] }] };
        return { input, capture: Globals.captureContextBeforeChange(input) };
    }

    static #commitActorTechniqueContext(operationId, pending) {
        if (!pending) return;
        this.#pendingContextReceipts.set(operationId, pending);
        this.#publishContextReceipt(operationId);
    }

    static #abortActorTechniqueContext(pending) {
        if (pending) require('./Globals.js').releaseContextBeforeChange(pending.capture);
    }

    static #publishContextReceipt(operationId) {
        const pending = this.#pendingContextReceipts.get(operationId);
        if (!pending) return false;
        const Globals = require('./Globals.js');
        try {
            Globals.queueContextUpdate(pending.input);
            Globals.releaseContextBeforeChange(pending.capture);
            Globals.releaseSettledContextOperationReceipt(pending.input);
            this.#pendingContextReceipts.delete(operationId);
        } catch (cause) {
            const error = new Error(`Technique operation ${operationId} committed, but its context notification failed: ${cause.message}`, { cause });
            error.committedOperationId = operationId;
            throw error;
        }
        return true;
    }

    // Presentation is delivered after the authoritative transaction. Hydration
    // and operation replays deliberately do not announce historical learning.
    static setReceiptObserver(observer) {
        if (observer !== null && typeof observer !== 'function') throw new TypeError('Technique receipt observer must be a function or null.');
        this.#receiptObserver = observer;
    }

    static #publishReceipt(receipt) {
        if (this.#receiptObserver) this.#undeliveredReceipts.add(receipt.operationId);
        this.#publishContextReceipt(receipt.operationId);
        if (!this.#receiptObserver) return clone(receipt);
        try {
            this.#receiptObserver(clone(receipt));
            this.#undeliveredReceipts.delete(receipt.operationId);
        }
        catch (cause) {
            const error = new Error(`Technique operation ${receipt.operationId} committed, but its gameplay notification failed: ${cause.message}`, { cause });
            error.committedOperationId = receipt.operationId;
            throw error;
        }
        return clone(receipt);
    }

    /** Explicitly repair a known delivery failure without executing mechanics. */
    static retryReceiptNotification(operationId) {
        Technique.text(operationId, 'notification operationId');
        const receipt = this.#receipts.get(operationId);
        if (!receipt) throw new Error(`Cannot retry notification for unknown technique operation ${operationId}.`);
        if (receipt.kind === 'initialization') {
            let retried = this.#publishContextReceipt(operationId);
            for (const pendingId of [...this.#undeliveredReceipts]) {
                if (pendingId.startsWith(`${operationId}:learn:`)) retried = this.retryReceiptNotification(pendingId) || retried;
            }
            return retried;
        }
        const contextPublished = this.#publishContextReceipt(operationId);
        if (!this.#undeliveredReceipts.has(operationId)) return contextPublished;
        if (!this.#receiptObserver) {
            const error = new Error(`Technique operation ${operationId} committed, but its failed notification cannot be retried without an observer.`);
            error.committedOperationId = operationId;
            throw error;
        }
        this.#publishReceipt(receipt);
        return true;
    }

    static #displaySnapshot(actor, definition, targets, effects) {
        return {
            actorName: actor.name, techniqueName: definition.name, techniqueDescription: definition.description,
            locationId: locationId(actor) ?? null,
            ...(targets ? { targets: targets.map(target => ({ id: target.id, name: target.name })) } : {}),
            ...(effects ? { effects: effects.map(effect => ({
                effectId: effect.id, kind: effect.kind,
                ...(effect.calculation ? { calculation: { ...clone(effect.calculation), authored: clone(effect.amount) } } : {}),
                ...(effect.damageMode === 'weapon' ? { weapon: { bonus: clone(effect.bonus), multiplier: clone(effect.multiplier) } } : {}),
                ...(effect.status ? { status: clone(effect.status), calculations: clone(effect.calculations) } : {})
            })) } : {})
        };
    }

    static #canPublishPaidCosts(actor) {
        const Globals = require('./Globals.js');
        if (actor.id === Globals.currentPlayer?.id) return true;
        if (actor.hiddenFromPlayer || Globals.isContextEntityPending?.('npc', actor.id)) return false;
        const scope = Globals.resolveContextEntityScope('npc', actor.id);
        return scope.kind === 'party' || scope.kind === 'local';
    }

    static #paidCostEvidence(receipt, needNames) {
        return receipt.costs.filter(cost => cost.amount > 0).map(cost => {
            const resourceName = cost.resource === 'health' ? 'Health'
                : cost.resource === 'charge' ? cost.unit : needNames.get(cost.needId);
            Technique.text(resourceName, `technique paid cost ${cost.key} resource name`);
            const resourceIdentity = cost.resource === 'charge'
                ? `${cost.key}; item ${cost.itemId}; mode ${cost.mode}` : cost.key;
            return {
                type: 'evidence', evidenceKind: 'native-receipt',
                evidenceId: `technique-payment:${JSON.stringify([receipt.operationId, cost.key])}`,
                sourceIds: [receipt.actorId, receipt.techniqueId, ...(cost.resource === 'charge' ? [cost.itemId] : [])],
                text: `${receipt.display.actorName} [${receipt.actorId}] paid ${cost.amount} ${resourceName} for ${receipt.display.techniqueName} [${receipt.techniqueId}]; at payment ${cost.previousValue} -> ${cost.newValue} (${resourceIdentity}; payment direction ${cost.direction}; ${receipt.costOutcome} cost; operation ${receipt.operationId}). Already applied; do not charge this cost again. These are payment-time values, not a statement of the current balance after other changes.`
            };
        });
    }

    static reset() {
        require('./TechniqueUtilityEffects.js').reset();
        this.#disciplines = new Map();
        this.#automaticDisciplinePolicy = null;
        this.#definitions = new Map();
        this.#icons = new Map();
        this.#disciplineIcons = new Map();
        this.#receipts = new Map();
        this.#undeliveredReceipts = new Set();
        this.#pendingContextReceipts = new Map();
        this.#pendingAttachmentContext = new Map();
        this.#pending = new Map();
        this.#prepared = new WeakMap();
        this.#preparedLearning = new WeakMap();
        this.#epoch += 1;
        this.#disciplineEditWorldId = IdGenerator.nextSequential('technique_world');
    }

    static #normalizeState(value) {
        Technique.assertKeys(value, ['version', 'disciplines', 'definitions', 'receipts', 'icons', 'disciplineIcons', 'automaticDisciplinePolicy'], 'technique state');
        if (value.version !== 1) throw new Error('Unsupported technique state version.');
        for (const field of ['disciplines', 'definitions', 'receipts']) if (!Array.isArray(value[field])) throw new TypeError(`Technique state ${field} must be an array.`);
        const disciplines = new Map();
        for (const raw of value.disciplines) {
            const discipline = Technique.normalizeDiscipline(raw);
            if (disciplines.has(discipline.id)) throw new Error(`Duplicate discipline ${discipline.id}.`);
            disciplines.set(discipline.id, discipline);
        }
        const definitions = new Map();
        const semanticKeys = new Set();
        for (const raw of value.definitions) {
            const definition = new Technique(raw);
            if (definitions.has(definition.id)) throw new Error(`Duplicate technique ${definition.id}.`);
            for (const disciplineId of definition.disciplineIds) if (!disciplines.has(disciplineId)) throw new Error(`Unknown discipline ${disciplineId} in ${definition.id}. ${this.availableDisciplineIds(disciplines)}`);
            const identity = `${definition.disciplineId}:${definition.semanticKey}`;
            if (!definition.unique && semanticKeys.has(identity)) throw new Error(`Duplicate common technique semantic identity ${identity}.`);
            if (!definition.unique) semanticKeys.add(identity);
            definitions.set(definition.id, definition);
        }
        for (const discipline of disciplines.values()) this.#validateRequirementReferences(discipline.accessRequirements, disciplines, definitions);
        for (const definition of definitions.values()) for (const revision of definition.revisions) {
            this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], disciplines, definitions);
            for (const effect of revision.effects) for (const grant of effect.status?.techniqueGrants ?? []) {
                const granted = definitions.get(grant.techniqueId);
                if (!granted) throw new Error(`Technique status references missing grant ${grant.techniqueId}. For an authored nested grant, select an existing catalogue techniqueId and definitionRevision; an invalid grant in an existing catalogue definition requires catalogue repair.`);
                granted.getRevision(grant.definitionRevision);
            }
        }
        const receipts = new Map();
        for (const raw of value.receipts) {
            const receipt = this.#normalizeReceipt(raw, definitions);
            if (receipt.attemptedDefinition) {
                const attempted = new Technique(receipt.attemptedDefinition);
                const attemptedDisciplines = new Map(disciplines);
                if (receipt.attemptedDiscipline) {
                    const discipline = Technique.normalizeDiscipline(receipt.attemptedDiscipline);
                    attemptedDisciplines.set(discipline.id, discipline);
                    this.#validateRequirementReferences(discipline.accessRequirements, attemptedDisciplines, definitions);
                }
                for (const id of attempted.disciplineIds) if (!attemptedDisciplines.has(id)) throw new Error(`Receipt attempted definition ${attempted.id} references missing discipline ${id}.`);
                for (const revision of attempted.revisions) {
                    this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], attemptedDisciplines, definitions);
                    for (const effect of revision.effects) for (const grant of effect.status?.techniqueGrants ?? []) {
                        const granted = definitions.get(grant.techniqueId);
                        if (!granted) throw new Error(`Receipt attempted definition ${attempted.id} references missing status grant ${grant.techniqueId}.`);
                        granted.getRevision(grant.definitionRevision);
                    }
                }
            }
            if (receipt.kind === 'discipline' && !disciplines.has(receipt.techniqueId)) throw new Error(`Receipt references missing discipline ${receipt.techniqueId}. ${this.availableDisciplineIds(disciplines)}`);
            if (receipts.has(receipt.operationId)) throw new Error(`Duplicate technique receipt ${receipt.operationId}.`);
            receipts.set(receipt.operationId, receipt);
        }
        const icons = new Map();
        if (value.icons !== undefined) {
            if (!value.icons || typeof value.icons !== 'object' || Array.isArray(value.icons)) throw new TypeError('Technique icons must be an object.');
            for (const [id, icon] of Object.entries(value.icons)) {
                if (!definitions.has(id)) throw new Error(`Icon references missing technique ${id}.`);
                icons.set(id, this.#normalizeIcon(icon));
            }
        }
        const disciplineIcons = new Map();
        if (value.disciplineIcons !== undefined) {
            if (!value.disciplineIcons || typeof value.disciplineIcons !== 'object' || Array.isArray(value.disciplineIcons)) throw new TypeError('Discipline icons must be an object.');
            for (const [id, icon] of Object.entries(value.disciplineIcons)) {
                if (!disciplines.has(id)) throw new Error(`Icon references missing discipline ${id}. ${this.availableDisciplineIds(disciplines)}`);
                disciplineIcons.set(id, this.#normalizeIcon(icon, 'Discipline icon'));
            }
        }
        let automaticDisciplinePolicy = null;
        if (value.automaticDisciplinePolicy !== undefined) {
            const raw = value.automaticDisciplinePolicy;
            Technique.assertKeys(raw, ['disciplineIds', 'miscellaneousId'], 'automaticDisciplinePolicy');
            const miscellaneous = disciplines.get(raw.miscellaneousId);
            if (!miscellaneous?.publicAccess || miscellaneous.name !== 'Miscellaneous') {
                throw new Error('automaticDisciplinePolicy.miscellaneousId must reference the public Miscellaneous discipline.');
            }
            if (raw.disciplineIds !== null && (!Array.isArray(raw.disciplineIds)
                || new Set(raw.disciplineIds).size !== raw.disciplineIds.length
                || raw.disciplineIds.some(id => !disciplines.has(id) || id === raw.miscellaneousId))) {
                throw new Error('automaticDisciplinePolicy.disciplineIds must be null or a list of distinct existing discipline IDs excluding Miscellaneous.');
            }
            automaticDisciplinePolicy = clone(raw);
        }
        return { disciplines, definitions, receipts, icons, disciplineIcons, automaticDisciplinePolicy };
    }

    static #validateRequirementReferences(requirements, disciplines, definitions) {
        for (const requirement of requirements) {
            if (requirement.kind === 'discipline' && !disciplines.has(requirement.id)) throw new Error(`Missing prerequisite discipline ${requirement.id}. Use an existing catalogue discipline ID for this prerequisite; do not invent a reference. ${this.availableDisciplineIds(disciplines)}`);
            if (requirement.kind === 'technique' && !definitions.has(requirement.id)) throw new Error(`Missing prerequisite technique ${requirement.id}. Use an existing catalogue technique ID for this prerequisite; do not invent a reference.`);
        }
    }

    /** Read-only preflight for a staged discipline before its metadata becomes fixed. */
    static validateDisciplineRequirementReferences(discipline, {
        disciplines = this.#disciplines, definitions = this.#definitions
    } = {}) {
        const normalized = Technique.normalizeDiscipline(discipline);
        const disciplineMap = disciplines instanceof Map ? disciplines
            : new Map(disciplines.map(value => [value.id, value]));
        const definitionMap = definitions instanceof Map ? definitions
            : new Map(definitions.map(value => [value.id, value]));
        this.#validateRequirementReferences(normalized.accessRequirements, disciplineMap, definitionMap);
        return normalized;
    }

    static #normalizeReceipt(value, definitions = this.#definitions) {
        assertFiniteJson(value, 'technique receipt');
        Technique.assertKeys(value, ['operationId', 'kind', 'actorId', 'techniqueId', 'turnId', 'worldMinute', 'committed', 'source', 'success', 'costOutcome', 'costs', 'checks', 'effects', 'techniqueChanges', 'evidenceIds', 'request', 'display', 'questRewardResult', 'failure', 'attemptedDefinition', 'attemptedDiscipline'], 'technique receipt');
        const receipt = clone(value);
        for (const field of ['operationId', 'actorId', 'techniqueId']) Technique.text(receipt[field], `receipt.${field}`);
        if (!['use', 'learn', 'improve', 'evidence', 'discipline', 'initialization'].includes(receipt.kind)) throw new Error('Unknown technique receipt kind.');
        if (receipt.committed !== true) throw new Error('Only committed technique receipts may be persisted.');
        Technique.number(receipt.worldMinute, 'receipt.worldMinute', { minimum: 0 });
        let attemptedDefinition = null;
        if (receipt.attemptedDefinition !== undefined) {
            if (receipt.kind !== 'use' || receipt.failure?.kind !== 'insufficient_resources') throw new Error('receipt.attemptedDefinition is only valid for an insufficient-resource novel attempt.');
            attemptedDefinition = new Technique(receipt.attemptedDefinition);
            if (attemptedDefinition.id !== receipt.techniqueId) throw new Error('receipt.attemptedDefinition.id must match receipt.techniqueId.');
            if (receipt.attemptedDiscipline !== undefined) {
                const discipline = Technique.normalizeDiscipline(receipt.attemptedDiscipline);
                if (discipline.id !== attemptedDefinition.disciplineId) throw new Error('receipt.attemptedDiscipline.id must match the attempted definition disciplineId.');
            }
        } else if (receipt.attemptedDiscipline !== undefined) throw new Error('receipt.attemptedDiscipline requires the novel attemptedDefinition.');
        if (!['discipline', 'initialization'].includes(receipt.kind) && !definitions.has(receipt.techniqueId) && !attemptedDefinition) throw new Error(`Receipt references unknown technique ${receipt.techniqueId}.`);
        if (receipt.failure !== undefined && receipt.kind !== 'use') throw new Error('Only use receipts may contain an attempt failure.');
        if (!receipt.request || receipt.request.kind !== receipt.kind || receipt.request.actorId !== receipt.actorId || typeof receipt.request.techniqueId !== 'string') throw new Error('Technique receipt requires its coherent original request.');
        if (receipt.display !== undefined) {
            Technique.assertKeys(receipt.display, ['actorName', 'techniqueName', 'techniqueDescription', 'locationId', 'targets', 'effects'], 'receipt.display');
            Technique.text(receipt.display.actorName, 'receipt.display.actorName');
            Technique.text(receipt.display.techniqueName, 'receipt.display.techniqueName');
            if (receipt.display.techniqueDescription !== undefined) Technique.text(receipt.display.techniqueDescription, 'receipt.display.techniqueDescription');
            if (receipt.display.locationId !== null) Technique.text(receipt.display.locationId, 'receipt.display.locationId');
            if (receipt.display.targets !== undefined) {
                if (!Array.isArray(receipt.display.targets)) throw new Error('Receipt display targets must be an array.');
                for (const target of receipt.display.targets) {
                    Technique.assertKeys(target, ['id', 'name'], 'receipt.display.target');
                    Technique.text(target.id, 'receipt.display.target.id');
                    Technique.text(target.name, 'receipt.display.target.name');
                }
            }
            if (receipt.display.effects !== undefined) {
                if (!Array.isArray(receipt.display.effects)) throw new Error('Receipt display effects must be an array.');
                for (const effect of receipt.display.effects) {
                    Technique.assertKeys(effect, ['effectId', 'kind', 'calculation', 'weapon', 'status', 'calculations'], 'receipt.display.effect');
                    Technique.text(effect.effectId, 'receipt.display.effect.effectId');
                    if (effect.kind === 'damage' && effect.weapon) {
                        Technique.assertKeys(effect.weapon, ['bonus', 'multiplier'], 'receipt.display.effect.weapon');
                        Technique.normalizeAmount(effect.weapon.bonus, 'receipt.display.effect.weapon.bonus');
                        Technique.normalizeAmount(effect.weapon.multiplier, 'receipt.display.effect.weapon.multiplier');
                    } else if (['damage', 'healing'].includes(effect.kind)) this.#validateCalculation(effect.calculation, 'receipt.display.effect.calculation', true);
                    else if (['buff', 'debuff'].includes(effect.kind)) {
                        new (require('./StatusEffect.js'))({ ...effect.status, register: false });
                        if (!Array.isArray(effect.calculations)) throw new Error('Receipt display status requires calculations.');
                        for (const calculation of effect.calculations) this.#validateCalculation(calculation, 'receipt.display.effect.calculation', true, true);
                    } else if (['teleport', 'summon', 'resurrection'].includes(effect.kind)) {
                        if (effect.calculation !== undefined || effect.status !== undefined || effect.weapon !== undefined) throw new Error('Utility display effect cannot carry damage or status calculations.');
                    } else throw new Error('Invalid receipt display effect kind.');
                }
            }
        }
        if (receipt.kind === 'initialization') {
            Technique.assertKeys(receipt, ['operationId', 'kind', 'actorId', 'techniqueId', 'worldMinute', 'committed', 'request'], 'initialization receipt');
            Technique.assertKeys(receipt.request, ['kind', 'actorId', 'techniqueId', 'techniqueIds'], 'initialization request');
            if (receipt.techniqueId !== 'starting-techniques' || receipt.request.techniqueId !== receipt.techniqueId || !Array.isArray(receipt.request.techniqueIds) || new Set(receipt.request.techniqueIds).size !== receipt.request.techniqueIds.length) throw new Error('Invalid initial technique receipt.');
            for (const id of receipt.request.techniqueIds) if (!definitions.has(id)) throw new Error(`Initial technique receipt references missing technique ${id}.`);
        }
        if (receipt.kind === 'use') {
            Technique.text(receipt.turnId, 'receipt.turnId');
            if (typeof receipt.success !== 'boolean' || !['normal', 'failure', 'none'].includes(receipt.costOutcome)) throw new Error('Invalid receipt attempt outcome.');
            for (const field of ['costs', 'checks', 'effects', 'techniqueChanges']) if (!Array.isArray(receipt[field])) throw new Error(`receipt.${field} must be an array.`);
            Technique.assertKeys(receipt.source, ['sourceId', 'sourceKind', 'itemId', 'statusId', 'abilityId', 'definitionRevision', 'personalRevision'], 'receipt.source');
            Technique.text(receipt.source.sourceId, 'receipt.source.sourceId');
            if (!['learned', 'equipment', 'status'].includes(receipt.source.sourceKind)) throw new Error('Invalid receipt source.');
            Technique.number(receipt.source.definitionRevision, 'receipt.source.definitionRevision', { integer: true, minimum: 1 });
            if (receipt.source.sourceKind === 'learned') {
                Technique.number(receipt.source.personalRevision, 'receipt.source.personalRevision', { integer: true, minimum: 1 });
                if (receipt.source.itemId !== undefined || receipt.source.statusId !== undefined || receipt.source.abilityId !== undefined) throw new Error('Learned receipt cannot have an external source.');
            } else if (receipt.source.sourceKind === 'equipment') {
                Technique.text(receipt.source.itemId, 'receipt.source.itemId');
                if (receipt.source.personalRevision !== undefined) throw new Error('Equipment receipt cannot have a personal revision.');
                if (receipt.source.statusId !== undefined || receipt.source.abilityId !== undefined) throw new Error('Equipment receipt cannot have a status source.');
            } else {
                Technique.text(receipt.source.statusId, 'receipt.source.statusId');
                if (receipt.source.abilityId !== undefined) Technique.text(receipt.source.abilityId, 'receipt.source.abilityId');
                if (receipt.source.itemId !== undefined || receipt.source.personalRevision !== undefined) throw new Error('Status receipt cannot have item or personal revision.');
            }
            (attemptedDefinition ?? definitions.get(receipt.techniqueId)).getRevision(receipt.source.definitionRevision);
            if (receipt.failure !== undefined) {
                this.#validateResourceFailure(receipt.failure);
                if (receipt.success || receipt.costOutcome !== 'none' || ['costs', 'checks', 'effects', 'techniqueChanges'].some(field => receipt[field].length)) throw new Error('An insufficient-resource receipt must be unsuccessful with costOutcome none and no payments, checks, effects or learning.');
                if (attemptedDefinition && (receipt.source.sourceKind !== 'learned' || receipt.source.sourceId !== `learned:${receipt.techniqueId}` || receipt.source.personalRevision !== 1)) throw new Error('A failed novel attempt must retain its staged first learned source identity without installing learning.');
            } else if (receipt.costOutcome === 'none') throw new Error('receipt.costOutcome none requires an insufficient-resource failure.');
            Technique.assertKeys(receipt.request, ['kind', 'actorId', 'techniqueId', 'disciplineId', 'turnId', 'sourceId', 'targetIds', 'intent', 'expectedDefinitionRevision', 'expectedPersonalRevision', 'weaponItemId', 'utilitySelections'], 'receipt.request');
            if (receipt.request.disciplineId !== undefined) Technique.text(receipt.request.disciplineId, 'receipt.request.disciplineId');
            if (receipt.request.weaponItemId !== undefined) Technique.text(receipt.request.weaponItemId, 'receipt.request.weaponItemId');
            if (receipt.request.utilitySelections !== undefined) {
                if (!receipt.request.utilitySelections || typeof receipt.request.utilitySelections !== 'object' || Array.isArray(receipt.request.utilitySelections)) throw new Error('receipt.request.utilitySelections must be an object keyed by effect ID.');
                for (const [effectId, selection] of Object.entries(receipt.request.utilitySelections)) {
                    Technique.text(effectId, 'receipt.request.utilitySelections effect ID');
                    Technique.assertKeys(selection, ['destinationId', 'actorId', 'templateId'], `receipt.request.utilitySelections.${effectId}`);
                    for (const [key, value] of Object.entries(selection)) Technique.text(value, `receipt.request.utilitySelections.${effectId}.${key}`);
                }
            }
            if (receipt.request.turnId !== receipt.turnId) throw new Error('Technique receipt turn does not match its original request.');
            if (receipt.request.sourceId !== null && (typeof receipt.request.sourceId !== 'string' || !receipt.request.sourceId)) throw new Error('Invalid original receipt source ID.');
            if (receipt.request.targetIds !== null && (!Array.isArray(receipt.request.targetIds) || !receipt.request.targetIds.length || receipt.request.targetIds.some(id => typeof id !== 'string' || !id) || new Set(receipt.request.targetIds).size !== receipt.request.targetIds.length)) throw new Error('Invalid original receipt target IDs.');
            if (receipt.request.intent !== undefined) Technique.text(receipt.request.intent, 'receipt.request.intent');
            for (const field of ['expectedDefinitionRevision', 'expectedPersonalRevision']) if (receipt.request[field] !== undefined) Technique.number(receipt.request[field], `receipt.request.${field}`, { integer: true, minimum: 1 });
            const costKeys = new Set();
            for (const cost of receipt.costs) {
                Technique.assertKeys(cost, ['key', 'resource', 'needId', 'itemId', 'mode', 'unit', 'direction', 'value', 'min', 'max', 'amount', 'calculations', 'nextValue', 'previousValue', 'newValue', 'delta'], 'receipt.cost');
                if (!['health', 'need', 'charge'].includes(cost.resource) || !['increase', 'decrease'].includes(cost.direction)) throw new Error('Invalid receipt resource cost.');
                if (cost.resource === 'health' && (cost.key !== 'health' || cost.direction !== 'decrease' || cost.needId !== undefined)) throw new Error('Invalid receipt health resource.');
                if (cost.resource === 'need' && cost.key !== `need:${Technique.text(cost.needId, 'receipt.cost.needId')}`) throw new Error('Invalid receipt need identity.');
                if (cost.resource === 'charge') {
                    if (cost.key !== `charge:${Technique.text(cost.itemId, 'receipt.cost.itemId')}` || cost.direction !== 'decrease' || cost.min !== 0 || !['discrete', 'continuous'].includes(cost.mode)) throw new Error('Invalid receipt charge identity or bounds.');
                    Technique.text(cost.unit, 'receipt.cost.unit');
                    if (cost.needId !== undefined) throw new Error('receipt.cost.needId is invalid for charge. Use itemId for the exact charged item.');
                    ChargePool.normalizePool({ mode: cost.mode, unit: cost.unit, capacity: cost.max, amount: cost.value });
                    ChargePool.normalizePool({ mode: cost.mode, unit: cost.unit, capacity: cost.max, amount: cost.newValue });
                    ChargePool.validatePayment(cost, cost.amount, 'receipt.cost');
                } else if (['itemId', 'mode', 'unit'].some(key => cost[key] !== undefined)) throw new Error('Only charge receipt costs may contain itemId, mode or unit.');
                if (costKeys.has(cost.key)) throw new Error('Receipt contains duplicate unnormalized resource costs.');
                costKeys.add(cost.key);
                for (const field of ['value', 'min', 'max', 'amount', 'nextValue', 'previousValue', 'newValue', 'delta']) Technique.number(cost[field], `receipt.cost.${field}`);
                const difference = cost.resource === 'charge' ? ChargePool.subtract(cost.newValue, cost.previousValue) : cost.newValue - cost.previousValue;
                const nextValue = cost.resource === 'charge' ? ChargePool.subtract(cost.previousValue, cost.amount) : cost.previousValue + (cost.direction === 'decrease' ? -cost.amount : cost.amount);
                if (cost.amount < 0 || cost.value !== cost.previousValue || cost.nextValue !== cost.newValue || difference !== cost.delta || cost.newValue !== nextValue || cost.newValue < cost.min || cost.newValue > cost.max) throw new Error('Receipt cost values do not describe an exact debit.');
                if (!Array.isArray(cost.calculations) || !cost.calculations.length) throw new Error('Receipt cost requires its calculations.');
                let amount = 0;
                for (const calculation of cost.calculations) {
                    this.#validateCalculation(calculation, 'receipt.cost.calculation', true);
                    amount = cost.resource === 'charge' ? ChargePool.add(amount, calculation.amount) : amount + calculation.amount;
                }
                if (amount !== cost.amount) throw new Error('Receipt combined resource cost differs from its calculations.');
            }
            for (const checked of receipt.checks) {
                Technique.assertKeys(checked, ['targetId', 'check', 'outcome'], 'receipt.check');
                Technique.text(checked.targetId, 'receipt.check.targetId');
                Technique.normalizeCheck(checked.check, 'receipt.check.check');
                if (!checked.outcome || typeof checked.outcome.success !== 'boolean') throw new Error('Receipt check requires an authoritative boolean outcome.');
            }
            const mutations = new Set();
            for (const effect of receipt.effects) {
                Technique.assertKeys(effect, ['targetId', 'effectId', 'kind', 'success', 'mutationId', 'amount', 'calculation', 'previousHealth', 'newHealth', 'delta', 'damageMode', 'damageEffectiveness', 'damageCalculation', 'weapon', 'status', 'calculations', 'mutation'], 'receipt.effect');
                Technique.text(effect.effectId, 'receipt.effect.effectId');
                Technique.text(effect.targetId, 'receipt.effect.targetId');
                if (!['healing', 'damage', 'buff', 'debuff', 'teleport', 'summon', 'resurrection'].includes(effect.kind) || typeof effect.success !== 'boolean') throw new Error('Invalid receipt effect.');
                if (effect.mutationId !== `${receipt.operationId}:effect:${effect.targetId}:${effect.effectId}` || mutations.has(effect.mutationId)) throw new Error('Invalid or duplicate receipt effect mutation ID.');
                mutations.add(effect.mutationId);
                if (!effect.success && Object.keys(effect).some(key => !['targetId', 'effectId', 'kind', 'success', 'mutationId'].includes(key))) throw new Error('Failed receipt effects cannot contain applied mutations.');
                if (effect.success && ['healing', 'damage'].includes(effect.kind)) {
                    for (const field of ['amount', 'previousHealth', 'newHealth', 'delta']) Technique.number(effect[field], `receipt.effect.${field}`);
                    if (effect.amount < 0 || effect.previousHealth < 0 || effect.newHealth < 0 || effect.newHealth - effect.previousHealth !== effect.delta || (effect.kind === 'damage' ? effect.delta > 0 || !['technique', 'weapon'].includes(effect.damageMode) : effect.delta < 0)) throw new Error('Invalid receipt health mutation.');
                    this.#validateCalculation(effect.calculation, 'receipt.effect.calculation');
                    if (effect.calculation.amount !== effect.amount) throw new Error('Receipt health amount differs from its calculation.');
                    if (effect.damageEffectiveness !== undefined || effect.damageCalculation !== undefined) {
                        if (effect.kind !== 'damage') throw new Error('Only damage receipts may contain damage effectiveness.');
                        resolveDamageEffectivenessMultiplier(effect.damageEffectiveness);
                        Technique.assertKeys(effect.damageCalculation, ['preEffectiveness', 'effectivenessMultiplier', 'finalDamage'], 'receipt.effect.damageCalculation');
                        const expected = applyDamageEffectiveness(effect.damageCalculation.preEffectiveness, effect.damageEffectiveness);
                        if (!same(expected, effect.damageCalculation) || expected.finalDamage !== effect.amount) throw new Error('Receipt damage effectiveness calculation is inconsistent.');
                    }
                    if (effect.damageMode === 'weapon') {
                        Technique.assertKeys(effect.weapon, ['itemId', 'ordinary', 'bonus', 'multiplier', 'modifiedPreDefense', 'toughnessReduction', 'preEffectiveness', 'effectivenessMultiplier', 'finalDamage'], 'receipt.effect.weapon');
                        Technique.text(effect.weapon.itemId, 'receipt.effect.weapon.itemId');
                        this.#validateCalculation(effect.weapon.bonus, 'receipt.effect.weapon.bonus', true);
                        this.#validateCalculation(effect.weapon.multiplier, 'receipt.effect.weapon.multiplier', true);
                        for (const field of ['modifiedPreDefense', 'toughnessReduction', 'preEffectiveness', 'effectivenessMultiplier', 'finalDamage']) Technique.number(effect.weapon[field], `receipt.effect.weapon.${field}`);
                        if (effect.weapon.finalDamage !== effect.amount || effect.weapon.modifiedPreDefense !== effect.weapon.ordinary.calculation.unmitigatedDamage * effect.weapon.multiplier.amount + effect.weapon.bonus.amount) throw new Error('Receipt weapon damage calculation is inconsistent.');
                    } else if (effect.weapon !== undefined) throw new Error('Only weapon damage receipts may contain weapon details.');
                } else if (effect.success && ['teleport', 'summon', 'resurrection'].includes(effect.kind)) {
                    require('./TechniqueUtilityEffects.js').validateReceipt({ effect, receipt });
                } else if (effect.success) {
                    const status = new (require('./StatusEffect.js'))({ ...effect.status, register: false });
                    if (!status.techniqueProvenance || status.techniqueProvenance.techniqueId !== receipt.techniqueId || status.techniqueProvenance.effectId !== effect.effectId) throw new Error('Receipt status provenance mismatch.');
                    if (!Array.isArray(effect.calculations)) throw new Error('Receipt status requires resolved calculations.');
                    for (const calculation of effect.calculations) this.#validateCalculation(calculation, 'receipt.effect.statusCalculation', true, true);
                }
            }
            if (!receipt.failure && (!receipt.effects.length || receipt.success !== receipt.effects.some(effect => effect.success) || receipt.costOutcome !== (receipt.success ? 'normal' : 'failure'))) throw new Error('Receipt attempt outcome does not match its effects.');
            if (receipt.request.targetIds && receipt.effects.some(effect => !receipt.request.targetIds.includes(effect.targetId))) throw new Error('Receipt applied an effect to an unrequested target.');
            if (receipt.request.targetIds === null && receipt.effects.some(effect => effect.targetId !== receipt.actorId)) throw new Error('Implicit self-target receipt contains another target.');
            for (const effect of receipt.effects) if (!receipt.checks.some(check => check.targetId === effect.targetId && check.outcome.success === effect.success)) throw new Error('Receipt effect has no matching check outcome.');
        }
        if (receipt.techniqueChanges !== undefined) {
            if (!Array.isArray(receipt.techniqueChanges)) throw new Error('Receipt techniqueChanges must be an array.');
            for (const change of receipt.techniqueChanges) {
                Technique.assertKeys(change, ['kind', 'actorId', 'techniqueId', 'definitionRevision', 'personalRevision', 'provenance'], 'receipt.techniqueChange');
                if (!['learned', 'improved'].includes(change.kind) || change.actorId !== receipt.actorId || change.techniqueId !== receipt.techniqueId) throw new Error('Invalid receipt technique change identity.');
                Technique.number(change.personalRevision, 'receipt.techniqueChange.personalRevision', { integer: true, minimum: 1 });
                if (change.definitionRevision !== undefined) definitions.get(receipt.techniqueId).getRevision(Technique.number(change.definitionRevision, 'receipt.techniqueChange.definitionRevision', { integer: true, minimum: 1 }));
                if (change.provenance !== undefined) Technique.normalizeProvenance(change.provenance);
            }
        }
        if (receipt.request.questReward !== undefined || receipt.questRewardResult !== undefined) {
            if (!['learn', 'improve'].includes(receipt.kind) || !receipt.request.questReward || !receipt.questRewardResult) throw new Error('Quest technique receipts require both original quest authorization and immutable result.');
            const q = receipt.request.questReward;
            Technique.assertKeys(q, ['questId', 'benefitId', 'requestFingerprint', 'rewardType', 'promise'], 'receipt.request.questReward');
            for (const key of ['questId', 'benefitId', 'requestFingerprint', 'rewardType']) Technique.text(q[key], `receipt.request.questReward.${key}`);
            const Rewards = require('./QuestTechniqueRewards.js');
            Technique.assertKeys(q.promise, ['type', 'targetId', 'prepared'], 'receipt.request.questReward.promise');
            const promised = Rewards.normalize({ id: q.benefitId, label: receipt.questRewardResult.display.label, ...q.promise });
            if (promised.type !== q.rewardType || promised.targetId !== receipt.techniqueId || Rewards.requestFingerprint(promised) !== q.requestFingerprint || (receipt.kind === 'learn') !== (q.rewardType === 'technique-learn')) throw new Error('receipt.request.questReward identity/fingerprint differs from its original promise; restore the matching receipt.');
            const result = require('./QuestRewardResults.js').normalize(receipt.questRewardResult, { questId: q.questId, benefitId: q.benefitId, actorId: receipt.actorId, type: q.rewardType, requestFingerprint: q.requestFingerprint });
            if (result.operation.domain !== 'technique' || result.operation.operationId !== receipt.operationId || result.display.technique.id !== receipt.techniqueId) throw new Error('Quest technique result does not match its authoritative operation.');
            if (receipt.kind === 'improve' && (receipt.evidenceIds.length || receipt.request.evidenceIds.length)) throw new Error('Quest upgrades cannot invent or consume unrelated evidence.');
            const expectedOperation = Rewards.operationId({ id: q.questId }, { id: q.benefitId }, { id: receipt.actorId });
            if (receipt.operationId !== expectedOperation) throw new Error('Quest technique receipt operationId must encode its exact quest, benefit and actor tuple.');
            if (receipt.kind === 'improve') {
                if (!same(result.display.technique.after, receipt.request.mechanics) || !result.display.technique.before) throw new Error('Quest upgrade receipt requires its immutable matching before/after mechanics.');
                const before = result.display.technique.before;
                const p = promised.prepared;
                if (p.mode === 'managed-step') {
                    if (!same(receipt.request.improvement, p.improvement) || !before.balance || before.balance.policy.digest !== p.policyDigest || before.balance.schemaVersion !== p.recipeSchemaVersion || Rewards.recipeFingerprint(before) !== p.recipeFingerprint) throw new Error('Quest upgrade receipt differs from its authorized saved policy/step/component.');
                    const expected = Technique.normalizeRevision(BalancePolicy.compilePersonalImprovement({ learned: { mechanics: before }, proposal: p.improvement }));
                    if (!same(expected, receipt.request.mechanics)) throw new Error('Quest upgrade receipt mechanics do not represent exactly one additional promised step.');
                } else if (Rewards.fingerprint(before) !== p.baseFingerprint || !same(Rewards.customRevision(before, p.customChange), receipt.request.mechanics)) throw new Error('Quest custom upgrade receipt does not match its exact base and verifiable beneficial change.');
            }

        }
        if (receipt.kind === 'learn') {
            Technique.assertKeys(receipt.request, ['kind', 'actorId', 'techniqueId', 'disciplineId', 'definitionRevision', 'questReward'], 'receipt.request');
            if (receipt.request.disciplineId !== undefined) Technique.text(receipt.request.disciplineId, 'receipt.request.disciplineId');
            if (receipt.request.definitionRevision !== undefined) definitions.get(receipt.techniqueId).getRevision(Technique.number(receipt.request.definitionRevision, 'receipt.request.definitionRevision', { integer: true, minimum: 1 }));
        }
        if (receipt.kind === 'improve') {
            Technique.assertKeys(receipt.request, ['kind', 'actorId', 'techniqueId', 'mechanics', 'evidenceIds', 'provenance', 'improvement', 'rebalance', 'personalReset', 'questReward'], 'receipt.request');
            Technique.normalizeRevision(receipt.request.mechanics);
            Technique.normalizeProvenance(receipt.request.provenance);
            if (receipt.request.personalReset !== undefined) {
                if (receipt.request.improvement !== undefined || receipt.request.rebalance !== undefined) throw new Error('A personal reset cannot combine with improvement or catalogue rebalance.');
                const reset = receipt.request.personalReset;
                Technique.assertKeys(reset, ['expectedDefinitionRevision', 'expectedPersonalRevision', 'expectedCatalogRevision', 'targetDefinitionRevision'], 'receipt.request.personalReset');
                for (const key of ['expectedDefinitionRevision', 'expectedPersonalRevision', 'expectedCatalogRevision', 'targetDefinitionRevision']) Technique.number(reset[key], `receipt.request.personalReset.${key}`, { integer: true, minimum: 1 });
                if (reset.targetDefinitionRevision < reset.expectedDefinitionRevision || reset.targetDefinitionRevision > reset.expectedCatalogRevision) throw new Error('Receipt personal reset target must be the pinned or a newer catalogue revision.');
                if (receipt.request.mechanics.revision !== reset.expectedPersonalRevision + 1) throw new Error('Receipt personal reset mechanics must append the next personal revision.');
                if (!same({ ...receipt.request.mechanics, revision: reset.targetDefinitionRevision }, definitions.get(receipt.techniqueId).getRevision(reset.targetDefinitionRevision))) throw new Error('Receipt personal reset mechanics differ from the selected catalogue revision.');
            }
            if (receipt.request.improvement !== undefined) {
                Technique.assertKeys(receipt.request.improvement, ['stepId', 'effectId', 'reason'], 'receipt.request.improvement');
                Technique.text(receipt.request.improvement.stepId, 'receipt.request.improvement.stepId');
                if (receipt.request.improvement.reason !== undefined) Technique.text(receipt.request.improvement.reason, 'receipt.request.improvement.reason');
                if (receipt.request.improvement.effectId !== undefined) Technique.text(receipt.request.improvement.effectId, 'receipt.request.improvement.effectId');
            }
            if (receipt.request.rebalance !== undefined) {
                if (receipt.request.improvement !== undefined) throw new Error('A receipt cannot combine improvement and rebalance requests.');
                const request = receipt.request.rebalance;
                Technique.assertKeys(request, ['expectedDefinitionRevision', 'expectedPersonalRevision', 'expectedPolicyDigest', 'recipe'], 'receipt.request.rebalance');
                for (const key of ['expectedDefinitionRevision', 'expectedPersonalRevision']) Technique.number(request[key], `receipt.request.rebalance.${key}`, { integer: true, minimum: 1 });
                Technique.text(request.expectedPolicyDigest, 'receipt.request.rebalance.expectedPolicyDigest');
                BalancePolicy.validateRecipeProposal(request.recipe);
            }
        }
        if (['improve', 'evidence'].includes(receipt.kind)) {
            if (!Array.isArray(receipt.evidenceIds) || receipt.evidenceIds.some(id => typeof id !== 'string' || !id) || new Set(receipt.evidenceIds).size !== receipt.evidenceIds.length) throw new Error('Invalid receipt evidence IDs.');
        }
        return receipt;
    }

    static #validateResourceFailure(failure) {
        Technique.assertKeys(failure, ['kind', 'resources'], 'receipt.failure');
        if (failure.kind !== 'insufficient_resources' || !Array.isArray(failure.resources) || !failure.resources.length) throw new Error('receipt.failure requires kind insufficient_resources and a nonempty resources list.');
        const identities = new Set();
        for (const [index, cost] of failure.resources.entries()) {
            const at = `receipt.failure.resources[${index}]`;
            Technique.assertKeys(cost, ['costOutcome', 'key', 'resource', 'needId', 'itemId', 'mode', 'unit', 'direction', 'amount', 'value', 'min', 'max', 'nextValue'], at);
            if (!['normal', 'failure'].includes(cost.costOutcome) || !['health', 'need', 'charge'].includes(cost.resource) || !['increase', 'decrease'].includes(cost.direction)) throw new Error(`${at}: select normal/failure costs, a health/need/charge resource and increase/decrease direction.`);
            const identity = `${cost.costOutcome}:${cost.key}`;
            if (identities.has(identity)) throw new Error(`${at}: duplicate resource for this cost outcome; combine costs for each resource.`);
            identities.add(identity);
            for (const field of ['amount', 'value', 'min', 'max', 'nextValue']) Technique.number(cost[field], `${at}.${field}`);
            if (cost.resource === 'health' && (cost.key !== 'health' || cost.direction !== 'decrease' || cost.needId !== undefined)) throw new Error(`${at}: health must use key health and decrease direction without needId.`);
            if (cost.resource === 'need' && cost.key !== `need:${Technique.text(cost.needId, `${at}.needId`)}`) throw new Error(`${at}.key must match its needId.`);
            if (cost.resource === 'charge') {
                if (cost.key !== `charge:${Technique.text(cost.itemId, `${at}.itemId`)}` || cost.direction !== 'decrease' || cost.min !== 0 || cost.needId !== undefined) throw new Error(`${at}: charge must identify its exact item and decreasing zero-minimum pool.`);
                ChargePool.normalizePool({ mode: cost.mode, unit: cost.unit, capacity: cost.max, amount: cost.value });
                ChargePool.validatePayment(cost, cost.amount, at);
            } else if (['itemId', 'mode', 'unit'].some(key => cost[key] !== undefined)) throw new Error(`${at}: itemId, mode and unit are only valid for charge resources.`);
            const expected = cost.resource === 'charge' ? ChargePool.subtract(cost.value, cost.amount) : cost.value + (cost.direction === 'decrease' ? -cost.amount : cost.amount);
            if (cost.amount <= 0 || cost.min > cost.max || cost.value < cost.min || cost.value > cost.max || cost.nextValue !== expected || (cost.nextValue >= cost.min && cost.nextValue <= cost.max)) throw new Error(`${at}: provide a positive required amount and valid current bounds whose exact nextValue exceeds those bounds.`);
        }
    }

    static #validateCalculation(calculation, label, authored = false, status = false) {
        Technique.assertKeys(calculation, ['amount', 'inputs', 'authored', 'unitAmount', 'targetCount', 'perTarget', ...(status ? ['field', 'identity', 'magnitude'] : [])], label);
        Technique.number(calculation.amount, `${label}.amount`);
        if (calculation.perTarget !== undefined) {
            if (calculation.perTarget !== true) throw new Error(`${label}.perTarget must be true when present.`);
            Technique.number(calculation.unitAmount, `${label}.unitAmount`);
            Technique.number(calculation.targetCount, `${label}.targetCount`, { integer: true, minimum: 1 });
            if (calculation.amount !== calculation.unitAmount * calculation.targetCount) throw new Error(`${label}.amount must equal unitAmount times targetCount.`);
        } else if (calculation.unitAmount !== undefined || calculation.targetCount !== undefined) throw new Error(`${label}: unitAmount and targetCount require perTarget true.`);
        if (!calculation.inputs || typeof calculation.inputs !== 'object' || Array.isArray(calculation.inputs)) throw new Error(`${label}.inputs must be an object.`);
        for (const [key, value] of Object.entries(calculation.inputs)) Technique.number(value, `${label}.inputs.${key}`);
        if (authored || calculation.authored !== undefined) Technique.normalizeAmount(calculation.authored, `${label}.authored`, { signed: status });
        if (status && (!['attributes', 'skills', 'needBars', 'needBarMaximums', 'maxHealthPercent'].includes(calculation.field) || typeof calculation.identity !== 'string' || !calculation.identity)) throw new Error(`${label} status binding is invalid.`);
        if (status && calculation.magnitude !== undefined && !['modifier', 'percentModifier', 'delta', 'percentDelta', 'maxHealthPercent'].includes(calculation.magnitude)) throw new Error(`${label} status magnitude is invalid.`);
    }

    static validateState(value, { actors = [], things = [] } = {}) {
        const state = value === undefined ? { disciplines: new Map(), definitions: new Map(), receipts: new Map() } : this.#normalizeState(value);
        this.#validateReferences(state, actors, things);
        return true;
    }

    static hydrate(value) {
        const state = value === undefined ? { disciplines: new Map(), definitions: new Map(), receipts: new Map() } : this.#normalizeState(value);
        this.reset();
        this.#disciplines = state.disciplines;
        this.#automaticDisciplinePolicy = state.automaticDisciplinePolicy ?? null;
        this.#definitions = state.definitions;
        this.#receipts = state.receipts;
        this.#icons = state.icons ?? new Map();
        this.#disciplineIcons = state.disciplineIcons ?? new Map();
        for (const id of this.#disciplines.keys()) IdGenerator.register('discipline', id);
        for (const id of this.#definitions.keys()) IdGenerator.register('technique', id);
        for (const receipt of this.#receipts.values()) {
            if (receipt.attemptedDefinition) IdGenerator.register('technique', receipt.attemptedDefinition.id);
            if (receipt.attemptedDiscipline) IdGenerator.register('discipline', receipt.attemptedDiscipline.id);
        }
    }

    static toJSON({ includePresentation = true } = {}) {
        return {
            version: 1,
            disciplines: clone([...this.#disciplines.values()]),
            definitions: [...this.#definitions.values()].map(value => value.toJSON({ includePresentation })),
            receipts: clone([...this.#receipts.values()]),
            ...(this.#automaticDisciplinePolicy ? { automaticDisciplinePolicy: clone(this.#automaticDisciplinePolicy) } : {}),
            ...(includePresentation ? { icons: clone(Object.fromEntries(this.#icons)), disciplineIcons: clone(Object.fromEntries(this.#disciplineIcons)) } : {})
        };
    }

    static setDefinitionShortDescription(id, value) {
        const definition = this.#requireDefinition(id);
        const summary = Technique.normalizeShortDescription(value);
        if (definition.shortDescription === summary) return definition.toJSON();
        definition.shortDescription = summary;
        return definition.toJSON();
    }

    static #normalizeIcon(value, label = 'Technique icon') {
        Technique.assertKeys(value, ['imageId', 'imagePrompt'], label);
        if (value.imageId !== undefined && value.imageId !== null && (typeof value.imageId !== 'string' || !value.imageId.trim())) throw new TypeError(`${label} imageId must be null or a nonempty string.`);
        if (value.imagePrompt !== undefined && typeof value.imagePrompt !== 'string') throw new TypeError(`${label} imagePrompt must be a string.`);
        return { imageId: value.imageId?.trim() || null, imagePrompt: value.imagePrompt?.trim() || '' };
    }

    static getRuntimeEpoch() { return this.#epoch; }

    static getIcon(id) {
        this.#requireDefinition(id);
        return clone(this.#icons.get(id) ?? { imageId: null, imagePrompt: '' });
    }

    static setIcon(id, updates) {
        this.#requireDefinition(id);
        Technique.assertKeys(updates, ['imageId', 'imagePrompt'], 'technique icon updates');
        const value = this.#normalizeIcon({ ...this.getIcon(id), ...updates });
        this.#icons.set(id, value);
        return clone(value);
    }

    static getDiscipline(id) {
        const value = this.#disciplines.get(id);
        return value ? clone(value) : null;
    }

    static getDisciplineIcon(id) {
        if (!this.#disciplines.has(id)) throw new Error(`Unknown discipline ${id}. ${this.availableDisciplineIds()}`);
        return clone(this.#disciplineIcons.get(id) ?? { imageId: null, imagePrompt: '' });
    }

    static setDisciplineIcon(id, updates) {
        Technique.assertKeys(updates, ['imageId', 'imagePrompt'], 'discipline icon updates');
        const value = this.#normalizeIcon({ ...this.getDisciplineIcon(id), ...updates }, 'Discipline icon');
        this.#disciplineIcons.set(id, value);
        return clone(value);
    }

    static #validateReferences(state, actors, things) {
        const actorEntries = actorList(actors);
        const items = actorList(things);
        const grantIds = new Set();
        const requireDefinition = (id, revision) => {
            const definition = state.definitions.get(id);
            if (!definition) throw new Error(`Missing referenced technique ${id}.`);
            definition.getRevision(revision);
            return definition;
        };
        for (const actor of actorEntries) {
            for (const access of Technique.normalizeDisciplineAccess(actor.disciplineAccess)) {
                if (!state.disciplines.has(access.disciplineId)) throw new Error(`${actor.id}: missing discipline ${access.disciplineId}. ${this.availableDisciplineIds(state.disciplines)}`);
            }
            for (const entry of Technique.normalizeLearned(actor.techniques)) {
                requireDefinition(entry.techniqueId, entry.definitionRevision);
                for (const revision of [entry.mechanics, ...entry.revisionHistory]) this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], state.disciplines, state.definitions);
                for (const evidence of entry.evidence) if (evidence.usedBy) {
                    const receipt = state.receipts.get(evidence.usedBy);
                    if (!receipt || receipt.kind !== 'improve' || receipt.actorId !== actor.id || receipt.techniqueId !== entry.techniqueId || !receipt.evidenceIds.includes(evidence.id)) throw new Error(`Evidence ${evidence.id}: missing matching personal improvement receipt.`);
                }
            }
            const ownedAbilities = typeof actor.getAbilities === 'function' ? actor.getAbilities() : actor.abilities ?? [];
            if (!Array.isArray(ownedAbilities)) throw new Error(`${actor.id}: abilities must be an array.`);
            const statuses = typeof actor.getStatusEffects === 'function'
                ? actor.getStatusEffects()
                : [...(actor.statusEffects ?? []), ...ownedAbilities.flatMap(ability => ability.statusEffects ?? [])];
            const statusSourceIds = new Set();
            for (const status of statuses) {
                if (status.duration === 0) continue;
                for (const grant of Technique.normalizeStatusGrants(status.techniqueGrants ?? [], status.id)) {
                    requireDefinition(grant.techniqueId, grant.definitionRevision);
                    const sourceId = `status:${actor.id}:${grant.id}`;
                    if (statusSourceIds.has(sourceId)) throw new Error(`Duplicate active status technique source ${sourceId}.`);
                    statusSourceIds.add(sourceId);
                }
            }
            for (const effect of statuses) if (effect.techniqueProvenance) {
                const provenance = require('./StatusEffect.js').normalizeTechniqueProvenance(effect.techniqueProvenance);
                requireDefinition(provenance.techniqueId, provenance.definitionRevision);
                const receipt = state.receipts.get(provenance.operationId);
                if (!receipt || receipt.kind !== 'use' || !receipt.effects.some(entry => entry.targetId === actor.id && entry.effectId === provenance.effectId && entry.success)) throw new Error(`Status ${effect.id}: missing matching committed technique effect receipt.`);
                if (receipt.techniqueId !== provenance.techniqueId || receipt.actorId !== provenance.actorId || !same(receipt.source, this.#sourceIdentity(provenance))) throw new Error(`Status ${effect.id}: technique provenance does not match its receipt source.`);
            }
        }
        for (const thing of items) {
            for (const grant of Technique.normalizeGrants(thing.techniqueGrants, thing.id)) {
                requireDefinition(grant.techniqueId, grant.definitionRevision);
                if (grantIds.has(grant.id)) throw new Error(`Duplicate world technique grant ${grant.id}.`);
                grantIds.add(grant.id);
            }
            const raw = typeof thing.toJSON === 'function' ? thing.toJSON() : thing;
            const statusTemplates = [
                ...(raw.statusEffects ?? []), raw.causeStatusEffectOnTarget, raw.causeStatusEffectOnEquipper,
                ...((raw.causeStatusEffects ?? []).map(entry => entry?.effect ?? entry))
            ].filter(Boolean);
            for (const status of statusTemplates) for (const grant of Technique.normalizeStatusGrants(status.techniqueGrants ?? [], status.id)) requireDefinition(grant.techniqueId, grant.definitionRevision);
        }
        // Receipts are immutable historical facts. Nonpersistent NPCs may have
        // been removed after death; only active owner/status/item references
        // above require a current live entity.
    }

    static validateReferences({ actors = require('./Player.js').getAll(), things = require('./Thing.js').getAll() } = {}) {
        this.#validateReferences({ disciplines: this.#disciplines, definitions: this.#definitions, receipts: this.#receipts }, actors, things);
        return true;
    }

    static getDisciplines() { return clone([...this.#disciplines.values()]); }

    static configureProfileDisciplines(profileDisciplines = null) {
        if (profileDisciplines !== null && !Array.isArray(profileDisciplines)) {
            throw new TypeError('techniqueDisciplines must be a list or null.');
        }
        const disciplines = new Map(this.#disciplines);
        const miscellaneousDraft = {
            name: 'Miscellaneous',
            description: 'Techniques that do not fit an established discipline in this world.',
            publicAccess: true
        };
        const miscellaneous = this.resolveDiscipline(miscellaneousDraft, { disciplines });
        disciplines.set(miscellaneous.id, { ...miscellaneous, name: miscellaneousDraft.name, publicAccess: true });

        const selected = new Set();
        const disciplineIds = profileDisciplines === null ? null : profileDisciplines.map((draft, index) => {
            try {
                const discipline = this.resolveDiscipline(draft, { disciplines });
                if (discipline.id === miscellaneous.id) throw new Error('Miscellaneous is supplied by the game. Remove it from the authored list.');
                if (selected.has(discipline.id)) throw new Error(`The list already contains "${discipline.name}". Give each discipline a distinct name.`);
                selected.add(discipline.id);
                disciplines.set(discipline.id, {
                    ...discipline,
                    description: Technique.text(draft.description, 'discipline.description'),
                    publicAccess: draft.publicAccess === true
                });
                return discipline.id;
            } catch (cause) {
                throw new Error(`techniqueDisciplines[${index}]: ${cause.message}`, { cause });
            }
        });
        this.#disciplines = disciplines;
        this.#automaticDisciplinePolicy = { disciplineIds, miscellaneousId: miscellaneous.id };
    }

    static getAutomaticTechniqueDisciplines() {
        if (!this.#automaticDisciplinePolicy) return null;
        const { disciplineIds, miscellaneousId } = this.#automaticDisciplinePolicy;
        const ids = disciplineIds ?? [...this.#disciplines.keys()].filter(id => id !== miscellaneousId);
        return {
            disciplines: clone([...ids, miscellaneousId].map(id => this.#disciplines.get(id))),
            miscellaneousId
        };
    }

    /** Advisory editor baseline; the runtime identity is deliberately not persisted. */
    static getDisciplineEditContext(actor) {
        this.#assertActor(actor);
        return {
            worldId: this.#disciplineEditWorldId,
            disciplines: this.getDisciplines().map(({ id, name, description }) => ({ id, name, description })),
            disciplineAccess: actor.disciplineAccess
        };
    }

    /** Shared presentation and one actor's explicit access commit together. */
    static editDisciplines({ actor, edits, accessIds, accessReason, expected }) {
        this.#assertActor(actor);
        Technique.assertKeys(expected, ['worldId', 'disciplines', 'disciplineAccess'], 'discipline editor baseline');
        if (expected.worldId !== this.#disciplineEditWorldId) throw new Error('The technique world changed. Reopen Edit discipline before saving.');
        if (!Array.isArray(expected.disciplines)) throw new TypeError('The discipline editor baseline requires disciplines.');
        const baseline = new Map();
        for (const entry of expected.disciplines) {
            Technique.assertKeys(entry, ['id', 'name', 'description'], 'discipline editor baseline entry');
            const id = Technique.text(entry.id, 'baseline discipline.id');
            const value = { id, name: Technique.text(entry.name, 'baseline discipline.name'), description: Technique.text(entry.description, 'baseline discipline.description') };
            if (baseline.has(id)) throw new Error(`Duplicate baseline discipline ${id}.`);
            baseline.set(id, value);
        }
        const previousAccess = actor.disciplineAccess;
        const expectedAccess = Technique.normalizeDisciplineAccess(expected.disciplineAccess);
        const byId = values => [...values].sort((left, right) => left.disciplineId.localeCompare(right.disciplineId));
        if (!same(byId(expectedAccess), byId(previousAccess))) throw new Error('This character’s discipline access changed. Reopen Edit discipline before saving.');
        if (!Array.isArray(edits)) throw new TypeError('Discipline edits must be an array.');
        if (!Array.isArray(accessIds)) throw new TypeError('Discipline accessIds must be an array.');
        if (accessReason !== undefined && typeof accessReason !== 'string') throw new TypeError('Discipline accessReason must be a string.');
        const disciplines = new Map(this.#disciplines);
        const editedIds = new Set();
        for (const edit of edits) {
            Technique.assertKeys(edit, ['id', 'name', 'description'], 'discipline edit');
            const id = Technique.text(edit.id, 'discipline edit.id');
            if (editedIds.has(id)) throw new Error(`Duplicate discipline edit ${id}.`);
            editedIds.add(id);
            const previous = this.#disciplines.get(id);
            if (!previous) throw new Error(`Unknown discipline ${id}. ${this.availableDisciplineIds()}`);
            if (!same(baseline.get(id), { id, name: previous.name, description: previous.description })) throw new Error(`Discipline ${id} changed. Reopen Edit discipline before saving.`);
            const updated = Technique.normalizeDiscipline({ ...previous, name: edit.name, description: edit.description });
            const miscellaneousId = this.#automaticDisciplinePolicy?.miscellaneousId;
            if (id === miscellaneousId && updated.name !== 'Miscellaneous') {
                throw new Error('The shared discipline is named Miscellaneous. Keep that name when editing its description.');
            }
            if (miscellaneousId && id !== miscellaneousId && /[\p{L}\p{N}]/u.test(updated.name)
                && IdGenerator.normalizeName(updated.name) === 'miscellaneous') {
                throw new Error('Miscellaneous is reserved for the shared discipline. Choose another name.');
            }
            disciplines.set(id, updated);
        }
        const requestedIds = new Set();
        const access = Technique.normalizeDisciplineAccess(accessIds.map(value => {
            const disciplineId = Technique.text(value, 'discipline access ID');
            if (requestedIds.has(disciplineId)) throw new Error(`Duplicate discipline access ${disciplineId}.`);
            requestedIds.add(disciplineId);
            if (!disciplines.has(disciplineId)) throw new Error(`Unknown discipline ${disciplineId}. ${this.availableDisciplineIds(disciplines)}`);
            const previous = previousAccess.find(entry => entry.disciplineId === disciplineId);
            if (previous) return previous;
            const reason = Technique.text(accessReason, 'Reason / source of newly granted access');
            return { disciplineId, provenance: { kind: 'editor', reason } };
        }));
        const disciplinesChanged = [...editedIds].some(id => !same(this.#disciplines.get(id), disciplines.get(id)));
        const accessChanged = !same(byId(previousAccess), byId(access));
        try {
            if (accessChanged) actor.disciplineAccess = access;
            if (disciplinesChanged) this.#disciplines = disciplines;
        } catch (cause) {
            try {
                if (!same(actor.disciplineAccess, previousAccess)) actor.disciplineAccess = previousAccess;
            } catch (rollbackError) {
                throw new AggregateError([cause, rollbackError], 'Discipline editing failed and access rollback was incomplete. Do not retry; inspect the character state.');
            }
            throw cause;
        }
        return { disciplinesChanged, accessChanged };
    }
    static getDefinition(id) { const value = this.#definitions.get(id); return value ? value.toJSON() : null; }
    static getDefinitions() { return [...this.#definitions.values()].map(value => value.toJSON()); }
    static getReceipt(operationId) { const value = this.#receipts.get(operationId); return value ? clone(value) : null; }
    static getReceiptsForTurn(turnId) { return clone([...this.#receipts.values()].filter(receipt => receipt.kind === 'use' && receipt.turnId === turnId)); }

    static availableDisciplineIds(disciplines = this.#disciplines) {
        const values = disciplines instanceof Map ? [...disciplines.keys()] : disciplines.map(value => value.id);
        return `Available discipline IDs: ${values.join(', ') || 'none'}.`;
    }

    /** Resolve new proposals without changing saved identities or canonical rules. */
    static resolveDiscipline(raw, { disciplines = this.#disciplines } = {}) {
        const catalogue = disciplines instanceof Map ? disciplines : new Map(disciplines.map(value => [value.id, value]));
        Technique.assertKeys(raw, ['id', 'name', 'description', 'accessRequirements', 'publicAccess', 'provenance'], 'discipline');
        // An ID-bearing reviewed draft may outlive a catalogue rename.
        if (raw.id !== undefined && catalogue.has(raw.id)) {
            Technique.normalizeDiscipline(raw);
            return clone(catalogue.get(raw.id));
        }
        const normalizedName = IdGenerator.normalizeName(Technique.text(raw.name, 'discipline.name'));
        const matches = [...catalogue.values()].filter(value => /[\p{L}\p{N}]/u.test(value.name) && IdGenerator.normalizeName(value.name) === normalizedName);
        if (matches.length > 1) throw new Error(`discipline.name "${raw.name}" matches multiple existing discipline IDs: ${matches.map(value => value.id).join(', ')}. Resolve the catalogue ambiguity before proposing this discipline; existing IDs and references are preserved.`);
        if (matches.length) {
            const existing = matches[0];
            Technique.normalizeDiscipline({ ...raw, id: raw.id ?? existing.id });
            if (raw.id !== undefined && raw.id !== existing.id) throw new Error(`discipline.id ${raw.id} conflicts with canonical discipline ${existing.id} for title "${raw.name}". Reuse the canonical discipline ID without a new candidateDiscipline; existing draft identities cannot be rewritten.`);
            return clone(existing);
        }
        const id = require('./RewardIdAllocator.js').discipline(raw.name, catalogue, raw.id);
        if (catalogue.has(id)) throw new Error(`discipline.name "${raw.name}" derives occupied ID ${id}, which belongs to "${catalogue.get(id).name}". Reuse the existing canonical discipline if appropriate, or choose a distinct title; its saved ID and references cannot be overwritten.`);
        const value = Technique.normalizeDiscipline({ ...raw, id });
        IdGenerator.register('discipline', value.id);
        return value;
    }

    static #resolveCandidateDiscipline(candidate, proposal, disciplines = this.#disciplines) {
        this.#assertCandidateAuthoring(candidate);
        if (!proposal) return { candidate, candidateDiscipline: null };
        const candidateDiscipline = this.resolveDiscipline(proposal, { disciplines });
        if (candidate && candidate.disciplineId !== undefined && candidate.disciplineId !== candidateDiscipline.id) throw new Error('Candidate discipline identity does not match candidate technique. Reuse its canonical disciplineId without candidateDiscipline, or omit disciplineId for a new sibling discipline.');
        return { candidate: candidate ? { ...candidate, disciplineId: candidateDiscipline.id } : candidate, candidateDiscipline };
    }

    static addDiscipline(raw) {
        const value = this.resolveDiscipline(raw);
        if (this.#disciplines.has(value.id)) return clone(this.#disciplines.get(value.id));
        this.#disciplines.set(value.id, value);
        IdGenerator.register('discipline', value.id);
        return clone(value);
    }

    static addDefinition(raw, { actor, origin = 'automatic', config } = {}) {
        this.#assertCandidateAuthoring(raw);
        const value = new Technique(BalancePolicy.materializeDefinition(raw, { actor, origin, config }));
        if (this.#definitions.has(value.id)) throw new Error(`Technique ${value.id} already exists.`);
        if (!this.#disciplines.has(value.disciplineId)) throw new Error(`Unknown discipline ${value.disciplineId}. ${this.availableDisciplineIds()}`);
        const definitions = new Map([...this.#definitions, [value.id, value]]);
        for (const revision of value.revisions) {
            this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], this.#disciplines, definitions);
            for (const effect of revision.effects) for (const grant of effect.status?.techniqueGrants ?? []) {
                const granted = definitions.get(grant.techniqueId);
                if (!granted) throw new Error(`Technique status references missing grant ${grant.techniqueId}. For an authored nested grant, select an existing catalogue techniqueId and definitionRevision; an invalid grant in an existing catalogue definition requires catalogue repair.`);
                granted.getRevision(grant.definitionRevision);
            }
        }
        if (this.#findEquivalent(value)) throw new Error(`Technique ${value.semanticKey} already exists.`);
        this.#definitions.set(value.id, value);
        IdGenerator.register('technique', value.id);
        return value.toJSON();
    }

    static #attachmentAbilitySnapshot(ability) {
        const { imageId, imagePrompt, ...mechanics } = ability;
        return mechanics;
    }

    static getAbilityAttachmentExpected(actor, abilityIds, { pendingAbility = null } = {}) {
        this.#assertActor(actor);
        if (!Array.isArray(abilityIds) || !abilityIds.length || new Set(abilityIds).size !== abilityIds.length) throw new Error('Attachment expectation requires distinct ability IDs.');
        const abilities = actor.getAbilities();
        if (pendingAbility) {
            if (abilityIds.length !== 1 || pendingAbility.id !== abilityIds[0] || abilities.some(entry => entry.id === pendingAbility.id)) {
                throw new Error('Pending attachment preview requires one distinct, unowned ability.');
            }
            abilities.push(clone(pendingAbility));
        }
        return {
            worldId: this.#epoch,
            actorId: actor.id,
            abilities: abilityIds.map(id => {
                const ability = abilities.find(entry => entry.id === Technique.text(id, 'abilityId'));
                if (!ability) throw new Error(`Ability ${id} is no longer owned by ${actor.name}.`);
                return this.#attachmentAbilitySnapshot(ability);
            })
        };
    }

    static #validateAuthoringCheckReferences(actor, revisions, revisionPath) {
        this.#validateCheckReferences({
            actorSkills: [...actor.getSkills().keys()],
            configuredSkills: this.#configuredCheckSkills(),
            attributes: actor.getAttributeNames()
        }, revisions, revisionPath);
    }

    static #configuredCheckSkills() {
        return [...require('./Player.js').getAvailableSkills().keys()]
            .filter(name => !['n/a', 'none'].includes(name.toLowerCase()));
    }

    /** Check a saved reference during NPC parsing, before the generated actor exists. */
    static validateNpcStartingTechniqueChecks(techniqueId) {
        const definition = this.#definitions.get(techniqueId);
        if (!definition) throw new Error(`Unknown NPC starting technique ${techniqueId}.`);
        const skills = this.#configuredCheckSkills();
        this.#validateCheckReferences({
            actorSkills: skills,
            configuredSkills: skills,
            attributes: null
        }, [definition.getRevision()], 'revisions');
    }

    static #validateCheckReferences({ actorSkills, configuredSkills, attributes }, revisions, revisionPath) {
        const issues = new ValidationIssueCollector();
        const unknown = (value, names) => value && !names.some(name => name.toLowerCase() === value.toLowerCase());
        const choices = names => names.join(', ') || 'none available';
        const validateCheck = (check, path, sharedCheck) => {
            if (!check) return;
            for (const field of ['skill', 'opposedSkill']) {
                if (!unknown(check[field], actorSkills)) continue;
                const role = field === 'skill' ? 'acting' : 'opposing';
                const alternative = field === 'skill' && sharedCheck && sharedCheck.kind !== 'automatic'
                    ? ' If this effect should share the revision check, omit its per-effect check.'
                    : '';
                issues.add(new Error(`${path}.${field} references unknown skill ${JSON.stringify(check[field])}. Select an actual ${role} skill from the supplied skills: ${choices(actorSkills)}. Attributes belong in attribute or opposedAttribute.${alternative}`));
            }
            for (const field of ['attribute', 'opposedAttribute']) {
                if (attributes && unknown(check[field], attributes)) issues.add(new Error(`${path}.${field} references unknown attribute ${JSON.stringify(check[field])}. Omit ${field} or select an actual attribute: ${choices(attributes)}.`));
            }
            if (unknown(check.defense, configuredSkills)) {
                const fix = configuredSkills.length
                    ? `Omit defense or select a configured skill: ${choices(configuredSkills)}.`
                    : 'Omit defense because no defense skills are configured.';
                issues.add(new Error(`${path}.defense references unknown defense skill ${JSON.stringify(check.defense)}. ${fix} A weapon target's toughness uses the separate toughnessAttribute field.`));
            }
        };
        for (const revision of revisions) {
            const path = `${revisionPath}[${revision.revision - 1}]`;
            validateCheck(revision.check, `${path}.check`);
            for (const [effectIndex, effect] of revision.effects.entries()) {
                validateCheck(effect.check, `${path}.effects[${effectIndex}].check`, revision.check);
            }
        }
        issues.throwIfAny();
    }

    static #prepareAbilityAttachmentBatch({ actor, entries, expected, origin = 'automatic', pendingAbility = null }) {
        this.#assertActor(actor);
        if (!['automatic', 'editor'].includes(origin)) throw new Error('Unknown ability attachment authoring origin.');
        if (!Array.isArray(entries) || !entries.length) throw new Error('Ability attachment batch requires entries.');
        const ids = entries.map(entry => Technique.text(entry?.abilityId, 'attachment abilityId'));
        if (new Set(ids).size !== ids.length) throw new Error('Ability attachment batch contains duplicate abilities.');
        const baseline = this.getAbilityAttachmentExpected(actor, ids, { pendingAbility });
        if (expected !== undefined && !same(expected, baseline)) throw new Error('Ability attachments changed after generation; review a fresh draft.');
        // Reserve supplied draft identities before assigning any new compact IDs in this batch.
        for (const entry of entries) for (const status of (Array.isArray(entry?.statusEffects) ? entry.statusEffects : [])) {
            IdGenerator.register('status', status?.id);
            for (const grant of (Array.isArray(status?.techniqueGrants) ? status.techniqueGrants : [])) IdGenerator.register('techniqueGrant', grant?.id);
            for (const option of (Array.isArray(status?.techniqueEntries) ? status.techniqueEntries : [])) {
                IdGenerator.register('techniqueGrant', option?.id);
                IdGenerator.register('discipline', option?.candidateDiscipline?.id);
                IdGenerator.register('technique', option?.candidate?.id);
            }
        }
        const disciplines = new Map(this.#disciplines);
        const definitions = new Map(this.#definitions);
        const draftEntries = [];
        const resolvedEntries = [];
        const issues = new ValidationIssueCollector();
        const currentAbilities = actor.getAbilities();
        if (pendingAbility) currentAbilities.push(clone(pendingAbility));
        for (const [entryIndex, entry] of entries.entries()) {
            if (issues.full) break;
            issues.capture(() => {
            Technique.assertKeys(entry, ['abilityId', 'statusEffects'], `attachment entries[${entryIndex}]`);
            const ability = currentAbilities.find(value => value.id === entry.abilityId);
            if (!ability) throw new Error(`Ability ${entry.abilityId} is no longer owned by ${actor.name}.`);
            if (!Array.isArray(entry.statusEffects)) throw new TypeError(`Ability ${entry.abilityId} statusEffects must be an array.`);
            const draftStatuses = [];
            const resolvedStatuses = [];
            for (const [statusIndex, raw] of entry.statusEffects.entries()) {
                if (issues.full) break;
                const priorDisciplines = new Map(disciplines), priorDefinitions = new Map(definitions);
                try {
                    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError(`Ability ${entry.abilityId} status ${statusIndex} must be an object.`);
                    const statusIssues = new ValidationIssueCollector();
                    const { techniqueEntries, ...statusFields } = raw;
                    if (statusFields.techniqueGrants !== undefined && techniqueEntries !== undefined) throw new Error('Status cannot combine techniqueGrants with techniqueEntries. Use techniqueEntries for an authored draft, or techniqueGrants for resolved references; keep one representation.');
                    const statusId = statusFields.id ?? IdGenerator.next('status', (typeof statusFields.name === 'string' && statusFields.name.trim()) || statusFields.description);
                    const status = new (require('./StatusEffect.js'))({ ...statusFields, id: statusId, duration: statusFields.duration ?? -1, register: false });
                    if (status.duration !== -1) statusIssues.add(new Error(`Ability status ${statusId} must be permanent. Set duration to -1; temporary activated changes belong in a granted technique effect.status.`));
                    if (status.needBars.length) statusIssues.add(new Error(`Ability status ${statusId} cannot contain per-minute need bars. Remove outer needBars; supported activated need changes belong in a granted technique effect.status.needBars.`));
                    for (const [index, modifier] of status.attributes.entries()) if (!actor.getAttributeNames().some(name => name.toLowerCase() === modifier.attribute.toLowerCase())) statusIssues.add(new Error(`attributes[${index}]: Ability status ${statusId} has unknown attribute ${modifier.attribute}. Select an actual owner attribute: ${actor.getAttributeNames().join(", ")}.`));
                    for (const [index, modifier] of status.skills.entries()) if (![...actor.getSkills().keys()].some(name => name.toLowerCase() === modifier.skill.toLowerCase())) statusIssues.add(new Error(`skills[${index}]: Ability status ${statusId} has unknown skill ${modifier.skill}. Select an actual owner skill: ${[...actor.getSkills().keys()].join(", ") || "none available"}.`));
                    const needChoices = Object.values(require('./Player.js').needBarDefinitions).flatMap(bar => [bar.id, bar.name]).filter(Boolean);
                    for (const [index, modifier] of status.needBarMaximums.entries()) if (!needChoices.some(name => name.toLowerCase() === modifier.name.toLowerCase())) statusIssues.add(new Error(`needBarMaximums[${index}].name: Ability status ${statusId} has unknown need ${modifier.name}. Choose a configured need: ${needChoices.join(', ') || 'none available'}.`));
                    const canonicalEntries = [];
                    const grants = statusFields.techniqueGrants === undefined ? [] : statusIssues.capture(() => Technique.normalizeStatusGrants(statusFields.techniqueGrants, statusId));
                    if (techniqueEntries !== undefined) {
                        if (!Array.isArray(techniqueEntries)) statusIssues.add(new TypeError(`Ability status ${statusId} techniqueEntries must be an array.`));
                        for (const [grantIndex, rawOption] of (Array.isArray(techniqueEntries) ? techniqueEntries : []).entries()) {
                            if (statusIssues.full) break;
                            try {
                                Technique.assertKeys(rawOption, ['id', 'techniqueId', 'disciplineId', 'definitionRevision', 'candidate', 'candidateDiscipline', 'provenance'], `ability status ${statusId} techniqueEntries[${grantIndex}]`);
                                const option = clone(rawOption);
                                let proposedDiscipline = null;
                                if (option.candidateDiscipline) {
                                    proposedDiscipline = this.resolveDiscipline(option.candidateDiscipline, { disciplines });
                                    option.candidateDiscipline = clone(proposedDiscipline);
                                    const existingDiscipline = disciplines.get(proposedDiscipline.id);
                                    if (existingDiscipline && !same(existingDiscipline, proposedDiscipline)) throw new Error(`Cannot overwrite discipline ${proposedDiscipline.id}. Reuse its existing catalogue ID without candidateDiscipline, or propose a distinct new discipline without a supplied ID.`);
                                }
                                if (option.candidate) {
                                    this.#assertCandidateAuthoring(option.candidate);
                                    option.candidate.id ??= require('./RewardIdAllocator.js').allocate('technique', 'technique');
                                    if (proposedDiscipline && option.candidate.disciplineId !== undefined && option.candidate.disciplineId !== proposedDiscipline.id) throw new Error('Technique candidate and proposed discipline IDs disagree. Reuse an existing candidate.disciplineId without candidateDiscipline, or omit disciplineId when proposing its sibling candidateDiscipline.');
                                    option.candidate.disciplineId ??= proposedDiscipline?.id;
                                    option.candidate.provenance ??= { kind: 'generation', reason: `Attached to ${ability.name}` };
                                    // Pending drafts persist the actual choices resolved during this preview.
                                    const recipes = new ValidationIssueCollector();
                                    for (const [revisionIndex, revision] of (option.candidate.revisions || []).entries()) if (revision.recipe) recipes.capture(() => {
                                        try { revision.recipe = BalancePolicy.resolveAuthoringRecipeProposal(revision.recipe, { actor }); }
                                        catch (cause) { throw withValidationContext(cause, `candidate.revisions[${revisionIndex}]`); }
                                    });
                                    recipes.throwIfAny();
                                }
                                let definition = definitions.get(option.techniqueId ?? option.candidate?.id);
                                if (option.candidate) {
                                    const candidate = new Technique(BalancePolicy.materializeDefinition(option.candidate, { actor, origin }));
                                    this.#validateAuthoringCheckReferences(actor, candidate.revisions, 'candidate.revisions');
                                    if (definition && !same(definition.toJSON({ includePresentation: false }), candidate.toJSON({ includePresentation: false }))) {
                                        throw new Error(`Attachment candidate cannot overwrite technique ${definition.id}. Reference it using techniqueId without candidate, or propose a distinct new candidate without a supplied ID.`);
                                    }
                                    definition ??= this.#findEquivalentIn(definitions, candidate) ?? candidate;
                                }
                                if (!definition) throw new Error(`Unknown attached technique ${option.techniqueId ?? option.candidate?.id}. Use an existing catalogue techniqueId, or provide a complete new candidate instead of the reference.`);
                                const chosenId = option.disciplineId ?? proposedDiscipline?.id ?? definition.disciplineId;
                                if (!disciplines.has(chosenId) && proposedDiscipline?.id !== chosenId) throw new Error(`Missing discipline ${chosenId} for attached technique. ${this.availableDisciplineIds(disciplines)} A new candidate needs an existing catalogue disciplineId or sibling candidateDiscipline; an existing definition with a missing discipline needs catalogue repair.`);
                                if (!definition.disciplineIds.includes(chosenId)) definition = new Technique({ ...definition.toJSON(), disciplineIds: [...definition.disciplineIds, chosenId] });
                                option.techniqueId = definition.id;
                                const revision = definition.getRevision(option.definitionRevision);
                                option.definitionRevision = revision.revision;
                                const checks = new ValidationIssueCollector();
                                checks.capture(() => Technique.validateRevisionAmounts(revision, actor, `ability ${ability.name} technique ${definition.name}`));
                                checks.capture(() => this.#costs(actor, revision.costs, 'ability technique costs', { requireAffordable: false }));
                                checks.capture(() => this.#costs(actor, revision.failureCosts ?? [], 'ability technique failure costs', { requireAffordable: false }));
                                const candidateDisciplines = new Map(disciplines), candidateDefinitions = new Map(definitions);
                                if (proposedDiscipline) candidateDisciplines.set(proposedDiscipline.id, proposedDiscipline);
                                candidateDefinitions.set(definition.id, definition);
                                checks.capture(() => this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], candidateDisciplines, candidateDefinitions));
                                checks.throwIfAny();
                                const grant = { id: option.id ?? `status_grant:${statusId}:${grantIndex}`, sourceStatusId: statusId, techniqueId: definition.id,
                                    ...(option.disciplineId ? { disciplineId: chosenId } : {}), definitionRevision: revision.revision,
                                    ...(option.provenance ? { provenance: Technique.normalizeProvenance(option.provenance) } : {}) };
                                option.id = grant.id;
                                grants.push(grant);
                                canonicalEntries.push(option);
                                if (proposedDiscipline) disciplines.set(proposedDiscipline.id, proposedDiscipline);
                                definitions.set(definition.id, definition);
                            } catch (cause) {
                                statusIssues.add(withValidationContext(cause, `techniqueEntries[${grantIndex}]`));
                            }
                        }
                    }
                    statusIssues.throwIfAny();
                    status.update({ techniqueGrants: grants });
                    for (const grant of status.techniqueGrants) {
                        const granted = definitions.get(grant.techniqueId);
                        if (!granted) throw new Error(`Ability status ${statusId} references missing technique ${grant.techniqueId}. Choose an existing catalogue techniqueId and valid definitionRevision for this grant.`);
                        granted.getRevision(grant.definitionRevision);
                    }
                    resolvedStatuses.push(status.toJSON());
                    draftStatuses.push({ ...statusFields, id: statusId, duration: -1, ...(techniqueEntries === undefined ? { techniqueGrants: grants } : { techniqueEntries: canonicalEntries }) });
                } catch (cause) {
                    // Failed statuses must not make invalid definitions available
                    // to subsequent independent sibling validation.
                    disciplines.clear(); for (const [id, value] of priorDisciplines) disciplines.set(id, value);
                    definitions.clear(); for (const [id, value] of priorDefinitions) definitions.set(id, value);
                    issues.add(withValidationContext(cause, `attachment entries[${entryIndex}].statusEffects[${statusIndex}]`));
                }
            }
            resolvedEntries.push({ abilityId: ability.id, statusEffects: resolvedStatuses });
            draftEntries.push({ abilityId: ability.id, statusEffects: draftStatuses });
            });
        }
        issues.throwIfAny();
        for (const discipline of disciplines.values()) this.#validateRequirementReferences(discipline.accessRequirements, disciplines, definitions);
        for (const definition of definitions.values()) for (const revision of definition.revisions) {
            this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], disciplines, definitions);
            for (const effect of revision.effects) for (const grant of effect.status?.techniqueGrants ?? []) {
                const granted = definitions.get(grant.techniqueId);
                if (!granted) throw new Error(`Technique status references missing grant ${grant.techniqueId}. For an authored nested grant, select an existing catalogue techniqueId and definitionRevision; an invalid grant in an existing catalogue definition requires catalogue repair.`);
                granted.getRevision(grant.definitionRevision);
            }
        }
        const prospectiveAbilities = currentAbilities.map(ability => {
            const update = resolvedEntries.find(entry => entry.abilityId === ability.id);
            return update ? { ...ability, statusEffects: update.statusEffects } : ability;
        });
        try { actor.previewMaxHealthForAbilities(prospectiveAbilities); }
        catch (cause) {
            throw new Error(`Prospective ability validation: ${cause.message} If maximum health is invalid, review the authored health-attribute and maxHealthPercent modifiers; the combined result must be finite and positive.`, { cause });
        }
        const prospectiveStatuses = [...actor.getIntrinsicStatusEffects(), ...prospectiveAbilities.flatMap(ability => ability.statusEffects ?? [])];
        const sourceIds = new Set();
        for (const status of prospectiveStatuses) for (const grant of status.techniqueGrants ?? []) {
            const sourceId = `status:${actor.id}:${grant.id}`;
            if (sourceIds.has(sourceId)) throw new Error(`Duplicate status technique source ${sourceId}. Give distinct grants distinct IDs; do not reuse a grant identity across statuses.`);
            sourceIds.add(sourceId);
        }
        return { actor, baseline, draftEntries, resolvedEntries, disciplines, definitions };
    }

    static previewAbilityAttachmentBatch(options) {
        const plan = this.#prepareAbilityAttachmentBatch(options);
        return {
            entries: clone(plan.draftEntries), resolvedEntries: clone(plan.resolvedEntries),
            newDisciplines: [...plan.disciplines.values()].filter(value => !this.#disciplines.has(value.id)).map(clone),
            newDefinitions: [...plan.definitions.values()].filter(value => !this.#definitions.has(value.id)).map(value => value.toJSON()),
            expected: clone(plan.baseline)
        };
    }

    static applyAbilityAttachmentBatch(options) {
        if (options?.pendingAbility) throw new Error('Pending ability attachments cannot be applied before selection.');
        const actorId = options?.actor?.id;
        const fingerprint = createHash('sha256').update(JSON.stringify(canonical({
            actorId, entries: options?.entries, expected: options?.expected
        }))).digest('hex');
        const pending = actorId && this.#pendingAttachmentContext.get(actorId);
        if (pending) {
            if (pending.fingerprint !== fingerprint) throw new Error(`Character ${actorId} has a committed ability attachment notification awaiting its exact retry.`);
            const recovered = require('./Globals.js').retryStagedContextUpdates(pending.identity);
            if (!recovered) throw new Error(`Character ${actorId} lost its committed ability attachment notification.`);
            this.#pendingAttachmentContext.delete(actorId);
            return recovered;
        }
        const plan = this.#prepareAbilityAttachmentBatch(options);
        const beforeAbilities = plan.actor.getAbilities();
        const beforeHealth = plan.actor.health;
        const beforeDisciplines = this.#disciplines;
        const beforeDefinitions = this.#definitions;
        const Globals = require('./Globals.js');
        const identity = Globals.contextPublicationReady ? {
            runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
            operationId: IdGenerator.nextSequential('technique_attachment'), operationVersion: '1'
        } : null;
        const changes = identity ? [{ type: 'entity', projection: 'actor', id: plan.actor.id,
            set: [{ path: 'abilities', value: [] }, { path: 'statusEffects', value: [] },
                { path: 'techniques', value: [] }, { path: 'needs', value: [] }] }] : [];
        const commit = () => {
          try {
            if (identity) Globals.queueContextUpdate({ ...identity, changes });
            this.#disciplines = plan.disciplines;
            this.#definitions = plan.definitions;
            const replacement = beforeAbilities.map(ability => {
                const update = plan.resolvedEntries.find(entry => entry.abilityId === ability.id);
                return update ? { ...ability, statusEffects: update.statusEffects } : ability;
            });
            plan.actor.setAbilities(replacement);
            this.validateReferences();
            for (const id of this.#disciplines.keys()) if (!beforeDisciplines.has(id)) IdGenerator.register('discipline', id);
            for (const id of this.#definitions.keys()) if (!beforeDefinitions.has(id)) IdGenerator.register('technique', id);
            return { entries: clone(plan.resolvedEntries), newDisciplines: [...this.#disciplines.keys()].filter(id => !beforeDisciplines.has(id)), newDefinitions: [...this.#definitions.keys()].filter(id => !beforeDefinitions.has(id)) };
        } catch (cause) {
            this.#disciplines = beforeDisciplines;
            this.#definitions = beforeDefinitions;
            try { plan.actor.setAbilities(beforeAbilities); plan.actor.setHealth(beforeHealth); }
            catch (rollback) { throw new AggregateError([cause, rollback], 'Ability attachment rollback failed; do not retry.', { cause }); }
            throw cause;
          }
        };
        if (!identity) return commit();
        try { return Globals.withStagedContextUpdates({ ...identity, changes }, commit); }
        catch (error) {
            if (error.committedOperationId === identity.operationId) {
                this.#pendingAttachmentContext.set(plan.actor.id, { identity, fingerprint });
            }
            throw error;
        }
    }

    static reviseDefinition(id, mechanics, { actor, origin = 'automatic', config, convertToCustom = false } = {}) {
        const definition = this.#requireDefinition(id);
        if (definition.getRevision().balance && !mechanics.balance && !mechanics.recipe && !(origin === 'editor' && convertToCustom)) throw new Error('Managed catalogue edits must retain balance or explicitly convert to custom.');
        const revision = Technique.normalizeRevision(BalancePolicy.materializeRevision(mechanics, { actor, origin, config }));
        if (revision.revision !== definition.revisions.length + 1) throw new Error('A catalogue edit must append the next numbered revision.');
        this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], this.#disciplines, this.#definitions);
        for (const effect of revision.effects) for (const grant of effect.status?.techniqueGrants ?? []) this.#requireDefinition(grant.techniqueId).getRevision(grant.definitionRevision);
        const replacement = new Technique({ ...definition.toJSON(), revisions: [...definition.revisions, revision] });
        this.#definitions.set(id, replacement);
        return replacement.toJSON();
    }

    static #requireDefinition(id) {
        const definition = this.#definitions.get(id);
        if (!definition) throw new Error(`Unknown technique ${id}.`);
        return definition;
    }

    static validateStatusGrants(effects) {
        if (!Array.isArray(effects)) throw new TypeError('Status grant validation requires an array.');
        const ids = new Set();
        for (const effect of effects) for (const grant of Technique.normalizeStatusGrants(effect.techniqueGrants ?? [], effect.id)) {
            if (ids.has(grant.id)) throw new Error(`Duplicate active status technique grant ${grant.id}.`);
            ids.add(grant.id);
            const definition = this.#requireDefinition(grant.techniqueId);
            definition.getRevision(grant.definitionRevision);
            if (grant.disciplineId && !definition.disciplineIds.includes(grant.disciplineId)) throw new Error(`Status grant ${grant.id} discipline ${grant.disciplineId} is not associated with technique ${definition.id}. Repair the grant or technique membership.`);
        }
        return true;
    }

    static #findEquivalentIn(definitions, candidate) {
        const matches = [...definitions.values()].filter(value => value.disciplineIds.includes(candidate.disciplineId)
            && value.semanticKey === candidate.semanticKey);
        if (matches.length > 1) throw new Error(`Technique semantic identity ${candidate.disciplineId}:${candidate.semanticKey} matches multiple saved definitions (${matches.map(value => value.id).join(', ')}). Reference the intended exact techniqueId instead of proposing a candidate with this semantic identity.`);
        return matches[0] ?? null;
    }

    static #assertCandidateAuthoring(candidate) {
        if (candidate && Object.hasOwn(candidate, 'unique')) throw new Error('candidate.unique is no longer an authoring field. Remove unique; any actor may learn the same catalogue technique ID.');
    }

    static #findEquivalent(candidate) {
        return this.#findEquivalentIn(this.#definitions, candidate);
    }

    static findMatches(intent, { actor = null } = {}) {
        const normalized = Technique.text(intent, 'technique intent').toLowerCase();
        const visible = actor ? new Set(this.getAvailable(actor, { includeBlocked: true }).map(entry => entry.techniqueId)) : null;
        return [...this.#definitions.values()].filter(value => (!visible || visible.has(value.id)) && [value.semanticKey, value.name, ...value.aliases].some(term => term.toLowerCase() === normalized)).map(value => value.toJSON());
    }

    static #assertActor(actor) {
        if (!actor || typeof actor.id !== 'string' || typeof actor.setTechniques !== 'function') throw new TypeError('Technique actor must be an authoritative Player.');
        if (getActor(actor.id) !== actor) throw new Error(`Technique actor ${actor.id} is not registered in this world.`);
    }

    static #assertEligible(actor) {
        const blocker = this.getStartBlocker(actor);
        if (blocker) throw new Error(blocker);
    }

    static getStartBlocker(actor) {
        this.#assertActor(actor);
        return actor.isDead || actor.isDisabled || actor.health <= 0
            ? `${actor.name} cannot start a technique while dead or incapacitated.` : null;
    }

    /** Actor-state rejection cannot be corrected by reauthoring technique mechanics. */
    static assertCanStart(actor) {
        this.#assertEligible(actor);
    }

    static #requirementErrors(actor, requirements, { evidence = [], visitedDisciplines = new Set(), abilityDisciplineAccess = null } = {}) {
        const errors = [];
        for (const requirement of requirements) {
            let passes;
            switch (requirement.kind) {
                case 'level': passes = actor.level >= requirement.minimum; break;
                case 'skill': {
                    const name = [...actor.getSkills().keys()].find(name => name.toLowerCase() === requirement.name.toLowerCase());
                    if (!name) throw new Error(`Unknown prerequisite skill ${requirement.name}.`);
                    passes = actor.getSkillValue(name) >= requirement.minimum;
                    break;
                }
                case 'attribute': {
                    const name = actor.getAttributeNames().find(name => name.toLowerCase() === requirement.name.toLowerCase());
                    if (!name) throw new Error(`Unknown prerequisite attribute ${requirement.name}.`);
                    passes = actor.getAttributeModifier(name) >= requirement.minimum;
                    break;
                }
                case 'discipline': {
                    if (visitedDisciplines.has(requirement.id)) throw new Error(`Cyclic technique discipline access ${requirement.id}.`);
                    const discipline = this.#disciplines.get(requirement.id);
                    if (!discipline) throw new Error(`Missing prerequisite discipline ${requirement.id}. Use an existing catalogue discipline ID for this prerequisite; do not invent a reference. ${this.availableDisciplineIds()}`);
                    const visited = new Set([...visitedDisciplines, requirement.id]);
                    abilityDisciplineAccess ??= this.#abilityStatusDisciplineAccess(actor);
                    passes = this.#disciplineErrors(actor, discipline, visited, abilityDisciplineAccess).length === 0;
                    break;
                }
                case 'technique': passes = actor.techniques.some(entry => entry.techniqueId === requirement.id); break;
                case 'equippedItem': passes = actor.hasEquippedThing(requirement.id); break;
                case 'equipmentType': passes = Object.values(actor.getGear()).some(slot => slot.itemId && [slot.slotType, slot.item?.itemTypeDetail, slot.item?.slot].some(type => typeof type === 'string' && type.toLowerCase() === requirement.name.toLowerCase())); break;
                case 'evidence': passes = [...evidence, ...actor.techniques.flatMap(entry => entry.evidence)].some(entry => entry.id === requirement.id); break;
                case 'ability': passes = actor.getAbilities().some(entry => entry.name.toLowerCase() === requirement.name.toLowerCase()); break;
                case 'class': case 'race': passes = typeof actor[requirement.kind] === 'string' && actor[requirement.kind].toLowerCase() === requirement.name.toLowerCase(); break;
                case 'status': passes = actor.getStatusEffects().some(entry => [entry.name, entry.description].some(name => typeof name === 'string' && name.toLowerCase() === requirement.name.toLowerCase())); break;
                case 'alive': passes = !actor.isDead && actor.health > 0; break;
                default: throw new Error(`Unsupported prerequisite ${requirement.kind}.`);
            }
            if (requirement.present === false) passes = !passes;
            if (!passes) errors.push(`Requires ${requirement.kind} ${requirement.name ?? requirement.id ?? ''}${requirement.minimum !== undefined ? ` >= ${requirement.minimum}` : ''}${requirement.present === false ? ' absent' : ''}.`);
        }
        return errors;
    }

    static #abilityStatusDisciplineAccess(actor) {
        const abilityByStatus = new Map(actor.getAbilities().flatMap(ability => (ability.statusEffects ?? []).map(status => [status.id, ability])));
        const access = new Map();
        for (const status of actor.getStatusEffects()) {
            if (status.duration === 0) continue;
            const ability = abilityByStatus.get(status.id);
            if (!ability) continue;
            for (const grant of status.techniqueGrants ?? []) {
                if (grant.sourceStatusId !== status.id) throw new Error(`Status grant ${grant.id} has an invalid source status.`);
                const definition = this.#requireDefinition(grant.techniqueId);
                definition.getRevision(grant.definitionRevision);
                const disciplineId = grant.disciplineId ?? definition.disciplineId;
                if (!definition.disciplineIds.includes(disciplineId)) throw new Error(`Status grant ${grant.id} names discipline ${disciplineId}, which is not associated with technique ${definition.id}. Repair the grant or technique membership.`);
                const discipline = this.#disciplines.get(disciplineId);
                if (!discipline) throw new Error(`Unknown discipline ${disciplineId}. ${this.availableDisciplineIds()}`);
                if (!access.has(discipline.id)) access.set(discipline.id, {
                    id: discipline.id, name: discipline.name, description: discipline.description,
                    sourceKind: 'ability_status', sourceId: `status:${actor.id}:${grant.id}`,
                    statusId: status.id, abilityId: ability.id, abilityName: ability.name
                });
            }
        }
        return access;
    }

    static #disciplineErrors(actor, discipline, visited = new Set([discipline.id]), abilityDisciplineAccess = null) {
        const access = actor.disciplineAccess.some(entry => entry.disciplineId === discipline.id);
        if (discipline.publicAccess || access) return [];
        abilityDisciplineAccess ??= this.#abilityStatusDisciplineAccess(actor);
        if (abilityDisciplineAccess.has(discipline.id)) return [];
        if (!discipline.accessRequirements.length) return [`No established access to ${discipline.name}.`];
        // Baseline initialized skills are not evidence of discipline access.
        if (discipline.accessRequirements.every(entry => entry.kind === 'skill' && entry.minimum <= 1)) return [`${discipline.name} access cannot be established by baseline initialized skills.`];
        return this.#requirementErrors(actor, discipline.accessRequirements, { visitedDisciplines: visited, abilityDisciplineAccess });
    }

    static #sourceIdentity(source) {
        return { sourceId: source.sourceId, sourceKind: source.sourceKind, ...(source.itemId ? { itemId: source.itemId } : {}), ...(source.statusId ? { statusId: source.statusId } : {}), ...(source.abilityId ? { abilityId: source.abilityId } : {}), definitionRevision: source.definitionRevision, ...(source.personalRevision ? { personalRevision: source.personalRevision } : {}) };
    }

    static #sources(actor, techniqueId) {
        const definition = this.#requireDefinition(techniqueId);
        const sources = [];
        const learned = actor.techniques.find(entry => entry.techniqueId === techniqueId);
        if (learned) sources.push({ sourceId: `learned:${techniqueId}`, sourceKind: 'learned', definitionRevision: learned.definitionRevision, personalRevision: learned.personalRevision, mechanics: clone(learned.mechanics) });
        const seen = new Set();
        for (const slot of Object.values(actor.getGear())) {
            if (!slot.itemId || seen.has(slot.itemId)) continue;
            seen.add(slot.itemId);
            const item = slot.item;
            if (!item) throw new Error(`Equipped technique source item ${slot.itemId} is missing.`);
            for (const grant of item.techniqueGrants ?? []) if (grant.techniqueId === techniqueId && !grant.teaches) {
                if (grant.sourceItemId !== slot.itemId) throw new Error(`Grant ${grant.id} has an invalid source item.`);
                sources.push({ sourceId: grant.id, sourceKind: 'equipment', itemId: slot.itemId, itemName: item.name, definitionRevision: grant.definitionRevision, mechanics: definition.getRevision(grant.definitionRevision) });
            }
        }
        const abilityByStatus = new Map(actor.getAbilities().flatMap(ability => (ability.statusEffects ?? []).map(status => [status.id, ability])));
        for (const status of actor.getStatusEffects()) {
            if (status.duration === 0) continue;
            for (const grant of status.techniqueGrants ?? []) {
                if (grant.techniqueId !== techniqueId) continue;
                if (grant.sourceStatusId !== status.id) throw new Error(`Status grant ${grant.id} has an invalid source status.`);
                const ability = abilityByStatus.get(status.id);
                sources.push({ sourceId: `status:${actor.id}:${grant.id}`, sourceKind: 'status', statusId: status.id, statusName: status.name || status.description, ...(ability ? { abilityId: ability.id, abilityName: ability.name } : {}), definitionRevision: grant.definitionRevision, mechanics: definition.getRevision(grant.definitionRevision) });
            }
        }
        return sources;
    }

    static #chooseSource(sources, sourceId) {
        if (sourceId !== undefined && sourceId !== null && sourceId !== '') {
            const chosen = sources.find(source => source.sourceId === sourceId);
            if (!chosen) throw new Error(`Selected technique source ${sourceId} is no longer available.`);
            return chosen;
        }
        const learned = sources.find(source => source.sourceKind === 'learned');
        if (learned) return learned;
        if (!sources.length) throw new Error('Actor has not learned this technique and has no active grant.');
        if (sources.length === 1) return sources[0];
        if (sources.some(source => [...source.mechanics.costs, ...(source.mechanics.failureCosts ?? [])].some(cost => cost.resource === 'charge' && cost.binding === 'grantingItem'))) throw new Error('Multiple equipment sources bind charge costs to different exact items. Choose an explicit sourceId; an empty source never substitutes another item.');
        const mechanicalKey = mechanics => ({ ...mechanics, revision: 0 });
        if (!sources.every(source => same(mechanicalKey(source.mechanics), mechanicalKey(sources[0].mechanics)))) throw new Error('Active grants have different mechanics; choose an explicit source.');
        return [...sources].sort((a, b) => a.sourceId.localeCompare(b.sourceId))[0];
    }

    static resolveSource(actor, techniqueId, sourceId) {
        this.#assertActor(actor);
        return clone(this.#chooseSource(this.#sources(actor, techniqueId), sourceId));
    }

    static #resolveResource(actor, cost, source) {
        if (cost.resource === 'health') return { key: 'health', resource: 'health', direction: 'decrease', value: actor.health, min: 0, max: actor.maxHealth };
        if (cost.resource === 'charge') {
            const itemId = cost.binding === 'grantingItem' ? source?.sourceKind === 'equipment' && source.itemId : cost.itemId;
            if (!itemId) throw new Error('Charge cost binding grantingItem requires an equipped item technique source. Select that exact equipment source, or author binding ownedItem with a concrete owned itemId.');
            const item = require('./ItemChargeService.js').assertOwned(actor, itemId);
            const pool = item.chargePool;
            if (!pool) throw new Error(`Charge cost item ${itemId} has no chargePool. Select an owned item with a configured pool.`);
            return { key: `charge:${itemId}`, resource: 'charge', itemId, mode: pool.mode, unit: pool.unit, direction: 'decrease', value: pool.amount, min: 0, max: pool.capacity };
        }
        const bars = actor.getNeedBars({ scope: 'active' });
        const bar = bars.find(entry => entry.id === cost.needId);
        if (!bar) throw new Error(`Need resource ${cost.needId} is missing or inactive for ${actor.name}. Select an actual active needId: ${bars.map(entry => entry.id).join(", ") || "none available"}; do not invent a pool.`);
        const direction = cost.direction ?? bar.paymentDirection;
        if (!['increase', 'decrease'].includes(direction)) throw new Error(`Need resource ${bar.id} requires an explicit payment direction. Set direction to increase or decrease according to how this active pool is paid.`);
        if (cost.direction && bar.paymentDirection && cost.direction !== bar.paymentDirection) throw new Error(`Need resource ${bar.id} payment direction conflicts with its configuration. Use direction ${bar.paymentDirection}, or omit direction to use that configured value.`);
        for (const key of ['value', 'min', 'max']) Technique.number(bar[key], `${bar.id}.${key}`);
        return { key: `need:${bar.id}`, resource: 'need', needId: bar.id, direction, value: bar.value, min: bar.min, max: bar.max };
    }

    static #costs(actor, raw, label, { requireAffordable = true, source, targetCount = 1 } = {}) {
        Technique.number(targetCount, `${label}.targetCount`, { integer: true, minimum: 1 });
        const byResource = new Map();
        for (const [index, cost] of raw.entries()) {
            // Authoring validates the amount before a particular equipment
            // grant exists. Runtime source checks always resolve its exact item.
            if (!source && !requireAffordable && cost.resource === 'charge' && cost.binding === 'grantingItem') {
                Technique.evaluateAmount(cost.amount, actor, `${label}[${index}].amount`);
                continue;
            }
            let resource;
            try { resource = this.#resolveResource(actor, cost, source); }
            catch (cause) { throw withValidationContext(cause, `${label}[${index}]`); }
            const evaluated = Technique.evaluateAmount(cost.amount, actor, `${label}[${index}].amount`);
            const amount = cost.perTarget === true ? evaluated.amount * targetCount : evaluated.amount;
            if (!Number.isFinite(amount)) throw new Error(`${label}[${index}].amount: target-scaled cost must be finite. Correct the authored amount or target count.`);
            if (resource.resource === 'charge') ChargePool.validatePayment(resource, amount, `${label}[${index}]`);
            let result = byResource.get(resource.key);
            if (result && result.direction !== resource.direction) throw new Error(`Conflicting cost directions for ${resource.key}. Use one consistent payment direction across costs for the same resource.`);
            if (!result) { result = { ...resource, amount: 0, calculations: [] }; byResource.set(resource.key, result); }
            result.amount = resource.resource === 'charge' ? ChargePool.add(result.amount, amount) : result.amount + amount;
            if (!Number.isFinite(result.amount)) throw new Error(`Nonfinite combined cost ${resource.key}. Reduce or correct the authored amounts/formulas so their sum is finite.`);
            result.calculations.push({ authored: clone(cost.amount), ...evaluated, amount, ...(cost.perTarget === true ? { perTarget: true, unitAmount: evaluated.amount, targetCount } : {}) });
        }
        const costs = [...byResource.values()];
        for (const cost of costs) {
            cost.nextValue = cost.resource === 'charge' ? ChargePool.subtract(cost.value, cost.amount) : cost.value + (cost.direction === 'decrease' ? -cost.amount : cost.amount);
            if (!Number.isFinite(cost.nextValue)) throw new Error(`${label}.${cost.key}: payment arithmetic must remain finite. Correct the authored amount or formula.`);
            if (requireAffordable && (cost.nextValue < cost.min || cost.nextValue > cost.max)) throw new Error(`Insufficient ${cost.key} for ${label}: requires ${cost.amount}, current ${cost.value}.`);
        }
        return costs;
    }

    static #resourceFailure(costs, failureCosts) {
        const resources = [];
        for (const [costOutcome, vector] of [['normal', costs], ['failure', failureCosts]]) for (const cost of vector) {
            if (cost.nextValue >= cost.min && cost.nextValue <= cost.max) continue;
            resources.push(Object.fromEntries(['key', 'resource', 'needId', 'itemId', 'mode', 'unit', 'direction', 'amount', 'value', 'min', 'max', 'nextValue']
                .filter(key => cost[key] !== undefined).map(key => [key, cost[key]])));
            resources[resources.length - 1].costOutcome = costOutcome;
        }
        return resources.length ? { kind: 'insufficient_resources', resources } : null;
    }

    static #sourceBlockers(actor, definition, source) {
        const errors = [];
        if (actor.isDead || actor.isDisabled || actor.health <= 0) errors.push('Actor is dead or disabled.');
        errors.push(...this.#requirementErrors(actor, source.mechanics.useRequirements));
        // Equipped grants themselves establish discipline access for their pinned use.
        if (source.sourceKind === 'learned') {
            // Acquired knowledge remains permanent; ongoing discipline gates are explicit use requirements.
        }
        try { BalancePolicy.validateManagedRevision(source.mechanics, actor); } catch (error) { errors.push(error.message); }
        let weapon = null;
        const weapons = usesWeaponDamage(source.mechanics) ? this.#equippedWeapons(actor) : undefined;
        const requiresWeaponSelection = weapons?.size > 1;
        if (!requiresWeaponSelection) {
            try { weapon = this.#weapon(actor, source.mechanics, undefined, weapons); } catch (error) { errors.push(error.message); }
        }
        let costs = [], failureCosts = [];
        try { costs = weapon ? this.#weaponCosts(actor, source.mechanics.costs, 'normal costs', { source, targetCount: 1, weapon }) : this.#costs(actor, source.mechanics.costs, 'normal costs', { requireAffordable: false, source }); } catch (error) { errors.push(error.message); }
        try { failureCosts = weapon ? this.#weaponCosts(actor, source.mechanics.failureCosts ?? source.mechanics.costs, 'failure costs', { source, targetCount: 1, weapon }) : this.#costs(actor, source.mechanics.failureCosts ?? source.mechanics.costs, 'failure costs', { requireAffordable: false, source }); } catch (error) { errors.push(error.message); }
        for (const [label, vector] of [['normal', costs], ['failure', failureCosts]]) for (const cost of vector) if (!Number.isFinite(cost.nextValue) || cost.nextValue < cost.min || cost.nextValue > cost.max) errors.push(`Insufficient ${cost.key} for ${label} costs: requires ${cost.amount}, current ${cost.value}.`);
        return { ...clone(source), costs, failureCosts, ...(requiresWeaponSelection ? { requiresWeaponSelection: true } : {}), available: errors.length === 0, blockers: errors };
    }

    static #knownTechniqueIds(actor) {
        this.#assertActor(actor);
        const identities = new Set(actor.techniques.map(entry => entry.techniqueId));
        for (const slot of Object.values(actor.getGear())) for (const grant of slot.item?.techniqueGrants ?? []) if (!grant.teaches) identities.add(grant.techniqueId);
        for (const status of actor.getStatusEffects()) if (status.duration !== 0) for (const grant of status.techniqueGrants ?? []) identities.add(grant.techniqueId);
        return [...identities];
    }

    static getTechniqueSummaries(actors) {
        return Object.fromEntries(actorList(actors).filter(Boolean).map(actor => {
            const definitions = this.#knownTechniqueIds(actor).map(id => this.#requireDefinition(id));
            const identitiesByName = new Map();
            for (const definition of definitions) {
                for (const name of [definition.name, ...definition.aliases]) {
                    const key = name.trim().toLowerCase();
                    if (!identitiesByName.has(key)) identitiesByName.set(key, new Set());
                    identitiesByName.get(key).add(definition.id);
                }
            }
            return [actor.id, definitions.map(definition => {
                const summary = {
                    name: definition.name,
                    shortDescription: definition.shortDescription,
                    ...(identitiesByName.get(definition.name.trim().toLowerCase()).size > 1 ? { techniqueId: definition.id } : {})
                };
                // Internal projection metadata stays out of public summary DTOs.
                Object.defineProperties(summary, {
                    sourceId: { value: definition.id },
                    sourceDescription: { value: definition.description }
                });
                return summary;
            })];
        }));
    }

    static getAvailable(actor, { includeBlocked = true } = {}) {
        return this.#knownTechniqueIds(actor).map(techniqueId => {
            const definition = this.#requireDefinition(techniqueId);
            const discipline = this.#disciplines.get(definition.disciplineId);
            const sources = this.#sources(actor, techniqueId).map(source => this.#sourceBlockers(actor, definition, source));
            const savedBalance = sources.find(source => source.sourceKind === 'learned')?.mechanics.balance;
            const balanceImprovements = savedBalance ? { policyDigest: savedBalance.policy.digest, steps: Object.entries({ ...savedBalance.policy.snapshot.improvementSteps, ...(savedBalance.schemaVersion === 2 ? savedBalance.policy.snapshot.statusImprovementSteps : {}) }).map(([stepId, step]) => ({ stepId, ...clone(step) })), ...(savedBalance.schemaVersion === 2 ? { appliedSteps: clone(savedBalance.parameters.appliedSteps) } : { appliedImprovementIds: [...savedBalance.parameters.appliedImprovementIds] }) } : null;
            let selectedSourceId = null;
            let blockers = [];
            try { selectedSourceId = this.#chooseSource(sources).sourceId; blockers = sources.find(source => source.sourceId === selectedSourceId).blockers; } catch (error) { blockers = [error.message]; }
            return { techniqueId, ...this.getIcon(techniqueId), name: definition.name, description: definition.description, shortDescription: definition.shortDescription, disciplineId: definition.disciplineId, disciplineIds: [...definition.disciplineIds], disciplineName: discipline.name, learned: sources.some(source => source.sourceKind === 'learned'), ...(balanceImprovements ? { balanceImprovements } : {}), sources, selectedSourceId, available: selectedSourceId !== null && blockers.length === 0, blockers };
        }).filter(entry => includeBlocked || entry.available);
    }

    static getEffectiveDisciplineAccess(actor) {
        this.#assertActor(actor);
        const abilityAccess = this.#abilityStatusDisciplineAccess(actor);
        const explicitAccess = new Set(actor.disciplineAccess.map(entry => entry.disciplineId));
        const accessible = [];
        for (const discipline of this.getDisciplines()) {
            if (!discipline.publicAccess && !explicitAccess.has(discipline.id) && abilityAccess.has(discipline.id)) {
                accessible.push(abilityAccess.get(discipline.id));
            } else if (!this.#disciplineErrors(actor, discipline, new Set([discipline.id]), abilityAccess).length) {
                const { id, name, description } = discipline;
                accessible.push({ id, name, description });
            }
        }
        return accessible;
    }

    static getPromptContext(actors, { includeSummonActors = true } = {}) {
        const Utility = require('./TechniqueUtilityEffects.js');
        return actorList(actors).filter(Boolean).map(actor => ({
            actorId: actor.id, actorName: actor.name,
            chargeItems: actor.getInventoryItems().filter(item => item.chargePool && !item.hiddenFromPlayer)
                .map(item => ({ itemId: item.id, name: item.name, chargePool: item.chargePool, equipped: actor.hasEquippedThing(item.id) })),
            weaponItems: [...this.#equippedWeapons(actor).values()].filter(item => !item.hiddenFromPlayer)
                .map(item => ({ itemId: item.id, name: item.name, level: item.level, rarity: item.rarity, chargePool: item.chargePool })),
            utilityContext: Utility.getPromptContext(actor, { includeSummonActors }),
            formulaVariables: TechniqueFormulaVariables.catalog(actor), balanceAuthoring: BalancePolicy.getAuthoringContext({ actor }),
            disciplineAccess: this.getEffectiveDisciplineAccess(actor), techniques: this.getAvailable(actor, { includeBlocked: true })
        }));
    }

    static getCompactPromptContext(actors, options) {
        return require('./TechniquePromptContext.js').compactTechniquePromptContext(this.getPromptContext(actors, { includeSummonActors: !options?.startingTechniqueSources }), options);
    }

    static #assertAcquisition(actor, definition, revision, provenance, discipline = this.#disciplines.get(definition.disciplineId), catalogs = {}, { startingAcquisition = false, establishDisciplineAccess = false } = {}) {
        this.#assertEligible(actor);
        if (!discipline) throw new Error(`Unknown discipline ${definition.disciplineId}. ${this.availableDisciplineIds(catalogs.disciplines ?? this.#disciplines)}`);
        const errors = [
            ...(startingAcquisition ? [] : [
                ...(establishDisciplineAccess ? [] : this.#disciplineErrors(actor, discipline)),
                ...this.#requirementErrors(actor, revision.acquisitionRequirements)
            ])
        ];
        if (errors.length) throw new Error(`Cannot learn ${definition.name}: ${errors.join(' ')}`);
        const definitions = new Map([...(catalogs.definitions ?? this.#definitions), [definition.id, definition]]);
        const disciplines = new Map([...(catalogs.disciplines ?? this.#disciplines), [discipline.id, discipline]]);
        this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], disciplines, definitions);
        Technique.validateRevisionAmounts(revision, actor, 'acquisition mechanics');
        if (provenance.kind === 'trainer') {
            const trainer = getActor(provenance.sourceId);
            if (!trainer || trainer.isDead || trainer.isDisabled || !trainer.techniques.some(entry => entry.techniqueId === definition.id && entry.definitionRevision === revision.revision)) throw new Error('Trainer must be a living available character who knows the pinned technique revision.');
            if (locationId(trainer) !== locationId(actor)) throw new Error('Trainer is not in the actor location.');
        }
        if (provenance.kind === 'item') {
            const item = actor.getInventoryItems().find(entry => entry.id === provenance.sourceId);
            if (!item || !item.techniqueGrants.some(grant => grant.techniqueId === definition.id && grant.definitionRevision === revision.revision && grant.teaches)) throw new Error('Teaching source must be an owned item with a matching teaching grant.');
        }
    }

    static #learnedEntry(actor, definition, revision, provenance) {
        return { techniqueId: definition.id, definitionRevision: revision.revision, personalRevision: 1, mechanics: { ...clone(revision), revision: 1 }, provenance: clone(provenance), acquiredAt: worldMinute(), evidence: [], revisionHistory: [] };
    }

    static #learningDisciplineGrant(actor, definition, discipline, provenance, operationId) {
        if (actor.disciplineAccess.some(entry => entry.disciplineId === discipline.id)) return null;
        return {
            disciplineId: discipline.id,
            provenance: Technique.normalizeProvenance({
                ...provenance,
                reason: `${provenance.reason} Learning ${definition.name} establishes ${discipline.name} discipline access.`,
                operationId: `${operationId}:discipline:${discipline.id}`
            })
        };
    }

    static #checkOperation(operationId, request) {
        Technique.text(operationId, 'operationId');
        const receipt = this.#receipts.get(operationId);
        if (!receipt) return null;
        if (receipt.request && !same(receipt.request, request)) throw new Error(`Technique operation ${operationId} was already committed with different intent.`);
        this.retryReceiptNotification(operationId);
        return clone(receipt);
    }

    /** Materialize an offer without installing definitions or changing actor state. */
    static prepareQuestLearning({ actor, techniqueId, disciplineId, definitionRevision, candidate, candidateDiscipline, disciplines = this.#disciplines, definitions = this.#definitions }) {
        this.#assertActor(actor);
        const disciplineMap = disciplines instanceof Map ? new Map(disciplines) : new Map(disciplines.map(value => [value.id, value]));
        const definitionMap = new Map([...(definitions instanceof Map ? definitions : definitions.map(value => [value.id, value]))].map(([id, value]) => [id, value instanceof Technique ? value : new Technique(value)]));
        ({ candidate, candidateDiscipline } = this.#resolveCandidateDiscipline(candidate, candidateDiscipline, disciplineMap));
        let definition = techniqueId ? definitionMap.get(techniqueId) : null;
        if (candidate) {
            this.#assertCandidateAuthoring(candidate);
            const allocator = require('./RewardIdAllocator.js');
            const id = candidate.id ? allocator.reserve(candidate.id, 'technique') : allocator.allocate('technique', 'technique');
            // Authoring XML omits this server-owned field. Trusted callers may supply it.
            const provenance = candidate.provenance === undefined
                ? { kind: 'generation', reason: 'Authored for a quest technique reward.' }
                : candidate.provenance;
            const materialized = new Technique(BalancePolicy.materializeDefinition(
                { ...candidate, id, provenance }, { actor, origin: 'automatic' }
            ));
            const equivalent = this.#findEquivalentIn(definitionMap, materialized);
            const byId = definitionMap.get(materialized.id);
            if (byId && !same(byId.toJSON({ includePresentation: false }), materialized.toJSON({ includePresentation: false }))) throw new Error(`candidate.id ${materialized.id} conflicts with installed mechanics; reference the existing exact techniqueId or prepare a distinct candidate.`);
            if (techniqueId && techniqueId !== (definition ?? equivalent ?? materialized).id) throw new Error('candidate and techniqueId select different targets; choose exactly one canonical target.');
            definition = definition ?? equivalent ?? materialized;
        }
        if (!definition) throw new Error(`technique-learn.targetId ${techniqueId || '(missing)'} does not resolve; select a catalogue technique or supply a detached candidate.`);
        const chosenId = disciplineId ?? candidateDiscipline?.id ?? candidate?.disciplineId ?? definition.disciplineId;
        const discipline = disciplineMap.get(chosenId) ?? candidateDiscipline;
        if (!discipline || discipline.id !== chosenId) throw new Error(`technique-learn references missing discipline ${chosenId}; select an existing parent or declare candidateDiscipline.`);
        if (!definition.disciplineIds.includes(chosenId)) definition = new Technique({ ...definition.toJSON(), disciplineIds: [...definition.disciplineIds, chosenId] });
        const revision = definition.getRevision(definitionRevision);
        const catalogs = { disciplines: new Map([...disciplineMap, [discipline.id, discipline]]), definitions: new Map([...definitionMap, [definition.id, definition]]) };
        this.#validateQuestMechanics(actor, revision, catalogs);
        return { definition: definition.toJSON(), discipline: clone(discipline), revision, ...(!this.#definitions.has(definition.id) ? { candidate: definition.toJSON() } : {}), ...(!this.#disciplines.has(discipline.id) ? { candidateDiscipline: clone(discipline) } : {}) };
    }

    static #validateQuestMechanics(actor, revision, catalogs = {}) {
        const disciplines = catalogs.disciplines ?? this.#disciplines;
        const definitions = catalogs.definitions ?? this.#definitions;
        this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], disciplines, definitions);
        Technique.validateRevisionAmounts(revision, actor, 'quest reward mechanics');
        this.#costs(actor, revision.costs, 'quest reward costs', { requireAffordable: false });
        this.#costs(actor, revision.failureCosts ?? [], 'quest reward failure costs', { requireAffordable: false });
        for (const effect of revision.effects) for (const grant of effect.status?.techniqueGrants ?? []) {
            const target = definitions.get(grant.techniqueId);
            if (!target) throw new Error(`quest reward effects reference missing technique ${grant.techniqueId}; choose an installed exact technique ID.`);
            target.getRevision(grant.definitionRevision);
        }
    }

    /** Fresh eligibility only. Quest adapter checks immutable receipts before invoking this. */
    static validateQuestReward({ actor, entry }) {
        this.#assertActor(actor);
        const Rewards = require('./QuestTechniqueRewards.js');
        const normalized = Rewards.normalize(entry);
        const p = normalized.prepared;
        let definition = this.#definitions.get(normalized.targetId);
        const candidate = p.candidate ? new Technique(p.candidate) : null;
        if (candidate && definition && !same(candidate.toJSON({ includePresentation: false }), definition.toJSON({ includePresentation: false }))) throw new Error(`Quest reward ${entry.id}: prepared.candidate conflicts with catalogue identity ${entry.targetId}; reconcile the promised definition explicitly.`);
        if (!definition && candidate) {
            const equivalent = this.#findEquivalent(candidate);
            if (equivalent && equivalent.id !== candidate.id) throw new Error(`Quest reward ${entry.id}: promised candidate ${candidate.id} now conflicts with semantic identity ${equivalent.id}; review the pending reward.`);
            definition = candidate;
        }
        if (!definition || (entry.type === 'technique-upgrade' && definition.disciplineId !== p.disciplineId)) throw new Error(`Quest reward ${entry.id}: target ${entry.targetId} or its pinned discipline is missing/changed; restore the promised canonical target.`);
        let discipline = this.#disciplines.get(p.disciplineId);
        if (p.candidateDiscipline && discipline && !same(discipline, p.candidateDiscipline)) throw new Error(`Quest reward ${entry.id}: prepared.candidateDiscipline conflicts with installed ${p.disciplineId}; review this promise.`);
        discipline ??= p.candidateDiscipline;
        if (!discipline) throw new Error(`Quest reward ${entry.id}: discipline ${p.disciplineId} is missing; restore the promised discipline.`);
        const catalogs = { disciplines: new Map([...this.#disciplines, [discipline.id, discipline]]), definitions: new Map([...this.#definitions, [definition.id, definition]]) };
        this.#validateRequirementReferences(discipline.accessRequirements, catalogs.disciplines, catalogs.definitions);
        let revision, learned;
        if (entry.type === 'technique-learn') {
            revision = definition.getRevision(p.definitionRevision);
            if (Rewards.fingerprint(revision) !== p.mechanicsFingerprint) throw new Error(`Quest reward ${entry.id}: pinned mechanics changed; restore the original revision or explicitly reprepare the unapplied reward.`);
            learned = actor.techniques.find(row => row.techniqueId === entry.targetId) ?? null;
        } else {
            ({ revision, learned } = Rewards.resolveUpgrade(actor, normalized));
            for (const receipt of this.#receipts.values()) if (receipt.kind === 'improve' && receipt.actorId === actor.id && receipt.techniqueId === entry.targetId && (receipt.request.personalReset || receipt.request.rebalance) && receipt.request.mechanics.revision > p.personalRevision) throw new Error(`Quest reward ${entry.id}: target was reset/rebalanced after preparation; review and reprepare the pending upgrade.`);
        }
        this.#validateQuestMechanics(actor, revision, catalogs);
        // Acquisition requirements are intentionally not evaluated. Use-time gates remain in mechanics.
        return { entry: normalized, definition, discipline, revision, learned, catalogs };
    }

    /** Server-only quest transaction. The canonical completed quest is the authorization. */
    static applyQuestReward({ actor, quest, entry }) {
        this.#assertActor(actor);
        if (require('./Globals.js').currentPlayer !== actor) throw new Error('Technique quest rewards require the canonical current player.');
        if (!quest || typeof actor.getQuestById !== 'function' || actor.getQuestById(quest.id) !== quest || !quest.completed) throw new Error('Technique quest reward requires the canonical player-owned completed quest.');
        const Rewards = require('./QuestTechniqueRewards.js');
        const normalized = Rewards.normalize(entry);
        const persisted = quest.rewardBenefits.find(value => value.id === normalized.id);
        if (!persisted || Rewards.requestFingerprint(persisted) !== Rewards.requestFingerprint(normalized)) throw new Error(`Quest reward ${normalized.id} does not match the persisted authorized promise.`);
        const replay = Rewards.getReceipt(normalized, { player: actor, quest, techniqueService: this });
        if (replay) {
            this.retryReceiptNotification(replay.operationId);
            return replay;
        }
        // A living recipient may receive knowledge while unable to execute a technique.
        if (actor.isDead || actor.health <= 0) throw new Error(`Quest reward ${entry.id} requires a living player; restore the recipient before retrying.`);
        const plan = this.validateQuestReward({ actor, entry: normalized });
        const operationId = Rewards.operationId(quest, normalized, actor);
        const source = Technique.normalizeProvenance({ kind: 'story', sourceId: quest.id, reason: `Completion of quest "${quest.name}" grants ${normalized.label}.`, worldMinute: worldMinute(), operationId });
        const beforeEntries = actor.techniques;
        const beforeAccess = actor.disciplineAccess;
        const entries = clone(beforeEntries);
        const alreadyLearned = Boolean(plan.learned);
        let learned = entries.find(value => value.techniqueId === entry.targetId);
        let before = null;
        if (entry.type === 'technique-learn') {
            if (!learned) { learned = this.#learnedEntry(actor, plan.definition, plan.revision, source); entries.push(learned); }
        } else {
            before = clone(learned.mechanics);
            learned.revisionHistory.push(before);
            learned.personalRevision = plan.revision.revision;
            learned.mechanics = clone(plan.revision);
        }
        const grant = this.#learningDisciplineGrant(actor, plan.definition, plan.discipline, source, operationId);
        const changed = entry.type === 'technique-upgrade' || !alreadyLearned;
        const outcome = !changed && !grant ? 'already-satisfied' : 'applied';
        const summary = entry.type === 'technique-upgrade' ? `Upgraded ${plan.definition.name}${normalized.prepared.improvement ? ` (${normalized.prepared.improvement.stepId})` : ''}` : alreadyLearned ? `Already learned ${plan.definition.name}${grant ? `; ${plan.discipline.name} discipline access granted` : ''}` : `Learned ${plan.definition.name}; ${plan.discipline.name} discipline access established`;
        const result = require('./QuestRewardResults.js').normalize({ version: 1, benefitId: entry.id, type: entry.type, questId: quest.id, actorId: actor.id, requestFingerprint: Rewards.requestFingerprint(normalized), operation: { domain: 'technique', operationId }, outcome, display: { label: normalized.label, summary, domainOutcome: entry.type === 'technique-upgrade' ? 'improved' : alreadyLearned ? 'already-learned' : 'learned', technique: { id: entry.targetId, name: plan.definition.name, disciplineId: plan.discipline.id, disciplineName: plan.discipline.name, disciplineAccessAdded: Boolean(grant), alreadyLearned, catalogueInstalled: !this.#definitions.has(entry.targetId), ...(before ? { before } : {}), after: clone(learned.mechanics), ...(normalized.prepared.improvement ? { improvement: normalized.prepared.improvement } : {}) }, refresh: { techniques: true, catalogue: !this.#definitions.has(entry.targetId), actorIds: [actor.id] } } });
        const questReward = { questId: quest.id, benefitId: entry.id, requestFingerprint: result.requestFingerprint, rewardType: entry.type, promise: { type: normalized.type, targetId: normalized.targetId, prepared: clone(normalized.prepared) } };
        const kind = entry.type === 'technique-learn' ? 'learn' : 'improve';
        const request = { kind, actorId: actor.id, techniqueId: entry.targetId, questReward, ...(kind === 'learn' ? { definitionRevision: normalized.prepared.definitionRevision } : { mechanics: clone(plan.revision), evidenceIds: [], provenance: source, ...(normalized.prepared.improvement ? { improvement: clone(normalized.prepared.improvement) } : {}) }) };
        const receipt = { operationId, kind, actorId: actor.id, techniqueId: entry.targetId, committed: true, worldMinute: worldMinute(), request, display: this.#displaySnapshot(actor, plan.definition), techniqueChanges: changed ? [{ kind: kind === 'learn' ? 'learned' : 'improved', actorId: actor.id, techniqueId: entry.targetId, definitionRevision: learned.definitionRevision, personalRevision: learned.personalRevision, provenance: source }] : [], ...(kind === 'improve' ? { evidenceIds: [] } : {}), questRewardResult: result };
        this.#normalizeReceipt(receipt, plan.catalogs.definitions);
        // Prepare all potentially throwing validation before any state write. Rollback covers all actor writes.
        const context = this.#captureActorTechniqueContext(operationId, actor);
        try {
            if (grant) actor.setDisciplineAccess([...beforeAccess, grant]);
            if (changed) actor.setTechniques(entries);
        } catch (cause) {
            const failures = [];
            try { actor.setTechniques(beforeEntries); } catch (rollback) { failures.push(rollback); }
            try { actor.setDisciplineAccess(beforeAccess); } catch (rollback) { failures.push(rollback); }
            try { this.#abortActorTechniqueContext(context); } catch (rollback) { failures.push(rollback); }
            if (failures.length) throw new AggregateError([cause, ...failures], `Quest reward ${entry.id} rollback failed; do not retry until the character is repaired.`, { cause });
            throw cause;
        }
        if (!this.#disciplines.has(plan.discipline.id)) this.#disciplines.set(plan.discipline.id, clone(plan.discipline));
        if (!this.#definitions.has(plan.definition.id)) this.#definitions.set(plan.definition.id, plan.definition);
        else if (entry.type === 'technique-learn' && !plan.definition.disciplineIds.includes(plan.discipline.id)) this.#definitions.set(plan.definition.id,
            new Technique({ ...plan.definition.toJSON(), disciplineIds: [...plan.definition.disciplineIds, plan.discipline.id] }));
        this.#receipts.set(operationId, receipt);
        // Quest completion owns announcements; independent learning observers are not invoked here.
        this.#commitActorTechniqueContext(operationId, context);
        return clone(receipt);
    }

    static learn({ operationId, actor, techniqueId, disciplineId, definitionRevision, provenance, candidate, candidateDiscipline, origin = 'automatic', establishDisciplineAccess = false }) {
        this.#assertActor(actor);
        techniqueId ??= candidate?.id;
        const request = { kind: 'learn', actorId: actor.id, techniqueId, ...(disciplineId ? { disciplineId } : {}), ...(definitionRevision !== undefined ? { definitionRevision } : {}) };
        const replay = this.#checkOperation(operationId, request);
        if (replay) return replay;
        if (typeof establishDisciplineAccess !== 'boolean') throw new TypeError('Learning establishDisciplineAccess must be a trusted boolean.');
        ({ candidate, candidateDiscipline } = this.#resolveCandidateDiscipline(candidate, candidateDiscipline));
        const known = this.#definitions.get(techniqueId) ?? (candidate && this.#findEquivalent(candidate));
        const staged = candidate && !known ? new Technique(BalancePolicy.materializeDefinition(candidate, { actor, origin })) : null;
        let definition = known ?? (staged && (this.#findEquivalent(staged) ?? staged));
        if (!definition) throw new Error(`Unknown technique ${techniqueId}.`);
        const stagedDiscipline = candidateDiscipline;
        const chosenId = disciplineId ?? stagedDiscipline?.id ?? candidate?.disciplineId ?? (!establishDisciplineAccess
            ? definition.disciplineIds.find(id => { const value = this.#disciplines.get(id); return value && !this.#disciplineErrors(actor, value).length; }) : null) ?? definition.disciplineId;
        const discipline = this.#disciplines.get(chosenId) ?? stagedDiscipline;
        if (!discipline || discipline.id !== chosenId) throw new Error(`Unknown discipline ${chosenId}. ${this.availableDisciplineIds()}`);
        if (stagedDiscipline && this.#disciplines.has(stagedDiscipline.id) && !same(stagedDiscipline, discipline)) throw new Error('Teaching cannot overwrite an existing discipline.');
        if (!definition.disciplineIds.includes(chosenId)) definition = new Technique({ ...definition.toJSON(), disciplineIds: [...definition.disciplineIds, chosenId] });
        const revision = definition.getRevision(definitionRevision);
        const source = Technique.normalizeProvenance(provenance);
        this.#assertAcquisition(actor, definition, revision, source, discipline, {}, { establishDisciplineAccess });
        const existing = actor.techniques.find(entry => entry.techniqueId === definition.id);
        const entry = existing ?? this.#learnedEntry(actor, definition, revision, source);
        const disciplineGrant = establishDisciplineAccess
            ? this.#learningDisciplineGrant(actor, definition, discipline, source, operationId) : null;
        const receipt = { operationId, kind: 'learn', actorId: actor.id, techniqueId: definition.id, worldMinute: worldMinute(), committed: true, request, display: this.#displaySnapshot(actor, definition), techniqueChanges: existing ? [] : [{ kind: 'learned', actorId: actor.id, techniqueId: definition.id, definitionRevision: entry.definitionRevision, personalRevision: entry.personalRevision }] };
        if (!this.#disciplines.has(discipline.id)) IdGenerator.register('discipline', discipline.id);
        if (!this.#definitions.has(definition.id)) IdGenerator.register('technique', definition.id);
        const context = this.#captureActorTechniqueContext(operationId, actor);
        if (!existing || disciplineGrant) {
            const previous = actor.techniques;
            const previousAccess = actor.disciplineAccess;
            try {
                if (disciplineGrant) actor.setDisciplineAccess([...previousAccess, disciplineGrant]);
                if (!existing) actor.setTechniques([...previous, entry]);
            } catch (cause) {
                const failures = [];
                try { actor.setTechniques(previous); } catch (rollback) { failures.push(rollback); }
                if (disciplineGrant) try { actor.setDisciplineAccess(previousAccess); } catch (rollback) { failures.push(rollback); }
                try { this.#abortActorTechniqueContext(context); } catch (rollback) { failures.push(rollback); }
                if (failures.length) throw new AggregateError([cause, ...failures], 'Technique learning rollback failed; do not retry.', { cause });
                throw cause;
            }
        }
        // All validation and potentially throwing actor writes complete
        // before installing the staged world records and immutable receipt.
        if (!this.#disciplines.has(discipline.id)) this.#disciplines.set(discipline.id, discipline);
        this.#definitions.set(definition.id, definition);
        this.#receipts.set(operationId, receipt);
        if (context) this.#pendingContextReceipts.set(operationId, context);
        return this.#publishReceipt(receipt);
    }

    /** Validate a whole creation response without installing any catalogue or actor state. */
    static prepareLearningBatch(groups, { origin = 'automatic' } = {}) {
        if (!Array.isArray(groups)) throw new TypeError('Initial technique groups must be an array.');
        const disciplines = new Map(this.#disciplines);
        const definitions = new Map(this.#definitions);
        const receipts = new Map(this.#receipts);
        const updates = [];
        const owners = new Set();
        for (const { actor, operationId, techniques } of groups) {
            this.#assertActor(actor);
            Technique.text(operationId, 'initial technique operationId');
            if (owners.has(actor.id)) throw new Error(`Duplicate initial technique actor ${actor.id}.`);
            owners.add(actor.id);
            if (receipts.has(operationId)) throw new Error(`Initial technique operation ${operationId} is already complete.`);
            if (!Array.isArray(techniques)) throw new TypeError('Initial techniques must be an array.');
            const entries = actor.techniques;
            const access = actor.disciplineAccess;
            const ids = new Set();
            for (const options of techniques) {
                const { candidate: rawCandidate, candidateDiscipline: proposed } = this.#resolveCandidateDiscipline(options.candidate, options.candidateDiscipline, disciplines);
                const exact = definitions.get(options.techniqueId ?? rawCandidate?.id);
                let equivalent = !exact && rawCandidate ? this.#findEquivalentIn(definitions, rawCandidate) : null;
                const candidate = rawCandidate && !exact && !equivalent ? new Technique(BalancePolicy.materializeDefinition(rawCandidate, { actor, origin })) : null;
                if (candidate) equivalent = this.#findEquivalentIn(definitions, candidate);
                let definition = exact ?? equivalent ?? candidate;
                if (!definition) throw new Error(`Unknown initial technique ${options.techniqueId}.`);
                const chosenDisciplineId = options.disciplineId ?? proposed?.id ?? rawCandidate?.disciplineId ?? definition.disciplineId;
                const discipline = disciplines.get(chosenDisciplineId) ?? proposed;
                if (!discipline || discipline.id !== chosenDisciplineId) throw new Error(`Missing initial discipline ${chosenDisciplineId}. ${this.availableDisciplineIds(disciplines)}`);
                if (proposed && !same(proposed, discipline)) throw new Error('Initial generation cannot overwrite a discipline.');
                if (!definition.disciplineIds.includes(chosenDisciplineId)) {
                    definition = new Technique({ ...definition.toJSON(), disciplineIds: [...definition.disciplineIds, chosenDisciplineId] });
                }
                ids.add(definition.id);
                const revision = definition.getRevision(options.definitionRevision);
                const provenance = Technique.normalizeProvenance(options.provenance);
                try {
                    this.#assertAcquisition(actor, definition, revision, provenance, discipline,
                        { definitions, disciplines }, { startingAcquisition: true });
                    this.#validateAuthoringCheckReferences(actor, [revision], exact || equivalent ? 'revisions' : 'candidate.revisions');
                    // Validate resource identities and effects without paying or casting.
                    this.#costs(actor, revision.costs, 'initial costs', { requireAffordable: false });
                    this.#costs(actor, revision.failureCosts ?? [], 'initial failure costs', { requireAffordable: false });
                    for (const effect of revision.effects) {
                        if (['teleport', 'summon', 'resurrection'].includes(effect.kind)) continue;
                        const resolvedEffect = this.#effect(actor, effect, { techniqueId: definition.id, sourceId: `learned:${definition.id}`, sourceKind: 'learned', definitionRevision: revision.revision, personalRevision: 1 }, operationId);
                        this.#validateEffectReferences(actor, actor, resolvedEffect, revision.check);
                    }
                } catch (cause) {
                    if (!exact && !equivalent) throw cause;
                    const catalogueTechnique = `catalogue technique ${definition.id} (${definition.name}), revision ${revision.revision}`;
                    const reuse = equivalent
                        ? `candidate.semanticKey ${JSON.stringify(equivalent.semanticKey)} in discipline ${rawCandidate.disciplineId} matches ${catalogueTechnique} and reuses its saved mechanics.`
                        : `techniqueId ${definition.id} selects ${catalogueTechnique} and reuses its saved mechanics. A candidate with semanticKey ${JSON.stringify(definition.semanticKey)} in any of its saved disciplines (${exact.disciplineIds.join(', ')}) resolves to the same technique.`;
                    throw new Error(`${reuse} Cannot prepare those mechanics for ${actor.name}: ${cause.message} Omit this reference when choosing the repertoire. Propose a candidate only if established facts support an independently learned variant with genuinely different mechanics and a different semanticKey.`, { cause });
                }
                if (!access.some(item => item.disciplineId === discipline.id)) {
                    access.push({
                        disciplineId: discipline.id,
                        provenance: Technique.normalizeProvenance({
                            kind: 'generation', sourceId: definition.id,
                            reason: `Starting technique ${definition.name} establishes ${discipline.name} discipline access.`,
                            operationId: `${operationId}:discipline:${discipline.id}`
                        })
                    });
                }
                disciplines.set(discipline.id, discipline);
                definitions.set(definition.id, definition);
                const existing = entries.find(entry => entry.techniqueId === definition.id);
                const entry = existing ?? this.#learnedEntry(actor, definition, revision, provenance);
                if (!existing) entries.push(entry);
                const learnId = `${operationId}:learn:${definition.id}`;
                if (!receipts.has(learnId)) receipts.set(learnId, { operationId: learnId, kind: 'learn', actorId: actor.id, techniqueId: definition.id, worldMinute: worldMinute(), committed: true, display: this.#displaySnapshot(actor, definition), request: { kind: 'learn', actorId: actor.id, techniqueId: definition.id }, techniqueChanges: existing ? [] : [{ kind: 'learned', actorId: actor.id, techniqueId: definition.id, definitionRevision: entry.definitionRevision, personalRevision: entry.personalRevision }] });
            }
            const request = { kind: 'initialization', actorId: actor.id, techniqueId: 'starting-techniques', techniqueIds: [...ids] };
            receipts.set(operationId, { operationId, kind: 'initialization', actorId: actor.id, techniqueId: 'starting-techniques', worldMinute: worldMinute(), committed: true, request });
            updates.push({ actor, entries, access, operationId });
        }
        for (const discipline of disciplines.values()) this.#validateRequirementReferences(discipline.accessRequirements, disciplines, definitions);
        const prepared = { actorIds: updates.map(update => update.actor.id) };
        const signature = actor => ({ ...this.#actorMechanics(actor), class: actor.class, race: actor.race, abilities: actor.getAbilities().map(({ imageId, imagePrompt, ...ability }) => ability), access: actor.disciplineAccess, techniques: actor.techniques });
        this.#preparedLearning.set(prepared, { epoch: this.#epoch, policyDigest: BalancePolicy.digest(BalancePolicy.resolvePolicy()), catalog: this.toJSON({ includePresentation: false }), disciplines, definitions, receipts, updates, signatures: updates.map(update => clone(signature(update.actor))), signature });
        return prepared;
    }

    /** Read detached canonical identities for later authoring without installing the batch. */
    static getPreparedLearningCatalogue(prepared) {
        const plan = this.#preparedLearning.get(prepared);
        if (!plan) throw new Error('Initial learning catalogue requires an authentic prepared batch.');
        return { disciplines: [...plan.disciplines.values()].map(clone), definitions: [...plan.definitions.values()].map(definition => definition.toJSON()) };
    }

    static commitLearningBatch(prepared) {
        const plan = this.#preparedLearning.get(prepared);
        if (!plan) throw new Error('Initial learning requires an authentic prepared batch.');
        const replay = plan.updates.map(update => this.getReceipt(update.operationId));
        if (replay.length && replay.every((receipt, index) => receipt && same(receipt, plan.receipts.get(plan.updates[index].operationId)))) {
            for (const receipt of replay) this.retryReceiptNotification(receipt.operationId);
            return replay;
        }
        if (plan.policyDigest !== BalancePolicy.digest(BalancePolicy.resolvePolicy())) throw new Error('Technique balance policy changed during initial preparation.');
        if (plan.epoch !== this.#epoch || !same(plan.catalog, this.toJSON({ includePresentation: false })) || plan.updates.some((update, index) => getActor(update.actor.id) !== update.actor || !same(plan.signatures[index], plan.signature(update.actor)))) throw new Error('Character or technique world changed during initial technique preparation.');
        const snapshots = plan.updates.map(update => ({ actor: update.actor, entries: update.actor.techniques, access: update.actor.disciplineAccess }));
        const contexts = [];
        try {
            for (const update of plan.updates) contexts.push({ operationId: update.operationId,
                pending: this.#captureActorTechniqueContext(update.operationId, update.actor) });
        } catch (error) {
            const failures = [error];
            for (const { pending } of contexts) {
                try { this.#abortActorTechniqueContext(pending); }
                catch (cleanup) { failures.push(cleanup); }
            }
            if (failures.length > 1) throw new AggregateError(failures,
                'Initial technique before-capture failed and cleanup was incomplete.', { cause: error });
            throw error;
        }
        try {
            for (const update of plan.updates) {
                update.actor.setDisciplineAccess(update.access);
                update.actor.setTechniques(update.entries);
            }
        } catch (cause) {
            const failures = [];
            for (const snapshot of snapshots) {
                try { snapshot.actor.setTechniques(snapshot.entries); } catch (error) { failures.push(error); }
                try { snapshot.actor.setDisciplineAccess(snapshot.access); } catch (error) { failures.push(error); }
            }
            for (const { pending } of contexts) {
                try { this.#abortActorTechniqueContext(pending); } catch (error) { failures.push(error); }
            }
            if (failures.length) throw new AggregateError([cause, ...failures], 'Initial technique rollback failed; do not retry.', { cause });
            throw cause;
        }
        const newLearningReceipts = [...plan.receipts.values()].filter(receipt => receipt.kind === 'learn' && !this.#receipts.has(receipt.operationId));
        this.#disciplines = plan.disciplines;
        this.#definitions = plan.definitions;
        this.#receipts = plan.receipts;
        for (const id of this.#disciplines.keys()) IdGenerator.register('discipline', id);
        for (const id of this.#definitions.keys()) IdGenerator.register('technique', id);
        if (this.#receiptObserver) for (const receipt of newLearningReceipts) this.#undeliveredReceipts.add(receipt.operationId);
        for (const { operationId, pending } of contexts) if (pending) this.#pendingContextReceipts.set(operationId, pending);
        for (const { operationId } of contexts) this.#publishContextReceipt(operationId);
        for (const receipt of newLearningReceipts) this.#publishReceipt(receipt);
        return plan.updates.map(update => this.getReceipt(update.operationId));
    }

    static grantDiscipline({ operationId, actor, disciplineId, provenance }) {
        this.#assertEligible(actor);
        if (!this.#disciplines.has(disciplineId)) throw new Error(`Unknown discipline ${disciplineId}. ${this.availableDisciplineIds()}`);
        const request = { kind: 'discipline', actorId: actor.id, techniqueId: disciplineId };
        const replay = this.#checkOperation(operationId, request);
        if (replay) return replay;
        const normalized = Technique.normalizeProvenance(provenance);
        const context = this.#captureActorTechniqueContext(operationId, actor);
        try {
            if (!actor.disciplineAccess.some(entry => entry.disciplineId === disciplineId)) actor.setDisciplineAccess([...actor.disciplineAccess, { disciplineId, provenance: normalized }]);
        } catch (error) { this.#abortActorTechniqueContext(context); throw error; }
        const receipt = { operationId, kind: 'discipline', actorId: actor.id, techniqueId: disciplineId, committed: true, worldMinute: worldMinute(), request };
        this.#receipts.set(operationId, receipt);
        this.#commitActorTechniqueContext(operationId, context);
        return clone(receipt);
    }

    static recordEvidence({ operationId, actor, techniqueId, evidence }) {
        this.#assertActor(actor);
        const normalized = Technique.normalizeEvidence([evidence])[0];
        const request = { kind: 'evidence', actorId: actor.id, techniqueId, evidence: normalized };
        const replay = this.#checkOperation(operationId, request);
        if (replay) return replay;
        const entries = actor.techniques;
        const entry = entries.find(value => value.techniqueId === techniqueId);
        if (!entry) throw new Error('Cannot record evidence for an unlearned technique.');
        if (entry.evidence.some(value => value.id === normalized.id)) throw new Error(`Evidence ${normalized.id} already exists.`);
        entry.evidence.push(normalized);
        actor.setTechniques(entries);
        const receipt = { operationId, kind: 'evidence', actorId: actor.id, techniqueId, committed: true, worldMinute: worldMinute(), request, evidenceIds: [normalized.id] };
        this.#receipts.set(operationId, receipt);
        return clone(receipt);
    }

    static improve({ operationId, actor, techniqueId, mechanics, improvement, evidenceIds = [], provenance, origin = 'automatic', convertToCustom = false }) {
        this.#assertActor(actor);
        const source = Technique.normalizeProvenance(provenance);
        if (!Array.isArray(evidenceIds) || new Set(evidenceIds).size !== evidenceIds.length) throw new Error('Improvement evidence IDs must be a distinct array.');
        const prior = this.#receipts.get(operationId);
        if (prior) {
            const requested = { kind: 'improve', actorId: actor.id, techniqueId, mechanics: improvement ? prior.request.mechanics : Technique.normalizeRevision(mechanics), evidenceIds: [...evidenceIds], provenance: source, ...(improvement ? { improvement: clone(improvement) } : {}) };
            return this.#checkOperation(operationId, requested);
        }
        const snapshots = actor.techniques;
        const entries = clone(snapshots);
        const entry = entries.find(value => value.techniqueId === techniqueId);
        if (!entry) throw new Error('Personal revisions require a learned technique.');
        if (improvement && mechanics !== undefined) throw new Error('An improvement proposal must omit mechanics.');
        if (origin !== 'editor' && entry.mechanics.balance && !improvement) throw new Error('Automatic managed improvements require an improvement.stepId, not arbitrary mechanics.');
        if (entry.mechanics.balance && !improvement && !mechanics?.balance && !(origin === 'editor' && convertToCustom)) throw new Error('Managed personal edits must preserve balance or explicitly convert to custom.');
        const revision = Technique.normalizeRevision(improvement ? BalancePolicy.compilePersonalImprovement({ learned: entry, proposal: improvement, actor }) : BalancePolicy.materializeRevision(mechanics, { actor, origin }));
        if (revision.revision !== entry.personalRevision + 1) throw new Error('Personal edit must use the next revision number.');
        this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], this.#disciplines, this.#definitions);
        Technique.validateRevisionAmounts(revision, actor);
        this.#costs(actor, revision.costs, 'improvement costs', { requireAffordable: false });
        this.#costs(actor, revision.failureCosts ?? [], 'improvement failure costs', { requireAffordable: false });
        if (origin !== 'editor' && !evidenceIds.length) throw new Error('An improvement needs meaningful unused evidence.');
        for (const id of evidenceIds) {
            const evidence = entry.evidence.find(value => value.id === id);
            if (!evidence || evidence.usedBy) throw new Error(`Improvement evidence ${id} is missing or already used.`);
        }
        for (const id of evidenceIds) entry.evidence.find(value => value.id === id).usedBy = operationId;
        entry.revisionHistory.push(clone(entry.mechanics));
        entry.personalRevision = revision.revision;
        entry.mechanics = revision;
        const request = { kind: 'improve', actorId: actor.id, techniqueId, mechanics: revision, evidenceIds: [...evidenceIds], provenance: source, ...(improvement ? { improvement: clone(improvement) } : {}) };
        const receipt = { operationId, kind: 'improve', actorId: actor.id, techniqueId, committed: true, worldMinute: worldMinute(), request, evidenceIds: [...evidenceIds], techniqueChanges: [{ kind: 'improved', actorId: actor.id, techniqueId, personalRevision: entry.personalRevision, provenance: source }] };
        this.#normalizeReceipt(receipt);
        const context = this.#captureActorTechniqueContext(operationId, actor);
        try { actor.setTechniques(entries); } catch (cause) {
            const failures = [];
            try { actor.setTechniques(snapshots); } catch (rollback) { failures.push(rollback); }
            try { this.#abortActorTechniqueContext(context); } catch (rollback) { failures.push(rollback); }
            if (failures.length) throw new AggregateError([cause, ...failures], 'Personal improvement rollback failed; do not retry.', { cause });
            throw cause;
        }
        this.#receipts.set(operationId, receipt);
        this.#commitActorTechniqueContext(operationId, context);
        return clone(receipt);
    }

    /** A reviewed repair appends exactly one catalogue and one owner revision. */
    static rebalance({ operationId, actor, techniqueId, expectedDefinitionRevision, expectedPersonalRevision, expectedPolicyDigest, recipe, provenance }) {
        this.#assertActor(actor);
        const source = Technique.normalizeProvenance(provenance);
        if (source.kind !== 'editor') throw new Error('Reviewed rebalance requires editor provenance.');
        const requested = { expectedDefinitionRevision, expectedPersonalRevision, expectedPolicyDigest, recipe: clone(recipe) };
        const prior = this.#receipts.get(operationId);
        if (prior) {
            if (prior.kind !== 'improve' || prior.actorId !== actor.id || prior.techniqueId !== techniqueId || !same(prior.request.rebalance, requested) || !same(prior.request.provenance, source)) throw new Error('Rebalance operation was committed with different intent.');
            return clone(prior);
        }
        Technique.text(operationId, 'operationId');
        const definition = this.#requireDefinition(techniqueId);
        const before = actor.techniques;
        const entries = clone(before), entry = entries.find(value => value.techniqueId === techniqueId);
        if (!entry || entry.personalRevision !== expectedPersonalRevision || definition.revisions.length !== expectedDefinitionRevision) throw new Error('Reviewed rebalance revisions are stale.');
        const policy = BalancePolicy.resolvePolicy();
        if (BalancePolicy.digest(policy) !== expectedPolicyDigest) throw new Error('Reviewed rebalance policy digest is stale.');
        const compile = (old, revision) => {
            const { costs, effects, balance, failureCosts, ...retained } = old;
            return Technique.normalizeRevision(BalancePolicy.materializeRevision({ ...retained, revision, recipe }, { actor, origin: 'editor', policy }));
        };
        const base = compile(definition.getRevision(), expectedDefinitionRevision + 1);
        const personal = compile(entry.mechanics, expectedPersonalRevision + 1);
        Technique.validateRevisionAmounts(base, actor); Technique.validateRevisionAmounts(personal, actor);
        for (const revision of [base, personal]) this.#validateRequirementReferences([...revision.acquisitionRequirements, ...revision.useRequirements], this.#disciplines, this.#definitions);
        const replacement = new Technique({ ...definition.toJSON(), revisions: [...definition.revisions, base] });
        entry.revisionHistory.push(clone(entry.mechanics)); entry.mechanics = personal; entry.personalRevision = personal.revision; entry.definitionRevision = base.revision;
        const request = { kind: 'improve', actorId: actor.id, techniqueId, mechanics: personal, evidenceIds: [], provenance: source, rebalance: requested };
        const receipt = { operationId, kind: 'improve', actorId: actor.id, techniqueId, committed: true, worldMinute: worldMinute(), request, evidenceIds: [], techniqueChanges: [{ kind: 'improved', actorId: actor.id, techniqueId, definitionRevision: base.revision, personalRevision: personal.revision, provenance: source }] };
        this.#normalizeReceipt(receipt, new Map([...this.#definitions, [techniqueId, replacement]]));
        const context = this.#captureActorTechniqueContext(operationId, actor);
        try { actor.setTechniques(entries); } catch (cause) {
            const failures = [];
            try { actor.setTechniques(before); } catch (rollback) { failures.push(rollback); }
            try { this.#abortActorTechniqueContext(context); } catch (rollback) { failures.push(rollback); }
            if (failures.length) throw new AggregateError([cause, ...failures], 'Reviewed rebalance rollback failed; do not retry.', { cause });
            throw cause;
        }
        this.#definitions.set(techniqueId, replacement); this.#receipts.set(operationId, receipt);
        this.#commitActorTechniqueContext(operationId, context);
        return clone(receipt);
    }

    /** Explicitly discard one owner's personal edits and copy a selected pinned/newer base. */
    static #personalResetPlan({ actor, techniqueId, expectedDefinitionRevision, expectedPersonalRevision, expectedCatalogRevision, targetDefinitionRevision }) {
        this.#assertActor(actor);
        const definition = this.#requireDefinition(techniqueId);
        const entry = actor.techniques.find(value => value.techniqueId === techniqueId);
        if (!entry) throw new Error(`Character ${actor.name} has not learned ${techniqueId}.`);
        for (const [field, value] of Object.entries({ expectedDefinitionRevision, expectedPersonalRevision, expectedCatalogRevision, targetDefinitionRevision })) Technique.number(value, `personalReset.${field}`, { integer: true, minimum: 1 });
        if (entry.definitionRevision !== expectedDefinitionRevision || entry.personalRevision !== expectedPersonalRevision || definition.revisions.length !== expectedCatalogRevision) throw new Error('Reviewed personal reset is stale. Refresh the actor and catalogue before reviewing again.');
        if (targetDefinitionRevision < entry.definitionRevision || targetDefinitionRevision > definition.revisions.length) throw new Error('Personal reset target must be the pinned or a newer catalogue revision. Select a valid revision from the current catalogue.');
        const target = definition.getRevision(targetDefinitionRevision);
        const mechanics = Technique.normalizeRevision({ ...clone(target), revision: entry.personalRevision + 1 });
        this.#validateRequirementReferences([...mechanics.acquisitionRequirements, ...mechanics.useRequirements], this.#disciplines, this.#definitions);
        Technique.validateRevisionAmounts(mechanics, actor);
        this.#costs(actor, mechanics.costs, 'personal reset costs', { requireAffordable: false });
        this.#costs(actor, mechanics.failureCosts ?? mechanics.costs, 'personal reset failure costs', { requireAffordable: false });
        for (const effect of mechanics.effects) for (const grant of effect.status?.techniqueGrants ?? []) this.#requireDefinition(grant.techniqueId).getRevision(grant.definitionRevision);
        return { definition, entry, mechanics, target };
    }

    static previewPersonalReset(options) {
        const plan = this.#personalResetPlan(options);
        return { actorId: options.actor.id, techniqueId: options.techniqueId, mode: options.targetDefinitionRevision === plan.entry.definitionRevision ? 'reset' : 'rebase', fromDefinitionRevision: plan.entry.definitionRevision, toDefinitionRevision: options.targetDefinitionRevision, fromPersonalRevision: plan.entry.personalRevision, toPersonalRevision: plan.mechanics.revision, before: clone(plan.entry.mechanics), after: clone(plan.mechanics) };
    }

    static resetPersonal({ operationId, actor, techniqueId, expectedDefinitionRevision, expectedPersonalRevision, expectedCatalogRevision, targetDefinitionRevision, provenance }) {
        Technique.text(operationId, 'personal reset operationId');
        const source = Technique.normalizeProvenance(provenance);
        if (source.kind !== 'editor') throw new Error('Reviewed personal reset requires editor provenance.');
        const reset = { expectedDefinitionRevision, expectedPersonalRevision, expectedCatalogRevision, targetDefinitionRevision };
        const prior = this.#receipts.get(operationId);
        if (prior) {
            if (prior.kind !== 'improve' || prior.actorId !== actor?.id || prior.techniqueId !== techniqueId || !same(prior.request.personalReset, reset) || !same(prior.request.provenance, source)) throw new Error('Personal reset operation was committed with different intent.');
            return clone(prior);
        }
        const plan = this.#personalResetPlan({ actor, techniqueId, ...reset });
        const before = actor.techniques;
        const entries = clone(before);
        const entry = entries.find(value => value.techniqueId === techniqueId);
        entry.revisionHistory.push(clone(entry.mechanics));
        entry.mechanics = clone(plan.mechanics);
        entry.personalRevision = plan.mechanics.revision;
        entry.definitionRevision = targetDefinitionRevision;
        const request = { kind: 'improve', actorId: actor.id, techniqueId, mechanics: clone(plan.mechanics), evidenceIds: [], provenance: source, personalReset: reset };
        const receipt = { operationId, kind: 'improve', actorId: actor.id, techniqueId, committed: true, worldMinute: worldMinute(), request, evidenceIds: [], techniqueChanges: [{ kind: 'improved', actorId: actor.id, techniqueId, definitionRevision: targetDefinitionRevision, personalRevision: entry.personalRevision, provenance: source }] };
        this.#normalizeReceipt(receipt);
        const context = this.#captureActorTechniqueContext(operationId, actor);
        try { actor.setTechniques(entries); } catch (cause) {
            const failures = [];
            try { actor.setTechniques(before); } catch (rollback) { failures.push(rollback); }
            try { this.#abortActorTechniqueContext(context); } catch (rollback) { failures.push(rollback); }
            if (failures.length) throw new AggregateError([cause, ...failures], 'Personal reset rollback failed; do not retry.', { cause });
            throw cause;
        }
        this.#receipts.set(operationId, receipt);
        this.#commitActorTechniqueContext(operationId, context);
        return clone(receipt);
    }

    static isTargetEligibilityError(error) {
        return error instanceof TechniqueTargetEligibilityError;
    }

    static isSelfTargetReceipt(receipt, actor) {
        if (receipt.request?.targetIds === null) return true;
        if (receipt.source.sourceKind === 'learned') {
            const entry = actor.techniques.find(value => value.techniqueId === receipt.techniqueId);
            const revision = entry && [entry.mechanics, ...entry.revisionHistory]
                .find(value => value.revision === receipt.source.personalRevision);
            if (revision) return revision.target.kind === 'self';
            // An unaffordable first discovery may only exist in the receipt.
            if (!receipt.failure || receipt.source.personalRevision !== 1) return false;
        }
        const revisions = receipt.attemptedDefinition?.revisions ?? this.#definitions.get(receipt.techniqueId)?.revisions;
        return revisions?.find(value => value.revision === receipt.source.definitionRevision)?.target.kind === 'self';
    }

    static #targets(actor, definition, mechanics, ids) {
        const kind = mechanics.target.kind;
        const subject = `Technique "${definition.name}" (${definition.id}) used by "${actor.name}" (${actor.id})`;
        if (kind === 'self' && ids !== undefined && (!Array.isArray(ids) || ids.length !== 1 || ids[0] !== actor.id)) {
            throw new Error(`${subject} is self-only but received targetIds ${JSON.stringify(ids)}. Omit targetIds (or <targets> in XML) to apply the technique to its acting character. If the action also attacks someone else, plan that attack separately.`);
        }
        const targetIds = ids === undefined && kind === 'self' ? [actor.id] : ids;
        if (!Array.isArray(targetIds) || !targetIds.length || targetIds.some(id => typeof id !== 'string' || !id.trim()) || new Set(targetIds).size !== targetIds.length) {
            throw new Error(`${subject} requires ${kind === 'single' ? 'exactly one targetId' : 'one or more distinct targetIds'}. Supply the canonical character IDs of the intended targets.`);
        }
        if (kind === 'single' && targetIds.length !== 1) throw new Error(`${subject} requires exactly one targetId. Supply the canonical character ID of its intended target.`);
        const targets = targetIds.map(id => {
            const target = getActor(id);
            if (!target) throw new Error(`Unknown technique target ${id}.`);
            if (target.isDead && !mechanics.target.allowDead) throw new TechniqueTargetEligibilityError(`Technique cannot target dead actor ${target.name}.`);
            if (!target.isDead && mechanics.target.allowDead) throw new TechniqueTargetEligibilityError(`Resurrection technique requires a dead target; ${target.name} is alive.`);
            if (target !== actor && locationId(target) !== locationId(actor)) throw new Error(`Technique target ${target.name} is not in the actor location.`);
            return target;
        });
        if (mechanics.effects.some(effect => effect.kind === 'teleport') && targets.length > 1) {
            const playerId = require('./Globals.js').currentPlayer?.id;
            const order = target => target.isInPlayerParty && target.id !== playerId ? 0 : target.id === playerId ? 2 : target.id === actor.id ? 3 : 1;
            targets.sort((left, right) => order(left) - order(right));
        }
        return targets;
    }

    static #equippedWeapons(actor) {
        const weapons = new Map();
        for (const { slotType, itemId, item } of Object.values(actor.getGear())) {
            if (!itemId || item?.id !== itemId || weapons.has(itemId)) continue;
            if (slotType === 'weapon' || isWeaponThing(item)) weapons.set(itemId, item);
        }
        return weapons;
    }

    static #weapon(actor, mechanics, requestedId, equippedWeapons) {
        if (!usesWeaponDamage(mechanics)) {
            if (requestedId !== undefined) throw new Error('weaponItemId is valid only for a weapon-based damage technique. Omit it for this action.');
            return null;
        }
        const byId = equippedWeapons ?? this.#equippedWeapons(actor);
        if (requestedId !== undefined) Technique.text(requestedId, 'weaponItemId');
        if (!byId.size) throw new Error(`Weapon-based technique requires an equipped weapon for ${actor.name}. Equip one before using it.`);
        if (requestedId === undefined && byId.size !== 1) throw new Error(`Multiple weapons are equipped for ${actor.name}. Select one exact weaponItemId: ${[...byId.keys()].join(', ')}.`);
        const item = requestedId === undefined ? byId.values().next().value : byId.get(requestedId);
        if (!item) throw new Error(`Weapon ${requestedId} is not equipped by ${actor.name} as an eligible weapon. Select one exact equipped weaponItemId: ${[...byId.keys()].join(', ')}.`);
        const pool = item.chargePool;
        const nativeCost = pool ? pool.costPerUse ?? (pool.mode === 'discrete' && pool.ammoType ? 1 : undefined) : 0;
        if (pool && nativeCost === undefined) throw new Error(`Weapon ${item.id}.chargePool.costPerUse is required for a powered weapon technique. Configure its exact finite cost.`);
        if (pool) ChargePool.validatePayment(pool, nativeCost, `weapon ${item.id} native charge cost`);
        return { itemId: item.id, item, nativeCost, snapshot: { itemId: item.id, name: item.name, description: item.description, level: item.level, rarity: item.rarity, baseWeaponDamage: require('./Globals.js').config.baseWeaponDamage, chargePool: pool ? clone(pool) : null } };
    }

    static #weaponCosts(actor, raw, label, { source, targetCount, weapon, requireAffordable = true }) {
        if (!weapon?.item.chargePool || weapon.nativeCost === 0) return this.#costs(actor, raw, label, { source, targetCount, requireAffordable });
        const explicit = this.#costs(actor, raw, label, { source, targetCount, requireAffordable: false });
        const sameItem = explicit.find(cost => cost.resource === 'charge' && cost.itemId === weapon.itemId);
        if (sameItem) {
            if (sameItem.amount < weapon.nativeCost) throw new Error(`${label}: explicit charge payment for selected weapon ${weapon.itemId} is ${sameItem.amount}, below its native cost ${weapon.nativeCost}. Set total same-item charge cost to at least the native cost; it will be paid once, not added twice.`);
            return this.#costs(actor, raw, label, { source, targetCount, requireAffordable });
        }
        return this.#costs(actor, [...raw, { resource: 'charge', binding: 'ownedItem', itemId: weapon.itemId, amount: weapon.nativeCost }], label, { source, targetCount, requireAffordable });
    }

    static #weaponEffectDamage(effect, checked, weapon, rating) {
        const ordinary = checked?.outcome?.damage;
        const calculation = ordinary?.calculation;
        if (!weapon || !ordinary || !calculation || ordinary.weaponThingId !== weapon.itemId || checked.outcome.success !== true) throw new Error(`Weapon effect ${effect.id} has no matching authoritative hit and selected weapon damage calculation.`);
        const bonus = effect.bonusCalculation;
        const multiplier = effect.multiplierCalculation;
        const modifiedPreDefense = calculation.unmitigatedDamage * multiplier.amount + bonus.amount;
        const toughnessReduction = calculation.toughnessReduction;
        const mitigated = modifiedPreDefense - toughnessReduction;
        const preEffectiveness = mitigated > 0 ? mitigated : 0;
        const { effectivenessMultiplier, finalDamage } = applyDamageEffectiveness(preEffectiveness, rating);
        for (const [field, value] of Object.entries({ modifiedPreDefense, toughnessReduction, preEffectiveness, effectivenessMultiplier, finalDamage })) if (!Number.isFinite(value) || (field !== 'toughnessReduction' && value < 0)) throw new Error(`Weapon effect ${effect.id} produced invalid ${field}. Correct its authored multiplier/bonus.`);
        return { amount: finalDamage, calculation: { amount: finalDamage, inputs: {} }, weapon: { itemId: weapon.itemId, ordinary: clone(ordinary), bonus: { ...clone(bonus), authored: clone(effect.bonus) }, multiplier: { ...clone(multiplier), authored: clone(effect.multiplier) }, modifiedPreDefense, toughnessReduction, preEffectiveness, effectivenessMultiplier, finalDamage } };
    }

    static #effect(actor, effect, source, operationId) {
        if (effect.kind === 'damage' && effect.damageMode === 'weapon') return { ...clone(effect), bonusCalculation: Technique.evaluateAmount(effect.bonus, actor, `effect ${effect.id} bonus`), multiplierCalculation: Technique.evaluateAmount(effect.multiplier, actor, `effect ${effect.id} multiplier`) };
        if (['healing', 'damage'].includes(effect.kind)) return { ...clone(effect), calculation: Technique.evaluateAmount(effect.amount, actor, `effect ${effect.id} amount`) };
        if (effect.kind === 'resurrection') {
            const calculation = Technique.evaluateAmount(effect.health, actor, `effect ${effect.id} health`);
            if (calculation.amount <= 0) throw new Error(`effect ${effect.id}.health must resolve to a positive amount for resurrection. Correct the authored value or formula.`);
            return { ...clone(effect), healthCalculation: calculation };
        }
        if (['teleport', 'summon'].includes(effect.kind)) return clone(effect);
        const status = clone(effect.status);
        const calculations = [];
        for (const [field, magnitudes] of [['attributes', ['modifier', 'percentModifier']], ['skills', ['modifier', 'percentModifier']], ['needBars', ['delta', 'percentDelta']], ['needBarMaximums', ['percentModifier']]]) for (const entry of status[field]) for (const magnitude of magnitudes) if (entry[magnitude] !== undefined) {
            const calculation = Technique.evaluateAmount(entry[magnitude], actor, `${effect.id}.${field}.${magnitude}`, { signed: true });
            calculations.push({ field, identity: entry.attribute ?? entry.skill ?? entry.name, magnitude, authored: clone(entry[magnitude]), ...calculation });
            entry[magnitude] = calculation.amount;
        }
        if (status.maxHealthPercent !== undefined) {
            const calculation = Technique.evaluateAmount(status.maxHealthPercent, actor, `${effect.id}.maxHealthPercent`, { signed: true });
            calculations.push({ field: 'maxHealthPercent', identity: 'maxHealth', magnitude: 'maxHealthPercent', authored: clone(status.maxHealthPercent), ...calculation });
            status.maxHealthPercent = calculation.amount;
        }
        status.id = `technique_status:${operationId}:${effect.id}`;
        status.techniqueGrants = (status.techniqueGrants ?? []).map((grant, index) => ({
            ...grant, id: `status_grant:${status.id}:${grant.id ?? index}`, sourceStatusId: status.id
        }));
        status.appliedAt = worldMinute();
        status.techniqueProvenance = { techniqueId: source.techniqueId, effectId: effect.id, actorId: actor.id, operationId, ...this.#sourceIdentity(source), stacking: effect.stacking, refreshPolicy: effect.refreshPolicy, authoredDuration: status.duration, ...(effect.potency !== undefined ? { potency: effect.potency } : {}) };
        // Constructor validates resolved status mechanics before any roll.
        new (require('./StatusEffect.js'))({ ...status, register: false });
        return { ...clone(effect), status, calculations };
    }

    static #validateEffectReferences(actor, target, effect, inheritedCheck = null) {
        if (['teleport', 'summon', 'resurrection'].includes(effect.kind)) return require('./TechniqueUtilityEffects.js').validateEffectReferences({ actor, target, effect });
        if (effect.kind === 'damage' && effect.damageMode === 'weapon') {
            const check = effect.check ?? inheritedCheck;
            if (!check?.toughnessAttribute || !target.getAttributeNames().some(name => name.toLowerCase() === check.toughnessAttribute.toLowerCase())) throw new Error(`Weapon effect ${effect.id} check.toughnessAttribute ${check?.toughnessAttribute ?? '(missing)'} is not an actual attribute of target ${target.name}. Choose one of: ${target.getAttributeNames().join(', ') || 'none'}.`);
        }
        if (!effect.status) return;
        for (const grant of effect.status.techniqueGrants ?? []) this.#requireDefinition(grant.techniqueId).getRevision(grant.definitionRevision);
        for (const entry of effect.status.attributes) if (!target.getAttributeNames().some(name => name.toLowerCase() === entry.attribute.toLowerCase())) throw new Error(`Target ${target.name} has no attribute ${entry.attribute}.`);
        const skillNames = [...target.getSkills().keys()];
        for (const entry of effect.status.skills) if (!skillNames.some(name => name.toLowerCase() === entry.skill.toLowerCase())) throw new Error(`Target ${target.name} has no skill ${entry.skill}.`);
        for (const [field, entries] of [['needBars', effect.status.needBars], ['needBarMaximums', effect.status.needBarMaximums ?? []]]) for (const entry of entries) if (!(field === 'needBars' && entry.name.toLowerCase() === 'health') && !Object.values(require('./Player.js').needBarDefinitions).some(bar => [bar.id, bar.name].some(name => name?.toLowerCase() === entry.name.toLowerCase()))) throw new Error(`${field}: unknown need ${entry.name} on target ${target.name}. Choose a configured need ID; a configured but inactive target contributes no component.`);
        target.validateTechniqueStatusEffect(effect.status);
    }

    static #request(options) {
        return { kind: 'use', actorId: options.actor.id, techniqueId: options.techniqueId ?? options.candidate?.id, ...(options.disciplineId !== undefined ? { disciplineId: Technique.text(options.disciplineId, 'disciplineId') } : {}), turnId: options.turnId, sourceId: options.sourceId ?? null, targetIds: options.targetIds ?? null, ...(options.intent !== undefined ? { intent: Technique.text(options.intent, 'technique intent') } : {}), ...(options.expectedDefinitionRevision !== undefined ? { expectedDefinitionRevision: options.expectedDefinitionRevision } : {}), ...(options.expectedPersonalRevision !== undefined ? { expectedPersonalRevision: options.expectedPersonalRevision } : {}), ...(options.weaponItemId !== undefined ? { weaponItemId: Technique.text(options.weaponItemId, 'weaponItemId') } : {}), ...(options.utilitySelections !== undefined ? { utilitySelections: clone(options.utilitySelections) } : {}) };
    }

    static #preflight(options) {
        const { actor, operationId } = options;
        this.#assertEligible(actor);
        Technique.text(operationId, 'operationId');
        Technique.text(options.turnId, 'turnId');
        const { candidate: rawCandidate, candidateDiscipline: resolvedDiscipline } = this.#resolveCandidateDiscipline(options.candidate, options.candidateDiscipline);
        const known = this.#definitions.get(options.techniqueId ?? rawCandidate?.id) ?? (rawCandidate && this.#findEquivalent(rawCandidate));
        let candidate = rawCandidate && !known ? new Technique(BalancePolicy.materializeDefinition(rawCandidate, { actor, origin: options.origin ?? 'automatic' })) : null;
        let candidateDiscipline = resolvedDiscipline;
        let definition = known ?? this.#definitions.get(options.techniqueId ?? candidate?.id);
        if (!definition && candidate) definition = this.#findEquivalent(candidate) ?? candidate;
        if (!definition) throw new Error(`Unknown technique ${options.techniqueId}.`);
        const chosenId = options.disciplineId ?? candidateDiscipline?.id ?? rawCandidate?.disciplineId ?? (options.acquisition && !options.acquisition.establishDisciplineAccess
            ? definition.disciplineIds.find(id => { const value = this.#disciplines.get(id); return value && !this.#disciplineErrors(actor, value).length; }) : null) ?? definition.disciplineId;
        const discipline = this.#disciplines.get(chosenId) ?? candidateDiscipline;
        if (!discipline || discipline.id !== chosenId) throw new Error(`Unknown discipline ${chosenId}. ${this.availableDisciplineIds()}`);
        if (candidateDiscipline && this.#disciplines.has(candidateDiscipline.id) && !same(candidateDiscipline, this.#disciplines.get(candidateDiscipline.id))) throw new Error('Candidate cannot overwrite an existing discipline.');
        const associatedDefinition = options.disciplineId && !definition.disciplineIds.includes(chosenId)
            ? new Technique({ ...definition.toJSON(), disciplineIds: [...definition.disciplineIds, chosenId] }) : null;
        definition = associatedDefinition ?? definition;
        let source;
        let learned = null;
        let disciplineGrant = null;
        if (options.acquisition && !actor.techniques.some(entry => entry.techniqueId === definition.id)) {
            const provenance = Technique.normalizeProvenance(options.acquisition.provenance);
            const revision = definition.getRevision(options.acquisition.definitionRevision);
            const establishDisciplineAccess = options.acquisition.establishDisciplineAccess ?? false;
            if (typeof establishDisciplineAccess !== 'boolean') throw new TypeError('Acquisition establishDisciplineAccess must be a trusted boolean.');
            this.#assertAcquisition(actor, definition, revision, provenance, discipline, {}, { establishDisciplineAccess });
            learned = this.#learnedEntry(actor, definition, revision, provenance);
            if (establishDisciplineAccess) disciplineGrant = this.#learningDisciplineGrant(actor, definition, discipline, provenance, operationId);
            source = { techniqueId: definition.id, sourceId: `learned:${definition.id}`, sourceKind: 'learned', definitionRevision: revision.revision, personalRevision: 1, mechanics: learned.mechanics };
            if (options.sourceId && options.sourceId !== source.sourceId) throw new Error('Discovery must use its newly learned source.');
        } else {
            if (!this.#definitions.has(definition.id)) throw new Error('A novel technique requires acquisition provenance.');
            source = { ...this.#chooseSource(this.#sources(actor, definition.id), options.sourceId), techniqueId: definition.id };
        }
        if (options.expectedDefinitionRevision !== undefined && options.expectedDefinitionRevision !== source.definitionRevision) throw new Error('Selected technique definition revision changed.');
        if (options.expectedPersonalRevision !== undefined && options.expectedPersonalRevision !== source.personalRevision) throw new Error('Selected personal technique revision changed.');
        const errors = this.#requirementErrors(actor, source.mechanics.useRequirements);
        if (errors.length) throw new Error(errors.join(' '));
        BalancePolicy.validateManagedRevision(source.mechanics, actor);
        const targets = this.#targets(actor, definition, source.mechanics, options.targetIds);
        const weapon = this.#weapon(actor, source.mechanics, options.weaponItemId);
        const costs = this.#weaponCosts(actor, source.mechanics.costs, 'normal costs', { source, targetCount: targets.length, weapon, requireAffordable: false });
        const failureCosts = this.#weaponCosts(actor, source.mechanics.failureCosts ?? source.mechanics.costs, 'failure costs', { source, targetCount: targets.length, weapon, requireAffordable: false });
        const effects = source.mechanics.effects.map(effect => this.#effect(actor, effect, source, operationId));
        const partyOwner = require('./Globals.js').currentPlayer;
        const partyTeleportGroupIds = partyOwner && targets.some(target => target.id === partyOwner.id)
            ? targets.filter(target => target.id === partyOwner.id || target.isInPlayerParty).map(target => target.id)
            : [];
        if (partyTeleportGroupIds.length > 1) for (const effect of effects) if (effect.kind === 'teleport') {
            const check = effect.check ?? source.mechanics.check;
            if (!['automatic', 'skill'].includes(check.kind)) throw new Error(`Teleport effect ${effect.id}: a selected player-and-party cohort must share one automatic or skill check. Use an automatic/skill check for the group, or use separate single-target techniques for attack/opposed outcomes.`);
        }
        for (const target of targets) for (const effect of effects) this.#validateEffectReferences(actor, target, effect, source.mechanics.check);
        const selections = options.utilitySelections ?? {};
        if (!selections || typeof selections !== 'object' || Array.isArray(selections)) throw new Error('utilitySelections must be an object keyed by utility effect ID.');
        const utilityEffects = effects.filter(effect => ['teleport', 'summon', 'resurrection'].includes(effect.kind));
        for (const [effectId, selection] of Object.entries(selections)) {
            if (!utilityEffects.some(effect => effect.id === effectId)) throw new Error(`utilitySelections.${effectId} does not identify a utility effect in this technique. Remove it or select a valid effect ID.`);
            Technique.assertKeys(selection, ['destinationId', 'actorId', 'templateId'], `utilitySelections.${effectId}`);
        }
        const utilityPlans = utilityEffects.flatMap(effect => targets.map(target => require('./TechniqueUtilityEffects.js').prepareEffect({ actor, target, targets, targetIds: targets.map(value => value.id), effect, selection: selections[effect.id] ?? {}, ...(effect.healthCalculation ? { resolvedHealth: effect.healthCalculation.amount } : {}), operationId })));
        // Keep staged world changes isolated until synchronous commit.
        candidate = this.#definitions.has(definition.id) ? null : definition;
        candidateDiscipline = this.#disciplines.has(discipline.id) ? null : discipline;
        return { actor, definition, source, learned, disciplineGrant, candidate, candidateDiscipline, associatedDefinition, costs, failureCosts, failure: this.#resourceFailure(costs, failureCosts), targets, effects, weapon, utilityPlans, partyTeleportGroupIds, ...(candidate ? { authoringPolicyDigest: BalancePolicy.digest(BalancePolicy.resolvePolicy()) } : {}) };
    }

    static preview(options) {
        const prepared = this.#preflight({ ...options, operationId: options.operationId ?? 'preview', turnId: options.turnId ?? 'preview' });
        return { techniqueId: prepared.definition.id, source: this.#sourceIdentity(prepared.source), mechanics: clone(prepared.source.mechanics), costs: clone(prepared.costs), failureCosts: clone(prepared.failureCosts), effects: clone(prepared.effects), targetIds: prepared.targets.map(target => target.id), ...(prepared.failure ? { failure: clone(prepared.failure) } : {}), ...(prepared.weapon ? { weaponItemId: prepared.weapon.itemId, weapon: clone(prepared.weapon.snapshot) } : {}) };
    }

    // A real attempt settles only its explicit participants before taking the
    // immutable preparation snapshot. Pure preview keeps its read-only contract.
    static #settlePreparationActors(options) {
        const ids = options.targetIds === undefined ? [] : options.targetIds;
        if (!Array.isArray(ids) || (options.targetIds !== undefined && !ids.length) || ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) throw new Error('Technique targetIds must be a nonempty array of distinct character IDs.');
        const targets = ids.map(id => {
            const target = getActor(id);
            if (!target) throw new Error(`Unknown technique target ${id}.`);
            return target;
        });
        for (const actor of new Set([options.actor, ...targets])) actor.settleNeedBarTime();
    }

    static async prepare(options) {
        this.#assertActor(options.actor);
        const request = this.#request(options);
        const replay = this.#checkOperation(options.operationId, request);
        if (replay) return { receipt: replay };
        this.#settlePreparationActors(options);
        const preflight = this.#preflight(options);
        const epoch = this.#epoch;
        const signature = clone(this.#preparationSignature(preflight));
        if (preflight.failure) {
            const prepared = { operationId: options.operationId, turnId: options.turnId, actorId: options.actor.id, techniqueId: preflight.definition.id, source: this.#sourceIdentity(preflight.source), checks: [], effects: [], damageEffectiveness: [], success: false, failure: clone(preflight.failure) };
            this.#prepared.set(prepared, { options, request, epoch, preflight, signature, outcome: clone(prepared) });
            return prepared;
        }
        const assessmentRows = preflight.targets.flatMap(target => preflight.effects
            .filter(effect => effect.kind === 'damage')
            .map(effect => ({ target, effect: clone(effect), check: clone(effect.check ?? preflight.source.mechanics.check) })));
        const damageEffectiveness = [];
        if (assessmentRows.length) {
            if (typeof options.assessDamageEffectiveness !== 'function') throw new Error(`Technique ${preflight.definition.id} requires a current-target assessDamageEffectiveness resolver before damage checks.`);
            const ratings = await options.assessDamageEffectiveness({ actor: options.actor,
                technique: preflight.definition.toJSON(), source: this.#sourceIdentity(preflight.source),
                weapon: preflight.weapon ? clone(preflight.weapon.snapshot) : null, assessments: assessmentRows });
            if (!Array.isArray(ratings) || ratings.length !== assessmentRows.length) throw new Error(`Technique damage effectiveness requires exactly ${assessmentRows.length} ordered ratings.`);
            ratings.forEach((rating, index) => {
                resolveDamageEffectivenessMultiplier(rating);
                damageEffectiveness.push({ targetId: assessmentRows[index].target.id, effectId: assessmentRows[index].effect.id, rating });
            });
            this.#settlePreparationActors(options);
            const assessed = this.#preflight(options);
            if (epoch !== this.#epoch || !same(signature, this.#preparationSignature(assessed))) throw new Error('Technique actors, resistance/vulnerability facts, mechanics or resources changed during damage assessment. No checks or effects were applied.');
        }
        const checkPlans = [];
        const partyTeleportChecks = new Map();
        const partyOwner = require('./Globals.js').currentPlayer;
        const partyTeleportCheckKeys = new Set(preflight.effects.filter(effect => effect.kind === 'teleport').map(effect => JSON.stringify(effect.check ?? preflight.source.mechanics.check)));
        const targetPlans = preflight.targets.map(target => {
            const targetChecks = new Map();
            const effects = preflight.effects.map(effect => {
                const check = effect.check ?? preflight.source.mechanics.check;
                const key = JSON.stringify(check);
                let plan = targetChecks.get(key);
                if (!plan) {
                    const groupedTeleport = preflight.partyTeleportGroupIds.length > 1 && preflight.partyTeleportGroupIds.includes(target.id) && partyTeleportCheckKeys.has(key);
                    plan = groupedTeleport ? partyTeleportChecks.get(key) : null;
                    if (!plan) {
                        plan = { target: groupedTeleport ? partyOwner : target, effect, check, key };
                        checkPlans.push(plan);
                        if (groupedTeleport) partyTeleportChecks.set(key, plan);
                    }
                    targetChecks.set(key, plan);
                }
                return { effect, plan };
            });
            return { target, targetChecks, effects };
        });
        const rolledChecks = checkPlans.filter(plan => plan.check.kind !== 'automatic');
        if (rolledChecks.length && typeof options.prepareCheck !== 'function') {
            throw new Error(`Technique ${preflight.definition.id} needs an authoritative prepareCheck resolver.`);
        }
        if (rolledChecks.length && options.assessCircumstanceModifiers !== undefined) {
            const assessed = await options.assessCircumstanceModifiers({
                actor: options.actor, technique: { name: preflight.definition.name, description: preflight.definition.description },
                intent: options.intent, area: preflight.source.mechanics.target.kind === 'area',
                weaponName: preflight.weapon?.snapshot.name,
                checks: rolledChecks.map(({ target, check }) => ({ target, check: clone(check) }))
            });
            if (!Array.isArray(assessed) || assessed.length !== rolledChecks.length || assessed.some(entries => !Array.isArray(entries))) {
                throw new Error(`Technique circumstance assessment requires exactly ${rolledChecks.length} ordered modifier lists.`);
            }
            rolledChecks.forEach((plan, index) => { plan.circumstanceModifiers = clone(assessed[index]); });
            this.#settlePreparationActors(options);
            if (epoch !== this.#epoch || !same(signature, this.#preparationSignature(this.#preflight(options)))) {
                throw new Error('Technique actors, mechanics, or resources changed during circumstance assessment. No checks or effects were applied.');
            }
        }
        const areaAttackRolls = new Map();
        for (const plan of checkPlans) {
            const { target, effect, check, key, circumstanceModifiers } = plan;
            if (check.kind === 'automatic') {
                plan.outcome = { success: true, automatic: true };
                continue;
            }
            let sharedAttackRoll;
            if (preflight.source.mechanics.target.kind === 'area' && check.kind === 'attack') {
                if (!areaAttackRolls.has(key)) areaAttackRolls.set(key, { die: null });
                sharedAttackRoll = areaAttackRolls.get(key);
            }
            const outcome = await options.prepareCheck({
                actor: options.actor, target, check: clone(check), technique: preflight.definition.toJSON(),
                source: this.#sourceIdentity(preflight.source), effect: clone(effect),
                ...(preflight.weapon ? { weaponItemId: preflight.weapon.itemId } : {}),
                ...(sharedAttackRoll ? { sharedAttackRoll } : {}),
                ...(circumstanceModifiers ? { circumstanceModifiers } : {})
            });
            if (!outcome || typeof outcome.success !== 'boolean') throw new Error('Technique check resolver must return a boolean success.');
            assertFiniteJson(outcome, 'technique prepared check');
            plan.outcome = clone(outcome);
        }
        const checks = targetPlans.flatMap(({ target, targetChecks }) => [...targetChecks.values()]
            .map(({ check, outcome }) => ({ targetId: target.id, check: clone(check), outcome: clone(outcome) })));
        const planned = targetPlans.flatMap(({ target, effects }) => effects.map(({ effect, plan }) => ({
            targetId: target.id, effectId: effect.id, kind: effect.kind, success: plan.outcome.success
        })));
        this.#settlePreparationActors(options);
        const fresh = this.#preflight(options);
        if (epoch !== this.#epoch) throw new Error('Technique world changed during preparation.');
        if (!same(signature, this.#preparationSignature(fresh))) throw new Error('Technique source, mechanics, targets or resources changed during preparation.');
        const prepared = { operationId: options.operationId, turnId: options.turnId, actorId: options.actor.id, techniqueId: preflight.definition.id, source: this.#sourceIdentity(preflight.source), checks, effects: planned, damageEffectiveness, success: planned.some(effect => effect.success) };
        this.#prepared.set(prepared, { options, request, epoch, preflight, signature, outcome: clone(prepared) });
        return prepared;
    }

    static #preparationSignature(preflight) {
        const chargeItems = [...new Set([...preflight.costs, ...preflight.failureCosts].filter(cost => cost.resource === 'charge').map(cost => cost.itemId))].map(itemId => ({ itemId, pool: require('./ItemChargeService.js').assertOwned(preflight.actor, itemId).chargePool, equipped: preflight.actor.hasEquippedThing(itemId) }));
        return { chargeItems, weapon: preflight.weapon?.snapshot ?? null, utilityPlans: preflight.utilityPlans, partyTeleportGroupIds: preflight.partyTeleportGroupIds, authoringPolicyDigest: preflight.authoringPolicyDigest ?? null, source: preflight.source, actor: this.#actorMechanics(preflight.actor), disciplineAccess: preflight.actor.disciplineAccess, learned: preflight.learned, disciplineGrant: preflight.disciplineGrant, candidate: preflight.candidate?.toJSON({ includePresentation: false }), candidateDiscipline: preflight.candidateDiscipline, associatedDefinition: preflight.associatedDefinition?.toJSON({ includePresentation: false }), costs: preflight.costs, failureCosts: preflight.failureCosts, effects: preflight.effects, targets: preflight.targets.map(target => this.#actorMechanics(target)) };
    }

    static #actorMechanics(actor) {
        return { id: actor.id, name: actor.name, description: actor.description, class: actor.class, race: actor.race, resistances: actor.resistances, vulnerabilities: actor.vulnerabilities, statusEffects: actor.getStatusEffects().map(status => ({ name: status.name, description: status.description })), locationId: locationId(actor) ?? null, level: actor.level, isDead: actor.isDead, isDisabled: actor.isDisabled, health: actor.health, maxHealth: actor.maxHealth, needs: actor.getNeedBars({ scope: 'active' }), attributes: Object.fromEntries(actor.getAttributeNames().map(name => [name, actor.getAttributeModifier(name)])), skills: Object.fromEntries(actor.getSkills()), statuses: actor.getStatusEffects(), abilities: actor.getAbilities().map(({ imageId, imagePrompt, ...ability }) => ability), gear: Object.values(actor.getGear()).map(slot => ({ itemId: slot.itemId, slotType: slot.slotType, ...(slot.item ? { attributeBonuses: slot.item.attributeBonuses, causeStatusEffects: slot.item.toJSON().causeStatusEffects, techniqueGrants: slot.item.techniqueGrants } : {}) })) };
    }

    static commit(prepared) {
        if (prepared?.receipt) {
            const receipt = this.#receipts.get(prepared.receipt.operationId);
            if (!receipt || !same(receipt, prepared.receipt)) throw new Error('Technique receipt replay does not match a committed operation.');
            this.retryReceiptNotification(receipt.operationId);
            return clone(receipt);
        }
        const state = this.#prepared.get(prepared);
        if (!state) throw new Error('Technique commit requires an authentic prepared action.');
        if (!same(state.outcome, prepared)) throw new Error('Prepared technique outcome was modified before commit.');
        const replay = this.#checkOperation(prepared.operationId, state.request);
        if (replay) return replay;
        if (state.epoch !== this.#epoch) throw new Error('Technique world changed before commit.');
        this.#settlePreparationActors(state.options);
        const fresh = this.#preflight(state.options);
        if (!same(state.signature, this.#preparationSignature(fresh))) throw new Error('Technique preparation is stale; the exact source, resources or targets changed.');
        if (fresh.candidate) IdGenerator.register('technique', fresh.candidate.id);
        if (fresh.candidateDiscipline) IdGenerator.register('discipline', fresh.candidateDiscipline.id);
        const actor = fresh.actor;
        if (prepared.failure) {
            const receipt = {
                operationId: prepared.operationId, kind: 'use', actorId: actor.id, techniqueId: fresh.definition.id,
                turnId: prepared.turnId, worldMinute: worldMinute(), committed: true,
                display: this.#displaySnapshot(actor, fresh.definition, fresh.targets, fresh.effects),
                source: this.#sourceIdentity(fresh.source), success: false, costOutcome: 'none',
                failure: clone(prepared.failure), costs: [], checks: [], effects: [], techniqueChanges: [], request: state.request,
                ...(fresh.candidate ? { attemptedDefinition: fresh.candidate.toJSON({ includePresentation: false }) } : {}),
                ...(fresh.candidate && fresh.candidateDiscipline ? { attemptedDiscipline: clone(fresh.candidateDiscipline) } : {})
            };
            this.#normalizeReceipt(receipt);
            this.#receipts.set(prepared.operationId, receipt);
            this.#prepared.delete(prepared);
            return this.#publishReceipt(receipt);
        }
        const affected = [...new Set([actor, ...fresh.targets])];
        const snapshots = affected.map(target => ({ target, health: target.health, needBars: target.getNeedBars({ scope: 'stored' }), statuses: target.getIntrinsicStatusEffects(), techniques: target.techniques, disciplineAccess: target.disciplineAccess }));
        const previousDefinition = this.#definitions.get(fresh.definition.id);
        const costs = prepared.success ? fresh.costs : fresh.failureCosts;
        const itemSnapshots = costs.filter(cost => cost.resource === 'charge').map(cost => {
            const item = require('./ItemChargeService.js').assertOwned(actor, cost.itemId);
            return { item, pool: item.chargePool };
        });
        const utilityUndos = [];
        const receipt = { operationId: prepared.operationId, kind: 'use', actorId: actor.id, techniqueId: fresh.definition.id, turnId: prepared.turnId, worldMinute: worldMinute(), committed: true, display: this.#displaySnapshot(actor, fresh.definition, fresh.targets, fresh.effects), source: this.#sourceIdentity(fresh.source), success: prepared.success, costOutcome: prepared.success ? 'normal' : 'failure', costs: [], checks: clone(prepared.checks), effects: [], techniqueChanges: [], request: state.request };
        const Globals = require('./Globals.js');
        const contextInput = Globals.contextPublicationReady ? {
            runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
            operationId: prepared.operationId, operationVersion: '1',
            changes: affected.map(target => ({ type: 'entity', projection: 'actor', id: target.id,
                set: [
                    { path: 'statusEffects', value: [] },
                    { path: 'isDead', value: false },
                    ...(target === actor ? [{ path: 'techniques', value: [] }] : [])
                ] }))
        } : null;
        const publishPaidCosts = contextInput && costs.some(cost => cost.amount > 0) && this.#canPublishPaidCosts(actor);
        const needNames = publishPaidCosts ? new Map(actor.getNeedBars({ scope: 'active' }).map(bar => [bar.id, bar.name])) : null;
        const contextCapture = contextInput && Globals.captureContextBeforeChange(contextInput);
        let committed = false;
        try {
            if (fresh.candidateDiscipline) this.#disciplines.set(fresh.candidateDiscipline.id, fresh.candidateDiscipline);
            if (fresh.candidate) this.#definitions.set(fresh.candidate.id, fresh.candidate);
            if (fresh.associatedDefinition) this.#definitions.set(fresh.associatedDefinition.id, fresh.associatedDefinition);
            if (fresh.disciplineGrant) actor.setDisciplineAccess([...actor.disciplineAccess, fresh.disciplineGrant]);
            if (fresh.learned) {
                actor.setTechniques([...actor.techniques, fresh.learned]);
                receipt.techniqueChanges.push({ kind: 'learned', actorId: actor.id, techniqueId: fresh.definition.id, definitionRevision: fresh.learned.definitionRevision, personalRevision: 1 });
            }
            // All authored debits share the prepayment bounds. Record each real
            // native debit before one capacity/Health-ratio reconciliation. Health
            // goes first because its native setter flushes earlier source changes.
            actor.withNeedBarMutation(() => {
                const paid = new Map();
                const paymentOrder = [...costs].sort((left, right) => Number(right.resource === 'health') - Number(left.resource === 'health'));
                for (const cost of paymentOrder) {
                    const before = this.#resolveResource(actor, cost, fresh.source);
                    if (before.value !== cost.value || before.min !== cost.min || before.max !== cost.max) throw new Error(`Technique ${cost.key} resource changed before its fixed debit. No payment can use stale values or bounds.`);
                    if (cost.resource === 'health') actor.setHealth(cost.nextValue);
                    else if (cost.resource === 'charge') {
                        const item = itemSnapshots.find(snapshot => snapshot.item.id === cost.itemId).item;
                        item.chargePool = { ...item.chargePool, amount: cost.nextValue };
                    } else actor.setNeedBarValue(cost.needId, cost.nextValue);
                    const actual = cost.resource === 'health' ? actor.health : cost.resource === 'charge' ? itemSnapshots.find(snapshot => snapshot.item.id === cost.itemId).item.chargePool.amount : actor.getNeedBarValue(cost.needId);
                    if (actual !== cost.nextValue) throw new Error(`Technique ${cost.key} exact debit was not applied.`);
                    paid.set(cost.key, { ...clone(cost), previousValue: cost.value, newValue: actual, delta: cost.resource === 'charge' ? ChargePool.subtract(actual, cost.value) : actual - cost.value });
                }
                receipt.costs.push(...costs.map(cost => paid.get(cost.key)));
            }, { settle: false });
            for (const planned of [...prepared.effects].sort((left, right) => Number(left.kind === 'teleport') - Number(right.kind === 'teleport'))) {
                const effect = fresh.effects.find(value => value.id === planned.effectId);
                const target = fresh.targets.find(value => value.id === planned.targetId);
                const result = { ...planned, mutationId: `${prepared.operationId}:effect:${planned.targetId}:${planned.effectId}` };
                if (planned.success && ['healing', 'damage'].includes(effect.kind)) {
                    const before = target.health;
                    const rating = effect.kind === 'damage'
                        ? prepared.damageEffectiveness.find(assessment => assessment.targetId === target.id && assessment.effectId === effect.id)?.rating : null;
                    const weaponDamage = effect.kind === 'damage' && effect.damageMode === 'weapon'
                        ? this.#weaponEffectDamage(effect, prepared.checks.find(checked => checked.targetId === target.id && same(checked.check, effect.check ?? fresh.source.mechanics.check)), fresh.weapon, rating)
                        : null;
                    const resolved = weaponDamage ?? { amount: effect.calculation.amount, calculation: { ...clone(effect.calculation), authored: clone(effect.amount) } };
                    let damageCalculation;
                    if (effect.kind === 'damage') {
                        damageCalculation = weaponDamage
                            ? { preEffectiveness: weaponDamage.weapon.preEffectiveness, effectivenessMultiplier: weaponDamage.weapon.effectivenessMultiplier, finalDamage: weaponDamage.weapon.finalDamage }
                            : applyDamageEffectiveness(resolved.amount, rating);
                        resolved.amount = damageCalculation.finalDamage;
                        resolved.calculation.amount = resolved.amount;
                    }
                    const signedAmount = effect.kind === 'damage' ? -resolved.amount : resolved.amount;
                    target.modifyHealth(signedAmount, `Technique ${fresh.definition.name}`);
                    Object.assign(result, { amount: resolved.amount, calculation: resolved.calculation, previousHealth: before, newHealth: target.health, delta: target.health - before, damageMode: effect.kind === 'damage' ? effect.damageMode : undefined, ...(effect.kind === 'damage' ? { damageEffectiveness: rating, damageCalculation } : {}), ...(weaponDamage ? { weapon: weaponDamage.weapon } : {}) });
                } else if (planned.success && ['teleport', 'summon', 'resurrection'].includes(effect.kind)) {
                    const utilityPlan = fresh.utilityPlans.find(plan => plan.effectId === effect.id && plan.targetId === target.id);
                    if (!utilityPlan) throw new Error(`Missing prepared ${effect.kind} plan for ${target.id}.`);
                    const applied = require('./TechniqueUtilityEffects.js').applyEffect({ actor, target, effect, prepared: utilityPlan, operationId: prepared.operationId });
                    utilityUndos.push(applied.undo);
                    result.mutation = clone(applied.receipt);
                } else if (planned.success) {
                    const status = target.upsertTechniqueStatusEffect(effect.status);
                    Object.assign(result, { status: status.toJSON ? status.toJSON() : clone(status), calculations: clone(effect.calculations) });
                }
                receipt.effects.push(result);
            }
            this.#normalizeReceipt(receipt);
            // The paid vector is authoritative even when later effects or
            // capacity reconciliation change these same pools again. Build its
            // evidence inside the transaction, but publish only after commit.
            if (publishPaidCosts) contextInput.changes.push(...this.#paidCostEvidence(receipt, needNames));
            this.#receipts.set(prepared.operationId, receipt);
            this.#prepared.delete(prepared);
            committed = true;
        } catch (error) {
            const rollbackErrors = [];
            for (const undo of utilityUndos.reverse()) try { undo(); } catch (rollbackError) { rollbackErrors.push(rollbackError); }
            for (const snapshot of itemSnapshots) {
                try { snapshot.item.chargePool = snapshot.pool; } catch (rollbackError) { rollbackErrors.push(rollbackError); }
            }
            for (const snapshot of snapshots) {
                if (fresh.disciplineGrant && snapshot.target === actor) {
                    try { actor.setDisciplineAccess(snapshot.disciplineAccess); } catch (rollbackError) { rollbackErrors.push(rollbackError); }
                }
                try {
                    snapshot.target.setStatusEffects(snapshot.statuses);
                    snapshot.target.setNeedBars(snapshot.needBars);
                    snapshot.target.setTechniques(snapshot.techniques);
                    snapshot.target.setHealth(snapshot.health);
                } catch (rollbackError) { rollbackErrors.push(rollbackError); }
            }
            if (fresh.candidate) this.#definitions.delete(fresh.candidate.id);
            if (fresh.associatedDefinition) this.#definitions.set(previousDefinition.id, previousDefinition);
            if (fresh.candidateDiscipline) this.#disciplines.delete(fresh.candidateDiscipline.id);
            if (rollbackErrors.length) throw new AggregateError([error, ...rollbackErrors], 'Technique commit failed and rollback was incomplete; do not retry this action.');
            throw error;
        } finally {
            if (!committed) Globals.releaseContextBeforeChange(contextCapture);
        }
        if (contextInput) this.#pendingContextReceipts.set(prepared.operationId, { input: contextInput, capture: contextCapture });
        return this.#publishReceipt(receipt);
    }

    static async execute(options) {
        this.#assertActor(options.actor);
        const request = this.#request(options);
        const replay = this.#checkOperation(options.operationId, request);
        if (replay) return replay;
        const pending = this.#pending.get(options.operationId);
        if (pending) {
            if (!same(pending.request, request)) throw new Error(`Technique operation ${options.operationId} is already preparing a different intent.`);
            return pending.promise.then(clone);
        }
        const promise = (async () => this.commit(await this.prepare(options)))();
        this.#pending.set(options.operationId, { request, promise });
        try { return await promise; } finally { if (this.#pending.get(options.operationId)?.promise === promise) this.#pending.delete(options.operationId); }
    }
}

module.exports = TechniqueService;
