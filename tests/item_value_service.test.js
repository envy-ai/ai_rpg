'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { withFamilyAnchors, applyAnchor, selectAnchor } = require('../ItemValueService.js');

const config = { formulas: { items: { value: 'base_price * (5 + level) / (5 + base_level)' } } };

test('converted families select the lowest valid observed copy independently per rarity', () => {
    const family = { rarities: ['common', 'rare'], variants: [
        { rarity: 'common', value: 100 }, { rarity: 'rare', value: 500 },
    ] };
    const records = [
        { id: 'common_high', rarity: 'common', level: 10, metadata: { value: 150 } },
        { id: 'common_low', rarity: 'Common', level: 5, metadata: { value: 100 } },
        { id: 'common_invalid', rarity: 'common', level: 1, metadata: { value: 'invalid' } },
        { id: 'rare_zero', rarity: 'rare', level: 3, metadata: { value: 0 } },
        { id: 'rare_high', rarity: 'rare', level: 8, metadata: { value: 500 } },
    ];
    const anchored = withFamilyAnchors(family, records);
    assert.equal(anchored.valueAnchors.common.basePrice, 100);
    assert.equal(anchored.valueAnchors.common.baseLevel, 5);
    assert.equal(anchored.valueAnchors.rare.basePrice, 0);
    assert.equal(anchored.valueAnchors.rare.baseLevel, 3);
    assert.equal(family.valueAnchors, undefined);
    assert.deepEqual(withFamilyAnchors(anchored, [{ id: 'earlier', rarity: 'common', level: 1, metadata: { value: 1 } }]).valueAnchors, anchored.valueAnchors);
});


test('equal-level observations choose a stable anchor independently of input order', () => {
    const records = [
        { id: 'b', level: 5, metadata: { value: 200 } },
        { id: 'a', level: 5, metadata: { value: 100 } },
    ];
    assert.equal(selectAnchor(records).basePrice, 100);
    assert.equal(selectAnchor([...records].reverse()).basePrice, 100);
    assert.equal(selectAnchor(records, { preferredThingId: 'b' }).basePrice, 200);
});

test('anchor application uses the original baseline on repeated level changes', () => {
    const anchor = { basePrice: 100, baseLevel: 5 };
    const item = { level: 1, metadata: {} };
    applyAnchor(item, anchor, config);
    assert.equal(item.metadata.value, 60);
    item.level = 10;
    applyAnchor(item, item.metadata.itemValueAnchor, config);
    assert.equal(item.metadata.value, 150);
    item.level = 5;
    applyAnchor(item, item.metadata.itemValueAnchor, config);
    assert.equal(item.metadata.value, 100);
    applyAnchor(item, item.metadata.itemValueAnchor, { formulas: { items: { value: 'base_price * 2' } } });
    assert.equal(item.metadata.value, 200, 'configuration changes apply to the original baseline');
});

test('family tier anchors survive detached catalogue serialization and hydration', () => {
    const Thing = require('../Thing.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    Thing.clear();
    try {
        const anchor = { basePrice: 10.5, baseLevel: 5 };
        const [saved] = ItemCatalogue.commitFamilies([{
            name: 'Value Test Lamp', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity],
            variants: [{ name: 'Value Test Lamp', rarity, itemOrScenery: 'item', description: 'A lamp.', value: 10.5, unscaledAttributeBonuses: [] }],
            valueAnchors: { [rarity]: anchor },
        }]);
        const serialized = JSON.parse(JSON.stringify(ItemCatalogue.toJSON()));
        ItemCatalogue.clear();
        ItemCatalogue.hydrate(serialized);
        const loaded = ItemCatalogue.getFamilyById(saved.id);
        assert.deepEqual(loaded.valueAnchors[rarity], anchor);
        loaded.valueAnchors[rarity].basePrice = 99;
        assert.deepEqual(ItemCatalogue.getFamilyById(saved.id).valueAnchors[rarity], anchor);
    } finally {
        Thing.clear();
    }
});

