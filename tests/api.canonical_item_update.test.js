'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const Globals = require('../Globals.js');
const oldConfig = Globals.config;
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const CanonicalItemFamilyService = require('../CanonicalItemFamilyService.js');
const rarity = Thing.getAllRarityDefinitions()[0].key;

const { routeFor } = require('./helpers/canonicalThingEditFixture.js');

test.beforeEach(() => { Thing.clear(); ItemCatalogue.clear(); Globals.config = { formulas: { items: { value: 'base_price * (5 + level) / (5 + base_level)' } } }; });
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); Globals.config = oldConfig; });

test('native PUT rejects late invalid edits and intrinsic legacy mutations before changing live item or catalogue', async () => {
    const thing = new Thing({ id: 'put_item', name: 'Old Lantern', description: 'An old lantern.', thingType: 'item', rarity, level: 1, count: 2, metadata: { ownerId: 'player' } });
    const items = new Map([[thing.id, thing]]), call = routeFor(items);
    const before = thing.toJSON(), catalogue = ItemCatalogue.toJSON();
    for (const patch of [
        { name: 'Changed', shortDescription: 42 },
        { name: 'Changed', metadata: 'invalid' },
        { name: 'Changed', statusEffects: 'invalid' },
        { name: 'Changed', hiddenFromPlayer: true, discoveryDifficulty: 'invalid' },
        { description: 'A different design.' }
    ]) {
        const response = await call(thing.id, patch);
        assert.equal(response.status, 400, JSON.stringify(patch));
        assert.deepEqual(thing.toJSON(), before);
        assert.equal(items.get(thing.id), thing);
        assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
    }
    const result = await call(thing.id, { imageId: 'manual-image' });
    assert.equal(result.status, 200, result.body.error);
    assert.equal(thing.imageId, 'manual-image');
    assert.equal(thing.count, 2);
});

test('native PUT rematerializes rarity and level and rejects same-name intrinsic edits without changing the object', async () => {
    const tiers = Thing.getAllRarityDefinitions().slice(0, 2).map(entry => entry.key);
    const variants = tiers.map((rarityKey, index) => ({ name: 'Test Device', rarity: rarityKey, itemOrScenery: 'item', description: `Design ${index}`, unscaledAttributeBonuses: [{ attribute: 'strength', bonus: index + 1 }] }));
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Test Device', minimumRarity: tiers[0], maximumRarity: tiers[1], rarities: tiers, variants }]);
    const data = CanonicalItemFamilyService.materialize({ family, rarity: tiers[0], absoluteLevel: 1, instance: { id: 'bound_put', count: 2, metadata: { ownerId: 'player' } }, scaleBonuses: bonuses => bonuses });
    const thing = Thing.fromJSON(data); const items = new Map([[thing.id, thing]]), call = routeFor(items);
    const before = thing.toJSON(), catalogue = ItemCatalogue.toJSON();
    const bad = await call(thing.id, { description: 'Forged new mechanics' });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /canonicalBase/i);
    assert.deepEqual(thing.toJSON(), before); assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
    const good = await call(thing.id, { rarity: tiers[1], level: 3 });
    assert.equal(good.status, 200, good.body.error);
    assert.equal(thing.rarity, tiers[1]); assert.equal(thing.level, 3);
    assert.equal(thing.description, 'Design 1'); assert.equal(thing.metadata.itemFamilyId, family.id);
    assert.deepEqual(thing.attributeBonuses, [{ attribute: 'strength', bonus: 2 }]);
    assert.equal(thing.metadata.ownerId, 'player');
    const quantityEdit = await call(thing.id, { count: 0 });
    assert.equal(quantityEdit.status, 200, quantityEdit.body.error);
    assert.equal(quantityEdit.body.thing.count, 0);
    assert.equal(thing.count, 0);
    assert.equal(thing.metadata.count, 0);
    assert.equal(thing.metadata.itemFamilyId, family.id);
});

function observedScenery(overrides = {}) {
    return new Thing({
        id: 'scenery_lamp', name: 'Observed Lamp', description: 'A brass lamp.',
        thingType: 'scenery', rarity: 'Rare', level: 11, count: 9,
        imageId: 'lamp-image', metadata: { locationId: 'room_1', value: 125 },
        attributeBonuses: [{ attribute: 'strength', bonus: 2 }],
        unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }],
        ...overrides
    });
}

