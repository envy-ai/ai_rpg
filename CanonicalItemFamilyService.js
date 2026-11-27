'use strict';

const { createHash } = require('node:crypto');
const ItemCatalogue = require('./ItemCatalogue.js');
const ItemChargePool = require('./ItemChargePool.js');
const ItemValueService = require('./ItemValueService.js');
const ThingFieldRegistry = require('./ThingFieldRegistry.js');

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const normalized = value => String(value || '').trim().normalize('NFC').toLowerCase();
const ordered = value => Array.isArray(value) ? value.map(ordered)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
const equal = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
const comparableDesign = blueprint => {
    const design = ItemCatalogue.normalizeOptionalDesignFields({ ...blueprint });
    if (typeof design.slot === 'string') design.slot = design.slot.trim().toLowerCase();
    return design;
};

const INSTANCE_TOP_LEVEL = new Set([
    'id', 'createdAt', 'lastUpdated', 'imageId', 'imagePrompt', 'count', 'level', 'relativeLevel',
    'hiddenFromPlayer', 'discoveryDifficulty', 'containerContents', 'containedThingIds',
    'installedModuleIds', 'moduleInstalledOnItemId', 'previouslyHarvestedItems', 'lastHarvested'
]);
const INTRINSIC_TOP_LEVEL = new Set([
    'name', 'description', 'shortDescription', 'thingType', 'rarity', 'itemTypeDetail',
    'slot', 'attributeBonuses', 'unscaledAttributeBonuses', 'causeStatusEffect',
    'causeStatusEffects', 'causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper',
    'techniqueGrants', 'ammoType', 'isVehicle', 'isCraftingStation',
    'isProcessingStation', 'isHarvestable', 'isSalvageable', 'isContainer',
    'requiresCheckToOpen', 'flags'
]);
const INTRINSIC_METADATA = new Set([
    'rarity', 'itemType', 'itemTypeDetail', 'value', 'weight', 'properties', 'slot',
    'attributeBonuses', 'unscaledAttributeBonuses', 'causeStatusEffect', 'causeStatusEffects', 'causeStatusEffectOnTarget',
    'causeStatusEffectOnEquipper', 'itemReuseFamilyName', 'itemReuseFingerprint',
    'itemFamilyId', 'level', 'itemValueAnchor'
]);

function readRecord(value) {
    const data = typeof value?.toJSON === 'function' ? value.toJSON() : value;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Canonical family materialization requires an item record.');
    return clone(data);
}

function resolveFamily({ name, familyId = null, catalogue = ItemCatalogue }) {
    const byId = familyId ? catalogue.getFamilyById(familyId) : null;
    if (familyId && !byId) throw new Error(`thing.metadata.itemFamilyId ${familyId} is missing; restore the saved family before editing this item.`);
    const matches = catalogue.getFamiliesByName(name);
    if (matches.length > 1) throw new Error(`thing.name ${JSON.stringify(name)} matches multiple canonical families; resolve the saved identity before editing.`);
    if (byId && normalized(byId.name) !== normalized(name)) {
        throw new Error(`thing.name ${JSON.stringify(name)} conflicts with itemFamilyId ${familyId}; choose a family with that exact name or author a distinctly named family first.`);
    }
    if (byId && matches[0] && matches[0].id !== byId.id) throw new Error(`thing.name ${JSON.stringify(name)} and itemFamilyId ${familyId} refer to different families.`);
    return byId || matches[0] || null;
}

function resolveRarityKey(rarity) {
    const Thing = require('./Thing.js');
    const key = Thing.normalizeRarityKey(rarity);
    if (!key || Thing.getRarityDefinition(key)) return key;
    const matches = Thing.getAllRarityDefinitions().filter(definition => Thing.normalizeRarityKey(definition.label) === key);
    return matches.length === 1 ? matches[0].key : key;
}

