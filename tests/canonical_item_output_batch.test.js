'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const Output = require('../CanonicalItemOutputBatch.js');
const rarity = Thing.getAllRarityDefinitions()[0].key;
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });
function savedFamily() {
    return ItemCatalogue.commitFamilies([{ name: 'Arc Cell', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], imageByRarity: { [rarity]: 'shared-art' }, variants: [{ name: 'Arc Cell', description: 'A power cell.', rarity, itemOrScenery: 'item', unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }], chargePool: { mode: 'continuous', capacity: 10, unit: 'energy', initialAmount: 0 } }] }])[0];
}

test('craft output preparation freezes all levels, scales once, shares art, expands zero-charge units without allocating Things', async () => {
    Thing.clear(); ItemCatalogue.clear(); const family = savedFamily();
    let release, reached; const gate = new Promise(resolve => { release = resolve; });
    const waiting = new Promise(resolve => { reached = resolve; });
    let referenceLevel = 4, commits = 0, scaleCalls = 0;
    const session = { async resolveBatch(entries) { return Promise.all(entries.map(entry => this.resolve(entry))); }, assertCurrent() {}, commit() { commits++; }, async resolve(entry) { reached(); await gate; return { ...entry, ...family.variants[0], itemFamilyId: family.id, itemReuseFamilyName: family.name }; } };
    const entries = [{ name: 'Arc Cell', rarity, count: 2, relativeLevel: 0 }, { name: 'Stone Bench', itemOrScenery: 'scenery', rarity, count: 1, description: 'A bench.' }];
    const before = ItemCatalogue.toJSON();
    const promise = Output.prepare(entries, { session, mutationService: new ThingMutationService(), resolveLevel: () => referenceLevel,
        scaleBonuses: (bonuses, { level }) => { scaleCalls++; return bonuses.map(bonus => ({ ...bonus, bonus: bonus.bonus * level })); } });
    await waiting;
    assert.equal(Thing.getAll().length, 0); assert.deepEqual(ItemCatalogue.toJSON(), before); assert.equal(commits, 0);
    referenceLevel = 9; release();
    const result = await promise;
    assert.deepEqual(result.roster.map(entry => entry.level), [4, 4]);
    assert.equal(result.preparedEntries.length, 3);
    const cells = result.preparedEntries.slice(0, 2).map(entry => entry.candidate);
    assert.deepEqual(cells.map(cell => [cell.count, cell.chargePool.amount, cell.level, cell.imageId]), [[1, 0, 4, 'shared-art'], [1, 0, 4, 'shared-art']]);
    assert.deepEqual(cells[0].attributeBonuses, [{ attribute: 'strength', bonus: 8 }]);
    assert.equal(scaleCalls, 2); assert.equal(Thing.getAll().length, 0); assert.equal(commits, 0);
});

test('failed sibling never allocates live outputs or commits catalogue', async () => {
    Thing.clear(); ItemCatalogue.clear(); const before = ItemCatalogue.toJSON();
    const session = { async resolveBatch(entries) { return Promise.all(entries.map(entry => this.resolve(entry))); }, assertCurrent() {}, async resolve(entry) { return entry.name === 'Second' ? null : { ...entry, description: 'Valid.', unscaledAttributeBonuses: [] }; } };
    await assert.rejects(Output.prepare([{ name: 'First', rarity }, { name: 'Second', rarity }], { session, mutationService: new ThingMutationService(), resolveLevel: () => 1, scaleBonuses: values => values }), /Second.*canonical/i);
    assert.equal(Thing.getAll().length, 0); assert.deepEqual(ItemCatalogue.toJSON(), before);
});