test('canonical materialization uses tier anchors across copies, level changes, and price edits', () => {
    const Thing = require('../Thing.js');
    const Globals = require('../Globals.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const { materialize, assertCanonicalCandidate } = require('../CanonicalItemFamilyService.js');
    const tiers = Thing.getAllRarityDefinitions().slice(0, 2).map(entry => entry.key);
    const oldConfig = Globals.config;
    Thing.clear();
    Globals.config = config;
    try {
        const [family] = ItemCatalogue.commitFamilies([{
            name: 'Anchored Lamp', minimumRarity: tiers[0], maximumRarity: tiers[1], rarities: tiers,
            variants: tiers.map((rarity, index) => ({ name: 'Anchored Lamp', rarity, itemOrScenery: 'item',
                description: 'A lamp.', value: index ? 200 : 100, unscaledAttributeBonuses: [] })),
            valueAnchors: { [tiers[0]]: { basePrice: 100, baseLevel: 5 }, [tiers[1]]: { basePrice: 200, baseLevel: 5 } },
        }]);
        const create = (rarity, absoluteLevel, instance = {}) => materialize({ family, rarity, absoluteLevel,
            instance: { id: 'lamp', count: 1, metadata: {}, ...instance }, scaleBonuses: values => values });
        const first = create(tiers[0], 1);
        assert.equal(first.metadata.value, 60);
        assert.equal(create(tiers[0], 10, first).metadata.value, 150);
        assert.equal(create(tiers[1], 10, first).metadata.value, 300);
        const copy = Thing.fromJSON(first, { register: false });
        const edited = Thing.fromJSON({ ...copy.toJSON(), metadata: { ...copy.metadata, value: 42 } }, { register: false });
        assert.doesNotThrow(() => assertCanonicalCandidate({ thing: copy, candidate: edited, scaleBonuses: values => values }));
        assert.equal(create(tiers[0], 10, edited.toJSON()).metadata.value, 150);
        const split = copy.copy({ count: 1 });
        const reloaded = Thing.fromJSON(JSON.parse(JSON.stringify(split.toJSON())), { register: false });
        assert.deepEqual(reloaded.metadata.itemValueAnchor, { basePrice: 100, baseLevel: 5 });
        assert.equal(create(tiers[0], 10, reloaded.toJSON()).metadata.value, 150);
    } finally {
        Globals.config = oldConfig;
        Thing.clear();
    }
});

test('unanchored legacy family remains flat until a real observed copy supplies a baseline', () => {
    const Thing = require('../Thing.js');
    const Globals = require('../Globals.js');
    const { materialize } = require('../CanonicalItemFamilyService.js');
    const oldConfig = Globals.config;
    Globals.config = config;
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    const family = { name: 'Legacy Lamp', rarities: [rarity], variants: [{ name: 'Legacy Lamp', rarity,
        itemOrScenery: 'item', description: 'A lamp.', value: 100, unscaledAttributeBonuses: [] }] };
    const flat = materialize({ family, rarity, absoluteLevel: 10, initializeValueAnchor: false, instance: { id: 'legacy-flat', count: 1, metadata: {} }, scaleBonuses: values => values });
    assert.equal(flat.metadata.value, 100);
    assert.equal(flat.metadata.itemValueAnchor, undefined);
    const copy = materialize({ family, rarity, absoluteLevel: 10, instance: { id: 'legacy', count: 1, metadata: { itemValueAnchor: { basePrice: 5, baseLevel: 2 } } }, scaleBonuses: values => values });
    assert.equal(copy.metadata.value, 100);
    assert.equal(copy.metadata.itemValueAnchor.baseLevel, 10);
    assert.equal(copy.metadata.itemValueAnchor.basePrice, 100);
    Globals.config = oldConfig;
    const anchored = withFamilyAnchors(family, [copy]);
    assert.equal(anchored.valueAnchors[rarity].baseLevel, 10);
    assert.equal(anchored.valueAnchors[rarity].basePrice, 100);
});

test('first actual use of an unanchored saved tier commits its observed level for later copies', async () => {
    const Thing = require('../Thing.js');
    const Globals = require('../Globals.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const ItemReuseService = require('../ItemReuseService.js');
    const rarities = Thing.getAllRarityDefinitions().slice(0, 2);
    const tiers = rarities.map(entry => entry.key);
    const oldConfig = Globals.config;
    Thing.clear(); Globals.config = config;
    try {
        const [family] = ItemCatalogue.commitFamilies([{
            name: 'Old Lamp', minimumRarity: tiers[0], maximumRarity: tiers[1], rarities: tiers,
            variants: tiers.map((rarity, i) => ({ name: 'Old Lamp', rarity, itemOrScenery: 'item',
                description: 'A lamp.', value: i ? 200 : 100, unscaledAttributeBonuses: [] })),
            valueAnchors: { [tiers[0]]: { basePrice: 100, baseLevel: 2 } },
        }]);
        const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => { throw new Error('unexpected authoring'); } });
        const first = service.createSession();
        await first.resolve({ name: 'Old Lamp', rarity: tiers[1], identityBound: true, absoluteLevel: 5 });
        first.commit();
        assert.equal(ItemCatalogue.getFamilyById(family.id).valueAnchors[tiers[1]].baseLevel, 5);
        assert.equal(ItemCatalogue.getFamilyById(family.id).valueAnchors[tiers[1]].basePrice, 200);
        const second = service.createSession();
        await second.resolve({ name: 'Old Lamp', rarity: tiers[1], identityBound: true, absoluteLevel: 10 });
        second.commit();
        assert.equal(ItemCatalogue.getFamilyById(family.id).valueAnchors[tiers[1]].baseLevel, 5);
        const { materialize } = require('../CanonicalItemFamilyService.js');
        const copy = materialize({ family: ItemCatalogue.getFamilyById(family.id), rarity: tiers[1], absoluteLevel: 10,
            instance: { id: 'old-lamp', count: 1, metadata: {} }, scaleBonuses: values => values });
        assert.equal(copy.metadata.value, 300);
    } finally { Globals.config = oldConfig; Thing.clear(); }
});

