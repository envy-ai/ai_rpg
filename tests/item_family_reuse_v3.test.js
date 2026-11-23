'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ItemReuseService = require('../ItemReuseService.js');
const rarities = Thing.getAllRarityDefinitions().slice(0, 3);
const keys = rarities.map(entry => entry.key);
const variant = rarity => ({ itemOrScenery: 'item', description: `${rarity} lamp`, attributeBonuses: [{ attribute: 'strength', bonus: keys.indexOf(rarity) + 1 }], value: 0, isContainer: false });
const initial = rarity => ({ minimumRarity: rarity, maximumRarity: rarity, variants: [variant(rarity)] });
test.beforeEach(() => { Thing.clear(); ItemCatalogue.clear(); });
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

test('family authors unknown tiers only, supports sequential extensions in both directions, and persists one identity', async () => {
    const calls = [];
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async ({ existingFamily, requestedRarity }) => {
        calls.push({ old: existingFamily?.rarities || [], target: requestedRarity });
        return { variants: [variant(requestedRarity)] };
    }});
    const seedService = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => initial(keys[1]) });
    const seed = seedService.createSession();
    await seed.resolve({ name: 'Test Lamp', rarity: keys[1] });
    const [original] = seed.commit();
    const session = service.createSession();
    const lower = await session.resolve({ name: 'Test Lamp', rarity: keys[0], identityBound: true });
    const higher = await session.resolve({ name: 'Test Lamp', rarity: keys[2], identityBound: true });
    assert.equal(lower.rarity, keys[0]);
    assert.equal(higher.rarity, keys[2]);
    assert.equal(ItemCatalogue.getFamilyById(original.id).rarities.length, 1);
    const [extended] = session.commit();
    assert.equal(extended.id, original.id);
    assert.deepEqual(extended.rarities, keys);
    assert.deepEqual(extended.variants[1], original.variants[0]);
    assert.deepEqual(calls, [{ old: [keys[1]], target: keys[0] }, { old: [keys[0], keys[1]], target: keys[2] }]);
});

test('competing family extensions fail before committing stale results', async () => {
    const seedService = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => initial(keys[1]) });
    const seed = seedService.createSession(); await seed.resolve({ name: 'Test Lamp', rarity: keys[1] }); const [original] = seed.commit();
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async ({ requestedRarity }) => ({ variants: [variant(requestedRarity)] }) });
    const a = service.createSession(), b = service.createSession();
    await a.resolve({ name: 'Test Lamp', rarity: keys[0], identityBound: true });
    await b.resolve({ name: 'Test Lamp', rarity: keys[2], identityBound: true });
    a.commit(); const committed = ItemCatalogue.getFamilyById(original.id);
    assert.throws(() => b.commit(), /changed|restart/i);
    assert.deepEqual(ItemCatalogue.getFamilyById(original.id), committed);
});

test('explicit zero and false seed constraints remain meaningful and mismatch never silently bypasses family', async () => {
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => initial(keys[0]) });
    const seed = service.createSession(); await seed.resolve({ name: 'Test Lamp', rarity: keys[0] }); seed.commit();
    const session = service.createSession();
    const same = await session.resolve({ name: 'Test Lamp', rarity: keys[0], identityBound: true, seed: { value: 0, isContainer: false } });
    assert.equal(same.value, 0); assert.equal(same.isContainer, false);
    await assert.rejects(session.resolve({ name: 'Test Lamp', rarity: keys[0], identityBound: true, seed: { value: 1 } }), /value.*conflict/i);
    await assert.rejects(session.resolve({ name: 'Test Lamp', rarity: keys[0], identityBound: true, seed: { isContainer: true } }), /isContainer.*conflict/i);
    const invalid = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => null, matchFamilies: async ({requests}) => requests.map(() => ({familyReference: null})) }).createSession();
    await assert.rejects(invalid.resolve({ name: 'New Lamp', rarity: keys[0] }), /family/i);
    assert.equal(ItemCatalogue.getFamiliesByName('New Lamp').length, 0);
});

