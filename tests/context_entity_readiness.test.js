const test = require('node:test');
const assert = require('node:assert/strict');
const ContextEntityReadiness = require('../ContextEntityReadiness.js');
const TurnPromptContext = require('../TurnPromptContext.js');
function fixture({ append = null, resolveScope = null } = {}) {
    const actors = new Map(), scopes = new Map();
    let owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: change => {
        if (change.type === 'party-membership') return { membershipName: actors.get(change.actorId).name };
        if (change.type === 'entity-ready') return { components: [{ key: `${change.id}:name`, value: actors.get(change.id).name,
            text: `<npc scope="${change.scope.kind}"><name>${actors.get(change.id).name}</name></npc>` }] };
        return { components: change.set.map(({ path, value }) => ({ key: `${change.id}:${path}`, value, text: `<${path}>${value}</${path}>` })) };
    } });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: resolveScope || ((_kind, id) => ({ kind: scopes.get(id) || 'local' })), append: value => append ? append(value, owner) : owner.append(value) });
    return { actors, scopes, readiness, getOwner: () => owner,
        replaceOwner: () => { owner = new TurnPromptContext({ runtimeGeneration: 'world_2', projectChange: () => ({ components: [] }) }); } };
}
const party = id => ({ type: 'party-membership', actorId: id, playerId: 'player_1', membership: 'joined' });
const entity = (projection, id, path, value) => ({ type: 'entity', projection, id, set: [{ path, value }] });

test('cohort holds new entities and party transition until final scope while existing source changes pass', async () => {
    const { actors, scopes, readiness, getOwner } = fixture();
    const parent = { id: 'npc_parent', name: 'Draft' }, child = { id: 'npc_child', name: 'Child' };
    actors.set(parent.id, parent); actors.set(child.id, child);
    await readiness.run(async () => {
        readiness.register('npc', parent);
        await readiness.run(async () => { readiness.register('npc', child); parent.name = 'Final'; });
        assert.deepEqual(readiness.hold({ changes: [entity('actor', parent.id, 'name', 'Final'), party(parent.id)] }), []);
        const source = entity('item', 'existing_item', 'quantity', 1);
        assert.deepEqual(readiness.hold({ changes: [source] }), [source]);
        assert.equal(getOwner().compose().revision, 0);
        scopes.set(parent.id, 'party');
    });
    const result = getOwner().compose();
    assert.equal(result.revision, 1);
    assert.match(result.generationPrefix, /<npc scope="party"><name>Final<\/name>/);
    assert.match(result.generationPrefix, /<name>Child<\/name>/);
    assert.match(result.generationPrefix, /Final joined the party\./);
    assert.doesNotMatch(result.generationPrefix, /Draft/);
});

test('committed initialization retries the identical ready notification without repeating native work', async () => {
    const attempts = []; let initializations = 0;
    const f = fixture({ append: (value, owner) => { attempts.push(value); if (attempts.length === 1) throw new Error('append fault'); return owner.append(value); } });
    const npc = { id: 'npc_committed', name: 'Finished' };
    await assert.rejects(f.readiness.run(async () => {
        initializations++; f.actors.set(npc.id, npc); f.readiness.register('npc', npc);
    }), error => error.cause?.message === 'append fault' && error.committedEntityIds.includes(npc.id) && !!error.committedOperationId);
    assert.equal(initializations, 1);
    assert.equal(f.readiness.isPending('npc', npc.id), false);
    assert.equal(f.getOwner().compose().revision, 0);
    f.readiness.retryPending();
    assert.equal(attempts.length, 2);
    assert.equal(attempts[0], attempts[1]);
    assert.equal(initializations, 1);
    assert.equal(f.getOwner().compose().revision, 1);
    assert.match(f.getOwner().compose().generationPrefix, /Finished/);
    f.readiness.retryPending();
    assert.equal(attempts.length, 2);
});

