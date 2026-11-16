'use strict';

const ItemCatalogue = require('./ItemCatalogue.js');
const ItemChargePool = require('./ItemChargePool.js');
const ThingFieldRegistry = require('./ThingFieldRegistry.js');

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const normalized = value => String(value || '').trim().normalize('NFC').toLowerCase();
const ordered = value => Array.isArray(value) ? value.map(ordered)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
const equal = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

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
    'attributeBonuses', 'unscaledAttributeBonuses', 'causeStatusEffectOnTarget',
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
    if (!family) {
        if (before.thingType === 'item' && equal(catalogue.blueprintFrom(before), catalogue.blueprintFrom(after))) return candidate;
        throw new Error(`thing.name ${JSON.stringify(after.name)} has no canonical family; create or review a distinct family before changing intrinsic item fields.`);
    }
    if (familyId && familyId !== family.id) throw new Error(`thing.metadata.itemFamilyId must be ${family.id} for ${JSON.stringify(after.name)}; do not forge a different family binding.`);
    if (!familyId && before.metadata?.itemFamilyId) {
        throw new Error(`thing.metadata.itemFamilyId is required for canonical item ${JSON.stringify(after.name)}; preserve ${before.metadata.itemFamilyId}.`);
    }
    if (!familyId && !before.metadata?.itemFamilyId) {
        if (equal(catalogue.blueprintFrom(before), catalogue.blueprintFrom(after))) return candidate;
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
    if (!equal(catalogue.blueprintFrom(after), catalogue.blueprintFrom(expected))) {
        throw new Error(`thing.canonicalBase for ${JSON.stringify(after.name)} differs from family ${family.id} at ${after.rarity} level ${after.level}; use its exact canonical variant or author a distinct new family name before applying permanent changes.`);
    }
    return candidate;
}

function prepareCanonicalUpdate({ thing, candidate, catalogue = ItemCatalogue, scaleBonuses }) {
    const before = readRecord(thing);
    const after = readRecord(candidate);
    if (before.thingType !== 'item' || after.thingType !== 'item'
        || (before.rarity === after.rarity && before.level === after.level)) return candidate;
    const familyId = before.metadata?.itemFamilyId;
    if (!familyId || familyId !== after.metadata?.itemFamilyId) {
        throw new Error('thing.metadata.itemFamilyId must retain the original canonical family before changing rarity or level; review legacy items first.');
    }
    const family = resolveFamily({ name: after.name, familyId, catalogue });
    const freelyChanging = new Set([...INSTANCE_TOP_LEVEL, 'rarity', 'chargePool', 'statusEffects', 'metadata']);
    const otherChanged = Object.keys({ ...before, ...after }).find(field =>
        !freelyChanging.has(field) && !equal(before[field], after[field]));
    if (otherChanged) {
        throw new Error(`thing.${otherChanged} changes beyond rarity/level; author a distinct canonical family name before applying this permanent change.`);
    }
    const metadataFields = new Set(['rarity', 'level', 'attributeBonuses', 'unscaledAttributeBonuses', 'value', 'itemValueAnchor']);
    const beforeMetadata = before.metadata || {};
    const afterMetadata = after.metadata || {};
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

module.exports = { resolveFamily, materialize, assertCanonicalCandidate, prepareCanonicalUpdate };
