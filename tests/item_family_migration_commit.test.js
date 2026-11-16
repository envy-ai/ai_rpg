'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const Migration = require('../ItemFamilyMigrationService.js');
const { commitReviewedItemFamilyMigration } = require('../ItemFamilyMigrationCommit.js');
const rarities = Thing.getAllRarityDefinitions(), rarity = rarities[0].key;
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });
function fixture({ mixedRarity = false } = {}) {
    Thing.clear(); ItemCatalogue.clear();
    const holder = new Thing({ id: 'migration_holder', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const make = (id, bonus, count) => new Thing({ id, name: 'Migration Lamp', description: 'A lamp.', thingType: 'item', rarity: mixedRarity && id !== 'migration_b' ? rarities[0].label : rarity, level: 2, count, ...(mixedRarity ? { imageId: id === 'migration_a' ? 'mixed-art-a' : 'mixed-art-b' } : {}),
        attributeBonuses: [{ attribute: 'strength', bonus }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus }] });
    const keeper = make('migration_a', 1, 2), merge = make('migration_b', 1, 3), locked = make('migration_c', 2, 4);
    for (const thing of [keeper, merge, locked]) holder.addInventoryItem(thing, { mergeStacks: false });
    const things = new Map([keeper, merge, locked].map(thing => [thing.id, thing]));
    Thing.registerRuntimeRegistry(things);
    const resolveHolder = () => ({ type: 'container', id: holder.id });
    const source = { things, resolveHolder, rarityDefinitions: rarities, gameEpoch: 5, sourceSaveFingerprint: 'save' };
    let draft = Migration.createDraft(Migration.audit(source));
    draft = Migration.setKeeper(draft, draft.groups[0].groupId, keeper.id);
    draft = Migration.setLock(draft, locked.id, true);
    const [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames><item><thingId>${locked.id}</thingId><name>Distinct Lamp</name></item></itemRenames>`);
    if (mixedRarity) draft = Migration.setArtChoice(draft, { familyName: 'Migration Lamp', rarity, imageId: 'mixed-art-b' });
    const chatHistory = [{ kind: 'fixture', itemId: merge.id, description: `The story mentions ${merge.id}.` }];
    const generatedImages = new Map([['art_1', { entityId: merge.id, prompt: 'kept art' }]]);
    const serializeState = () => ({ things: Object.fromEntries([holder, ...Thing.getAll().filter(t => t.id !== holder.id)].map(thing => [thing.id, thing.toJSON()])), chatHistory: structuredClone(chatHistory), generatedImages: Object.fromEntries(generatedImages) });
    const options = { draft, things, chatHistory, generatedImages, serializeState, resolveHolder, getEpoch: () => 5, getSaveFingerprint: () => 'save', scaleBonuses: value => value, thingMutationService: new ThingMutationService() };
    return { holder, keeper, merge, locked, things, draft, chatHistory, generatedImages, options, cleanup() { Thing.unregisterRuntimeRegistry(things); } };
}

for (const existingFamily of [false, true]) test(`selected artwork applies to unbound preserved items with ${existingFamily ? 'an existing family' : 'no family'} and does not repeat review`, () => {
    Thing.clear(); ItemCatalogue.clear();
    if (existingFamily) ItemCatalogue.commitFamilies([{ name: 'Unknown Lamp', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], variants: [{ name: 'Unknown Lamp', description: 'A canonical lamp.', rarity, itemOrScenery: 'item', unscaledAttributeBonuses: [] }] }]);
    const holder = new Thing({ id: 'preserved_holder', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const make = (id, imageId) => new Thing({ id, name: 'Unknown Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 2, count: 1, imageId });
    const first = make('preserved_a', 'art_a'), second = make('preserved_b', 'art_b');
    holder.addInventoryItem(first, { mergeStacks: false }); holder.addInventoryItem(second, { mergeStacks: false });
    const things = new Map([[first.id, first], [second.id, second]]); Thing.registerRuntimeRegistry(things);
    const resolveHolder = () => ({ type: 'container', id: holder.id });
    const source = { things, rarityDefinitions: rarities, resolveHolder, gameEpoch: 5, sourceSaveFingerprint: 'save' };
    const before = [first, second].map(thing => thing.toJSON());
    try {
        const audit = Migration.audit(source);
        assert.equal(audit.required, true);
        let draft = Migration.createDraft(audit);
        assert.equal(draft.groups[0].automaticDisposition, 'preserve');
        draft = Migration.setArtChoice(draft, { familyName: 'Unknown Lamp', rarity, imageId: 'art_b' });
        assert.deepEqual([first, second].map(thing => thing.toJSON()), before);
        const receipt = commitReviewedItemFamilyMigration({ draft, things, chatHistory: [], generatedImages: new Map(),
            serializeState: () => ({ things: Object.fromEntries([holder, first, second].map(thing => [thing.id, thing.toJSON()])) }),
            resolveHolder, getEpoch: () => 5, getSaveFingerprint: () => 'save', scaleBonuses: values => values, thingMutationService: new ThingMutationService() });
        assert.deepEqual([...receipt.preservedThingIds].sort(), [first.id, second.id]);
        for (const thing of [first, second]) {
            assert.equal(thing.name, 'Unknown Lamp'); assert.equal(thing.imageId, 'art_b');
            assert.equal(thing.metadata.containerId, holder.id);
            assert.equal(thing.metadata.itemFamilyId, undefined);
        }
        assert.equal(ItemCatalogue.getFamilies().length, existingFamily ? 1 : 0);
        if (existingFamily) assert.equal(ItemCatalogue.getFamilies()[0].imageByRarity[rarity], 'art_b');
        assert.equal(Migration.audit(source).required, false);
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
});

test('an explicit keeper resolves unknown raw competing designs at their existing level without inventing a family', () => {
    Thing.clear(); ItemCatalogue.clear();
    const left = new Thing({ id: 'unknown_holder_left', name: 'Left Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const right = new Thing({ id: 'unknown_holder_right', name: 'Right Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const make = (id, bonus) => new Thing({ id, name: 'Protein Cube', description: 'A cube.', thingType: 'item', rarity, level: 3, count: 1, imageId: 'shared-art', attributeBonuses: [{ attribute: 'strength', bonus }] });
    const keeper = make('unknown_keeper', 2), other = make('unknown_other', 5);
    left.addInventoryItem(keeper, { mergeStacks: false }); right.addInventoryItem(other, { mergeStacks: false });
    const things = new Map([[keeper.id, keeper], [other.id, other]]); Thing.registerRuntimeRegistry(things);
    const resolveHolder = thing => ({ type: 'container', id: thing.metadata.containerId });
    const source = { things, rarityDefinitions: rarities, resolveHolder, gameEpoch: 5, sourceSaveFingerprint: 'save' };
    const before = [keeper, other].map(thing => thing.toJSON());
    try {
        const audit = Migration.audit(source);
        let draft = Migration.createDraft(audit);
        assert.equal(draft.groups.length, 1);
        assert.equal(draft.groups[0].requiresKeeperChoice, true);
        assert.ok(draft.groups[0].members.every(member => !member.rawTemplate));
        draft = Migration.setKeeper(draft, draft.groups[0].groupId, keeper.id);
        assert.deepEqual([keeper, other].map(thing => thing.toJSON()), before);
        commitReviewedItemFamilyMigration({ draft, things, chatHistory: [], generatedImages: new Map(),
            serializeState: () => ({ things: Object.fromEntries([left, right, keeper, other].map(thing => [thing.id, thing.toJSON()])) }),
            resolveHolder, getEpoch: () => 5, getSaveFingerprint: () => 'save', scaleBonuses: values => values, thingMutationService: new ThingMutationService() });
        assert.equal(Thing.getById(keeper.id), keeper); assert.equal(Thing.getById(other.id), other);
        assert.deepEqual(other.attributeBonuses, keeper.attributeBonuses);
        assert.equal(keeper.name, 'Protein Cube'); assert.equal(other.name, 'Protein Cube');
        assert.equal(keeper.level, 3); assert.equal(other.level, 3);
        assert.equal(keeper.metadata.containerId, left.id); assert.equal(other.metadata.containerId, right.id);
        assert.equal(keeper.metadata.itemFamilyId, undefined); assert.equal(other.metadata.itemFamilyId, undefined);
        assert.equal(other.imageId, before[1].imageId);
        assert.deepEqual(other.toJSON().unscaledAttributeBonuses, before[1].unscaledAttributeBonuses);
        assert.equal(ItemCatalogue.getFamilies().length, 0);
        assert.equal(Migration.audit(source).required, false, 'resolved unknown-raw conflict must not ask again');
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
});

test('saved title-case and key rarities review together and commit using the canonical tier', () => {
    const f = fixture({ mixedRarity: true });
    try {
        const before = [f.keeper, f.merge, f.locked].map(thing => thing.toJSON());
        assert.deepEqual(before.map(thing => thing.rarity), [rarities[0].label, rarity, rarities[0].label]);
        assert.equal(f.draft.groups.length, 1);
        assert.equal(f.draft.groups[0].rarity, rarity);
        assert.deepEqual([f.keeper, f.merge, f.locked].map(thing => thing.toJSON()), before, 'review does not rewrite saved Things');
        const receipt = commitReviewedItemFamilyMigration(f.options);
        assert.equal(f.keeper.count, 5);
        assert.deepEqual(receipt.retiredThingIds, [f.merge.id]);
        assert.equal(f.keeper.rarity, rarity);
        assert.equal(f.keeper.imageId, 'mixed-art-b');
        assert.equal(f.locked.name, 'Distinct Lamp');
        assert.equal(f.locked.rarity, rarity);
        const { assertCanonicalCandidate } = require('../CanonicalItemFamilyService.js');
        const { materialize } = require('../CanonicalItemFamilyService.js');
        const lockedFamily = ItemCatalogue.getFamilies().find(family => family.name === f.locked.name);
        const expected = Thing.fromJSON(materialize({ family: lockedFamily, rarity: f.locked.rarity, absoluteLevel: f.locked.level, instance: f.locked.toJSON(), scaleBonuses: values => values }), { register: false });
        assert.deepEqual(ItemCatalogue.blueprintFrom(f.locked), ItemCatalogue.blueprintFrom(expected));
        for (const thing of [f.keeper, f.locked]) assert.doesNotThrow(() => assertCanonicalCandidate({ thing, candidate: thing, scaleBonuses: values => values }));
        assert.equal(ItemCatalogue.getFamilies().find(family => family.name === 'Migration Lamp').variants[0].rarity, rarity);
        assert.equal(ItemCatalogue.getFamilies().find(family => family.name === 'Migration Lamp').imageByRarity[rarity], 'mixed-art-b');
    } finally { f.cleanup(); }
});

test('reviewed commit merges only local unlocked stacks and renames locked ID without changing its mechanics', () => {
    const f = fixture(); const lockedBefore = f.locked.toJSON();
    try {
        const receipt = commitReviewedItemFamilyMigration(f.options);
        assert.equal(f.keeper.count, 5); assert.equal(Thing.getById(f.merge.id), null);
        assert.equal(Thing.getById(f.locked.id), f.locked); assert.equal(f.locked.name, 'Distinct Lamp'); assert.equal(f.locked.count, 4);
        assert.deepEqual(f.locked.attributeBonuses, lockedBefore.attributeBonuses);
        assert.deepEqual(f.holder.getInventoryItems().map(item => item.id).sort(), [f.keeper.id, f.locked.id]);
        assert.deepEqual(receipt.retiredThingIds, [f.merge.id]);
        assert.equal(f.chatHistory[0].itemId, f.keeper.id);
        assert.deepEqual(f.generatedImages.get('art_1'), { entityId: f.keeper.id, prompt: 'kept art' });
        assert.equal(f.chatHistory[0].description, `The story mentions ${f.merge.id}.`);
    } finally { f.cleanup(); }
});

test('migration commit failure rolls back own Things, exact IDs, counts, holder, references and catalogue', () => {
    const f = fixture();
    const before = [f.keeper, f.merge, f.locked].map(thing => thing.toJSON());
    const catalogue = ItemCatalogue.toJSON(), chat = structuredClone(f.chatHistory);
    const service = f.options.thingMutationService; let calls = 0;
    const commitUpdate = service.commitUpdate.bind(service);
    service.commitUpdate = (...args) => { if (++calls === 2) throw new Error('injected update failure'); return commitUpdate(...args); };
    try {
        assert.throws(() => commitReviewedItemFamilyMigration(f.options), /injected update failure/);
        assert.deepEqual([f.keeper, f.merge, f.locked].map(thing => thing.toJSON()), before);
        assert.deepEqual(f.holder.getInventoryItems().map(item => item.id).sort(), before.map(item => item.id).sort());
        assert.deepEqual(ItemCatalogue.toJSON(), catalogue); assert.deepEqual(f.chatHistory, chat);
    } finally { f.cleanup(); }
});

test('draft from a previous runtime epoch cannot commit even when item contents match', () => {
    const f = fixture(); const before = [f.keeper, f.merge, f.locked].map(thing => thing.toJSON());
    try {
        assert.throws(() => commitReviewedItemFamilyMigration({ ...f.options, getEpoch: () => 6 }), /epoch|sourceFingerprint|changed/i);
        assert.deepEqual([f.keeper, f.merge, f.locked].map(thing => thing.toJSON()), before);
        assert.equal(ItemCatalogue.getFamilies().length, 0);
    } finally { f.cleanup(); }
});

test('image reference write failure restores the image, merged source identity and catalogue', () => {
    const f = fixture();
    f.chatHistory.push({ content: 'Unchanged narrative', metadata: { salvageRecoveredItemIds: [f.keeper.id, f.merge.id] } });
    const historyBefore = structuredClone(f.chatHistory);
    const holderOrder = f.holder.getInventoryItems().map(item => item.id);
    const holderUpdated = f.holder.toJSON().lastUpdated;
    const before = structuredClone(f.generatedImages.get('art_1'));
    const originalSet = f.generatedImages.set.bind(f.generatedImages);
    let failed = false;
    f.generatedImages.set = (id, value) => {
        originalSet(id, value);
        if (!failed) { failed = true; throw new Error('image reference write failed'); }
        return f.generatedImages;
    };
    try {
        assert.throws(() => commitReviewedItemFamilyMigration(f.options), /image reference write failed/);
        assert.equal(failed, true);
        assert.deepEqual(f.generatedImages.get('art_1'), before);
        assert.deepEqual(f.chatHistory, historyBefore);
        assert.equal(Thing.getById(f.merge.id), f.merge);
        assert.deepEqual(f.holder.getInventoryItems().map(item => item.id), holderOrder);
        assert.equal(f.holder.toJSON().lastUpdated, holderUpdated);
        assert.equal(f.keeper.count, 2);
        assert.equal(ItemCatalogue.getFamilies().length, 0);
    } finally { f.cleanup(); }
});


test('draft from a different source save fingerprint is rejected before mutation', () => {
    const f = fixture(); const before = [f.keeper, f.merge, f.locked].map(thing => thing.toJSON());
    try {
        assert.throws(() => commitReviewedItemFamilyMigration({ ...f.options, getSaveFingerprint: () => 'other-save' }), /sourceFingerprint|changed/i);
        assert.deepEqual([f.keeper, f.merge, f.locked].map(thing => thing.toJSON()), before);
        assert.equal(ItemCatalogue.getFamilies().length, 0);
    } finally { f.cleanup(); }
});

test('failure after physical merge revives the same original source object and exact holder state', () => {
    const f = fixture();
    const before = [f.keeper, f.merge, f.locked].map(thing => thing.toJSON());
    const has = f.holder.hasInventoryItem.bind(f.holder); let injected = false;
    f.holder.hasInventoryItem = id => {
        if (!injected && Thing.getById(f.merge.id) === null) { injected = true; throw new Error('post-merge verification failure'); }
        return has(id);
    };
    try {
        assert.throws(() => commitReviewedItemFamilyMigration(f.options), /post-merge verification failure/);
        assert.equal(injected, true);
        assert.equal(Thing.getById(f.merge.id), f.merge);
        assert.equal(f.things.get(f.merge.id), f.merge);
        assert.deepEqual([f.keeper, f.merge, f.locked].map(thing => thing.toJSON()), before);
        assert.deepEqual(f.holder.getInventoryItems().map(item => item.id).sort(), before.map(item => item.id).sort());
    } finally { f.cleanup(); }
});

function legacyFamilyFixture({ customFlag = false, conflictingLevel = false } = {}) {
    Thing.clear(); ItemCatalogue.clear();
    const name = 'Circuit Board';
    const variant = { name, description: 'A circuit board.', shortDescription: 'A board.', itemOrScenery: 'item', thingType: 'item', type: 'Crafting Material',
        slot: 'N/A', rarity, value: 150, weight: 0.2, properties: 'Useful', relativeLevel: 0, count: 1,
        attributeBonuses: [{ attribute: 'intelligence', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'intelligence', bonus: 1 }],
        causeStatusEffectOnTarget: null, causeStatusEffectOnEquipper: null, isVehicle: false, isCraftingStation: false, isProcessingStation: false,
        isHarvestable: false, isSalvageable: true, isContainer: false, requiresCheckToOpen: false, hiddenFromPlayer: false, discoveryDifficulty: null,
        containerContents: [], moduleSlots: [], installedModuleIds: [] };
    const [family] = ItemCatalogue.commitFamilies([{ name, minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], variants: [variant] }]);
    const holder = new Thing({ id: 'legacy_family_holder', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const make = (id, level, bonus, flags = []) => new Thing({ id, name, description: 'A circuit board.', shortDescription: 'A board.', thingType: 'item', itemTypeDetail: 'Crafting Material',
        rarity, level, count: 1, flags, isSalvageable: true, attributeBonuses: [{ attribute: 'intelligence', bonus }], unscaledAttributeBonuses: [{ attribute: 'intelligence', bonus }],
        metadata: { value: 150, weight: 0.2, properties: 'Useful' } });
    const keeper = make('board_keeper', 2, 1, customFlag ? ['custom_flag'] : []), competitor = make('board_other', 2, 3);
    const all = [keeper, competitor];
    if (conflictingLevel) all.push(make('board_level3_keeper', 3, 2), make('board_level3_other', 3, 4));
    for (const thing of all) holder.addInventoryItem(thing, { mergeStacks: false });
    const things = new Map(all.map(thing => [thing.id, thing])); Thing.registerRuntimeRegistry(things);
    const resolveHolder = () => ({ type: 'container', id: holder.id });
    const source = { things, resolveHolder, rarityDefinitions: rarities, gameEpoch: 5, sourceSaveFingerprint: 'save' };
    let draft = Migration.createDraft(Migration.audit(source));
    for (const group of draft.groups) draft = Migration.setKeeper(draft, group.groupId, group.level === 2 ? keeper.id : 'board_level3_keeper');
    const serializeState = () => ({ things: Object.fromEntries([holder, ...all].map(thing => [thing.id, thing.toJSON()])) });
    return { family, holder, keeper, competitor, all, things, draft, options: { draft, things, chatHistory: [], generatedImages: new Map(), serializeState, resolveHolder,
        getEpoch: () => 5, getSaveFingerprint: () => 'save', scaleBonuses: values => values, thingMutationService: new ThingMutationService() },
        cleanup() { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); } };
}

test('native migration accepts equivalent legacy family scaffolding and adds its observed anchor', () => {
    const Globals = require('../Globals.js');
    const oldConfig = Globals.config;
    Globals.config = { formulas: { items: { value: 'base_price * (5 + level) / (5 + base_level)' } } };
    const f = legacyFamilyFixture(); const familyBefore = structuredClone(f.family), original = f.all.map(thing => thing.toJSON());
    try {
        const receipt = commitReviewedItemFamilyMigration(f.options);
        assert.deepEqual(ItemCatalogue.getFamilyById(f.family.id), { ...familyBefore, valueAnchors: { [rarity]: { basePrice: 150, baseLevel: 2 } } });
        assert.equal(f.keeper.name, 'Circuit Board');
        assert.equal(f.keeper.metadata.itemFamilyId, f.family.id);
        assert.equal(f.keeper.isSalvageable, true);
        assert.ok(receipt.originalThingIds.includes(f.keeper.id));
        assert.equal(original[0].flags.includes('salvageable'), true);
    } finally { f.cleanup(); Globals.config = oldConfig; }
});

for (const variant of ['different-level-stats', 'custom-flag']) test(`native migration rejects genuinely different ${variant} without touching source or family`, () => {
    const f = legacyFamilyFixture({ customFlag: variant === 'custom-flag', conflictingLevel: variant === 'different-level-stats' });
    const before = f.all.map(thing => thing.toJSON()), familyBefore = structuredClone(f.family), catalogueBefore = structuredClone(ItemCatalogue.toJSON());
    try {
        assert.throws(() => commitReviewedItemFamilyMigration(f.options), error => /groups\..*keeperThingId/i.test(error.message) && /compatible|mechanic|template|family/i.test(error.message));
        assert.deepEqual(f.all.map(thing => thing.toJSON()), before);
        assert.deepEqual(ItemCatalogue.getFamilyById(f.family.id), familyBefore);
        assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
    } finally { f.cleanup(); }
});

for (const mode of ['pending seeds', 'hydrated contents']) for (const rollback of [false, true]) test(`observed keeper promotion preserves ${mode}${rollback ? ' and rolls back on update failure' : ' across the cohort'}`, () => {
    Thing.clear(); ItemCatalogue.clear();
    const holders = [0, 1, 2].map(index => new Thing({ id: `promote_holder_${index}`, name: `Holder ${index}`, description: 'A holder.', thingType: 'item', isContainer: true }));
    const make = (id, bonus, isContainer = false) => new Thing({ id, name: 'Sea Salt', description: 'Salt.', thingType: 'item', rarity, level: 3, count: 1, isContainer, flags: id === 'promote_keeper' ? ['custom_keeper_flag'] : [],
        attributeBonuses: [{ attribute: 'strength', bonus }] });
    const keeper = make('promote_keeper', 1), source = make('promote_source', 2, true), empty = make('promote_empty', 3);
    const child = new Thing({ id: 'promote_child', name: 'Spice', description: 'A spice.', thingType: 'item', rarity, level: 1 });
    if (mode === 'pending seeds') source.containerContents = [{ name: 'Unopened Spice', count: 2 }];
    else source.addInventoryItem(child, { mergeStacks: false });
    [keeper, source, empty].forEach((item, index) => holders[index].addInventoryItem(item, { mergeStacks: false }));
    const entries = [keeper, source, empty, ...(mode === 'hydrated contents' ? [child] : [])];
    const things = new Map(entries.map(thing => [thing.id, thing])); Thing.registerRuntimeRegistry(things);
    const resolveHolder = thing => ({ type: 'container', id: thing.metadata.containerId });
    const auditOptions = { things, rarityDefinitions: rarities, resolveHolder, gameEpoch: 5, sourceSaveFingerprint: 'save' };
    let draft = Migration.createDraft(Migration.audit(auditOptions));
    const group = draft.groups.find(g => g.originalName === 'Sea Salt');
    draft = Migration.setKeeper(draft, group.groupId, keeper.id);
    const before = entries.map(item => item.toJSON()), catalogueBefore = ItemCatalogue.toJSON();
    const mutation = new ThingMutationService(), update = mutation.commitUpdate.bind(mutation); let calls = 0;
    if (rollback) mutation.commitUpdate = (...args) => { if (++calls === 2) throw new Error('container promotion injected failure'); return update(...args); };
    const commit = () => commitReviewedItemFamilyMigration({ draft, things, chatHistory: [], generatedImages: new Map(),
        serializeState: () => ({ things: Object.fromEntries([...holders, ...entries].map(item => [item.id, item.toJSON()])) }),
        resolveHolder, getEpoch: () => 5, getSaveFingerprint: () => 'save', scaleBonuses: values => values, thingMutationService: mutation });
    try {
        assert.deepEqual(entries.map(item => item.toJSON()), before, 'review must not mutate live records');
        if (rollback) {
            assert.throws(commit, /container promotion injected failure/);
            assert.deepEqual(entries.map(item => item.toJSON()), before);
            assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
        } else {
            commit();
            for (const item of [keeper, source, empty]) { assert.equal(item.isContainer, true); assert.ok(item.toJSON().flags.includes('custom keeper flag'), `${item.id}: ${JSON.stringify(item.toJSON().flags)}`); assert.ok(item.toJSON().flags.includes('container')); }
            assert.deepEqual(source.containerContents, before[1].containerContents);
            assert.deepEqual(source.containedThingIds, before[1].containedThingIds);
            assert.equal(Thing.getById(source.id), source);
            if (mode === 'hydrated contents') { assert.equal(Thing.getById(child.id), child); assert.equal(child.metadata.containerId, source.id); }
            assert.deepEqual([keeper, source, empty].map(item => item.metadata.containerId), holders.map(holder => holder.id));
        }
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
});

test('a locked container with contents does not promote unlocked observed keeper designs', () => {
    Thing.clear(); ItemCatalogue.clear();
    const holders = [0, 1, 2].map(index => new Thing({ id: `locked_promote_holder_${index}`, name: `Holder ${index}`, description: 'A holder.', thingType: 'item', isContainer: true }));
    const make = (id, bonus, extra = {}) => new Thing({ id, name: 'Locked Salt', description: 'Salt.', thingType: 'item', rarity, level: 3, count: 1, attributeBonuses: [{ attribute: 'strength', bonus }], ...extra });
    const keeper = make('locked_promote_keeper', 1), other = make('locked_promote_other', 2), locked = make('locked_promote_contents', 3, { isContainer: true, containerContents: [{ name: 'Spice', count: 1 }] });
    const entries = [keeper, other, locked]; entries.forEach((item, index) => holders[index].addInventoryItem(item, { mergeStacks: false }));
    const things = new Map(entries.map(thing => [thing.id, thing])); Thing.registerRuntimeRegistry(things);
    const resolveHolder = thing => ({ type: 'container', id: thing.metadata.containerId });
    let draft = Migration.createDraft(Migration.audit({ things, rarityDefinitions: rarities, resolveHolder, gameEpoch: 5, sourceSaveFingerprint: 'save' }));
    draft = Migration.setKeeper(draft, draft.groups[0].groupId, keeper.id);
    draft = Migration.setLock(draft, locked.id, true);
    const [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, '<itemRenames><item><thingId>locked_promote_contents</thingId><name>Locked Salt Jar</name></item></itemRenames>');
    const before = locked.toJSON();
    try {
        commitReviewedItemFamilyMigration({ draft, things, chatHistory: [], generatedImages: new Map(),
            serializeState: () => ({ things: Object.fromEntries([...holders, ...entries].map(item => [item.id, item.toJSON()])) }),
            resolveHolder, getEpoch: () => 5, getSaveFingerprint: () => 'save', scaleBonuses: values => values, thingMutationService: new ThingMutationService() });
        assert.equal(keeper.isContainer, false); assert.equal(other.isContainer, false);
        assert.equal(locked.isContainer, true); assert.deepEqual(locked.containerContents, before.containerContents);
        assert.equal(locked.metadata.containerId, holders[2].id);
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
});

test('salvage history IDs redirect exactly and retain duplicate output positions', () => {
    const f = fixture();
    f.chatHistory.push({ content: `Narrative mentions ${f.merge.id}.`, metadata: { salvageRecoveredItemIds: [f.keeper.id, f.merge.id] } });
    try {
        const receipt = commitReviewedItemFamilyMigration(f.options);
        assert.deepEqual(receipt.retiredThingIds, [f.merge.id]);
        assert.deepEqual(f.chatHistory[1].metadata.salvageRecoveredItemIds, [f.keeper.id, f.keeper.id]);
        assert.equal(f.chatHistory[1].content, `Narrative mentions ${f.merge.id}.`);
    } finally { f.cleanup(); }
});

test('unsafe optional merge stays separate while reviewed normalization and artwork complete', () => {
    const f = fixture();
    f.chatHistory.push({ content: `Narrative mentions ${f.merge.id}.`, metadata: { customThingReference: f.merge.id } });
    try {
        const receipt = commitReviewedItemFamilyMigration(f.options);
        assert.equal(Thing.getById(f.merge.id), f.merge);
        assert.equal(f.keeper.count, 2); assert.equal(f.merge.count, 3);
        assert.equal(f.locked.name, 'Distinct Lamp');
        assert.equal(f.chatHistory[1].metadata.customThingReference, f.merge.id);
        assert.ok(receipt.unmergedPartitions.some(value => value.sourceThingIds.includes(f.merge.id) && /customThingReference/.test(value.field)));
    } finally { f.cleanup(); }
});

test('an unexpected reference index failure is not treated as a safe optional merge refusal', () => {
    const f = fixture();
    const before = [f.keeper, f.merge, f.locked].map(value => value.toJSON());
    const source = { things: f.things, rarityDefinitions: rarities, resolveHolder: f.options.resolveHolder, gameEpoch: 5, sourceSaveFingerprint: 'save' };
    try {
        assert.throws(() => Migration.prepareCommit(f.draft, { ...source, scaleBonuses: value => value,
            referenceIndex: { prepareRedirects() { throw new Error('index malfunction'); }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } }), /index malfunction/);
        assert.deepEqual([f.keeper, f.merge, f.locked].map(value => value.toJSON()), before);
    } finally { f.cleanup(); }
});

for (const mode of ['location', 'actor', 'barter']) test(`post-merge rollback restores exact ${mode} ledger order`, () => require('./helpers/needBarFixtures.js').withTempPlayerEnvironment({ prefix: `migration-order-${mode}-` }, () => {
    const Player = require('../Player.js'), Location = require('../Location.js'), Region = require('../Region.js');
    Thing.clear(); ItemCatalogue.clear(); Player.clearRuntimeRegistries(); Location.clear(); Region.clear();
    new Region({ id: 'order_region', name: 'Region', description: 'A region.' });
    const location = new Location({ id: 'order_location', name: 'Room', description: 'A room.', regionId: 'order_region' });
    const actor = new Player({ id: 'order_actor', name: 'Actor', isNPC: mode === 'barter' });
    const make = (id, name) => new Thing({ id, name, description: 'An item.', thingType: 'item', rarity, level: 2,
        attributeBonuses: [{ attribute: 'strength', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }] });
    const first = make('order_a', 'Shared'), middle = make('order_b', 'Shared'), last = make('order_c', 'Different');
    const entries = [first, middle, last];
    for (const item of entries) {
        if (mode === 'location') location.addThingId(item.id, { mergeStacks: false });
        else if (mode === 'barter') actor.addBarterInventoryItem(item);
        else actor.addInventoryItem(item, { mergeStacks: false });
    }
    const ledger = () => mode === 'location' ? location.thingIds : (mode === 'barter' ? actor.getBarterInventoryItems() : actor.getInventoryItems()).map(item => item.id);
    const originalOrder = ledger(), before = entries.map(item => item.toJSON());
    const holderUpdated = (mode === 'location' ? location : actor).toJSON().lastUpdated;
    const things = new Map(entries.map(item => [item.id, item])); Thing.registerRuntimeRegistry(things);
    const holder = mode === 'location' ? {type:'location',id:location.id} : {type:mode === 'barter' ? 'barter' : 'player',id:actor.id};
    const resolveHolder = () => holder;
    const audit = Migration.audit({ things, rarityDefinitions: rarities, resolveHolder, gameEpoch: 1, sourceSaveFingerprint: 'save' });
    const draft = Migration.createDraft(audit), chatHistory = [{ metadata: { salvageRecoveredItemIds: [middle.id] } }];
    const generatedImages = new Map([['order_art', { entityId: middle.id }]]), set = generatedImages.set.bind(generatedImages); let failed = false;
    generatedImages.set = (key, value) => { set(key, value); if (!failed) { failed = true; throw new Error('late image failure'); } return generatedImages; };
    const serializeState = () => ({ things: Object.fromEntries(entries.map(item => [item.id, item.toJSON()])),
        players: mode === 'location' ? {} : { [actor.id]: { id: actor.id, isNPC: mode === 'barter', inventory: mode === 'actor' ? ledger() : [], barterInventory: mode === 'barter' ? ledger() : [] } },
        gameWorld: { locations: mode === 'location' ? { [location.id]: { thingIds: ledger() } } : {} }, chatHistory: structuredClone(chatHistory), generatedImages: Object.fromEntries(generatedImages) });
    try {
        assert.throws(() => commitReviewedItemFamilyMigration({ draft, things, chatHistory, generatedImages, serializeState, resolveHolder,
            getEpoch: () => 1, getSaveFingerprint: () => 'save', scaleBonuses: values => values, thingMutationService: new ThingMutationService() }), /late image failure/);
        assert.equal(failed, true); assert.deepEqual(ledger(), originalOrder); assert.equal(Thing.getById(middle.id), middle);
        assert.equal((mode === 'location' ? location : actor).toJSON().lastUpdated, holderUpdated);
        assert.deepEqual(entries.map(item => item.toJSON()), before); assert.deepEqual(chatHistory[0].metadata.salvageRecoveredItemIds, [middle.id]);
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); Player.clearRuntimeRegistries(); Location.clear(); Region.clear(); }
}));

test('native migration merges source in one staged context batch and rolls back without publication on failure', () => {
    const Globals = require('../Globals.js');
    const old = { ready: Globals.contextPublicationReady, capture: Globals.captureContextBefore, release: Globals.releaseContextBefore,
        append: Globals.appendContextUpdate, scope: Globals.resolveContextEntityScope };
    const run = fail => {
        Globals.contextPublicationReady = false;
        const f = fixture();
        Globals.rotateContextRuntime(`migration_world_${fail}`, { projectChange: () => ({ components: [] }) });
        Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
        Globals.contextPublicationReady = true;
        Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
        Globals.resolveContextEntityScope = () => ({ kind: 'holder', holderId: f.holder.id });
        const batches = []; Globals.appendContextUpdate = input => { batches.push(input.changes); return { disposition: 'appended', revision: 1 }; };
        try {
            const before = f.merge.toJSON();
            if (fail) {
                const has = f.holder.hasInventoryItem.bind(f.holder); let injected = false;
                f.holder.hasInventoryItem = id => {
                    if (!injected && Thing.getById(f.merge.id) === null) { injected = true; throw new Error('post-merge failure'); }
                    return has(id);
                };
                assert.throws(() => commitReviewedItemFamilyMigration(f.options), /post-merge failure/);
                assert.deepEqual(f.merge.toJSON(), before);
                assert.equal(batches.length, 0);
            } else {
                commitReviewedItemFamilyMigration(f.options);
                assert.equal(batches.length, 1);
                assert.equal(batches[0].some(change => change.type === 'entity' && change.id === f.merge.id), false);
                assert.ok(batches[0].some(change => change.type === 'remove' && change.id === f.merge.id));
                assert.ok(batches[0].some(change => change.type === 'entity' && change.id === f.keeper.id));
            }
        } finally { f.cleanup(); }
    };
    try { run(false); run(true); }
    finally {
        Globals.contextPublicationReady = old.ready; Globals.captureContextBefore = old.capture; Globals.releaseContextBefore = old.release;
        Globals.appendContextUpdate = old.append; Globals.resolveContextEntityScope = old.scope;
    }
});
