'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');

test.beforeEach(() => { Thing.clear(); ItemCatalogue.clear(); });
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

function family(tiers) {
    const name = 'Canonical Lantern';
    return {
        name, minimumRarity: tiers[0], maximumRarity: tiers.at(-1), rarities: tiers,
        variants: tiers.map((rarity, index) => ({
            name, rarity, itemOrScenery: 'item', description: `${rarity} lantern`,
            unscaledAttributeBonuses: [{ attribute: 'strength', bonus: index + 1 }]
        }))
    };
}

test('legacy catalogues hydrate without rewriting live things and save as v3', () => {
    const item = new Thing({ id: 'thing_legacy_v3_test', name: 'Legacy Lantern', description: 'A saved lantern.', thingType: 'item', level: 3 });
    const before = item.toJSON();
    for (const payload of [{ version: 1, definitions: [] }, { version: 2, definitions: [], families: [] }]) {
        ItemCatalogue.hydrate(payload);
        assert.deepEqual(item.toJSON(), before);
        assert.equal(Thing.getById(item.id), item);
        assert.deepEqual(ItemCatalogue.toJSON(), { version: 3, definitions: [], families: [], migrationDraft: null });
    }
});

test('same-ID rarity extension is atomic, retains old tiers and rejects stale or rewritten variants', () => {
    const tiers = Thing.getAllRarityDefinitions().map(entry => entry.key).slice(0, 3);
    assert.equal(tiers.length, 3);
    const [saved] = ItemCatalogue.commitFamilies([family(tiers.slice(0, 1))]);
    const fingerprint = ItemCatalogue.familyFingerprint(saved);
    const proposal = { ...family(tiers), id: saved.id, expectedFingerprint: fingerprint };
    proposal.variants[0] = structuredClone(saved.variants[0]);
    const rewritten = structuredClone(proposal);
    rewritten.variants[0].description = 'Changed old design';
    assert.throws(() => ItemCatalogue.commitFamilies([rewritten]), /immutable/i);
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), saved);
    const [extended] = ItemCatalogue.commitFamilies([proposal]);
    assert.equal(extended.id, saved.id);
    assert.deepEqual(extended.rarities, tiers);
    assert.deepEqual(extended.variants[0], saved.variants[0]);
    assert.throws(() => ItemCatalogue.commitFamilies([proposal]), /changed|restart/i);
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), extended);
    const gap = { ...structuredClone(extended), expectedFingerprint: ItemCatalogue.familyFingerprint(extended), rarities: [tiers[0], tiers[2]], variants: [extended.variants[0], extended.variants[2]] };
    assert.throws(() => ItemCatalogue.commitFamilies([gap]), /intermediate|every|rarit/i);
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), extended);
});

test('family rarity artwork survives save and load; stale asynchronous assignment is rejected', () => {
    const [tier] = Thing.getAllRarityDefinitions().map(entry => entry.key);
    const [saved] = ItemCatalogue.commitFamilies([family([tier])]);
    const original = ItemCatalogue.familyFingerprint(saved);
    const withArt = ItemCatalogue.setFamilyImage(saved.id, tier, 'image_first', { expectedFingerprint: original, expectedImageId: null });
    assert.equal(withArt.imageByRarity[tier], 'image_first');
    assert.throws(() => ItemCatalogue.setFamilyImage(saved.id, tier, 'image_stale', { expectedFingerprint: original, expectedImageId: null }), /changed/i);
    const serialized = JSON.parse(JSON.stringify(ItemCatalogue.toJSON()));
    ItemCatalogue.clear();
    ItemCatalogue.hydrate(serialized);
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), withArt);
    assert.equal(ItemCatalogue.getFamilyById(saved.id).imageByRarity[tier], 'image_first');
});

test('concurrent same-ID extension proposals cannot silently overwrite one another', () => {
    const tiers = Thing.getAllRarityDefinitions().map(entry => entry.key).slice(0, 3);
    const [saved] = ItemCatalogue.commitFamilies([family(tiers.slice(0, 1))]);
    const fingerprint = ItemCatalogue.familyFingerprint(saved);
    const first = { ...family(tiers.slice(0, 2)), id: saved.id, expectedFingerprint: fingerprint };
    const second = { ...family(tiers), id: saved.id, expectedFingerprint: fingerprint };
    first.variants[0] = structuredClone(saved.variants[0]);
    second.variants[0] = structuredClone(saved.variants[0]);
    assert.throws(() => ItemCatalogue.commitFamilies([first, second]), /conflict|concurr|duplicate|changed|simultaneous/i);
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), saved);
});


test('independent rarity art jobs coexist and an in-flight extension preserves newer art', () => {
    const tiers = Thing.getAllRarityDefinitions().map(entry => entry.key).slice(0, 3);
    const [saved] = ItemCatalogue.commitFamilies([family(tiers.slice(0, 2))]);
    const fingerprint = ItemCatalogue.familyFingerprint(saved);
    const extension = { ...family(tiers), id: saved.id, expectedFingerprint: fingerprint };
    extension.variants[0] = structuredClone(saved.variants[0]);
    extension.variants[1] = structuredClone(saved.variants[1]);
    ItemCatalogue.setFamilyImage(saved.id, tiers[0], 'art_common', { expectedFingerprint: fingerprint, expectedImageId: null });
    ItemCatalogue.setFamilyImage(saved.id, tiers[1], 'art_uncommon', { expectedFingerprint: fingerprint, expectedImageId: null });
    const [extended] = ItemCatalogue.commitFamilies([extension]);
    assert.deepEqual(extended.imageByRarity, { [tiers[0]]: 'art_common', [tiers[1]]: 'art_uncommon' });
    assert.deepEqual(extended.rarities, tiers);
});
