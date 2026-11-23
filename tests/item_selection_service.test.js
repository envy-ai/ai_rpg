'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ItemSelectionService = require('../ItemSelectionService.js');
const rarityDefinitions = [{ key: 'common', label: 'Common' }, { key: 'rare', label: 'Rare' }];
const make = (id, rarity, level, count, extra = {}) => ({ id, name: 'Café Lamp', thingType: 'item', rarity, level, count, ...extra });
const resolve = options => ItemSelectionService.resolve({ rarityDefinitions, ...options });

test('preflights total before allocating lowest rarity, level and stable ID without changing records', () => {
    const items = [make('rare', 'rare', 2, 2), make('common', 'common', 5, 1)];
    const original = structuredClone(items);
    assert.deepEqual(resolve({ items, name: 'Cafe\u0301 Lamp', quantity: 2 }), [{ thingId: 'common', count: 1 }, { thingId: 'rare', count: 1 }]);
    assert.deepEqual(items, original);
    assert.throws(() => resolve({ items, name: 'Café Lamp', quantity: 4 }), /quantity.*only 3.*no items were changed/i);
    assert.deepEqual(items, original);
    const ties = [make('z', 'common', 2, 1), make('a', 'common', 2, 1), make('zero', 'common', 0, 1)];
    assert.deepEqual(resolve({ items: ties, name: 'Café Lamp', quantity: 3 }), [{ thingId: 'zero', count: 1 }, { thingId: 'a', count: 1 }, { thingId: 'z', count: 1 }]);
});

test('explicit IDs, rarity, zero level, and eligibility never spill into other records', () => {
    const items = [make('zero', 'common', 0, 1), make('other', 'common', 1, 2), make('rare', 'rare', 0, 2)];
    assert.deepEqual(resolve({ items, name: 'Café Lamp', rarity: 'Common', level: 0 }), [{ thingId: 'zero', count: 1 }]);
    assert.throws(() => resolve({ items, name: 'Café Lamp', rarity: 'common', level: 0, quantity: 2 }), /only 1/i);
    assert.throws(() => resolve({ items, name: 'Café Lamp', thingId: 'zero', quantity: 2 }), /only 1/i);
    assert.throws(() => resolve({ items, name: 'Café Lamp', thingId: 'elsewhere' }), /outside the eligible holder/i);
    assert.deepEqual(resolve({ items, name: 'Café Lamp', eligible: item => item.id === 'rare', quantity: 2 }), [{ thingId: 'rare', count: 2 }]);
    assert.throws(() => resolve({ items, name: 'Café Lamp', eligible: item => item.id !== 'rare', quantity: 4 }), /only 3/i);
});

test('explicit legacy allowance selects ranked records first and preflights the full mixed quantity', () => {
    const items = [make('legacy', null, null, 2), make('canonical', 'common', 2, 1)];
    const before = structuredClone(items);
    assert.deepEqual(resolve({ items, name: 'Café Lamp', quantity: 2, allowUnrankedLegacy: true }), [
        { thingId: 'canonical', count: 1 }, { thingId: 'legacy', count: 1 }
    ]);
    assert.throws(() => resolve({ items, name: 'Café Lamp', quantity: 4, allowUnrankedLegacy: true }), /only 3/i);
    assert.deepEqual(items, before);
});

test('reference selects exact instance first or matching family with tier ordering and constraints', () => {
    const items = [
        make('low', 'common', 2, 2, { metadata: { itemFamilyId: 'itemfamily_1' } }),
        make('high', 'rare', 3, 3, { metadata: { itemFamilyId: 'itemfamily_1' } }),
        make('other', 'common', 1, 5, { metadata: { itemFamilyId: 'itemfamily_2' } }),
        make('itemfamily_1', 'rare', 5, 1, { metadata: { itemFamilyId: 'itemfamily_2' } })
    ];
    assert.deepEqual(resolve({ items, reference: 'itemfamily_1', quantity: 1 }), [{ thingId: 'itemfamily_1', count: 1 }]);
    const noCollision = items.filter(item => item.id !== 'itemfamily_1');
    assert.deepEqual(resolve({ items: noCollision, reference: 'itemfamily_1', quantity: 4 }), [
        { thingId: 'low', count: 2 }, { thingId: 'high', count: 2 }
    ]);
    assert.deepEqual(resolve({ items: noCollision, reference: 'itemfamily_1', rarity: 'rare', level: 3, quantity: 2 }), [{ thingId: 'high', count: 2 }]);
    assert.deepEqual(resolve({ items: noCollision, reference: 'high', quantity: 1 }), [{ thingId: 'high', count: 1 }]);
    assert.throws(() => resolve({ items: noCollision, reference: 'itemfamily_1', rarity: 'common', quantity: 3 }), /only 2/i);
    assert.deepEqual(resolve({ items: noCollision, reference: 'Café Lamp', quantity: 1 }), [{ thingId: 'other', count: 1 }]);
});