test('required failure never becomes ready and reset discards a committed retry', async () => {
    let attempts = 0;
    const f = fixture({ append: () => { attempts++; throw new Error('append fault'); } });
    const failure = new Error('required child failed');
    await assert.rejects(f.readiness.run(async () => { f.readiness.register('npc', { id: 'bad' }); f.readiness.fail(failure); }), error => error === failure);
    f.readiness.retryPending();
    assert.equal(attempts, 0);
    f.actors.set('ready', { id: 'ready', name: 'Ready' });
    await assert.rejects(f.readiness.run(async () => { f.readiness.register('npc', f.actors.get('ready')); }), /append fault/);
    f.readiness.reset();
    f.readiness.retryPending();
    assert.equal(attempts, 1);
    assert.equal(f.getOwner().compose().revision, 0);
});

test('scope resolution failure retains committed native initialization for retry', async () => {
    let resolutions = 0, initializations = 0;
    const f = fixture({ resolveScope: () => { if (++resolutions === 1) throw new Error('scope fault'); return { kind: 'local' }; } });
    const npc = { id: 'scope_retry', name: 'Ready' };
    await assert.rejects(f.readiness.run(async () => { initializations++; f.actors.set(npc.id, npc); f.readiness.register('npc', npc); }), error => error.cause?.message === 'scope fault' && error.committedEntityIds.includes(npc.id));
    f.readiness.retryPending();
    assert.equal(initializations, 1);
    assert.equal(f.getOwner().compose().revision, 1);
});

test('a genuinely missing generated entity remains a strict publication failure on retry', async () => {
    const f = fixture({ resolveScope: (_kind, id) => { throw new Error(`missing generated entity ${id}`); } });
    await assert.rejects(f.readiness.run(async () => f.readiness.register('thing', { id: 'genuinely_missing' })), /missing generated entity genuinely_missing/);
    assert.throws(() => f.readiness.retryPending(), /missing generated entity genuinely_missing/);
    assert.equal(f.getOwner().compose().revision, 0);
});

test('retiring a deleted generated thing after an unpublished append failure preserves its sibling', async () => {
    let attempts = 0;
    const f = fixture({ append: (input, owner) => { if (++attempts === 1) throw new Error('append failed'); return owner.append(input); } });
    const removed = { id: 'retired_after_failure', name: 'Removed' }, kept = { id: 'remaining_after_failure', name: 'Kept' };
    f.actors.set(removed.id, removed); f.actors.set(kept.id, kept);
    await assert.rejects(f.readiness.run(async () => { f.readiness.register('thing', removed); f.readiness.register('thing', kept); }), /append failed/);
    f.actors.delete(removed.id);
    f.readiness.retireThing(removed.id);
    f.readiness.retryPending();
    const context = f.getOwner().compose();
    assert.equal(context.revision, 1);
    assert.match(context.generationPrefix, /Kept/);
    assert.doesNotMatch(context.generationPrefix, /Removed/);
});

test('retiring a source from another scope does not steal a pending survivor', async () => {
    const f = fixture();
    const source = { id: 'foreign_source', name: 'Source' }, survivor = { id: 'foreign_survivor', name: 'Survivor' };
    f.actors.set(source.id, source); f.actors.set(survivor.id, survivor);
    let releaseSource, releaseSurvivor, sourceStarted, survivorStarted;
    const sourceGate = new Promise(resolve => { releaseSource = resolve; });
    const survivorGate = new Promise(resolve => { releaseSurvivor = resolve; });
    const sourceReady = new Promise(resolve => { sourceStarted = resolve; });
    const survivorReady = new Promise(resolve => { survivorStarted = resolve; });
    const first = f.readiness.run(async () => { f.readiness.register('thing', source); sourceStarted(); await sourceGate; });
    const second = f.readiness.run(async () => { f.readiness.register('thing', survivor); survivorStarted(); await survivorGate; });
    try {
        await Promise.all([sourceReady, survivorReady]);
        await f.readiness.run(async () => {
            f.actors.delete(source.id);
            f.readiness.retireThing(source.id);
            assert.equal(f.readiness.isPending('thing', survivor.id), true);
            assert.deepEqual(f.readiness.hold({ changes: [entity('item', survivor.id, 'quantity', 5)] }), []);
        });
        releaseSource(); await first;
        assert.equal(f.readiness.isPending('thing', survivor.id), true);
        assert.equal(f.getOwner().compose().revision, 0);
        releaseSurvivor(); await second;
        assert.match(f.getOwner().compose().generationPrefix, /Survivor/);
        assert.doesNotMatch(f.getOwner().compose().generationPrefix, /Source/);
    } finally { releaseSource(); releaseSurvivor(); await Promise.allSettled([first, second]); }
});

