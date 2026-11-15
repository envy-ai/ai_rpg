'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const migrationMutation = new ThingMutationService();
const migrationAdapters = { scaleBonuses: values => values, validateAutomaticCandidate: candidate => migrationMutation.validateCandidate(Thing.fromJSON(candidate, { register: false }), { operation: 'migration-test' }) };
const Location = require('../Location.js');
const Region = require('../Region.js');
const { registerItemFamilyMigrationApiRoutes } = require('../ItemFamilyMigrationApi.js');

test('persisted review resumes unchanged after runtime reload, but changed source rejects without erasing choices', async () => {
    const priorLoaded = Globals.gameLoaded; Globals.gameLoaded = true;
    Thing.clear(); ItemCatalogue.clear();
    const region = new Region({ id: 'migration_region', name: 'Region', description: 'A region.' });
    const location = new Location({ id: 'migration_room', name: 'Room', description: 'A room.', regionId: region.id });
    const thing = new Thing({ id: 'review_item', name: 'Lamp', description: 'A lamp.', thingType: 'item', rarity: Thing.getAllRarityDefinitions()[0].key, level: 2, count: 1 });
    location.addThingId(thing.id);
    let epoch = 5;
    const routes = new Map(); const app = {};
    for (const method of ['get', 'post', 'put', 'delete']) app[method] = (path, handler) => routes.set(`${method}:${path}`, handler);
    registerItemFamilyMigrationApiRoutes(app, { getEpoch: () => epoch, promptEnv: {}, parseXMLTemplate() {}, prepareBasePromptContext() {}, commitDraft() {}, ...migrationAdapters });
    const call = async (method, path, body = {}, params = {}) => {
        const result = { status: 200 }; const res = { set() { return this; }, status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; } };
        await routes.get(`${method}:${path}`)({ body, params }, res); return result;
    };
    try {
        const initial = await call('post', '/api/item-families/migration/draft');
        assert.equal(initial.status, 200, initial.body.error);
        const locked = await call('put', '/api/item-families/migration/draft/locks/:thingId', { locked: true }, { thingId: thing.id });
        assert.equal(locked.status, 200, locked.body.error);
        const legacy = structuredClone(locked.body.draft);
        for (const group of legacy.groups) { delete group.requiresKeeperChoice; delete group.automaticDisposition; }
        ItemCatalogue.setMigrationDraft(legacy);
        const storedBeforeAudit = structuredClone(ItemCatalogue.getMigrationDraft());
        const auditView = await call('get', '/api/item-families/migration');
        assert.equal(auditView.status, 200, auditView.body.error);
        assert.equal(auditView.body.draft.groups[0].requiresKeeperChoice, false);
        assert.equal(auditView.body.draft.groups[0].members[0].locked, true);
        assert.equal(auditView.body.draft.sourceFingerprint, legacy.sourceFingerprint);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), storedBeforeAudit, 'read-only audit must not rewrite the saved draft');
        const saved = JSON.parse(JSON.stringify(ItemCatalogue.toJSON()));
        ItemCatalogue.clear(); ItemCatalogue.hydrate(saved); epoch = 6;
        const resumed = await call('post', '/api/item-families/migration/draft');
        assert.equal(resumed.status, 200, resumed.body.error);
        assert.equal(resumed.body.draft.id, locked.body.draft.id);
        assert.equal(resumed.body.draft.gameEpoch, 6);
        assert.equal(resumed.body.draft.groups[0].members[0].locked, true);
        thing.description = 'Changed outside review.';
        const before = ItemCatalogue.getMigrationDraft();
        const stale = await call('post', '/api/item-families/migration/draft');
        assert.notEqual(stale.status, 200);
        assert.match(stale.body.error, /stale|changed/i);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), before);
        const obsolete = await call('delete', '/api/item-families/migration/draft', { draftId: before.id, sourceFingerprint: 'old-fingerprint' });
        assert.notEqual(obsolete.status, 200);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), before);
        const discarded = await call('delete', '/api/item-families/migration/draft', { draftId: before.id, sourceFingerprint: before.sourceFingerprint });
        assert.equal(discarded.status, 200, discarded.body.error);
        assert.equal(ItemCatalogue.getMigrationDraft(), null);
        const replacement = await call('post', '/api/item-families/migration/draft');
        assert.equal(replacement.status, 200, replacement.body.error);
        assert.notEqual(replacement.body.draft.id, before.id);
        const lateDelete = await call('delete', '/api/item-families/migration/draft', { draftId: before.id, sourceFingerprint: before.sourceFingerprint });
        assert.notEqual(lateDelete.status, 200);
        assert.equal(ItemCatalogue.getMigrationDraft().id, replacement.body.draft.id);
    } finally {
        Globals.gameLoaded = priorLoaded; Thing.clear(); ItemCatalogue.clear();
        for (const loc of Location.getAll()) Location.removeFromIndex(loc); Region.clear();
    }
});

