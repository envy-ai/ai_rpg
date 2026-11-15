'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const { commitItemSeparation } = require('../ItemSeparationTransaction.js');
const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');

test('physical stack separation restores exact source and holder after a later placement fails', () => withTempPlayerEnvironment({ prefix: 'item-separation-', attributes: [{ id: 'constitution', label: 'Constitution', default: 10 }], needBarsYaml: 'need_bars: {}\n' }, () => {
    Thing.clear(); ItemCatalogue.clear();
    const holder = new Thing({ id: 'separate_chest', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const source = new Thing({ id: 'separate_stack', name: 'Ore', description: 'Ore.', thingType: 'item', count: 3 });
    holder.addInventoryItem(source, { mergeStacks: false });
    const things = new Map([[source.id, source]]); Thing.registerRuntimeRegistry(things);
    const original = source.toJSON(), holderBefore = holder.toJSON(), catalogue = ItemCatalogue.toJSON();
    const add = holder.addInventoryItem.bind(holder); let attempts = 0;
    holder.addInventoryItem = (...args) => { if (++attempts === 2) throw new Error('second placement failed'); return add(...args); };
    try {
        assert.throws(() => commitItemSeparation({ source, original, context: { container: holder }, physicalSplit: true,
            mutationService: new ThingMutationService(), things, deleteSource() {}, getEpoch: () => 1, expectedEpoch: 1 }), /second placement failed/);
        assert.equal(Thing.getById(source.id), source);
        assert.deepEqual(source.toJSON(), original);
        assert.deepEqual(holder.toJSON(), holderBefore);
        assert.deepEqual([...things.keys()], [source.id]);
        assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
}));
