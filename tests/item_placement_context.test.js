const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Thing = require('../Thing.js');
const Placement = require('../ItemPlacementContext.js');

test('native stack merge publishes source removal and keeper quantity in one operation', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate, scope: Globals.resolveContextEntityScope };
    const sent = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    Globals.resolveContextEntityScope = () => ({ kind: 'holder', holderId: 'holder_1' });
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => sent.push(input);
    const keeper = new Thing({ id: 'stack_keeper', name: 'Coin', description: 'A coin.', thingType: 'item', count: 1 });
    const source = new Thing({ id: 'stack_source', name: 'Coin', description: 'A coin.', thingType: 'item', count: 1 });
    try {
        assert.equal(Thing.mergeIntoExistingStack(source, [keeper]), keeper);
        assert.equal(keeper.count, 2);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].changes.find(change => change.id === source.id).type, 'remove');
        assert.equal(sent[0].changes.find(change => change.id === keeper.id).set.find(field => field.path === 'quantity').value, 2);
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue; Globals.resolveContextEntityScope = old.scope;
        Placement.resetRuntime(); Thing.clear();
    }
});

test('failed placement after actual source deletion publishes the surviving loss and original error', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate, scope: Globals.resolveContextEntityScope };
    const sent = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    Globals.resolveContextEntityScope = () => ({ kind: 'holder', holderId: 'holder_1' });
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => sent.push(input);
    const source = new Thing({ id: 'lost_source', name: 'Key', description: 'A key.', thingType: 'item', count: 1 });
    const failure = new Error('destination failed');
    try {
        assert.throws(() => Placement.runPlacement(source, [], () => { source.delete(); throw failure; }), error => error === failure);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].changes[0].type, 'remove');
        assert.equal(sent[0].changes[0].id, source.id);
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue; Globals.resolveContextEntityScope = old.scope;
        Placement.resetRuntime(); Thing.clear();
    }
});

test('native Player inventory placement publishes the committed item once', () => {
    const Player = require('../Player.js');
    const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');
    const old = { config: Globals.config, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate, scope: Globals.resolveContextEntityScope };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'placement_player', name: 'Hero' });
    const item = new Thing({ id: 'placement_item', name: 'Key', description: 'A key.', thingType: 'item', count: 1 });
    const sent = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    Globals.resolveContextEntityScope = () => ({ kind: 'holder', holderId: 'holder_1' });
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => sent.push(input);
    try {
        player.addInventoryItem(item);
        assert.equal(player.hasInventoryItem(item), true);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].changes[0].id, item.id);
        assert.ok(sent[0].changes[0].set.some(field => field.path === 'holderId'));
    } finally {
        Globals.config = old.config; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue; Globals.resolveContextEntityScope = old.scope;
        Placement.resetRuntime(); Thing.clear(); Player.clearRuntimeRegistries();
    }
});

test('native bulk inventory replacement publishes only final item scopes in one batch', () => {
    const Player = require('../Player.js');
    const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');
    const old = { config: Globals.config, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate, scope: Globals.resolveContextEntityScope };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'bulk_holder', name: 'Hero' });
    const first = new Thing({ id: 'bulk_first', name: 'Key', description: 'A key.', thingType: 'item', count: 1 });
    const second = new Thing({ id: 'bulk_second', name: 'Book', description: 'A book.', thingType: 'item', count: 1 });
    player.addInventoryItem(first);
    const sent = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    Globals.resolveContextEntityScope = (_kind, id) => player.hasInventoryItem(id) ? { kind: 'holder', holderId: player.id } : { kind: 'unprojected' };
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => sent.push(input);
    try {
        player.setInventory([second]);
        assert.equal(player.hasInventoryItem(first), false);
        assert.equal(player.hasInventoryItem(second), true);
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].changes.map(change => change.id).sort(), [first.id, second.id].sort());
        assert.equal(sent[0].changes.find(change => change.id === first.id).set.some(field => field.path === 'holderId'), false);
        assert.equal(sent[0].changes.find(change => change.id === second.id).set.find(field => field.path === 'holderId').value, player.id);
    } finally {
        Globals.config = old.config; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue; Globals.resolveContextEntityScope = old.scope;
        Placement.resetRuntime(); Thing.clear(); Player.clearRuntimeRegistries();
    }
});