async function backgroundArtFixture() {
    const priorLoaded = Globals.gameLoaded; Globals.gameLoaded = true;
    Thing.clear(); ItemCatalogue.clear();
    new Region({ id: 'art_rebase_region', name: 'Region', description: 'A region.' });
    const location = new Location({ id: 'art_rebase_room', name: 'Room', description: 'A room.', regionId: 'art_rebase_region' });
    const make = (id, name, bonus, imageId) => new Thing({ id, name, description: 'A device.', thingType: 'item', rarity: Thing.getAllRarityDefinitions()[0].key, level: 2, count: 1, imageId,
        attributeBonuses: [{ attribute: 'strength', bonus }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus }] });
    const selected = make('rebase_a', 'Alpha Device', 1, 'alpha_art_a'), competitor = make('rebase_b', 'Alpha Device', 2, 'alpha_art_b');
    const pending = make('rebase_pending', 'Beta Device', 1, null), existing = make('rebase_existing', 'Beta Device', 1, 'beta_old_art');
    const pending2 = make('rebase_pending_two', 'Gamma Device', 1, null);
    existing.imagePrompt = 'Original prompt';
    for (const thing of [selected, competitor, pending, existing, pending2]) location.addThingId(thing.id, { mergeStacks: false });
    const routes = new Map(), app = {};
    for (const method of ['get', 'post', 'put', 'delete']) app[method] = (path, handler) => routes.set(`${method}:${path}`, handler);
    registerItemFamilyMigrationApiRoutes(app, { getEpoch: () => 9, promptEnv: {}, parseXMLTemplate() {}, prepareBasePromptContext() {}, commitDraft() {}, ...migrationAdapters });
    const call = async (method, path, body = {}, params = {}) => {
        const result = { status: 200 }, res = { set() { return this; }, status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; } };
        await routes.get(`${method}:${path}`)({ body, params }, res); return result;
    };
    const initial = await call('post', '/api/item-families/migration/draft');
    assert.equal(initial.status, 200, initial.body.error);
    const alpha = initial.body.draft.groups.find(group => group.originalName === 'Alpha Device');
    const keeper = await call('put', '/api/item-families/migration/draft/groups/:groupId', { keeperThingId: selected.id }, { groupId: alpha.groupId });
    assert.equal(keeper.status, 200, keeper.body.error);
    const art = await call('post', '/api/item-families/migration/draft/art', { familyName: 'Alpha Device', rarity: selected.rarity, imageId: selected.imageId });
    assert.equal(art.status, 200, art.body.error);
    return { call, location, selected, competitor, pending, pending2, existing, stored: structuredClone(ItemCatalogue.getMigrationDraft()), cleanup() {
        Globals.gameLoaded = priorLoaded; Thing.clear(); ItemCatalogue.clear();
        for (const loc of Location.getAll()) Location.removeFromIndex(loc); Region.clear();
    } };
}

