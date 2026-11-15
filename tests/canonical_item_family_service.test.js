'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const { materialize, assertCanonicalCandidate } = require('../CanonicalItemFamilyService.js');
const tier = Thing.getAllRarityDefinitions().map(entry => entry.key).slice(0, 2);
const scaler = (bonuses, { level }) => bonuses.map(bonus => ({ ...bonus, bonus: bonus.bonus * level }));
const variant = (rarity, bonus, extra = {}) => ({ name: 'Canonical Lantern', rarity, itemOrScenery: 'item', description: `${rarity} lantern`, unscaledAttributeBonuses: [{ attribute: 'strength', bonus }], ...extra });
const family = () => ({ name: 'Canonical Lantern', minimumRarity: tier[0], maximumRarity: tier[1], rarities: tier,
    variants: [variant(tier[0], 1), variant(tier[1], 3)] });
test.beforeEach(() => { Thing.clear(); ItemCatalogue.clear(); });
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

test('level and rarity rematerialize exact canonical bonuses while retaining holder and instance state', () => {
    const [saved] = ItemCatalogue.commitFamilies([family()]);
    const instance = { id: 'item_a', name: saved.name, thingType: 'item', count: 2, level: 2, rarity: tier[0],
        metadata: { ownerId: 'player_1' }, statusEffects: [{ name: 'Temporary', duration: 2 }], imageId: 'old-art' };
    const before = structuredClone(instance);
    const candidate = materialize({ family: saved, rarity: tier[1], absoluteLevel: 4, instance, scaleBonuses: scaler });
    assert.deepEqual(instance, before);
    assert.equal(candidate.id, 'item_a'); assert.equal(candidate.count, 2);
    assert.equal(candidate.metadata.ownerId, 'player_1'); assert.equal(candidate.metadata.itemFamilyId, saved.id);
    assert.equal(candidate.description, `${tier[1]} lantern`);
    assert.deepEqual(candidate.attributeBonuses, [{ attribute: 'strength', bonus: 12 }]);
    assert.deepEqual(candidate.statusEffects, [{ name: 'Temporary', duration: 2 }]);
    assert.equal(candidate.imageId, 'old-art');
});

test('existing charge retains its absolute amount, rejects incompatible capacities or removal, and fresh pools require count one', () => {
    const pool = { mode: 'continuous', capacity: 10, unit: 'energy', initialAmount: 3 };
    const charged = { ...family(), variants: [variant(tier[0], 1, { chargePool: pool }), variant(tier[1], 3, { chargePool: { ...pool, capacity: 20 } })] };
    const instance = { id: 'charged', thingType: 'item', count: 1, chargePool: { ...pool, amount: 7 }, metadata: {} };
    const result = materialize({ family: charged, rarity: tier[1], absoluteLevel: 3, instance, scaleBonuses: scaler });
    assert.equal(result.chargePool.amount, 7); assert.equal(result.chargePool.capacity, 20);
    assert.throws(() => materialize({ family: charged, rarity: tier[0], absoluteLevel: 3, instance: { ...instance, chargePool: { ...pool, amount: 11 } }, scaleBonuses: scaler }), /chargePool\.amount.*capacity/i);
    assert.throws(() => materialize({ family: family(), rarity: tier[0], absoluteLevel: 3, instance, scaleBonuses: scaler }), /chargePool.*removed/i);
    assert.throws(() => materialize({ family: charged, rarity: tier[0], absoluteLevel: 3, instance: { ...instance, chargePool: { ...pool, mode: 'discrete', amount: 2 } }, scaleBonuses: scaler }), /mode\/unit/i);
    assert.throws(() => materialize({ family: charged, rarity: tier[0], absoluteLevel: 3, instance: { id: 'bulk', count: 2, metadata: {} }, scaleBonuses: scaler }), /count must be one/i);
    const fresh = materialize({ family: charged, rarity: tier[0], absoluteLevel: 3, instance: { id: 'fresh', count: 1, metadata: {} }, scaleBonuses: scaler });
    assert.equal(fresh.chargePool.amount, 3);
});

test('direct candidate gate rejects changed intrinsic base and forged family IDs while legacy instance changes stay allowed', () => {
    const [saved] = ItemCatalogue.commitFamilies([family()]);
    const data = materialize({ family: saved, rarity: tier[0], absoluteLevel: 2, instance: { id: 'bound', count: 1, metadata: { ownerId: 'player_1' } }, scaleBonuses: scaler });
    const thing = Thing.fromJSON(data, { register: false });
    assert.doesNotThrow(() => assertCanonicalCandidate({ thing, candidate: thing, scaleBonuses: scaler }));
    const altered = Thing.fromJSON({ ...thing.toJSON(), description: 'Changed mechanics' }, { register: false });
    assert.throws(() => assertCanonicalCandidate({ thing, candidate: altered, scaleBonuses: scaler }), /canonicalBase/i);
    const forged = Thing.fromJSON({ ...thing.toJSON(), metadata: { ...thing.metadata, itemFamilyId: 'itemfamily_missing' } }, { register: false });
    assert.throws(() => assertCanonicalCandidate({ thing, candidate: forged, scaleBonuses: scaler }), /itemFamilyId.*missing/i);
    const legacy = Thing.fromJSON({ id: 'old', name: 'Legacy Lantern', description: 'Old design', thingType: 'item', rarity: tier[0], level: 1, count: 1, metadata: {} }, { register: false });
    const instance = Thing.fromJSON({ ...legacy.toJSON(), imageId: 'image_changed', hiddenFromPlayer: true, discoveryDifficulty: 'Medium' }, { register: false });
    assert.doesNotThrow(() => assertCanonicalCandidate({ thing: legacy, candidate: instance, scaleBonuses: scaler }));
    const edit = Thing.fromJSON({ ...legacy.toJSON(), description: 'Altered design' }, { register: false });
    assert.throws(() => assertCanonicalCandidate({ thing: legacy, candidate: edit, scaleBonuses: scaler }), /no canonical family/i);
});

test('ordinary canonical materialization still rejects discarding container state', () => {
    const instance = { id: 'container_item', count: 1, level: 2, rarity: tier[0], metadata: {}, isContainer: true,
        containedThingIds: ['child_1'], containerContents: [{ name: 'Pending child', count: 1 }] };
    const before = structuredClone(instance);
    assert.throws(() => materialize({ family: family(), rarity: tier[0], absoluteLevel: 2, instance, scaleBonuses: scaler }), /containerContents.*non-container/i);
    assert.deepEqual(instance, before);
});