test('nested placement retains independent sources and records loss into pending NPC', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate,
        scope: Globals.resolveContextEntityScope, pending: Globals.isContextEntityPending };
    const scopes = new Map([['source_a', 'player_1'], ['source_b', 'player_1']]);
    const sent = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    Globals.resolveContextEntityScope = (_kind, id) => ({ kind: 'holder', holderId: scopes.get(id) });
    Globals.isContextEntityPending = (kind, id) => kind === 'npc' && id === 'npc_pending';
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => sent.push(input);
    const a = new Thing({ id: 'source_a', name: 'Key', description: 'A key.', thingType: 'item', count: 1 });
    const b = new Thing({ id: 'source_b', name: 'Book', description: 'A book.', thingType: 'item', count: 1 });
    try {
        Placement.runPlacement(a, [], () => {
            scopes.set(a.id, 'npc_pending');
            Placement.runPlacement(b, [], () => { scopes.set(b.id, 'location_1'); });
        });
        assert.equal(sent.length, 1);
        assert.ok(sent[0].changes.some(change => change.type === 'remove' && change.id === a.id));
        assert.ok(sent[0].changes.some(change => change.type === 'entity' && change.id === a.id));
        assert.ok(sent[0].changes.some(change => change.type === 'entity' && change.id === b.id));
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Globals.resolveContextEntityScope = old.scope; Globals.isContextEntityPending = old.pending;
        Placement.resetRuntime(); Thing.clear();
    }
});

for (const kind of ['location', 'container']) test(`native ${kind} holder merges source and keeper in one notification`, () => {
    const Location = require('../Location.js');
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext, scope: Globals.resolveContextEntityScope,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.contextPublicationReady = false;
    const holder = kind === 'location'
        ? new Location({ id: 'placement_location', name: 'Room', description: 'A room.', regionId: 'region_1', checkRegionId: false })
        : new Thing({ id: 'placement_container', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const keeper = new Thing({ id: 'holder_keeper', name: 'Coin', description: 'A coin.', thingType: 'item', count: 1 });
    const source = new Thing({ id: 'holder_source', name: 'Coin', description: 'A coin.', thingType: 'item', count: 1 });
    const add = item => kind === 'location' ? holder.addThingId(item.id) : holder.addInventoryItem(item);
    add(keeper);
    const sent = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    Globals.resolveContextEntityScope = () => ({ kind: 'holder', holderId: holder.id });
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => sent.push(input);
    try {
        add(source);
        assert.equal(keeper.count, 2);
        assert.equal(sent.length, 1);
        assert.deepEqual(sent[0].changes.map(change => [change.type, change.id]), [['remove', source.id], ['entity', keeper.id]]);
        assert.equal(sent[0].changes[1].set.find(field => field.path === 'quantity').value, 2);
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner; Globals.resolveContextEntityScope = old.scope;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Placement.resetRuntime(); Thing.clear(); if (kind === 'location') Location.removeFromIndex(holder);
    }
});

test('postcommit scope failure retries the same placement identity without rerunning mutation', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext, scope: Globals.resolveContextEntityScope,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1', releaseOperationReceipts() {} });
    let scopeCalls = 0, mutations = 0, captured, committedError;
    Globals.resolveContextEntityScope = () => { if (++scopeCalls === 3) throw new Error('scope unavailable'); return { kind: 'holder', holderId: 'holder_1' }; };
    Globals.captureContextBeforeChange = input => { captured = input; return 'token'; };
    Globals.releaseContextBeforeChange = () => {};
    const sent = []; Globals.queueContextUpdate = input => sent.push(input);
    const source = new Thing({ id: 'scope_retry_item', name: 'Key', description: 'A key.', thingType: 'item', count: 1 });
    try {
        assert.throws(() => Placement.runPlacement(source, [], () => { mutations++; source.count = 2; }), error => {
            committedError = error;
            return /scope unavailable/.test(error.message) && error.committedOperationId === captured.operationId;
        });
        assert.equal(source.count, 2);
        assert.equal(sent.length, 0);
        assert.equal(Placement.retryPending(), true);
        assert.equal(mutations, 1);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].operationId, committedError.committedOperationId);
        assert.equal(sent[0].operationVersion, committedError.committedOperationVersion);
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner; Globals.resolveContextEntityScope = old.scope;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Placement.resetRuntime(); Thing.clear();
    }
});