test('background image completion rebases a read-only review and persists only on explicit resume', async () => {
    const f = await backgroundArtFixture();
    try {
        f.pending.imagePrompt = 'A generated image prompt.';
        f.pending.imageId = 'beta_new_art';
        const view = await f.call('get', '/api/item-families/migration');
        assert.equal(view.status, 200, view.body.error);
        assert.ok(!view.body.blockingIssues.some(issue => issue.field === 'draft.sourceFingerprint'));
        assert.equal(view.body.draft.id, f.stored.id);
        assert.equal(view.body.draft.groups.find(group => group.originalName === 'Alpha Device').keeperThingId, f.selected.id);
        assert.deepEqual(view.body.draft.artSelections, f.stored.artSelections);
        const newConflict = view.body.draft.artConflicts.find(conflict => conflict.familyName === 'Beta Device');
        assert.ok(newConflict);
        assert.deepEqual(newConflict.choices.map(choice => choice.imageId).sort(), ['beta_new_art', 'beta_old_art']);
        assert.ok(!newConflict.selectedImageId);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), f.stored, 'GET must not persist its rebase');
        const resumed = await f.call('post', '/api/item-families/migration/draft');
        assert.equal(resumed.status, 200, resumed.body.error);
        assert.equal(resumed.body.draft.id, f.stored.id);
        assert.equal(resumed.body.draft.groups.find(group => group.originalName === 'Alpha Device').keeperThingId, f.selected.id);
        assert.deepEqual(resumed.body.draft.artSelections, f.stored.artSelections);
        assert.ok(resumed.body.draft.artConflicts.find(conflict => conflict.familyName === 'Beta Device'));
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), resumed.body.draft);
        assert.notEqual(resumed.body.draft.sourceFingerprint, f.stored.sourceFingerprint);
    } finally { f.cleanup(); }
});

test('sequential art completions survive legacy self-hash repair, save hydration and resume', async () => {
    const f = await backgroundArtFixture();
    try {
        f.pending.imagePrompt = 'First completed prompt'; f.pending.imageId = 'beta_new_art';
        const first = await f.call('post', '/api/item-families/migration/draft');
        assert.equal(first.status, 200, first.body.error);
        const legacy = structuredClone(first.body.draft);
        legacy.source.sourceFingerprint = legacy.sourceFingerprint;
        ItemCatalogue.setMigrationDraft(legacy);
        const persisted = JSON.parse(JSON.stringify(ItemCatalogue.toJSON()));
        ItemCatalogue.clear(); ItemCatalogue.hydrate(persisted);
        f.pending2.imagePrompt = 'Second completed prompt'; f.pending2.imageId = 'gamma_new_art';
        const view = await f.call('get', '/api/item-families/migration');
        assert.equal(view.status, 200, view.body.error);
        assert.ok(!view.body.blockingIssues.some(issue => issue.field === 'draft.sourceFingerprint'));
        assert.equal(view.body.draft.id, f.stored.id);
        assert.equal(view.body.draft.groups.find(group => group.originalName === 'Alpha Device').keeperThingId, f.selected.id);
        assert.deepEqual(view.body.draft.artSelections, f.stored.artSelections);
        assert.equal(ItemCatalogue.getMigrationDraft().source.sourceFingerprint, legacy.sourceFingerprint, 'GET does not persist repair');
        const resumed = await f.call('post', '/api/item-families/migration/draft');
        assert.equal(resumed.status, 200, resumed.body.error);
        assert.equal(resumed.body.draft.id, f.stored.id);
        assert.equal(resumed.body.draft.source.sourceFingerprint, undefined);
        assert.deepEqual(resumed.body.draft.artSelections, f.stored.artSelections);
        const after = JSON.parse(JSON.stringify(ItemCatalogue.toJSON()));
        ItemCatalogue.clear(); ItemCatalogue.hydrate(after);
        const again = await f.call('post', '/api/item-families/migration/draft');
        assert.equal(again.status, 200, again.body.error);
        assert.equal(again.body.draft.id, f.stored.id);
        assert.deepEqual(again.body.draft.artSelections, f.stored.artSelections);
    } finally { f.cleanup(); }
});