function materialize({ family, rarity, absoluteLevel, instance = {}, scaleBonuses, initializeValueAnchor = true }) {
    if (!family || !Array.isArray(family.variants) || typeof scaleBonuses !== 'function') {
        throw new TypeError('Canonical materialization requires a saved family and native bonus scaler.');
    }
    if (!Number.isInteger(absoluteLevel) || absoluteLevel < 1) throw new Error('thing.level must be a positive absolute integer before canonical materialization.');
    const variant = family.variants.find(entry => entry.rarity === rarity);
    if (!variant) throw new Error(`thing.rarity ${JSON.stringify(rarity)} is missing from family ${JSON.stringify(family.name)}; author the contiguous missing tiers before changing this item.`);
    const source = readRecord(instance);
    let data = clone(source);
    const fields = new ThingFieldRegistry().getFields();
    for (const field of fields) {
        const fieldName = field.fieldName;
        if (INSTANCE_TOP_LEVEL.has(fieldName) || fieldName === 'statusEffects' || fieldName === 'chargePool') continue;
        if (field.storage === 'metadata') {
            data.metadata ||= {};
            delete data.metadata[fieldName];
            const value = variant[fieldName] ?? variant.metadata?.[fieldName];
            if (value !== undefined) data.metadata[fieldName] = clone(value);
        } else if (!['id', 'createdAt', 'lastUpdated'].includes(fieldName)) {
            delete data[fieldName];
            const value = variant[fieldName];
            if (value !== undefined) data[fieldName] = clone(value);
        }
    }
    for (const field of INTRINSIC_TOP_LEVEL) {
        delete data[field];
        if (variant[field] !== undefined) data[field] = clone(variant[field]);
    }
    data.name = family.name;
    data.description = variant.description;
    data.shortDescription = variant.shortDescription ?? null;
    data.thingType = 'item';
    data.rarity = rarity;
    data.itemTypeDetail = variant.type || variant.itemTypeDetail || null;
    data.level = absoluteLevel;
    data.relativeLevel = source.relativeLevel ?? 0;
    data.count = source.count ?? 1;
    const rawBonuses = clone(variant.unscaledAttributeBonuses || variant.attributeBonuses || []);
    data.unscaledAttributeBonuses = rawBonuses;
    data.attributeBonuses = scaleBonuses(rawBonuses, { level: absoluteLevel, rarity });
    data.statusEffects = [...clone(variant.statusEffects || []),
        ...clone((source.statusEffects || []).filter(effect => effect?.duration !== -1))];
    const existingPool = source.chargePool || null;
    const templatePool = variant.chargePool || null;
    if (existingPool && !templatePool) throw new Error('thing.chargePool cannot be removed while current charge exists; keep the item unchanged and resolve its charge state explicitly.');
    if (existingPool && templatePool) {
        if (existingPool.mode !== templatePool.mode || existingPool.unit !== templatePool.unit
            || (existingPool.ammoType || null) !== (templatePool.ammoType || null)) {
            throw new Error('thing.chargePool mode/unit/ammoType changed; resolve the existing charge state explicitly before canonical replacement.');
        }
        if (!Number.isFinite(existingPool.amount) || existingPool.amount > templatePool.capacity) {
            throw new Error('thing.chargePool.amount exceeds the target canonical capacity or is invalid; select a compatible variant or explicitly resolve charge first.');
        }
        data.chargePool = { ...clone(templatePool), amount: existingPool.amount };
    } else if (templatePool) {
        if (data.count !== 1) throw new Error('thing.count must be one when adding a charge pool; prepare one candidate per selected unit before commit.');
        data.chargePool = ItemChargePool.materialize(templatePool);
    } else delete data.chargePool;
    if ((source.containedThingIds?.length || source.containerContents?.length) && variant.isContainer !== true) {
        throw new Error('thing.containerContents cannot be retained by a non-container canonical variant; resolve the contents explicitly before replacement.');
    }
    data.containerContents = clone(source.containerContents || []);
    data.containedThingIds = clone(source.containedThingIds || []);
    data.installedModuleIds = clone(source.installedModuleIds || []);
    data.moduleInstalledOnItemId = source.moduleInstalledOnItemId ?? null;
    data.hiddenFromPlayer = source.hiddenFromPlayer ?? false;
    data.discoveryDifficulty = source.discoveryDifficulty ?? null;
    data.imageId = source.imageId ?? null;
    data.imagePrompt = source.imagePrompt ?? null;
    data.metadata = { ...(source.metadata || {}), ...(data.metadata || {}) };
    for (const field of INTRINSIC_METADATA) delete data.metadata[field];
    Object.assign(data.metadata, {
        itemFamilyId: family.id || null,
        itemReuseFamilyName: family.name,
        rarity, level: absoluteLevel,
        value: variant.value ?? null,
        weight: variant.weight ?? null,
        properties: variant.properties ?? null,
        slot: variant.slot ?? null,
        attributeBonuses: clone(data.attributeBonuses),
        unscaledAttributeBonuses: clone(rawBonuses)
    });
    const anchor = family.valueAnchors?.[rarity] || (initializeValueAnchor
        ? require('./ItemValueService.js').observedAnchor({ level: absoluteLevel, metadata: { value: variant.value } }) : null);
    if (anchor) require('./ItemValueService.js').applyAnchor(data, anchor);
    const slotClearingPatch = Object.fromEntries(fields.filter(field => field.builtIn === false
        && field.clearThingSlotWhenPresent === true
        && ThingFieldRegistry.hasMeaningfulValue(data[field.fieldName]))
        .map(field => [field.fieldName, data[field.fieldName]]));
    if (Object.keys(slotClearingPatch).length) {
        data = new ThingFieldRegistry().applyPatchToData(data, slotClearingPatch,
            { filter: { builtIn: false } }).data;
    }
    return data;
}