test('new family values are authored at the already known requested level', async () => {
    const Thing = require('../Thing.js');
    const Globals = require('../Globals.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const ItemReuseService = require('../ItemReuseService.js');
    const rarities = Thing.getAllRarityDefinitions().slice(0, 1);
    const rarity = rarities[0].key;
    const oldConfig = Globals.config;
    Thing.clear(); Globals.config = config;
    try {
        const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => ({
            minimumRarity: rarity, maximumRarity: rarity,
            variants: [{ name: 'New Lamp', rarity, itemOrScenery: 'item', description: 'A lamp.', value: 100, unscaledAttributeBonuses: [] }],
        }) });
        const session = service.createSession();
        await session.resolve({ name: 'New Lamp', rarity, absoluteLevel: 5 });
        const [family] = session.commit();
        assert.deepEqual(family.valueAnchors[rarity], { basePrice: 100, baseLevel: 5 });
        const later = service.createSession();
        const item = await later.resolve({ name: 'New Lamp', rarity, identityBound: true, absoluteLevel: 10 });
        assert.equal(item.metadata.value, 150);
    } finally { Globals.config = oldConfig; Thing.clear(); }
});

test('reload preflight rejects an invalid actual-level price before changing families or live items', () => {
    const Globals = require('../Globals.js');
    const oldConfig = Globals.config;
    Globals.config = config;
    const Thing = require('../Thing.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    Thing.clear();
    try {
        const [family] = ItemCatalogue.commitFamilies([{ name: 'Reload Lamp', minimumRarity: rarity, maximumRarity: rarity,
            rarities: [rarity], variants: [{ name: 'Reload Lamp', rarity, itemOrScenery: 'item', description: 'A lamp.', value: 100, unscaledAttributeBonuses: [] }],
            valueAnchors: { [rarity]: { basePrice: 100, baseLevel: 5 } } }]);
        const item = new Thing({ id: 'reload_lamp', name: 'Reload Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 10,
            metadata: { itemFamilyId: family.id, value: 150, itemValueAnchor: { basePrice: 100, baseLevel: 5 } } });
        const beforeItem = item.toJSON(), beforeFamily = ItemCatalogue.getFamilyById(family.id);
        assert.throws(() => ItemCatalogue.prepareValueAnchors([item], { config: { formulas: { items: { value: '6 - level' } } } }), /formulas\.items\.value/);
        assert.deepEqual(item.toJSON(), beforeItem);
        assert.deepEqual(ItemCatalogue.getFamilyById(family.id), beforeFamily);
    } finally { Globals.config = oldConfig; Thing.clear(); }
});

test('runtime rollback hydration preserves exact saved price while normal hydration reprices', () => {
    const Thing = require('../Thing.js');
    const Globals = require('../Globals.js');
    const oldConfig = Globals.config;
    Globals.config = { formulas: { items: { value: 'base_price * 2' } } };
    Thing.clear();
    try {
        const rarity = Thing.getAllRarityDefinitions()[0].key;
        const data = { id: 'rollback_lamp', name: 'Rollback Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 5,
            metadata: { value: 123, itemValueAnchor: { basePrice: 100, baseLevel: 5 } } };
        const restored = Thing.fromJSON(data, { register: false, preserveItemValue: true });
        const normal = Thing.fromJSON(data, { register: false });
        assert.equal(restored.metadata.value, 123);
        assert.equal(normal.metadata.value, 200);
    } finally { Globals.config = oldConfig; Thing.clear(); }
});