test('retirement after publication preserves the exact receipt when related cleanup retries', async () => {
    const seen = []; let cleanup = 0;
    const f = fixture({ append: (input, owner) => { seen.push(input); return owner.append(input); } });
    f.readiness.setRelatedCaptureHooks({ captureBefore: () => ({}), releaseBefore: () => { if (++cleanup === 1) throw new Error('cleanup failed'); } });
    const item = { id: 'published_then_retired', name: 'Published' };
    f.actors.set(item.id, item);
    await assert.rejects(f.readiness.run(async () => {
        const related = f.readiness.captureRelatedChanges('thing', item.id, null, [entity('item', 'existing_item', 'quantity', 3)]);
        f.readiness.publish('thing', item, { relatedChanges: related });
    }), /cleanup failed/);
    assert.equal(f.getOwner().compose().revision, 1);
    f.actors.delete(item.id);
    f.readiness.retireThing(item.id);
    f.readiness.retryPending();
    assert.equal(seen.length, 2);
    assert.equal(seen[0], seen[1]);
    assert.equal(f.getOwner().compose().revision, 1);
});

test('direct ready publication replays one completed receipt after scope or append faults', () => {
    for (const failurePoint of ['scope', 'append']) {
        let scopes = 0, attempts = 0; const notifications = [];
        const f = fixture({ resolveScope: () => { if (++scopes === 1 && failurePoint === 'scope') throw new Error('scope fault'); return { kind: 'local' }; },
            append: (input, owner) => { attempts++; notifications.push(input); if (attempts === 1 && failurePoint === 'append') throw new Error('append fault'); return owner.append(input); } });
        const npc = { id: `direct_${failurePoint}`, name: 'Ready' }; f.actors.set(npc.id, npc);
        const identity = { operationId: `direct_${failurePoint}`, operationVersion: '1' };
        assert.throws(() => f.readiness.publish('npc', npc, identity), /fault/);
        f.readiness.retryPending();
        assert.equal(f.getOwner().compose().revision, 1);
        f.readiness.publish('npc', npc, identity);
        assert.equal(f.getOwner().compose().revision, 1);
        if (failurePoint === 'append') assert.equal(notifications[0], notifications[1]);
        assert.equal(notifications.at(-1), notifications[0]);
    }
});

test('direct pending publication rejects a replaced runtime', () => {
    const f = fixture({ append: () => { throw new Error('append fault'); } });
    const npc = { id: 'direct_stale', name: 'Ready' }; f.actors.set(npc.id, npc);
    assert.throws(() => f.readiness.publish('npc', npc, { operationId: 'direct_stale', operationVersion: '1' }), /append fault/);
    f.replaceOwner();
    assert.throws(() => f.readiness.retryPending(), /runtime/);
});

test('independent pending NPCs release separately and failure or stale runtime never releases fake readiness', async () => {
    const { actors, readiness, getOwner, replaceOwner } = fixture();
    const a = { id: 'npc_a', name: 'A' }, b = { id: 'npc_b', name: 'B' };
    actors.set(a.id, a); actors.set(b.id, b);
    let unblock;
    const gate = new Promise(resolve => { unblock = resolve; });
    const first = readiness.run(async () => { readiness.register('npc', a); await gate; });
    await readiness.run(async () => { readiness.register('npc', b); });
    assert.match(getOwner().compose().generationPrefix, /<name>B<\/name>/);
    assert.doesNotMatch(getOwner().compose().generationPrefix, /<name>A<\/name>/);
    unblock(); await first;
    assert.match(getOwner().compose().generationPrefix, /<name>A<\/name>/);
    const failure = new Error('child initialization failed');
    await assert.rejects(readiness.run(async () => { readiness.register('npc', { id: 'npc_bad' }); readiness.fail(failure); }), error => error === failure);
    assert.doesNotMatch(getOwner().compose().generationPrefix, /npc_bad/);
    await assert.rejects(readiness.run(async () => { readiness.register('npc', { id: 'npc_old' }); replaceOwner(); }), /runtime/);
});