function assertCanonicalCandidate({ thing, candidate, catalogue = ItemCatalogue, scaleBonuses }) {
    const before = readRecord(thing);
    const after = readRecord(candidate);
    if (after.thingType !== 'item') {
        if (before.thingType === 'item') throw new Error('thing.thingType cannot change a portable canonical item into scenery through a direct field edit; use the checked alteration workflow.');
        return candidate;
    }
    const familyId = after.metadata?.itemFamilyId || null;
    const family = resolveFamily({ name: after.name, familyId, catalogue });
    const afterDesign = comparableDesign(catalogue.blueprintFrom(after));
    if (!family) {
        if (before.thingType === 'item' && equal(comparableDesign(catalogue.blueprintFrom(before)), afterDesign)) return candidate;
        throw new Error(`thing.name ${JSON.stringify(after.name)} has no canonical family; create or review a distinct family before changing intrinsic item fields.`);
    }
    if (familyId && familyId !== family.id) throw new Error(`thing.metadata.itemFamilyId must be ${family.id} for ${JSON.stringify(after.name)}; do not forge a different family binding.`);
    if (!familyId && before.metadata?.itemFamilyId) {
        throw new Error(`thing.metadata.itemFamilyId is required for canonical item ${JSON.stringify(after.name)}; preserve ${before.metadata.itemFamilyId}.`);
    }
    if (!familyId && !before.metadata?.itemFamilyId) {
        if (equal(comparableDesign(catalogue.blueprintFrom(before)), afterDesign)) return candidate;
        throw new Error(`thing.metadata.itemFamilyId is missing on legacy item ${JSON.stringify(after.name)}; review its canonical family before changing intrinsic fields.`);
    }
    const expectedData = materialize({ family, rarity: after.rarity,
        absoluteLevel: after.level, instance: after, scaleBonuses,
        initializeValueAnchor: after.metadata?.itemValueAnchor !== undefined });
    const expectedAnchor = expectedData.metadata?.itemValueAnchor;
    if (!equal(after.metadata?.itemValueAnchor, expectedAnchor)) {
        throw new Error(`thing.metadata.itemValueAnchor conflicts with canonical family ${family.id} ${after.rarity}; preserve its original observed price and level.`);
    }
    const expected = require('./Thing.js').fromJSON(expectedData, { register: false });
    if (!equal(afterDesign, comparableDesign(catalogue.blueprintFrom(expected)))) {
        throw new Error(`thing.canonicalBase for ${JSON.stringify(after.name)} differs from family ${family.id} at ${after.rarity} level ${after.level}; use its exact canonical variant or author a distinct new family name before applying permanent changes.`);
    }
    return candidate;
}

