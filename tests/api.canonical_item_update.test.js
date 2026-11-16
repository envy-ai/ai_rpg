'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const CanonicalItemFamilyService = require('../CanonicalItemFamilyService.js');
const { validateHiddenDiscoveryPair } = require('../HiddenDiscovery.js');
const rarity = Thing.getAllRarityDefinitions()[0].key;

function routeFor(items) {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf("        app.put('/api/things/:id',");
    const end = source.indexOf("        app.post('/api/things/:id/separate'", start);
    assert.ok(start >= 0 && end > start);
    let handler;
    const context = { app: { put(_path, fn) { handler = fn; } }, things: items, Thing, ItemCatalogue, CanonicalItemFamilyService,
        withRewardGameplayOperation: handler => handler,
        thingMutationService: new ThingMutationService(), validateHiddenDiscoveryPair,
        extractThingBooleanFlagsFromPayload: () => ({}), getRegisteredThingPayloadFields: () => [],
        extractRegisteredThingPayloadFieldValues: () => ({ values: {}, shouldClearSlot: false }),
        applyRegisteredThingPayloadFieldValues: () => {}, applyThingBooleanFlagsToInstance: () => {},
        shouldGenerateThingImage: () => false, scaleAttributeBonusesForItem: bonuses => bonuses, console };
    vm.createContext(context); vm.runInContext(source.slice(start, end), context);
    return async (id, body) => {
        const result = { status: 200 };
        await handler({ params: { id }, body }, { status(code) { result.status = code; return this; }, json(data) { result.body = data; return this; } });
        return result;
    };
}

test.beforeEach(() => { Thing.clear(); ItemCatalogue.clear(); });
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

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
    const data = CanonicalItemFamilyService.materialize({ family, rarity: tiers[0], absoluteLevel: 1, instance: { id: 'bound_put', count: 1, metadata: { ownerId: 'player' } }, scaleBonuses: bonuses => bonuses });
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
});
