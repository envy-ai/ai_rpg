'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Player = require('../Player.js');
const Thing = require('../Thing.js');
const Location = require('../Location.js');
const Region = require('../Region.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const CanonicalItemOutputBatch = require('../CanonicalItemOutputBatch.js');
const { commitCraftingItems } = require('../CraftingItemCommit.js');
const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');

function loadExcerpt(context) {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('                // Level formula:');
    const end = source.indexOf('                const preservedIngredientEvents', start);
    const fingerprintStart = source.indexOf('                const observedSources =');
    const fingerprintEnd = source.indexOf('\n                const baseContext =', fingerprintStart);
    const installedStart = source.indexOf('function isMeaningfulInstalledModuleReference(');
    const installedEnd = source.indexOf('\nfunction getStandaloneInventoryItems(', installedStart);
    assert.ok(start >= 0 && end > start);
    assert.ok(fingerprintStart >= 0 && fingerprintEnd > fingerprintStart);
    return vm.runInNewContext(`${source.slice(installedStart, installedEnd)}\n(async () => { ${source.slice(fingerprintStart, fingerprintEnd)} ${source.slice(start, end)} return { createdThings }; })()`, context);
}

for (const { mode, failure } of ['craft', 'process', 'salvage', 'harvest'].map(mode => ({ mode })).concat([{ mode: 'craft', failure: 'family' }, { mode: 'craft', failure: 'placement' }])) test(`changed ${mode} orchestration ${failure || 'success'} waits for family and preserves atomicity`, async () => {
    await withTempPlayerEnvironment({ prefix: 'canonical-craft-route-', attributes: [{ id: 'constitution', label: 'Constitution', default: 10 }], needBarsYaml: 'need_bars: {}\n' }, async () => {
        Thing.clear(); ItemCatalogue.clear();
        const player = new Player({ id: 'route_crafter', name: 'Crafter', level: 4, currentLocation: 'route_location' });
        new Region({ id: 'route_region', name: 'Region', description: 'A region.' });
        const location = new Location({ id: 'route_location', name: 'Workshop', description: 'A workshop.', regionId: 'route_region', baseLevel: 2 });
        player.setLocation(location);
        const input = new Thing({ id: 'route_ore', name: 'Ore', description: 'Ore.', thingType: 'item', level: 6, count: 2 });
        player.addInventoryItem(input, { mergeStacks: false });
        const things = new Map([[input.id, input]]); Thing.registerRuntimeRegistry(things);
        const mutation = new ThingMutationService();
        let resume, reached; const gate = new Promise(resolve => { resume = resolve; }); const waiting = new Promise(resolve => { reached = resolve; });
        const session = { async resolveBatch(entries) { return Promise.all(entries.map(entry => this.resolve(entry))); }, assertCurrent() {}, commit() {}, async resolve(entry) { reached(); await gate; return failure === 'family' ? null : { ...entry, description: 'Forged metal.', unscaledAttributeBonuses: [] }; } };
        const rarity = Thing.getAllRarityDefinitions()[0].key;
        const context = { currentPlayer: player, craftingActor: player, craftEpoch: 1, requestCraftActor: player, requestCraftEpoch: 1, getRuntimeGenerationId: () => 1,
            slotItems: [{ thing: input, quantity: 1 }], consumedThings: [input], consumedItems: [{ thingId: input.id, quantity: 1 }], consumedQuantities: new Map([[input.id, 1]]),
            selectedResult: { itemsRecovered: [{ name: 'Ingot', rarity, count: 1, relativeLevel: 0 }] },
            isSalvageAction: mode === 'salvage', isHarvestAction: mode === 'harvest', usesSelectedInputQuantities: mode === 'craft' || mode === 'process', effectiveCraftTargetType: mode === 'craft' ? 'item' : null, craftingMode: mode,
            salvageTargetThing: mode === 'salvage' || mode === 'harvest' ? input : null, stationThing: null, locationRecord: location, resolvedLocationId: location.id, gameLocations: new Map([[location.id, location]]),
            resolvedRegion: null, baseContext: {}, intendedItemName: 'Ingot', craftingNotes: '', salvageNotes: '', harvestNotes: '', mappedLevel: 'success',
            things, Thing, CanonicalItemOutputBatch, commitCraftingItems, thingMutationService: mutation,
            resolveItemFamilyMigrationHolder: () => ({ type: 'player', id: player.id }),
            resolveCraftConsumption() {}, collectPlayerInventoryCraftingThingIds: () => new Set(player.getInventoryItems().map(item => item.id)),
            collectLocationCraftingThingIds: () => new Set(), assertThingVisibleToPlayerForInteraction() {}, isNonEmptyCraftingContainer: () => false,
            createItemReuseSession: () => session, LLMClient: { withPromptQueueReservation: fn => fn({}), withPromptQueueReservationNested: (_reservation, fn) => fn() },
            scaleAttributeBonusesForItem: values => values, consumeThingById: (id, count) => things.get(id).consumeQuantity(count, { things }),
            resolveThingContainerContext: () => ({ owner: player }), markItemReuseProvenance() {}, bindCommittedItemFamilyReferences() {},
            ItemSummaryPresentation: require('../public/js/item-summary-presentation.js'), console };
        try {
            const promise = loadExcerpt(context); await waiting;
            assert.equal(input.count, 2); assert.deepEqual([...things.keys()], [input.id]);
            if (failure === 'placement') player.addInventoryItem = () => { throw new Error('output placement failed'); };
            resume();
            if (failure) {
                await assert.rejects(promise, failure === 'family' ? /canonical.*family/i : /output placement failed/);
                assert.equal(input.count, 2);
                assert.equal(Thing.getById(input.id), input);
                assert.deepEqual([...things.keys()], [input.id]);
                return;
            }
            const result = await promise;
            assert.equal(input.count, 1); assert.equal(result.createdThings.length, 1);
            assert.equal(result.createdThings[0].level, mode === 'salvage' || mode === 'harvest' ? 6 : 5); assert.equal(result.createdThings[0].name, 'Ingot');
        } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
    });
});
