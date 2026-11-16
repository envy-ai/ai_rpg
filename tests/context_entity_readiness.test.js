const test = require('node:test');
const assert = require('node:assert/strict');
const ContextEntityReadiness = require('../ContextEntityReadiness.js');
const TurnPromptContext = require('../TurnPromptContext.js');
function fixture() {
    const actors = new Map(), scopes = new Map();
    let owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: change => {
        if (change.type === 'party-membership') return { membershipName: actors.get(change.actorId).name };
        if (change.type === 'entity-ready') return { components: [{ key: `${change.id}:name`, value: actors.get(change.id).name,
            text: `<npc scope="${change.scope.kind}"><name>${actors.get(change.id).name}</name></npc>` }] };
        return { components: change.set.map(({ path, value }) => ({ key: `${change.id}:${path}`, value, text: `<${path}>${value}</${path}>` })) };
    } });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: (_kind, id) => ({ kind: scopes.get(id) || 'local' }), append: value => owner.append(value) });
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
