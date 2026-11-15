'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Events = require('../Events.js');
const Thing = require('../Thing.js');
const Location = require('../Location.js');
const Region = require('../Region.js');
const tiers = Thing.getAllRarityDefinitions().map(entry => entry.key);
const common = tiers[0], rare = tiers.at(-1);
function setup({ outside = false } = {}) {
    Thing.clear();
    new Region({ id: 'region_test', name: 'Test Region', description: 'A region.' });
    const here = new Location({ id: 'allocation_here', name: 'Here', description: 'A room.', regionId: 'region_test' });
    const elsewhere = new Location({ id: 'allocation_elsewhere', name: 'Elsewhere', description: 'A second room.', regionId: 'region_test' });
    const low = new Thing({ id: 'allocation_low', name: 'Lamp', description: 'A lamp.', thingType: 'item', rarity: common, level: 1, count: 1 });
    const high = new Thing({ id: 'allocation_high', name: 'Lamp', description: 'A lamp.', thingType: 'item', rarity: rare, level: 2, count: 2 });
    const all = [low, high]; here.addThingId(low.id); here.addThingId(high.id);
    let foreign = null;
    if (outside) { foreign = new Thing({ id: 'allocation_foreign', name: 'Lamp', description: 'A lamp.', thingType: 'item', rarity: common, level: 0, count: 5 }); elsewhere.addThingId(foreign.id); all.push(foreign); }
    const things = new Map(all.map(thing => [thing.id, thing]));
    Events.initialize({ things, Location, findThingByName: () => high });
    return { here, elsewhere, low, high, foreign, things };
}
test.afterEach(() => { Events.initialize({}); Thing.clear(); for (const location of Location.getAll()) Location.removeFromIndex(location); Region.clear(); });

test('consume_item preflights the whole request and allocates lower rarity first', () => {
    const { here, low, high, things } = setup();
    const entry = { item: 'Lamp', quantity: 2 };
    Events._handlers.consume_item.call(Events, [entry], { location: here });
    assert.equal(things.has(low.id), false);
    assert.equal(high.count, 1);
    assert.deepEqual(entry.itemSnapshots.map(({ itemId, quantity }) => ({ itemId, quantity })), [{ itemId: low.id, quantity: 1 }, { itemId: high.id, quantity: 1 }]);
});

test('shortage or explicit tier or ID does not spill into a different eligible variant', () => {
    const { here, low, high, things } = setup();
    for (const entry of [{ item: 'Lamp', quantity: 4 }, { item: 'Lamp', quantity: 2, thingId: low.id }, { item: 'Lamp', quantity: 2, rarity: common }]) {
        Events._handlers.consume_item.call(Events, [entry], { location: here });
        assert.equal(low.count, 1); assert.equal(high.count, 2);
        assert.equal(things.size, 2);
    }
});

test('consumption does not use a same-name lower-tier stack in another location', () => {
    const { here, low, high, foreign, things } = setup({ outside: true });
    const entry = { item: 'Lamp', quantity: 2 };
    Events._handlers.consume_item.call(Events, [entry], { location: here });
    assert.equal(foreign.count, 5);
    assert.equal(things.has(foreign.id), true);
    assert.equal(things.has(low.id), false);
    assert.equal(high.count, 1);
});

test('explicit ground ID takes precedence over same-name actor inventory and NFC name variants match', () => {
    const { here, low, high, things } = setup();
    low.name = 'Café Lamp'; high.name = 'Café Lamp';
    const owned = new Thing({ id: 'actor_lamp', name: 'Café Lamp', description: 'A lamp.', thingType: 'item', rarity: common, level: 1, count: 2 });
    things.set(owned.id, owned);
    const actor = { id: 'player_fixture', getInventoryItems: () => [owned] };
    const entry = { item: 'Cafe\u0301 Lamp', quantity: 1, thingId: high.id };
    Events._handlers.consume_item.call(Events, [entry], { location: here, actor });
    assert.equal(owned.count, 2);
    assert.equal(low.count, 1);
    assert.equal(high.count, 1);
    assert.equal(entry.itemSnapshots[0].itemId, high.id);
});