function prepareCanonicalUpdate({ thing, candidate, catalogue = ItemCatalogue, scaleBonuses }) {
    const before = readRecord(thing);
    const after = readRecord(candidate);
    const familyId = before.metadata?.itemFamilyId;
    const sameRarity = before.rarity === after.rarity
        || (familyId && resolveRarityKey(before.rarity) === after.rarity);
    if (before.thingType !== 'item' || after.thingType !== 'item'
        || (sameRarity && before.level === after.level)) return candidate;
    if (!familyId || familyId !== after.metadata?.itemFamilyId) {
        throw new Error('thing.metadata.itemFamilyId must retain the original canonical family before changing rarity or level; review legacy items first.');
    }
    const family = resolveFamily({ name: after.name, familyId, catalogue });
    const freelyChanging = new Set([...INSTANCE_TOP_LEVEL, 'rarity', 'chargePool', 'statusEffects', 'metadata']);
    const beforeComparable = comparableDesign(before);
    const afterComparable = comparableDesign(after);
    const otherChanged = Object.keys({ ...before, ...after }).find(field =>
        !freelyChanging.has(field) && !equal(beforeComparable[field], afterComparable[field]));
    if (otherChanged) {
        throw new Error(`thing.${otherChanged} changes beyond rarity/level; author a distinct canonical family name before applying this permanent change.`);
    }
    const metadataFields = new Set(['rarity', 'level', 'attributeBonuses', 'unscaledAttributeBonuses', 'value', 'itemValueAnchor']);
    const beforeMetadata = comparableDesign(before.metadata);
    const afterMetadata = comparableDesign(after.metadata);
    const changedMetadata = Object.keys({ ...beforeMetadata, ...afterMetadata }).find(field =>
        !metadataFields.has(field) && !equal(beforeMetadata[field], afterMetadata[field]));
    if (changedMetadata) {
        throw new Error(`thing.metadata.${changedMetadata} changes beyond rarity/level; author a distinct canonical family name or make a separate instance-state edit.`);
    }
    if (!equal((before.statusEffects || []).filter(effect => effect?.duration === -1),
        (after.statusEffects || []).filter(effect => effect?.duration === -1))) {
        throw new Error('thing.statusEffects contains a permanent change beyond rarity/level; author a distinct canonical family name.');
    }
    const data = materialize({ family, rarity: after.rarity,
        absoluteLevel: after.level, instance: after, scaleBonuses });
    return require('./Thing.js').fromJSON(data, { register: false });
}

