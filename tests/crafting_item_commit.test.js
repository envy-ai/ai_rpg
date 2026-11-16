'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ThingMutationService = require('../ThingMutationService.js');
const { commitCraftingItems } = require('../CraftingItemCommit.js');
const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');

test('craft transaction rolls back consumed source identity and player inventory when second output placement fails', () => withTempPlayerEnvironment({ prefix: 'canonical-craft-', attributes: [{ id: 'constitution', label: 'Constitution', default: 10 }], needBarsYaml: 'need_bars: {}\n' }, () => {
    Thing.clear(); ItemCatalogue.clear();
    const player = new Player({ id: 'craft_player', name: 'Crafter' });
    const input = new Thing({ id: 'craft_input', name: 'Ore', description: 'Raw ore.', thingType: 'item', count: 1 });
    player.addInventoryItem(input, { mergeStacks: false });
    const things = new Map([[input.id, input]]); Thing.registerRuntimeRegistry(things);
    const mutationService = new ThingMutationService();
    const batch = { preparedEntries: ['First', 'Second'].map(name => mutationService.prepareCreate({ name, description: 'A result.', thingType: 'item', count: 1 })), resolvedEntries: [{}, {}] };
    const beforeInput = input.toJSON(), beforeInventory = player.getInventoryItems().map(thing => thing.id), beforeCatalogue = ItemCatalogue.toJSON();
    const originalAdd = player.addInventoryItem.bind(player); let attempts = 0;
    player.addInventoryItem = (thing, options) => { if (++attempts === 2) throw new Error('second output failed'); return originalAdd(thing, options); };
    try {
        assert.throws(() => commitCraftingItems({ player, location: null, things, consumedThings: [input], consumedQuantities: new Map([[input.id, 1]]),
            batch, session: { assertCurrent() {}, commit() {} }, mutationService,
            consume: (id, count) => things.get(id).consumeQuantity(count, { things }),
            resolveContext: () => ({ owner: player }), assertCurrent() {}, markProvenance() {}, bindFamilies() {} }), /second output failed/);
        assert.equal(Thing.getById(input.id), input); assert.equal(things.get(input.id), input);
        assert.deepEqual(input.toJSON(), beforeInput);
        assert.deepEqual(player.getInventoryItems().map(thing => thing.id), beforeInventory);
        assert.deepEqual(ItemCatalogue.toJSON(), beforeCatalogue);
        assert.deepEqual([...things.keys()], [input.id]);
    } finally { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); }
}));

for (const mode of ['success', 'rollback', 'append-fault']) test(`craft staging ${mode} preserves atomic native placement and publication`, () => withTempPlayerEnvironment({ prefix: 'craft-stage-', attributes: [{ id: 'constitution', label: 'Constitution', default: 10 }], needBarsYaml: 'need_bars: {}\n' }, () => {
    Thing.clear(); ItemCatalogue.clear();
    const old = { player: Globals.currentPlayer, ready: Globals.contextPublicationReady, capture: Globals.captureContextBefore,
        release: Globals.releaseContextBefore, append: Globals.appendContextUpdate, scope: Globals.resolveContextEntityScope };
    const player = new Player({ id: `craft_stage_${mode}`, name: 'Crafter' });
    const input = new Thing({ id: `craft_source_${mode}`, name: 'Ore', description: 'Raw ore.', thingType: 'item', count: 2 });
    player.addInventoryItem(input, { mergeStacks: false });
    const things = new Map([[input.id, input]]); Thing.registerRuntimeRegistry(things);
    const mutationService = new ThingMutationService();
    const batch = { preparedEntries: ['First', 'Second'].map(name => mutationService.prepareCreate({ name, description: 'A result.', thingType: 'item', count: 1 })), resolvedEntries: [{}, {}] };
    const original = input.toJSON(); let appends = 0, consumed = 0, bindings = 0;
    Globals.currentPlayer = player;
    Globals.rotateContextRuntime(`craft_world_${mode}`, { projectChange: () => ({ components: [] }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.' }, baselineCoverage: new Map() });
    Globals.contextPublicationReady = true; Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
    Globals.resolveContextEntityScope = (_kind, id) => player.hasInventoryItem(id) ? { kind: 'holder', holderId: player.id } : { kind: 'unprojected' };
    Globals.appendContextUpdate = () => { if (++appends === 1 && mode === 'append-fault') throw new Error('append fault'); };
    const options = { player, location: null, things, consumedThings: [input], consumedQuantities: new Map([[input.id, 1]]), batch,
        session: { assertCurrent() {}, commit() {} }, mutationService,
        consume: (id, count) => { consumed++; return things.get(id).consumeQuantity(count, { things }); },
        resolveContext: () => ({ owner: player }), assertCurrent() {}, markProvenance() {},
        bindFamilies() { bindings++; if (mode === 'rollback') throw new Error('family binding failed'); } };
    try {
        if (mode === 'rollback') {
            assert.throws(() => commitCraftingItems(options), /family binding failed/);
            assert.deepEqual(input.toJSON(), original);
            assert.equal(player.getInventoryItems().length, 1);
            assert.equal(appends, 0);
        } else {
            let result;
            if (mode === 'append-fault') {
                assert.throws(() => commitCraftingItems(options), /append fault/);
                assert.equal(input.count, 1); assert.equal(player.getInventoryItems().length, 3);
                Globals.retryPendingContextStages();
                assert.equal(appends, 2);
                result = commitCraftingItems(options);
                assert.equal(appends, 2);
            } else { result = commitCraftingItems(options); assert.equal(appends, 1); }
            assert.equal(result.things.length, 2);
            assert.equal(consumed, 1); assert.equal(bindings, 1);
            assert.equal(player.getInventoryItems().length, 3);
        }
    } finally {
        Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready; Globals.captureContextBefore = old.capture;
        Globals.releaseContextBefore = old.release; Globals.appendContextUpdate = old.append; Globals.resolveContextEntityScope = old.scope;
        Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear();
    }
}));