test('PUT converts observed scenery into a canonical item family without losing its instance state', async () => {
    const thing = observedScenery();
    const before = thing.toJSON();
    const response = await routeFor(new Map([[thing.id, thing]]))(thing.id, { thingType: 'item' });
    assert.equal(response.status, 200, response.body.error);
    assert.equal(thing.thingType, 'item');
    assert.equal(thing.name, before.name);
    assert.equal(thing.rarity, 'rare');
    assert.equal(thing.level, 11);
    assert.equal(thing.count, 9);
    assert.equal(thing.imageId, 'lamp-image');
    assert.equal(thing.metadata.locationId, 'room_1');
    assert.equal(thing.metadata.value, 125);
    assert.deepEqual(thing.attributeBonuses, before.attributeBonuses);
    const family = ItemCatalogue.getFamilyById(thing.metadata.itemFamilyId);
    assert.ok(family);
    assert.equal(family.name, thing.name);
    assert.deepEqual(family.rarities, ['rare']);
    assert.deepEqual(family.valueAnchors.rare, { basePrice: 125, baseLevel: 11 });
});

test('PUT binds compatible scenery to an existing family and rejects an incompatible name collision atomically', async () => {
    const thing = observedScenery();
    const [family] = ItemCatalogue.commitFamilies([{ name: thing.name, minimumRarity: 'rare', maximumRarity: 'rare', rarities: ['rare'], valueAnchors: { rare: { basePrice: 125, baseLevel: 11 } }, imageByRarity: { rare: 'lamp-image' }, variants: [{ name: thing.name, description: thing.description, value: 125, rarity: 'rare', itemOrScenery: 'item', unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }] }] }]);
    const call = routeFor(new Map([[thing.id, thing]]));
    const response = await call(thing.id, { thingType: 'item' });
    assert.equal(response.status, 200, response.body.error);
    assert.equal(thing.metadata.itemFamilyId, family.id);
    assert.equal(ItemCatalogue.getFamilies().length, 1);

    const conflict = observedScenery({ id: 'other_lamp', description: 'A different design.' });
    const conflictBefore = conflict.toJSON(), catalogueBefore = ItemCatalogue.toJSON();
    const rejected = await routeFor(new Map([[conflict.id, conflict]]))(conflict.id, { thingType: 'item' });
    assert.equal(rejected.status, 400);
    assert.deepEqual(conflict.toJSON(), conflictBefore);
    assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
});

test('PUT rolls back a proposed family when the item commit fails', async () => {
    const thing = observedScenery();
    const before = thing.toJSON(), catalogueBefore = ItemCatalogue.toJSON();
    const mutationService = new ThingMutationService();
    mutationService.commitUpdate = () => { throw new Error('injected commit rejection'); };
    const result = await routeFor(new Map([[thing.id, thing]]), mutationService)(thing.id, { thingType: 'item' });
    assert.equal(result.status, 400);
    assert.match(result.body.error, /injected commit rejection/);
    assert.deepEqual(thing.toJSON(), before);
    assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
});


test('PUT converts scenery with the observed API metadata and string price', async () => {
    const thing = observedScenery({ id: 'observed_shape', itemTypeDetail: null,
        metadata: { locationId: 'room_1', itemType: 'scenery', value: '250' }, isSalvageable: true,
        attributeBonuses: [], unscaledAttributeBonuses: [] });
    const response = await routeFor(new Map([[thing.id, thing]]))(thing.id, { thingType: 'item' });
    assert.equal(response.status, 200, response.body.error);
    assert.equal(thing.thingType, 'item');
    assert.equal(thing.metadata.locationId, 'room_1');
    assert.equal(Number(thing.metadata.value), 250);
    assert.equal(thing.isSalvageable, true);
    assert.ok(ItemCatalogue.getFamilyById(thing.metadata.itemFamilyId));
});


