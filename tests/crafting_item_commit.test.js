'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const { commitCraftingItems } = require('../CraftingItemCommit.js');
const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');

test('craft transaction rolls back consumed source identity and player inventory when second output placement fails', () => withTempPlayerEnvironment({ prefix: 'canonical-craft-', attributes: [{ id: 'constitution', label: 'Constitution', default: 10 }], needBarsYaml: 'need_bars: {}\n' }, () => {
    Thing.clear(); ItemCatalogue.clear();
    const player = new Player({ id: 'craft_player', name: 'Crafter' });
    const input = new Thing({ id: 'craft_input', name: 'Ore', description: 'Raw ore.', thingType: 'item', count: 1 });
    player.addInventoryItem(input, { mergeStacks: false });
    const things = new Map([[input.id, input]]); Thing.registerRuntimeRegistry(things);
    const mutationService = new ThingMutationService();
    const batch = { preparedEntries: ['First', 'Second'].map(name => mutationService.prepareCreate({ name, description: 'A result.', thingType: 'item', count: 1 })), resolvedEntries: [{}, {}] };
    const beforeInput = input.toJSON(), beforeInventory = player.getInventoryItems().map(thing => thing.id), beforeCatalogue = ItemCatalogue.toJSON();
    const originalAdd = player.addInventoryItem.bind(player); let attempts = 0;
    player.addInventoryItem = (thing, options) => { if (++attempts === 2) throw new Error('second output failed'); return originalAdd(thing, options); };
    try {
        assert.throws(() => commitCraftingItems({ player, location: null, things, consumedThings: [input], consumedQuantities: new Map([[input.id, 1]]),
            batch, session: { assertCurrent() {}, commit() {} }, mutationService,
            consume: (id, count) => things.get(id).consumeQuantity(count, { things }),
            resolveContext: () => ({ owner: player }), assertCurrent() {}, markProvenance() {}, bindFamilies() {} }), /second output failed/);
        assert.equal(Thing.getById(input.id), input); assert.equal(things.get(input.id), input);
        assert.deepEqual(input.toJSON(), beforeInput);
        assert.deepEqual(player.getInventoryItems().map(thing => thing.id), beforeInventory);
        assert.deepEqual(ItemCatalogue.toJSON(), beforeCatalogue);
        assert.deepEqual([...things.keys()], [input.id]);
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
}));