test('native generated inventory stack merge publishes only the surviving quantity and releases readiness', async () => {
    const Globals = require('../Globals.js');
    const Thing = require('../Thing.js');
    const Player = require('../Player.js');
    const ThingMutationService = require('../ThingMutationService.js');
    const Placement = require('../ItemPlacementContext.js');
    const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');
    const names = ['config', 'contextPublicationReady', 'getTurnPromptContext', 'registerContextGeneratedEntity',
        'discardContextGeneratedEntity', 'retireContextGeneratedThing', 'isContextEntityPending', 'resolveContextEntityScope', 'captureContextBeforeChange',
        'releaseContextBeforeChange', 'queueContextUpdate'];
    const old = Object.fromEntries(names.map(name => [name, Globals[name]]));
    Globals.config = withStandardTestConfig(Globals.config);
    Globals.contextPublicationReady = false;
    const player = new Player({ id: 'merge_readiness_player', name: 'Hero' });
    const keeper = new Thing({ id: 'merge_readiness_keeper', name: 'Violet Residue', description: 'A violet glob.', thingType: 'item', level: 2, count: 2 });
    player.addInventoryItem(keeper);
    const owner = new TurnPromptContext({ runtimeGeneration: 'merge_world', projectChange: change => {
        const item = Thing.getById(change.id);
        if (change.type === 'entity-ready' && !item) throw new Error(`missing generated thing ${change.id}`);
        if (change.type === 'entity-ready') return { components: [{ key: `${change.id}:quantity`, value: item.count, text: `<item>${item.id}:${item.count}</item>` }] };
        if (change.type === 'entity') return { components: change.set.map(({ path, value }) => ({ key: `${change.id}:${path}`, value, text: `<${path}>${value}</${path}>` })) };
        return { components: [] };
    } });
    owner.installEpoch({ turnToken: 'merge_turn', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    const notifications = [];
    const resolveScope = (_kind, id) => {
        if (!Thing.getById(id)) throw new Error(`missing generated thing ${id}`);
        return player.hasInventoryItem(id) ? { kind: 'holder', holderId: player.id } : { kind: 'unprojected' };
    };
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true, resolveScope,
        append: input => { notifications.push(input); return owner.append(input); } });
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => owner;
    Globals.registerContextGeneratedEntity = (kind, value) => readiness.register(kind, value);
    Globals.discardContextGeneratedEntity = (kind, id) => readiness.discard(kind, id);
    Globals.retireContextGeneratedThing = id => readiness.retireThing(id);
    Globals.isContextEntityPending = (kind, id) => readiness.isPending(kind, id);
    Globals.resolveContextEntityScope = resolveScope;
    Globals.captureContextBeforeChange = () => ({});
    Globals.releaseContextBeforeChange = () => {};
    Globals.queueContextUpdate = input => {
        const changes = readiness.hold(input);
        if (changes.length) { notifications.push({ ...input, changes }); owner.append({ ...input, changes }); }
    };
    const registry = new Map([[keeper.id, keeper]]);
    Thing.registerRuntimeRegistry(registry);
    let incomingId;
    try {
        await readiness.run(async () => {
            const service = new ThingMutationService();
            const created = service.commitCreate(service.prepareCreate({ name: keeper.name, description: keeper.description, thingType: 'item', level: 2, count: 3 }), { runtimeRegistry: registry }).thing;
            incomingId = created.id;
            assert.equal(readiness.isPending('thing', incomingId), true);
            player.addInventoryItem(created);
            assert.equal(Thing.getById(incomingId), null);
        });
        readiness.retryPending();
        assert.equal(keeper.count, 5);
        assert.equal(registry.has(incomingId), false);
        const changes = notifications.flatMap(input => input.changes);
        assert.ok(!changes.some(change => change.id === incomingId), 'the deleted generated ID is never published');
        const quantities = changes.filter(change => change.id === keeper.id && change.type === 'entity')
            .flatMap(change => change.set.filter(field => field.path === 'quantity').map(field => field.value));
        assert.deepEqual(quantities, [5]);
        assert.equal(readiness.isPending('thing', incomingId), false);
    } finally {
        Object.assign(Globals, old); Thing.unregisterRuntimeRegistry(registry); Placement.resetRuntime(); Thing.clear(); Player.clearRuntimeRegistries();
    }
});