test('choice batch commits once atomically and rejects an invalid last row without partial writes', async () => {
    const f = await backgroundArtFixture();
    try {
        const original = structuredClone(ItemCatalogue.getMigrationDraft());
        const group = original.groups.find(value => value.originalName === 'Alpha Device');
        const base = { draftId: original.id, sourceFingerprint: original.sourceFingerprint,
            locks: [{ thingId: f.pending.id, locked: true }],
            keepers: [{ groupId: group.groupId, keeperThingId: f.competitor.id }],
            art: [{ familyName: 'Alpha Device', rarity: f.selected.rarity, imageId: f.selected.imageId }] };
        const invalid = await f.call('post', '/api/item-families/migration/draft/choices', { ...base, art: [...base.art, { familyName: 'Unknown', rarity: f.selected.rarity, imageId: 'missing' }] });
        assert.notEqual(invalid.status, 200);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), original);
        const omitted = await f.call('post', '/api/item-families/migration/draft/choices', { ...base, keepers: [{ groupId: group.groupId }] });
        assert.notEqual(omitted.status, 200);
        assert.match(omitted.body.error, /keeperThingId/i);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), original);
        const good = await f.call('post', '/api/item-families/migration/draft/choices', base);
        assert.equal(good.status, 200, good.body.error);
        assert.equal(good.body.draft.groups.find(value => value.groupId === group.groupId).keeperThingId, f.competitor.id);
        assert.equal(good.body.draft.groups.flatMap(value => value.members).find(member => member.thingId === f.pending.id).locked, true);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), good.body.draft);
        assert.equal(good.body.draft.id, original.id);
        const cleared = await f.call('post', '/api/item-families/migration/draft/choices', { draftId: good.body.draft.id, sourceFingerprint: good.body.draft.sourceFingerprint,
            keepers: [{ groupId: group.groupId, keeperThingId: null }], locks: [], art: [] });
        assert.equal(cleared.status, 200, cleared.body.error);
        assert.equal(cleared.body.draft.groups.find(value => value.groupId === group.groupId).keeperThingId, null);
    } finally { f.cleanup(); }
});

test('choice batch reports structured stale code and preserves draft after a source change', async () => {
    const f = await backgroundArtFixture();
    try {
        f.pending.description = 'Changed after review.';
        const response = await f.call('post', '/api/item-families/migration/draft/choices', { draftId: f.stored.id, sourceFingerprint: f.stored.sourceFingerprint, locks: [], keepers: [], art: [] });
        assert.notEqual(response.status, 200);
        assert.equal(response.body.code, 'ITEM_MIGRATION_STALE_DRAFT');
        assert.ok(response.body.field); assert.ok(response.body.fix);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), f.stored);
    } finally { f.cleanup(); }
});

test('choice batches safely rebase two successive background art completions against their saved baseline', async () => {
    const f = await backgroundArtFixture();
    try {
        const group = f.stored.groups.find(value => value.originalName === 'Alpha Device');
        f.pending.imagePrompt = 'Completed first'; f.pending.imageId = 'beta_new_art';
        const first = await f.call('post', '/api/item-families/migration/draft/choices', { draftId: f.stored.id, sourceFingerprint: f.stored.sourceFingerprint,
            locks: [], keepers: [{ groupId: group.groupId, keeperThingId: f.competitor.id }], art: [] });
        assert.equal(first.status, 200, first.body.error);
        assert.equal(first.body.draft.groups.find(value => value.groupId === group.groupId).keeperThingId, f.competitor.id);
        assert.deepEqual(first.body.draft.artSelections, f.stored.artSelections);
        assert.ok(!first.body.draft.artConflicts.find(value => value.familyName === 'Beta Device').selectedImageId);
        f.pending2.imagePrompt = 'Completed second'; f.pending2.imageId = 'gamma_new_art';
        const second = await f.call('post', '/api/item-families/migration/draft/choices', { draftId: first.body.draft.id, sourceFingerprint: first.body.draft.sourceFingerprint,
            locks: [], keepers: [{ groupId: group.groupId, keeperThingId: f.selected.id }], art: [] });
        assert.equal(second.status, 200, second.body.error);
        assert.equal(second.body.draft.groups.find(value => value.groupId === group.groupId).keeperThingId, f.selected.id);
        assert.deepEqual(second.body.draft.artSelections, f.stored.artSelections);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), second.body.draft);
    } finally { f.cleanup(); }
});