function prepareDirectUpdate({ thing, candidate, catalogue = ItemCatalogue, scaleBonuses, value }) {
    const before = readRecord(thing);
    const after = readRecord(candidate);
    const familyId = before.metadata?.itemFamilyId;
    const unchangedFamily = () => ({
        before, candidate: prepareCanonicalUpdate({ thing, candidate, catalogue, scaleBonuses })
    });
    if (before.thingType !== 'item' || after.thingType !== 'item' || !familyId) return unchangedFamily();
    if (after.metadata?.itemFamilyId !== familyId) {
        throw new Error(`thing.metadata.itemFamilyId must remain ${familyId}; preserve the existing canonical family binding.`);
    }
    if (after.name !== before.name) {
        throw new Error('thing.name must retain the canonical family name; author a distinct family to rename the item.');
    }
    if (!equal(before.metadata?.itemValueAnchor, after.metadata?.itemValueAnchor)) {
        throw new Error('thing.metadata.itemValueAnchor is derived from the canonical price; edit thing.metadata.value to change the price.');
    }

    const Thing = require('./Thing.js');
    const family = resolveFamily({ name: after.name, familyId, catalogue });
    const rarity = resolveRarityKey(after.rarity);
    const savedVariant = family.variants.find(entry => entry.rarity === rarity);
    if (!savedVariant) {
        throw new Error(`thing.rarity ${JSON.stringify(after.rarity)} has no saved tier in family ${familyId}; select an existing tier (${family.rarities.join(', ')}).`);
    }
    if (after.rarity !== rarity) {
        after.rarity = rarity;
        if (resolveRarityKey(after.metadata?.rarity) === rarity) after.metadata.rarity = rarity;
        candidate = Thing.fromJSON(after, { register: false });
    }
    const beforeDesign = catalogue.blueprintFrom(before);
    const afterDesign = catalogue.blueprintFrom(after);
    const beforeComparable = comparableDesign(beforeDesign);
    const afterComparable = comparableDesign(afterDesign);
    // A changed level can reprice an anchored item. Only a submitted price can
    // replace that anchor.
    const observedPrice = raw => ItemCatalogue.isUnsetOptionalMetadataValue(raw) ? null
        : ItemValueService.observedAnchor({ level: 1, metadata: { value: raw } })?.basePrice;
    const originalValue = before.metadata?.value;
    const valueChanged = value !== undefined && !equal(value, originalValue)
        && (observedPrice(value) === undefined || observedPrice(value) !== observedPrice(originalValue));
    const instanceFields = new Set([...INSTANCE_TOP_LEVEL, 'thingType', 'name', 'rarity', 'value']);
    const changed = Object.keys({ ...beforeComparable, ...afterComparable }).filter(field =>
        !instanceFields.has(field) && !equal(beforeComparable[field], afterComparable[field]));
    const changedFlags = new Set([...(before.flags || []), ...(after.flags || [])].filter(flag =>
        (before.flags || []).includes(flag) !== (after.flags || []).includes(flag)));
    if (!changed.length && !changedFlags.size && !valueChanged) return unchangedFamily();
    if (after.count !== 1 || !catalogue.hasSoleLiveFamilyMember(thing)) {
        if (resolveRarityKey(before.rarity) !== rarity || before.level !== after.level) {
            // Retain the field-specific diagnostic for existing mixed edits.
            unchangedFamily();
        }
        const path = changed[0] || (changedFlags.size ? 'flags' : 'metadata.value');
        throw new Error(`thing.${path} differs from its canonicalBase; keep the existing design or author a distinct family before applying permanent changes to a family with multiple item units.`);
    }

    const variant = clone(savedVariant);
    for (const field of changed) {
        if (field === 'attributeBonuses' || field === 'unscaledAttributeBonuses') continue;
        const key = field === 'itemTypeDetail' ? 'type' : field;
        if (afterDesign[field] === undefined) delete variant[key];
        else variant[key] = clone(afterDesign[field]);
        if (variant.metadata) delete variant.metadata[field];
        if (field === 'itemTypeDetail') delete variant.itemTypeDetail;
    }
    if (changed.includes('causeStatusEffects')) {
        delete variant.causeStatusEffect;
        if (variant.metadata) {
            for (const field of ['causeStatusEffect', 'causeStatusEffects',
                'causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper']) delete variant.metadata[field];
        }
    }
    if (changed.includes('chargePool') && variant.chargePool) {
        // Validate the starting charge required by future copies independently
        // of the existing item's current charge.
        ItemChargePool.materialize(variant.chargePool);
    }
    if (changedFlags.size) {
        const flags = new Set([...(variant.flags || []), ...(variant.metadata?.flags || [])]);
        for (const flag of changedFlags) {
            if (after.flags?.includes(flag)) flags.add(flag);
            else flags.delete(flag);
        }
        variant.flags = [...flags];
        if (variant.metadata) delete variant.metadata.flags;
    }
    const scaledChanged = changed.includes('attributeBonuses');
    const rawChanged = changed.includes('unscaledAttributeBonuses');
    const tier = { level: after.level, rarity: after.rarity };
    if (scaledChanged || rawChanged) {
        const scaled = afterDesign.attributeBonuses || [];
        let raw = afterDesign.unscaledAttributeBonuses || [];
        if (scaledChanged && !rawChanged && !equal(scaleBonuses(raw, tier), scaled)) {
            const maximum = Thing.getMaxAttributeBonus(tier.rarity, tier.level);
            if (Number.isFinite(maximum) && maximum !== 0) {
                // Use the midpoint of the native rounding interval for each
                // requested whole-number scaled bonus.
                raw = scaled.map(({ attribute, bonus }) => ({
                    attribute, bonus: bonus === 0 ? 0 : (bonus - Math.sign(bonus) / 2) * 4 / maximum
                }));
            }
        }
        if (scaledChanged && !equal(scaleBonuses(raw, tier), scaled)) {
            throw new Error('thing.attributeBonuses cannot be represented by the supplied unscaled bonuses at this rarity and level; use matching finite bonuses.');
        }
        variant.attributeBonuses = clone(raw);
        variant.unscaledAttributeBonuses = clone(raw);
    }
    let valueAnchor;
    if (valueChanged) {
        valueAnchor = ItemValueService.observedAnchor({ level: after.level, metadata: { value } });
        if (!valueAnchor && !ItemCatalogue.isUnsetOptionalMetadataValue(value)) {
            throw new Error('thing.metadata.value must be a finite nonnegative price or null to clear it.');
        }
        variant.value = valueAnchor?.basePrice ?? null;
    }
    const revised = { ...family, variants: family.variants.map(entry => entry === savedVariant ? variant : entry) };
    if (valueChanged) {
        revised.valueAnchors = { ...(family.valueAnchors || {}) };
        if (valueAnchor) revised.valueAnchors[after.rarity] = valueAnchor;
        else delete revised.valueAnchors[after.rarity];
    }
    catalogue.validateFamilyData(revised);
    const instance = clone(after);
    // A saved tier can omit its false flags; do not inherit the old tier's
    // metadata mirrors when materializing the revised tier.
    for (const field of [...Thing.booleanFlagKeys, 'flags',
        'causeStatusEffect', 'causeStatusEffects']) delete instance.metadata[field];
    for (const { fieldName, storage } of new ThingFieldRegistry().getFields({}, { resolveDynamicText: false })) {
        if (storage === 'metadata') delete instance.metadata[fieldName];
    }
    const data = materialize({ family: revised, rarity: after.rarity, absoluteLevel: after.level,
        instance, scaleBonuses });
    for (const field of Thing.booleanFlagKeys) {
        if (data[field] === undefined && variant.metadata?.[field] !== undefined) data[field] = variant.metadata[field];
    }
    if (data.flags === undefined && variant.metadata?.flags !== undefined) data.flags = clone(variant.metadata.flags);
    const edited = Thing.fromJSON(data, { register: false });
    const editedDesign = catalogue.blueprintFrom(edited);
    // Reuse the current instance's effect IDs whenever the canonical mechanics
    // are identical. Family templates deliberately omit live bindings.
    if (after.causeStatusEffects?.length && equal(editedDesign.causeStatusEffects, afterDesign.causeStatusEffects)) {
        edited.setCauseStatusEffects({ legacy: after.causeStatusEffects });
    }
    if (after.statusEffects?.length && equal(editedDesign.statusEffects, afterDesign.statusEffects)) {
        edited.setStatusEffects(after.statusEffects);
    }
    const editedComparable = comparableDesign(editedDesign);
    for (const field of changed) {
        if (field === 'attributeBonuses' || field === 'unscaledAttributeBonuses') continue;
        if (!equal(editedComparable[field], afterComparable[field])) {
            throw new Error(`thing.${field} cannot be materialized on the selected tier; reconcile the conflicting item fields before saving.`);
        }
    }
    const editedFlags = edited.toJSON().flags || [];
    for (const flag of changedFlags) {
        if (editedFlags.includes(flag) !== Boolean(after.flags?.includes(flag))) {
            throw new Error(`thing.flags cannot preserve ${JSON.stringify(flag)} on the selected tier; reconcile its boolean fields before saving.`);
        }
    }
    edited.metadata = { ...edited.metadata,
        itemReuseFingerprint: createHash('sha256').update(JSON.stringify(editedDesign)).digest('hex') };
    return { before, candidate: edited, familyEdit: {
        expectedFingerprint: catalogue.familyFingerprint(family), variant, valueAnchor
    } };
}