test('PUT edits a singleton canonical tier in place with combined rarity, level and harvestability', async () => {
    const tiers = Thing.getAllRarityDefinitions().slice(0, 2).map(entry => entry.key);
    const variants = tiers.map((rarityKey, index) => ({ name: 'Singleton Device', rarity: rarityKey, itemOrScenery: 'item', description: `Design ${index}`, value: 20 + index, unscaledAttributeBonuses: [] }));
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Singleton Device', minimumRarity: tiers[0], maximumRarity: tiers[1], rarities: tiers, variants,
        imageByRarity: { [tiers[0]]: 'art-a', [tiers[1]]: 'art-b' }, valueAnchors: { [tiers[0]]: { basePrice: 20, baseLevel: 1 }, [tiers[1]]: { basePrice: 21, baseLevel: 1 } } }]);
    const beforeFamily = structuredClone(family);
    const data = CanonicalItemFamilyService.materialize({ family, rarity: tiers[0], absoluteLevel: 1,
        instance: { id: 'singleton_put', count: 1, metadata: { ownerId: 'player' } }, scaleBonuses: bonuses => bonuses });
    const thing = Thing.fromJSON(data), call = routeFor(new Map([[thing.id, thing]]));
    const beforeThing = thing.toJSON(), beforeCatalogue = ItemCatalogue.toJSON();
    const invalid = await call(thing.id, { rarity: tiers[1], level: 3, isHarvestable: true, shortDescription: 42 });
    assert.equal(invalid.status, 400);
    assert.deepEqual(thing.toJSON(), beforeThing); assert.deepEqual(ItemCatalogue.toJSON(), beforeCatalogue);
    const result = await call(thing.id, { rarity: tiers[1], level: 3, isHarvestable: true });
    assert.equal(result.status, 200, result.body.error);
    assert.equal(thing.id, 'singleton_put'); assert.equal(thing.metadata.itemFamilyId, family.id);
    assert.equal(thing.rarity, tiers[1]); assert.equal(thing.level, 3); assert.equal(thing.isHarvestable, true);
    assert.equal(thing.description, 'Design 1'); assert.equal(thing.metadata.value, 28);
    const updated = ItemCatalogue.getFamilyById(family.id);
    assert.deepEqual(updated.imageByRarity, beforeFamily.imageByRarity);
    assert.deepEqual(updated.valueAnchors, beforeFamily.valueAnchors);
    assert.deepEqual(updated.variants.find(variant => variant.rarity === tiers[0]), beforeFamily.variants.find(variant => variant.rarity === tiers[0]));
    const future = CanonicalItemFamilyService.materialize({ family: updated, rarity: tiers[1], absoluteLevel: 3,
        instance: { id: 'future', count: 1, metadata: {} }, scaleBonuses: bonuses => bonuses });
    assert.equal(future.isHarvestable, true); assert.equal(future.metadata.itemFamilyId, family.id);
});

test('PUT accepts a saved rarity with display casing and still rejects an absent tier atomically', async () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Cased Lantern', minimumRarity: 'uncommon', maximumRarity: 'uncommon', rarities: ['uncommon'],
        variants: [{ name: 'Cased Lantern', rarity: 'uncommon', itemOrScenery: 'item', description: 'A lamp.', unscaledAttributeBonuses: [] }] }]);
    const data = CanonicalItemFamilyService.materialize({ family, rarity: 'uncommon', absoluteLevel: 1,
        instance: { id: 'cased_lantern', count: 1, metadata: { ownerId: 'player' } }, scaleBonuses: bonuses => bonuses });
    data.rarity = 'Uncommon';
    const thing = Thing.fromJSON(data), call = routeFor(new Map([[thing.id, thing]]));
    const unchanged = await call(thing.id, { rarity: 'Uncommon' });
    assert.equal(unchanged.status, 200, unchanged.body.error);
    assert.equal(thing.rarity, 'uncommon');
    assert.equal(thing.metadata.itemFamilyId, family.id);
    assert.equal(thing.metadata.ownerId, 'player');
    const edited = await call(thing.id, { rarity: 'Uncommon', isHarvestable: true });
    assert.equal(edited.status, 200, edited.body.error);
    assert.equal(thing.rarity, 'uncommon');
    assert.equal(thing.isHarvestable, true);
    assert.equal(ItemCatalogue.getFamilyById(family.id).variants[0].isHarvestable, true);
    const before = thing.toJSON(), catalogueBefore = ItemCatalogue.toJSON();
    const invalid = await call(thing.id, { rarity: 'rare', isHarvestable: false });
    assert.equal(invalid.status, 400);
    assert.match(invalid.body.error, /rarity|tier/i);
    assert.deepEqual(thing.toJSON(), before);
    assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
});