for (const mutation of ['replace-image', 'replace-prompt', 'mechanics', 'count', 'holder', 'corrupt-draft', 'corrupt-selfhash']) test(`saved review rejects ${mutation} without overwriting choices`, async () => {
    const f = await backgroundArtFixture();
    try {
        if (mutation === 'replace-image') f.existing.imageId = 'replacement_art';
        if (mutation === 'replace-prompt') f.existing.imagePrompt = 'Replacement prompt';
        if (mutation === 'mechanics') f.pending.description = 'Changed mechanical source.';
        if (mutation === 'count') f.pending.count = 2;
        if (mutation === 'holder') f.location.removeThingId(f.pending.id);
        if (mutation === 'corrupt-draft') {
            const damaged = structuredClone(f.stored);
            damaged.source.members[0].thing.description = 'Tampered saved snapshot.';
            ItemCatalogue.setMigrationDraft(damaged);
            f.pending.imageId = 'beta_new_art';
        }
        if (mutation === 'corrupt-selfhash') {
            const damaged = structuredClone(f.stored);
            damaged.source.sourceFingerprint = 'wrong-derived-value';
            ItemCatalogue.setMigrationDraft(damaged);
            f.pending.imageId = 'beta_new_art';
        }
        const storedBefore = structuredClone(ItemCatalogue.getMigrationDraft());
        const view = await f.call('get', '/api/item-families/migration');
        assert.ok(view.status !== 200 || view.body.blockingIssues.some(issue => issue.field === 'draft.sourceFingerprint'), 'unsafe changes must remain visibly stale during read-only audit');
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), storedBefore);
        const response = await f.call('post', '/api/item-families/migration/draft');
        assert.notEqual(response.status, 200);
        assert.match(response.body.error, /stale|changed|holder|fingerprint|snapshot|replaced/i);
        if (mutation.startsWith('replace-')) {
            assert.match(response.body.field, /things\.rebase_existing\.image(?:Id|Prompt)/);
            assert.ok(response.body.fix);
        }
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), storedBefore);
    } finally { f.cleanup(); }
});

test('native review and commit ignore orphaned and ambiguous records while preserving valid artwork work', async () => {
    const { resolveItemFamilyMigrationHolder } = require('../ItemFamilyMigrationApi.js');
    const { commitReviewedItemFamilyMigration } = require('../ItemFamilyMigrationCommit.js');
    const priorLoaded = Globals.gameLoaded; Globals.gameLoaded = true;
    Thing.clear(); ItemCatalogue.clear();
    new Region({ id: 'skipped_region', name: 'Region', description: 'A region.' });
    const first = new Location({ id: 'skipped_room_1', name: 'First', description: 'A room.', regionId: 'skipped_region' });
    const second = new Location({ id: 'skipped_room_2', name: 'Second', description: 'A room.', regionId: 'skipped_region' });
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    ItemCatalogue.commitFamilies([{ name: 'Wild Herbs', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], variants: [{ name: 'Wild Herbs', description: 'Herbs.', rarity, itemOrScenery: 'item', unscaledAttributeBonuses: [] }] }]);
    const make = (id, imageId) => new Thing({ id, name: 'Wild Herbs', description: 'Herbs.', thingType: 'item', rarity, level: 2, count: 1, imageId });
    const validA = make('valid_herbs_a', 'art_a'), validB = make('valid_herbs_b', 'art_b');
    const orphan = make('orphan_herbs', 'orphan_art'), ambiguous = make('ambiguous_herbs', 'ambiguous_art');
    const noLevel = make('placed_null_level', 'null_level_art'); noLevel.level = null;
    for (const thing of [validA, validB, ambiguous, noLevel]) first.addThingId(thing.id, { mergeStacks: false });
    second.setThingIds([ambiguous.id]);
    const things = new Map([validA, validB, orphan, ambiguous, noLevel].map(thing => [thing.id, thing]));
    Thing.registerRuntimeRegistry(things);
    const before = [orphan, ambiguous, noLevel].map(thing => thing.toJSON());
    const routes = new Map(), app = {};
    for (const method of ['get', 'post', 'put', 'delete']) app[method] = (path, handler) => routes.set(`${method}:${path}`, handler);
    registerItemFamilyMigrationApiRoutes(app, { getEpoch: () => 9, promptEnv: {}, parseXMLTemplate() {}, prepareBasePromptContext() {}, ...migrationAdapters,
        commitDraft: (draft, adapters) => commitReviewedItemFamilyMigration({ draft, things, chatHistory: [], generatedImages: new Map(),
            serializeState: () => ({ things: Object.fromEntries([...things].map(([id, thing]) => [id, thing.toJSON()])) }),
            resolveHolder: adapters.resolveHolder, getEpoch: () => 9, getSaveFingerprint: adapters.getSaveFingerprint,
            scaleBonuses: migrationAdapters.scaleBonuses, thingMutationService: migrationMutation }) });
    const call = async (method, path, body = {}) => { const result = { status: 200 }; await routes.get(`${method}:${path}`)({ body }, { set() { return this; }, status(value) { result.status = value; return this; }, json(value) { result.body = value; return this; } }); return result; };
    try {
        assert.throws(() => resolveItemFamilyMigrationHolder(orphan), /holder.*found 0/i);
        assert.throws(() => resolveItemFamilyMigrationHolder(ambiguous), /holder.*found 2/i);
        const audit = await call('get', '/api/item-families/migration');
        assert.equal(audit.status, 200, audit.body.error);
        assert.deepEqual(audit.body.skippedItems.map(item => item.thingId).sort(), [ambiguous.id, orphan.id, noLevel.id].sort());
        assert.equal(audit.body.skippedItems.find(item => item.thingId === noLevel.id).field, `things.${noLevel.id}.level`);
        assert.deepEqual(audit.body.skippedItems.filter(item => item.matchCount !== null).map(item => item.matchCount).sort(), [0, 2]);
        const created = await call('post', '/api/item-families/migration/draft');
        assert.equal(created.status, 200, created.body.error);
        assert.ok(created.body.draft.source.skippedMembers.length === 3);
        const chosen = await call('post', '/api/item-families/migration/draft/art', { familyName: 'Wild Herbs', rarity, imageId: 'art_b' });
        assert.equal(chosen.status, 200, chosen.body.error);
        const savedDraft = structuredClone(ItemCatalogue.getMigrationDraft());
        orphan.description = 'Changed after review.';
        const stale = await call('post', '/api/item-families/migration/draft/commit');
        assert.notEqual(stale.status, 200);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), savedDraft);
        assert.equal(validA.imageId, 'art_a');
        orphan.replaceStateFrom(Thing.fromJSON(before[0], { register: false }), { restoreLastUpdated: true });
        assert.deepEqual(orphan.toJSON(), before[0]);
        await new Promise(resolve => setTimeout(resolve, 5));
        validA.imagePrompt = ''; noLevel.imagePrompt = '';
        before[2] = noLevel.toJSON();
        const currentView = await call('get', '/api/item-families/migration');
        assert.equal(currentView.status, 200, currentView.body.error);
        assert.equal(currentView.body.blockingIssues.length, 0);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), savedDraft, 'GET does not persist timestamp changes');
        const rebase = await call('post', '/api/item-families/migration/draft/choices', { draftId: savedDraft.id,
            sourceFingerprint: savedDraft.sourceFingerprint, keepers: [], locks: [], art: [] });
        assert.equal(rebase.status, 200, rebase.body.error);
        const committed = await call('post', '/api/item-families/migration/draft/commit');
        assert.equal(committed.status, 200, committed.body.error);
        assert.deepEqual([...committed.body.receipt.skippedThingIds].sort(), [ambiguous.id, orphan.id, noLevel.id].sort());
        assert.equal(validA.imageId, 'art_b'); assert.equal(validB.imageId, 'art_b');
        assert.deepEqual([orphan, ambiguous, noLevel].map(thing => thing.toJSON()), before);
    } finally {
        Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear();
        for (const loc of Location.getAll()) Location.removeFromIndex(loc); Region.clear(); Globals.gameLoaded = priorLoaded;
    }
});