test('rolled-back staged native merge keeps the restored generated source pending and publishable', async () => {
    const Globals = require('../Globals.js'), Thing = require('../Thing.js'), Placement = require('../ItemPlacementContext.js');
    const names = ['contextPublicationReady', 'registerContextGeneratedEntity', 'retireContextGeneratedThing', 'resolveContextEntityScope',
        'captureContextBeforeChange', 'releaseContextBeforeChange', 'appendContextUpdate'];
    const old = Object.fromEntries(names.map(name => [name, Globals[name]]));
    Globals.rotateContextRuntime('rollback_merge_world', { projectChange: change => ({ components: [{ key: `${change.id}:name`, value: change.id, text: `<item>${change.id}</item>` }] }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_rollback', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    const owner = Globals.getTurnPromptContext(), sent = [];
    const scope = (_kind, id) => { if (!Thing.getById(id)) throw new Error(`missing ${id}`); return { kind: 'holder', holderId: 'rollback_holder' }; };
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true, resolveScope: scope,
        registerRollback: callback => Globals.registerContextRollback(callback), deferCommit: callback => Globals.deferUntilContextCommit(callback),
        append: input => { sent.push(input); return owner.append(input); } });
    Globals.contextPublicationReady = true;
    Globals.registerContextGeneratedEntity = (kind, item) => readiness.register(kind, item);
    Globals.retireContextGeneratedThing = id => readiness.retireThing(id);
    Globals.resolveContextEntityScope = scope;
    Globals.captureContextBeforeChange = () => ({}); Globals.releaseContextBeforeChange = () => {};
    Globals.appendContextUpdate = input => { const changes = readiness.hold(input); if (changes.length) owner.append({ ...input, changes }); };
    const keeper = new Thing({ id: 'rollback_keeper', name: 'Coin', description: 'Coin.', thingType: 'item', count: 2 });
    const source = new Thing({ id: 'rollback_source', name: 'Coin', description: 'Coin.', thingType: 'item', count: 1 });
    try {
        await readiness.run(async () => {
            readiness.register('thing', source);
            const restore = source.captureDeletionRollback();
            assert.throws(() => Globals.withStagedContextUpdates({ runtimeGeneration: 'rollback_merge_world', operationId: 'rollback_merge', operationVersion: '1' }, () => {
                Thing.mergeIntoExistingStack(source, [keeper]);
                restore(); keeper.count = 2;
                throw new Error('native rollback');
            }), /native rollback/);
            assert.equal(Thing.getById(source.id), source);
            assert.equal(readiness.isPending('thing', source.id), true);
        });
        assert.equal(sent.flatMap(input => input.changes).filter(change => change.type === 'entity-ready' && change.id === source.id).length, 1);
        const nestedKeeper = new Thing({ id: 'rollback_nested_keeper', name: 'Token', description: 'Token.', thingType: 'item', count: 2 });
        const nestedSource = new Thing({ id: 'rollback_nested_source', name: 'Token', description: 'Token.', thingType: 'item', count: 1 });
        const restoreNested = nestedSource.captureDeletionRollback();
        const original = new Error('outer native rollback');
        assert.throws(() => Globals.withStagedContextUpdates({ runtimeGeneration: 'rollback_merge_world', operationId: 'rollback_outer', operationVersion: '1' }, () => {
            readiness.run(() => { readiness.register('thing', nestedSource); Thing.mergeIntoExistingStack(nestedSource, [nestedKeeper]); });
            restoreNested(); nestedKeeper.count = 2;
            throw original;
        }), error => error === original);
        assert.equal(Thing.getById(nestedSource.id), nestedSource);
        assert.equal(readiness.isPending('thing', nestedSource.id), false);
    } finally { Object.assign(Globals, old); Placement.resetRuntime(); Thing.clear(); }
});
