'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const Output = require('../CanonicalItemOutputBatch.js');

async function prepare(fields) {
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    const session = { assertCurrent() {}, async resolve(entry) { return { ...entry, description: 'A spear.', ...fields }; } };
    const batch = await Output.prepare([{ name: 'Spear', rarity }], { session, mutationService: new ThingMutationService(), resolveLevel: () => 1, scaleBonuses: value => value });
    return batch.preparedEntries[0].candidate;
}
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

test('canonical craft output preserves separate target and equipper status effects', async () => {
    const target = { name: 'Thermal Cataclysm', description: 'Burning frost damage.' };
    const equipper = { name: 'Sovereign Mercy', description: 'Water breathing.' };
    const item = await prepare({ causeStatusEffectOnTarget: target, causeStatusEffectOnEquipper: equipper });
    assert.equal(item.causeStatusEffectOnTarget.name, target.name);
    assert.equal(item.causeStatusEffectOnEquipper.name, equipper.name);
});

test('canonical craft output preserves legacy combined status effect metadata', async () => {
    const item = await prepare({ causeStatusEffect: { name: 'Legacy Chill', description: 'A lingering cold.', applyToTarget: true } });
    assert.equal(item.causeStatusEffectOnTarget.name, 'Legacy Chill');
});