function commitDirectUpdate({ thing, prepared, thingMutationService, operation = 'update',
    scaleBonuses, afterCommit, catalogue = ItemCatalogue }) {
    const { before, candidate, familyEdit } = prepared;
    thingMutationService.validateCandidate(candidate, { operation, existingThing: thing });
    if (!familyEdit) {
        assertCanonicalCandidate({ thing, candidate, catalogue, scaleBonuses });
        return thingMutationService.commitUpdate(thing, prepared, { operation });
    }
    // Native replacement can retain a new archived definition. A rollback
    // after replacement must undo that record as well as the live family edit.
    const catalogueBefore = catalogue.captureTransactionalState();
    const edit = catalogue.commitSingletonVariantEdit(thing, familyEdit);
    const snapshot = value => {
        const data = readRecord(value);
        delete data.lastUpdated;
        return data;
    };
    let committed;
    try {
        assertCanonicalCandidate({ thing, candidate, catalogue, scaleBonuses });
        committed = thingMutationService.commitUpdate(thing, prepared, { operation });
        afterCommit?.(committed);
        return committed;
    } catch (error) {
        const live = snapshot(thing);
        if (!committed && error.committedOperationId && thingMutationService.hasPendingUpdate(thing, prepared)) throw error;
        try {
            if (!committed && equal(live, snapshot(before))) {
                catalogue.rollbackFamilyCommit([edit.family], [edit.before]);
            } else {
                try {
                    thing.replaceStateFrom(require('./Thing.js').fromJSON(before, { register: false }),
                        { preserveCreatedAt: true, restoreLastUpdated: true });
                } finally {
                    catalogue.restoreTransactionalState(catalogueBefore);
                }
            }
        } catch (cause) {
            throw new AggregateError([error, cause], 'Thing edit failed and rollback was incomplete.', { cause: error });
        }
        throw error;
    }
}