test('migration holder index matches native actor identity and duplicate location membership semantics', async () => require('./helpers/needBarFixtures.js').withTempPlayerEnvironment({ prefix: 'migration-holder-parity-' }, async () => {
    const Player = require('../Player.js');
    const { resolveItemFamilyMigrationHolder } = require('../ItemFamilyMigrationApi.js');
    const priorLoaded = Globals.gameLoaded; Globals.gameLoaded = true;
    Thing.clear(); ItemCatalogue.clear(); Player.clearRuntimeRegistries();
    new Region({ id: 'holder_parity_region', name: 'Region', description: 'A region.' });
    const location = new Location({ id: 'holder_parity_room', name: 'Room', description: 'A room.', regionId: 'holder_parity_region' });
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    const old = new Thing({ id: 'stale_actor_entry', name: 'Old', description: 'Old.', thingType: 'item', rarity, level: 2 });
    const actor = new Player({ id: 'holder_parity_actor', name: 'Actor' });
    actor.addInventoryItem(old, { mergeStacks: false });
    const current = new Thing({ id: old.id, name: 'Current', description: 'Current.', thingType: 'item', rarity, level: 2 });
    const placed = new Thing({ id: 'duplicate_location_entry', name: 'Placed', description: 'Placed.', thingType: 'item', rarity, level: 2 });
    location.setThingIds([placed.id]);
    Object.defineProperty(location, 'thingIds', { configurable: true, get: () => [placed.id, placed.id] });
    const routes = new Map(), app = {};
    for (const method of ['get', 'post', 'put', 'delete']) app[method] = (path, handler) => routes.set(`${method}:${path}`, handler);
    registerItemFamilyMigrationApiRoutes(app, { getEpoch: () => 1, promptEnv: {}, parseXMLTemplate() {}, prepareBasePromptContext() {}, commitDraft() {}, ...migrationAdapters });
    try {
        assert.equal(actor.hasInventoryItem(current.id), false);
        assert.throws(() => resolveItemFamilyMigrationHolder(current), /holder.*found 0/i);
        assert.equal(resolveItemFamilyMigrationHolder(placed).id, location.id);
        let result; await routes.get('get:/api/item-families/migration')({}, { set() { return this; }, status() { return this; }, json(value) { result = value; } });
        assert.equal(result.success, true, result.error);
        assert.ok(result.skippedItems.some(item => item.thingId === current.id && item.matchCount === 0));
        assert.ok(!result.skippedItems.some(item => item.thingId === placed.id));
        assert.ok(result.groups.some(group => group.members.some(member => member.thingId === placed.id)));
    } finally {
        delete location.thingIds; Player.clearRuntimeRegistries(); Thing.clear(); ItemCatalogue.clear();
        for (const loc of Location.getAll()) Location.removeFromIndex(loc); Region.clear(); Globals.gameLoaded = priorLoaded;
    }
}));