test('PUT preserves raw and scaled bonuses when the full editor resubmits them', async () => {
    const scale = bonuses => bonuses.map(({ attribute, bonus }) => ({ attribute, bonus: bonus * 3 }));
    const raw = [{ attribute: 'constitution', bonus: 1 }];
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Scaled Lantern', minimumRarity: 'uncommon', maximumRarity: 'uncommon', rarities: ['uncommon'],
        variants: [{ name: 'Scaled Lantern', rarity: 'uncommon', itemOrScenery: 'item', description: 'A lamp.', unscaledAttributeBonuses: raw }] }]);
    const data = CanonicalItemFamilyService.materialize({ family, rarity: 'uncommon', absoluteLevel: 1,
        instance: { id: 'scaled_lantern', count: 1, metadata: { ownerId: 'player' } }, scaleBonuses: scale });
    const thing = Thing.fromJSON(data), call = routeFor(new Map([[thing.id, thing]]), new ThingMutationService(), scale);
    const scaled = [{ attribute: 'constitution', bonus: 3 }];
    const payload = () => ({ rarity: 'Uncommon', attributeBonuses: scaled,
        metadata: { ...thing.metadata, attributeBonuses: scaled, unscaledAttributeBonuses: raw } });
    const unchanged = await call(thing.id, payload());
    assert.equal(unchanged.status, 200, unchanged.body.error);
    assert.deepEqual(thing.attributeBonuses, scaled);
    assert.deepEqual(thing.unscaledAttributeBonuses, raw);
    const edited = await call(thing.id, { ...payload(), isHarvestable: true });
    assert.equal(edited.status, 200, edited.body.error);
    assert.deepEqual(thing.attributeBonuses, scaled);
    assert.deepEqual(thing.unscaledAttributeBonuses, raw);
    const variant = ItemCatalogue.getFamilyById(family.id).variants[0];
    assert.deepEqual(variant.unscaledAttributeBonuses, raw);
    assert.equal(variant.isHarvestable, true);
});

test('PUT accepts unset legacy numeric fields while rejecting malformed edits atomically', async () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Legacy Weight', minimumRarity: 'uncommon', maximumRarity: 'uncommon', rarities: ['uncommon'],
        variants: [{ name: 'Legacy Weight', rarity: 'uncommon', itemOrScenery: 'item', description: 'A lamp.', weight: null, value: null, unscaledAttributeBonuses: [] }] }]);
    const data = CanonicalItemFamilyService.materialize({ family, rarity: 'uncommon', absoluteLevel: 1,
        instance: { id: 'legacy_weight', count: 1, metadata: { ownerId: 'player' } }, scaleBonuses: bonuses => bonuses });
    const thing = Thing.fromJSON(data), call = routeFor(new Map([[thing.id, thing]]));
    for (const value of [null, '', '   ']) {
        const response = await call(thing.id, { metadata: { ...thing.metadata, weight: value, value } });
        assert.equal(response.status, 200, `${JSON.stringify(value)}: ${response.body.error}`);
        assert.equal(thing.metadata.ownerId, 'player');
    }
    for (const field of ['weight', 'value']) {
        const before = thing.toJSON(), catalogueBefore = ItemCatalogue.toJSON();
        const response = await call(thing.id, { metadata: { ...thing.metadata, [field]: '12,34' } });
        assert.equal(response.status, 400, field);
        assert.match(response.body.error, /weight|value|number/i);
        assert.deepEqual(thing.toJSON(), before);
        assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
    }
});

test('PUT echoes existing artwork without assignment and applies explicit family artwork changes', async () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Art Fixture', minimumRarity: 'uncommon', maximumRarity: 'uncommon', rarities: ['uncommon'],
        imageByRarity: { uncommon: 'image_original' }, variants: [{ name: 'Art Fixture', rarity: 'uncommon', itemOrScenery: 'item', description: 'A lamp.', unscaledAttributeBonuses: [] }] }]);
    const thing = Thing.fromJSON(CanonicalItemFamilyService.materialize({ family, rarity: 'uncommon', absoluteLevel: 1,
        instance: { id: 'art_fixture', count: 1, imageId: 'image_original', metadata: {} }, scaleBonuses: bonuses => bonuses }));
    const calls = [];
    const assign = (item, id, options) => {
        calls.push({ id, expectedImageId: options.expectedImageId });
        ItemCatalogue.setFamilyImage(family.id, item.rarity, id, options);
        item.imageId = id;
    };
    const call = routeFor(new Map([[thing.id, thing]]), new ThingMutationService(), bonuses => bonuses,
        { assertPlacedThingImageTarget: () => {}, assignThingFamilyImage: assign });
    const echo = await call(thing.id, { imageId: 'image_original', imagePrompt: 'Changed prompt' });
    assert.equal(echo.status, 200, echo.body.error); assert.equal(calls.length, 0);
    const replaced = await call(thing.id, { imageId: 'image_replacement' });
    assert.equal(replaced.status, 200, replaced.body.error);
    assert.equal(ItemCatalogue.getFamilyById(family.id).imageByRarity.uncommon, 'image_replacement');
    const cleared = await call(thing.id, { imageId: null });
    assert.equal(cleared.status, 200, cleared.body.error);
    assert.equal(ItemCatalogue.getFamilyById(family.id).imageByRarity?.uncommon ?? null, null);
    assert.deepEqual(calls, [{ id: 'image_replacement', expectedImageId: 'image_original' }, { id: null, expectedImageId: 'image_replacement' }]);
});

