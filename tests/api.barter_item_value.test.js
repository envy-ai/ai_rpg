'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('fresh merchant stock retains canonical item value and its authored quote', async () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        async function applyGeneratedBarterStock(');
    const end = source.indexOf('\n        async function runBarterPricingPrompt(', start);
    assert.ok(start >= 0 && end > start);
    const item = { id: 'lamp', name: 'Lamp', count: 1, metadata: { value: 150 } };
    const added = [];
    let generation;
    const deps = {
        resolveNpcLocationForBarter: () => null,
        getBarterRuntimeConfig: () => ({ generatedStockMaxItemsPerPrompt: 10 }),
        generateInventoryForCharacter: async options => { generation = options; return [item]; },
        getThingStandardValue: thing => thing.metadata.value,
    };
    const apply = vm.runInNewContext(`${source.slice(start, end)}\napplyGeneratedBarterStock`, deps);
    const offers = await apply({ name: 'Trader', level: 10, addBarterInventoryItem: thing => { added.push(thing); return true; } },
        [{ name: 'Lamp', count: 2, value: 999, price: 180, relativeLevel: 7, reason: 'Stock' }], { itemLevel: 10 });
    assert.equal(generation.character.level, 10);
    assert.equal(generation.inventoryGeneration.requiredOwnerLevel, 10);
    assert.equal(generation.inventoryGeneration.requestedItems[0].relativeLevel, 0);
    assert.equal(added[0].metadata.value, 150);
    assert.equal(added[0].count, 2);
    assert.equal(offers[0].unitPrice, 180);
    await assert.rejects(apply({ name: 'Trader', level: 11 }, [{ name: 'Lamp' }], { itemLevel: 10 }), /level.*changed/i);
});