test('semantic reuse normalizes string type without rewriting the saved family or relaxing other constraints', async () => {
    const seededVariant = { ...variant(keys[0]), type: 'consumable' };
    const seedService = new ItemReuseService({ rarityDefinitions: rarities,
        authorFamily: async () => ({ minimumRarity: keys[0], maximumRarity: keys[0], variants: [seededVariant] }) });
    const seed = seedService.createSession();
    await seed.resolve({ name: 'Industrial-Grade Lubricant', rarity: keys[0] });
    const [saved] = seed.commit();
    let authored = 0, matched = 0;
    const service = new ItemReuseService({ rarityDefinitions: rarities,
        searchIndex: { search: () => [{ family: ItemCatalogue.getFamilyById(saved.id) }] },
        authorFamily: async () => { authored++; throw new Error('Unexpected authoring'); },
        matchFamilies: async ({ validateDecision }) => {
            matched++;
            const decision = { familyReference: 'candidate_1' };
            validateDecision(decision, 0);
            return [decision];
        } });
    const request = seedValues => ({ name: 'Industrial-Grade Lubricant', rarity: keys[0], seed: seedValues });
    const session = service.createSession();
    const resolved = await session.resolve(request({ type: '  Consumable  ', value: 0, isContainer: false }));
    assert.equal(resolved.type, 'consumable');
    assert.equal(ItemCatalogue.getFamilyById(saved.id).variants[0].type, 'consumable');
    assert.equal(authored, 0);
    assert.equal(matched, 1);
    await assert.rejects(session.resolve(request({ type: 'equipment' })), error => {
        assert.match(error.message, /type.*conflict/i);
        assert.match(error.message, /equipment/);
        assert.match(error.message, /consumable/);
        assert.match(error.message, /familyReference/);
        assert.match(error.message, /createNew/);
        assert.ok(error.cause);
        return true;
    });
    for (const type of [false, 0]) {
        await assert.rejects(session.resolve(request({ type })), /type.*conflict/i);
    }
    await assert.rejects(session.resolve(request({ value: 1 })), /value.*conflict/i);
    await assert.rejects(session.resolve(request({ isContainer: true })), /isContainer.*conflict/i);
    assert.equal(authored, 0);
    assert.equal(ItemCatalogue.getFamilies().length, 1);
});

test('extension requests every intermediate rarity and validates the full candidate before commit', async () => {
    const seedService = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => initial(keys[0]) });
    const seed = seedService.createSession(); await seed.resolve({ name: 'Test Lamp', rarity: keys[0] }); const [original] = seed.commit();
    let calls = 0;
    const incomplete = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => { calls++; return { variants: [variant(keys[2])] }; } }).createSession();
    await assert.rejects(incomplete.resolve({ name: 'Test Lamp', rarity: keys[2], identityBound: true, identityBound: true }), /variants.*exactly|unknown rarity/i);
    assert.deepEqual(ItemCatalogue.getFamilyById(original.id), original);
    const complete = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => { calls++; return { variants: [variant(keys[1]), variant(keys[2])] }; } }).createSession();
    await complete.resolve({ name: 'Test Lamp', rarity: keys[2], identityBound: true });
    assert.deepEqual(complete.commit()[0].rarities, keys);
    assert.equal(calls, 2);
});

test('an uncommitted new family can extend twice without allocating live things', async () => {
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async ({ existingFamily, requestedRarity }) =>
        existingFamily ? { variants: [variant(requestedRarity)] } : initial(requestedRarity) });
    const session = service.createSession();
    await session.resolve({ name: 'New Lamp', rarity: keys[1] });
    await session.resolve({ name: 'New Lamp', rarity: keys[0], identityBound: true });
    await session.resolve({ name: 'New Lamp', rarity: keys[2], identityBound: true });
    assert.equal(Thing.getAll().length, 0);
    assert.equal(ItemCatalogue.getFamilies().length, 0);
    const [saved] = session.commit();
    assert.deepEqual(saved.rarities, keys);
    assert.ok(saved.id);
});
