const ItemCatalogue = require('./ItemCatalogue.js');
const Globals = require('./Globals.js');
const ThingFieldRegistry = require('./ThingFieldRegistry.js');
const { validateHiddenDiscoveryPair } = require('./HiddenDiscovery.js');

const cloneJsonish = (value) => {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
};

class ThingMutationService {
    static #contextRevisions = new WeakMap();
    static #pendingContextNotifications = new WeakMap();
    static #itemChangePaths = Object.freeze([
        ['name', 'text'], ['description', 'text'],
        ['quantity', 'number'], ['holderId', 'text'], ['rarity', 'text'],
        ['level', 'number'], ['value', 'number'], ['weight', 'number'],
        ['equippedSlot', 'text'], ['isScenery', 'boolean'], ['isVehicle', 'boolean'],
        ['isContainer', 'boolean'], ['requiresCheckToOpen', 'boolean'],
        ['hiddenFromPlayer', 'boolean'], ['discoveryDifficulty', 'text'],
        ['containerContents', 'list'], ['statusEffects', 'list'],
        ['properties', 'text'], ['charge', 'object'], ['ammoType', 'text'],
        ['installedModuleIds', 'list'], ['modPromptXml', 'text']
    ]);

    static #retryContextNotification(thing) {
        const pending = this.#pendingContextNotifications.get(thing);
        if (!pending) return null;
        try {
            Globals.queueContextUpdate(pending.input);
            Globals.releaseContextBeforeChange(pending.capture);
            Globals.releaseSettledContextOperationReceipt(pending.input);
            this.#pendingContextNotifications.delete(thing);
        } catch (cause) {
            const error = new Error(`Thing mutation ${pending.input.operationId} committed, but its context notification failed: ${cause.message}`, { cause });
            error.committedOperationId = pending.input.operationId;
            throw error;
        }
        return pending;
    }
    constructor({
        ThingClass = null,
        getModExtensionRegistry = null,
        fieldRegistry = null
    } = {}) {
        this.Thing = ThingClass || require('./Thing.js');
        this.getModExtensionRegistry = typeof getModExtensionRegistry === 'function'
            ? getModExtensionRegistry
            : () => Globals.modExtensionRegistry || null;
        this.fields = fieldRegistry || new ThingFieldRegistry({
            getModExtensionRegistry: this.getModExtensionRegistry
        });
    }

    prepareCreate(data, { constraints = null } = {}) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new TypeError('Thing creation data must be an object.');
        }
        let candidateData = cloneJsonish(data);
        let normalizedConstraints = {};
        if (constraints) {
            const persistedConstraints = { ...cloneJsonish(constraints) };
            delete persistedConstraints.notes;
            const applied = this.fields.applyPatchToData(candidateData, persistedConstraints, {
                filter: { exposeToCreateTool: true },
                allowUnknown: false
            });
            candidateData = applied.data;
            normalizedConstraints = applied.normalizedPatch;
        }
        delete candidateData.id;
        delete candidateData.createdAt;
        delete candidateData.lastUpdated;
        const candidate = this.Thing.fromJSON(candidateData, { register: false });
        this.validateCandidate(candidate, { operation: 'create', constraints: normalizedConstraints });
        return { candidate, constraints: normalizedConstraints };
    }

    prepareCreateBatch(entries, options = {}) {
        if (!Array.isArray(entries)) {
            throw new TypeError('Thing batch creation entries must be an array.');
        }
        return entries.map((entry, index) => {
            try {
                const data = entry?.data !== undefined ? entry.data : entry;
                const constraints = entry?.data !== undefined ? (entry.constraints || null) : (options.constraints || null);
                return this.prepareCreate(data, { constraints });
            } catch (error) {
                error.message = `Thing batch candidate ${index + 1} failed validation: ${error.message}`;
                throw error;
            }
        });
    }

    prepareUpdate(existingThing, patch, { operation = 'update', filter = { exposeToUpdateTool: true } } = {}) {
        this.#requireLiveThing(existingThing, operation);
        const before = cloneJsonish(existingThing.toJSON());
        const applied = this.fields.applyPatchToData(before, patch, { filter });
        const candidate = this.Thing.fromJSON(applied.data, { register: false });
        this.validateCandidate(candidate, { operation, patch: applied.normalizedPatch, existingThing });
        return {
            before,
            candidate,
            patch: applied.normalizedPatch
        };
    }

    prepareReplacement(existingThing, generatedData, constraints = {}, { preservePlacement = true } = {}) {
        this.#requireLiveThing(existingThing, 'recreate');
        if (typeof preservePlacement !== 'boolean') {
            throw new TypeError('Thing replacement preservePlacement must be a boolean.');
        }
        if (!generatedData || typeof generatedData !== 'object' || Array.isArray(generatedData)) {
            throw new TypeError('Thing replacement generated data must be an object.');
        }
        const before = cloneJsonish(existingThing.toJSON());
        const preserved = {
            id: before.id,
            createdAt: before.createdAt,
            containedThingIds: before.containedThingIds || [],
            metadata: {
                ...(generatedData.metadata || {}),
                ...(preservePlacement ? this.#placementMetadata(before.metadata || {}) : {})
            }
        };
        let candidateData = {
            ...before,
            ...cloneJsonish(generatedData),
            ...preserved
        };
        const applied = this.fields.applyPatchToData(candidateData, constraints, {
            filter: { exposeToCreateTool: true },
            allowUnknown: false
        });
        candidateData = applied.data;
        candidateData.id = before.id;
        candidateData.createdAt = before.createdAt;
        candidateData.containedThingIds = before.containedThingIds || [];
        const candidate = this.Thing.fromJSON(candidateData, { register: false });
        this.validateCandidate(candidate, {
            operation: 'recreate',
            constraints: applied.normalizedPatch,
            existingThing
        });
        return { before, candidate, constraints: applied.normalizedPatch };
    }

    validateCandidate(candidate, context = {}) {
        if (!(candidate instanceof this.Thing)) {
            throw new TypeError('Thing candidate validation requires a Thing instance.');
        }
        const candidateLabel = candidate.name || candidate.id || 'unnamed Thing';
        if (typeof candidate.name !== 'string' || !candidate.name.trim()) {
            throw new Error(`Thing candidate "${candidateLabel}" must have a nonblank name.`);
        }
        if (typeof candidate.description !== 'string' || !candidate.description.trim()) {
            throw new Error(`Thing candidate "${candidateLabel}" must have a nonblank description.`);
        }
        if (!['item', 'scenery'].includes(candidate.thingType)) {
            throw new Error(
                `Thing candidate "${candidateLabel}" has invalid thingType ${JSON.stringify(candidate.thingType)}.`
            );
        }
        validateHiddenDiscoveryPair({
            hiddenFromPlayer: candidate.hiddenFromPlayer,
            discoveryDifficulty: candidate.discoveryDifficulty
        }, { targetLabel: `Thing candidate "${candidateLabel}"` });
        if (
            Array.isArray(candidate.containedThingIds)
            && candidate.containedThingIds.length
            && candidate.isContainer !== true
        ) {
            throw new Error(
                `Thing candidate "${candidateLabel}" has containedThingIds but isContainer is not true.`
            );
        }
        ItemCatalogue.validateThing(candidate);
        const registry = this.getModExtensionRegistry();
        if (registry && typeof registry.validateEntity === 'function') {
            registry.validateEntity('thing', candidate, context);
        }
        return candidate;
    }

    commitCreate(prepared, { runtimeRegistry = null, registerContext = true } = {}) {
        const candidate = prepared?.candidate;
        this.validateCandidate(candidate, { operation: 'create-commit' });
        const data = cloneJsonish(candidate.toJSON());
        delete data.id;
        delete data.createdAt;
        delete data.lastUpdated;
        const thing = this.Thing.fromJSON(data, { register: true });
        if (runtimeRegistry instanceof Map) {
            runtimeRegistry.set(thing.id, thing);
        }
        if (registerContext && typeof Globals.registerContextGeneratedEntity === 'function') {
            try { Globals.registerContextGeneratedEntity('thing', thing); }
            catch (error) {
                if (runtimeRegistry instanceof Map) runtimeRegistry.delete(thing.id);
                thing.delete({ remember: false });
                throw error;
            }
        }
        return {
            thing,
            receipt: this.#receipt({
                operation: 'create',
                thing,
                before: null,
                after: thing.toJSON(),
                changedFields: Object.keys(thing.toJSON())
            })
        };
    }

    commitCreateBatch(preparedEntries, { runtimeRegistry = null } = {}) {
        if (!Array.isArray(preparedEntries)) {
            throw new TypeError('Thing batch commit requires an array of prepared candidates.');
        }
        preparedEntries.forEach((prepared, index) => {
            try {
                this.validateCandidate(prepared?.candidate, { operation: 'create-batch-commit', batchIndex: index });
            } catch (error) {
                error.message = `Thing batch candidate ${index + 1} failed commit validation: ${error.message}`;
                throw error;
            }
        });

        const committed = [];
        const registered = [];
        try {
            for (const prepared of preparedEntries) {
                committed.push(this.commitCreate(prepared, { runtimeRegistry, registerContext: false }));
            }
            if (typeof Globals.registerContextGeneratedEntity === 'function') {
                for (const entry of committed) {
                    Globals.registerContextGeneratedEntity('thing', entry.thing);
                    registered.push(entry.thing.id);
                }
            }
            return committed;
        } catch (error) {
            if (typeof Globals.discardContextGeneratedEntity === 'function') {
                for (const id of registered) Globals.discardContextGeneratedEntity('thing', id);
            }
            for (const entry of committed.reverse()) {
                if (runtimeRegistry instanceof Map && entry.thing?.id) {
                    runtimeRegistry.delete(entry.thing.id);
                }
                if (entry.thing && typeof entry.thing.delete === 'function') {
                    entry.thing.delete({ remember: false });
                }
            }
            throw error;
        }
    }

    hasPendingUpdate(existingThing, prepared) {
        const pending = ThingMutationService.#pendingContextNotifications.get(existingThing);
        return Boolean(pending && pending.prepared === prepared);
    }

    commitUpdate(existingThing, prepared, { operation = 'update' } = {}) {
        this.#requireLiveThing(existingThing, operation);
        const retried = ThingMutationService.#retryContextNotification(existingThing);
        if (retried?.prepared === prepared && retried.operation === operation) return retried.result;
        if (!prepared || !(prepared.candidate instanceof this.Thing)) {
            throw new TypeError(`Thing ${operation} commit requires a prepared candidate.`);
        }
        this.validateCandidate(prepared.candidate, { operation: `${operation}-commit`, existingThing });
        const before = cloneJsonish(prepared.before || existingThing.toJSON());
        const familyId = prepared.candidate.metadata?.itemFamilyId;
        const anchor = prepared.candidate.metadata?.itemValueAnchor;
        if (familyId && anchor) {
            // Preflight the exact family contract before touching the live item.
            const family = ItemCatalogue.getFamilyById(familyId);
            const expected = family?.valueAnchors?.[prepared.candidate.rarity];
            if (expected && (expected.basePrice !== anchor.basePrice || expected.baseLevel !== anchor.baseLevel)) throw new Error('thing.metadata.itemValueAnchor conflicts with its saved canonical family; preserve the original price anchor.');
            if (!family?.rarities.includes(prepared.candidate.rarity)) throw new Error('thing.metadata.itemFamilyId has no matching rarity for its price anchor.');
            const normalized = require('./utils/item-value-formula.js').normalizeItemValueAnchor(anchor);
            if (!expected) {
                const observed = require('./ItemValueService.js').observedAnchor({ level: prepared.candidate.level,
                    metadata: { value: family.variants.find(variant => variant.rarity === prepared.candidate.rarity)?.value } });
                if (!observed || observed.basePrice !== normalized.basePrice || observed.baseLevel !== normalized.baseLevel) {
                    throw new Error('thing.metadata.itemValueAnchor must use the original variant value at this first materialized level; preserve its observed price and level.');
                }
            }
        }
        const candidateChangedFields = this.#changedFields(before, prepared.candidate.toJSON());
        const revision = (ThingMutationService.#contextRevisions.get(existingThing) || 0) + 1;
        const hasSourceChange = candidateChangedFields.some(field => !['shortDescription', 'lastUpdated'].includes(field));
        const contextInput = hasSourceChange && Globals.contextPublicationReady ? {
            runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
            operationId: `thing_mutation:${existingThing.id}`, operationVersion: String(revision),
            changes: [{ type: 'entity', projection: 'item', id: existingThing.id,
                set: ThingMutationService.#itemChangePaths.map(([path, type]) => ({ path,
                    value: type === 'number' ? 0 : type === 'boolean' ? false : type === 'list' ? []
                        : type === 'object' ? {} : 'changed' })) }]
        } : null;
        const linkedBaseId = before.moduleInstalledOnItemId;
        const linkedBase = typeof linkedBaseId === 'string' && linkedBaseId.trim()
            ? this.Thing.getById(linkedBaseId) : null;
        if (contextInput && linkedBase && Array.isArray(linkedBase.installedModuleIds)
            && linkedBase.installedModuleIds.includes(existingThing.id)
            && candidateChangedFields.some(field => ['name', 'description', 'moduleType'].includes(field))) {
            contextInput.changes.push({ type: 'entity', projection: 'item', id: linkedBase.id,
                set: [{ path: 'modPromptXml', value: 'changed' }] });
        }
        const capture = contextInput && Globals.captureContextBeforeChange(contextInput);
        let after;
        try {
            existingThing.replaceStateFrom(prepared.candidate, { preserveCreatedAt: true });
            if (familyId && anchor) ItemCatalogue.publishValueAnchor(familyId, existingThing.rarity, anchor);
            after = cloneJsonish(existingThing.toJSON());
        } catch (error) {
            Globals.releaseContextBeforeChange(capture);
            throw error;
        }
        const changedFields = this.#changedFields(before, after);
        if (changedFields.length) ThingMutationService.#contextRevisions.set(existingThing, revision);
        const result = {
            thing: existingThing,
            receipt: this.#receipt({
                operation,
                thing: existingThing,
                before,
                after,
                changedFields
            })
        };
        if (contextInput && changedFields.length) {
            ThingMutationService.#pendingContextNotifications.set(existingThing, { input: contextInput, capture,
                prepared, operation, result });
            ThingMutationService.#retryContextNotification(existingThing);
        } else Globals.releaseContextBeforeChange(capture);
        return result;
    }

    commitReplacement(existingThing, prepared) {
        return this.commitUpdate(existingThing, prepared, { operation: 'recreate' });
    }

    audit(things, { warn = console.warn } = {}) {
        const entries = Array.isArray(things)
            ? things
            : (things instanceof Map ? Array.from(things.values()) : []);
        const failures = [];
        for (const thing of entries.filter(Boolean)) {
            try {
                this.validateCandidate(thing, { operation: 'hydration-audit', readOnly: true });
            } catch (error) {
                const failure = {
                    thingId: thing.id || null,
                    thingName: thing.name || null,
                    message: error?.message || String(error)
                };
                failures.push(failure);
                warn(`[ThingValidationAudit] ${failure.thingName || 'Unknown Thing'} (${failure.thingId || 'no id'}): ${failure.message}`);
            }
        }
        return failures;
    }

    #requireLiveThing(thing, operation) {
        if (!(thing instanceof this.Thing) || !thing.id) {
            throw new TypeError(`Thing ${operation} requires a registered Thing with an id.`);
        }
    }

    #placementMetadata(metadata) {
        const placementKeys = new Set([
            'location', 'locationId', 'locationID', 'location_id', 'locationName',
            'owner', 'ownerId', 'ownerID', 'owner_id', 'playerId', 'playerID', 'player_id',
            'inventoryOwnerId', 'inventory_owner_id', 'containerId', 'containerID', 'container_id'
        ]);
        return Object.fromEntries(
            Object.entries(metadata || {})
                .filter(([key]) => placementKeys.has(key))
                .map(([key, value]) => [key, cloneJsonish(value)])
        );
    }

    #changedFields(before, after) {
        const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
        return Array.from(keys).filter(key => (
            JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key])
        ));
    }

    #receipt({ operation, thing, before, after, changedFields }) {
        return {
            operation,
            thingId: thing?.id || null,
            beforeChecksum: before ? this.#checksumForData(before) : null,
            afterChecksum: thing?.checksum || this.#checksumForData(after),
            changedFields: [...(changedFields || [])],
            placementBefore: before ? this.#placementMetadata(before.metadata || {}) : null,
            placementAfter: after ? this.#placementMetadata(after.metadata || {}) : null,
            createdIds: operation === 'create' && thing?.id ? [thing.id] : [],
            replacedIds: operation === 'recreate' && thing?.id ? [thing.id] : [],
            deletedIds: [],
            committedAt: new Date().toISOString(),
            committed: true
        };
    }

    #checksumForData(data) {
        try {
            const candidate = this.Thing.fromJSON(data, { register: false });
            return candidate.checksum;
        } catch (_) {
            return null;
        }
    }
}

module.exports = ThingMutationService;
