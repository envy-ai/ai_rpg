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