test('timestamp-only review refresh is read-only until explicit resume or old-baseline choice batch', async () => {
    const f = await backgroundArtFixture();
    try {
        await new Promise(resolve => setTimeout(resolve, 5));
        f.pending.imagePrompt = '';
        const view = await f.call('get', '/api/item-families/migration');
        assert.equal(view.status, 200, view.body.error);
        assert.equal(view.body.blockingIssues.length, 0);
        assert.notEqual(view.body.draft.sourceFingerprint, f.stored.sourceFingerprint);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), f.stored);
        assert.deepEqual(view.body.draft.artSelections, f.stored.artSelections);
        assert.equal(view.body.draft.groups.find(group => group.originalName === 'Alpha Device').keeperThingId,
            f.stored.groups.find(group => group.originalName === 'Alpha Device').keeperThingId);
        const choice = await f.call('post', '/api/item-families/migration/draft/choices', { draftId: f.stored.id,
            sourceFingerprint: f.stored.sourceFingerprint, locks: [], keepers: [], art: [] });
        assert.equal(choice.status, 200, choice.body.error);
        assert.notEqual(choice.body.draft.sourceFingerprint, f.stored.sourceFingerprint);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), choice.body.draft);
        await new Promise(resolve => setTimeout(resolve, 5));
        f.pending2.imagePrompt = '';
        const resumed = await f.call('post', '/api/item-families/migration/draft');
        assert.equal(resumed.status, 200, resumed.body.error);
        assert.equal(resumed.body.draft.id, f.stored.id);
        assert.deepEqual(resumed.body.draft.artSelections, f.stored.artSelections);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), resumed.body.draft);
    } finally { f.cleanup(); }
});

test('background short-description completion rebases once while replacing a populated summary remains stale', async () => {
    const f = await backgroundArtFixture();
    try {
        f.pending.shortDescription = 'A concise device description.';
        const view = await f.call('get', '/api/item-families/migration');
        assert.equal(view.status, 200, view.body.error); assert.equal(view.body.blockingIssues.length, 0);
        assert.deepEqual(ItemCatalogue.getMigrationDraft(), f.stored);
        const completed = await f.call('post', '/api/item-families/migration/draft/choices', { draftId: f.stored.id,
            sourceFingerprint: f.stored.sourceFingerprint, locks: [], keepers: [], art: [] });
        assert.equal(completed.status, 200, completed.body.error);
        assert.equal(completed.body.draft.source.members.find(member => member.thingId === f.pending.id).thing.shortDescription, 'A concise device description.');
        const saved = structuredClone(ItemCatalogue.getMigrationDraft());
        f.pending.shortDescription = 'A replacement description.';
        const stale = await f.call('post', '/api/item-families/migration/draft');
        assert.notEqual(stale.status, 200); assert.deepEqual(ItemCatalogue.getMigrationDraft(), saved);
    } finally { f.cleanup(); }
});