function prepareSceneryConversion({ candidate, catalogue = ItemCatalogue, scaleBonuses }) {
    const Thing = require('./Thing.js');
    const source = readRecord(candidate);
    const suppliedRarity = source.rarity || source.metadata?.rarity;
    const rarity = suppliedRarity == null || !String(suppliedRarity).trim()
        ? Thing.getDefaultRarityKey()
        : Thing.getRarityDefinition(suppliedRarity)?.key;
    if (!rarity) {
        throw new Error(`thing.rarity ${JSON.stringify(suppliedRarity)} is unknown; select a configured rarity before converting this scenery.`);
    }
    const absoluteLevel = source.level;
    const family = resolveFamily({ name: source.name, familyId: source.metadata?.itemFamilyId, catalogue });
    const rawBonuses = source.metadata?.unscaledAttributeBonuses || source.unscaledAttributeBonuses || [];
    if (!equal(scaleBonuses(rawBonuses, { level: absoluteLevel, rarity }), source.attributeBonuses || [])) {
        throw new Error('thing.attributeBonuses cannot be preserved from its saved unscaled bonuses; resolve the bonus template before converting this scenery.');
    }
    const variant = {
        ...catalogue.blueprintFrom(source, { normalizeGroupedNumbers: false }),
        name: source.name, itemOrScenery: 'item', rarity, type: source.itemTypeDetail,
        attributeBonuses: rawBonuses, unscaledAttributeBonuses: rawBonuses
    };
    if (source.flags) variant.flags = source.flags;
    for (const field of ['thingType', 'itemTypeDetail', 'level', 'relativeLevel']) delete variant[field];
    const proposal = {
        name: source.name, minimumRarity: rarity, maximumRarity: rarity,
        rarities: [rarity], variants: [variant],
        ...(source.imageId ? { imageByRarity: { [rarity]: source.imageId } } : {})
    };
    const anchor = require('./ItemValueService.js').observedAnchor(source);
    if (anchor) proposal.valueAnchors = { [rarity]: anchor };
    catalogue.validateFamilyData(proposal, { requireId: false });
    const fromFamily = from => Thing.fromJSON(materialize({
        family: from, rarity, absoluteLevel, instance: source, scaleBonuses
    }), { register: false });
    const edited = fromFamily(proposal);
    if (!family) return { candidate: edited, proposal };
    if (!family.rarities.includes(rarity)) {
        throw new Error(`thing.rarity ${JSON.stringify(rarity)} is missing from family ${JSON.stringify(family.name)}; choose an existing tier or a distinct name for this conversion.`);
    }
    const existing = fromFamily(family);
    const observed = comparableDesign(catalogue.blueprintFrom(edited));
    const expected = comparableDesign(catalogue.blueprintFrom(existing));
    const differingField = Object.keys({ ...observed, ...expected }).find(field => !equal(observed[field], expected[field]));
    if (differingField || !equal((edited.toJSON().flags || []).sort(), (existing.toJSON().flags || []).sort())) {
        throw new Error(`thing.${differingField || 'flags'} conflicts with canonical family ${JSON.stringify(family.name)} at ${rarity}; choose a distinct name to preserve this scenery's design when converting it.`);
    }
    return { candidate: existing, proposal: null };
}

module.exports = {
    resolveFamily, materialize, assertCanonicalCandidate, prepareCanonicalUpdate,
    prepareDirectUpdate, commitDirectUpdate, prepareSceneryConversion
};