test('production API scope includes native family artwork helpers', () => {
    const source = require('node:fs').readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('const apiScope = {');
    const end = source.indexOf('function defineApiStateProperty', start);
    assert.ok(start >= 0 && end > start);
    const scope = source.slice(start, end);
    for (const name of ['assignThingFamilyImage', 'assertPlacedThingImageTarget', 'getCanonicalFamilyForThing']) {
        assert.match(scope, new RegExp(`\\b${name}\\s*,`));
    }
});

test('PUT changing rarity with echoed old artwork selects target tier artwork', async () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Tier Art Fixture', minimumRarity: 'uncommon', maximumRarity: 'rare', rarities: ['uncommon', 'rare'],
        imageByRarity: { uncommon: 'image_low', rare: 'image_high' }, variants: ['uncommon', 'rare'].map(rarityKey => ({
            name: 'Tier Art Fixture', rarity: rarityKey, itemOrScenery: 'item', description: 'A lamp.', unscaledAttributeBonuses: []
        })) }]);
    const thing = Thing.fromJSON(CanonicalItemFamilyService.materialize({ family, rarity: 'uncommon', absoluteLevel: 1,
        instance: { id: 'tier_art_fixture', count: 1, imageId: 'image_low', metadata: {} }, scaleBonuses: bonuses => bonuses }));
    let assignments = 0;
    const call = routeFor(new Map([[thing.id, thing]]), new ThingMutationService(), bonuses => bonuses,
        { assignThingFamilyImage: () => { assignments++; }, assertPlacedThingImageTarget: () => {} });
    const result = await call(thing.id, { rarity: 'rare', imageId: 'image_low' });
    assert.equal(result.status, 200, result.body.error);
    assert.equal(thing.rarity, 'rare'); assert.equal(thing.imageId, 'image_high');
    assert.equal(assignments, 0);
    assert.equal(ItemCatalogue.getFamilyById(family.id).imageByRarity.rare, 'image_high');
});

test('singleton family and Thing remain unchanged if direct edit commit fails', async () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Rollback Lantern', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity],
        variants: [{ name: 'Rollback Lantern', rarity, itemOrScenery: 'item', description: 'A lamp.', unscaledAttributeBonuses: [] }] }]);
    const data = CanonicalItemFamilyService.materialize({ family, rarity, absoluteLevel: 1, instance: { id: 'rollback_singleton', count: 1, metadata: {} }, scaleBonuses: bonuses => bonuses });
    const thing = Thing.fromJSON(data), before = thing.toJSON(), catalogueBefore = ItemCatalogue.toJSON();
    const mutation = new ThingMutationService();
    mutation.commitUpdate = () => { throw new Error('injected singleton commit failure'); };
    const response = await routeFor(new Map([[thing.id, thing]]), mutation)(thing.id, { isHarvestable: true });
    assert.equal(response.status, 400); assert.match(response.body.error, /injected singleton commit failure/);
    assert.deepEqual(thing.toJSON(), before); assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
});

test('PUT retains the distinct-family guard when another instance shares the family', async () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Shared Lantern', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity],
        variants: [{ name: 'Shared Lantern', rarity, itemOrScenery: 'item', description: 'A lamp.', unscaledAttributeBonuses: [] }] }]);
    const make = id => Thing.fromJSON(CanonicalItemFamilyService.materialize({ family, rarity, absoluteLevel: 1,
        instance: { id, count: 1, metadata: {} }, scaleBonuses: bonuses => bonuses }));
    const first = make('shared_1'), second = make('shared_2');
    const before = first.toJSON(), catalogueBefore = ItemCatalogue.toJSON();
    const response = await routeFor(new Map([[first.id, first], [second.id, second]]))(first.id, { isHarvestable: true });
    assert.equal(response.status, 400); assert.match(response.body.error, /canonicalBase|distinct|family/i);
    assert.deepEqual(first.toJSON(), before); assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
});
