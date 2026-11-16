const test = require('node:test');
const assert = require('node:assert/strict');
const TurnPromptContext = require('../TurnPromptContext.js');

const runtimeGeneration = 'runtime_1';
function change(path, value) {
    return { type: 'entity', projection: 'actor', id: 'npc_1', set: [{ path, value }] };
}
function input(operationId, changes, operationVersion = '1') {
    return { runtimeGeneration, operationId, operationVersion, changes };
}
function fixture(baselineCoverage = new Map()) {
    const owner = new TurnPromptContext({
        runtimeGeneration,
        projectChange: entry => ({ components: (entry.set || []).map(({ path, value }) => ({
            key: `${entry.projection}:${entry.id}:${path}`,
            value,
            text: `<${path}>${String(value)}</${path}>`
        })) })
    });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: 'System.', generationPrefix: 'Frozen scene.\n' }, baselineCoverage });
    return owner;
}

test('journal appends preserve earlier bytes and previously returned revisions', () => {
    const owner = fixture();
    const initial = owner.compose();
    assert.deepEqual(owner.append(input('op_1', [change('name', 'Ada')])), { disposition: 'appended', revision: 1 });
    const first = owner.compose();
    assert.deepEqual(owner.append(input('op_2', [change('isDead', false)])), { disposition: 'appended', revision: 2 });
    const second = owner.compose();
    assert.equal(initial.revision, 0);
    assert.equal(first.revision, 1);
    assert.equal(second.revision, 2);
    assert.equal(first.generationPrefix.includes('false'), false);
    const close = first.generationPrefix.indexOf('</contextUpdate>');
    assert.ok(close > 0);
    assert.equal(second.generationPrefix.slice(0, close), first.generationPrefix.slice(0, close));
    assert.equal((second.generationPrefix.match(/<contextUpdate>/g) || []).length, 1);
    assert.match(second.generationPrefix, /Ada/);
    assert.match(second.generationPrefix, /false/);
    assert.equal(first.systemPrompt, initial.systemPrompt);
});

test('settled receipt release permits many same-runtime versions without changing covered values', () => {
    const owner = fixture();
    for (let version = 1; version <= 100; version++) {
        const value = `Name ${version}`;
        const operation = input('rotating_operation', [change('name', value)], String(version));
        owner.append(operation);
        assert.equal(owner.append(operation).disposition, 'duplicate');
        owner.releaseOperationReceipts(['rotating_operation']);
        assert.equal(owner.append(operation).disposition, 'unchanged');
        owner.releaseOperationReceipts(['rotating_operation']);
    }
    assert.equal(owner.compose().revision, 100);
});

test('unchanged values and duplicate operations do not advance revision; collisions fail', () => {
    const owner = fixture(new Map([['actor:npc_1:name', 'Ada']]));
    const unchanged = input('noop', [change('name', 'Ada')]);
    assert.deepEqual(owner.append(unchanged), { disposition: 'unchanged', revision: null });
    assert.deepEqual(owner.append(unchanged), { disposition: 'duplicate', revision: null });
    assert.equal(owner.compose().revision, 0);
    assert.deepEqual(owner.append(input('changed', [change('name', 'Bea')])), { disposition: 'appended', revision: 1 });
    assert.deepEqual(owner.append(input('changed', [change('name', 'Bea')])), { disposition: 'duplicate', revision: null });
    assert.throws(() => owner.append(input('changed', [change('name', 'Cara')])), error => {
        assert.match(error.message, /changed/);
        assert.match(error.message, /changes\[0\]\.set\[0\]\.value/);
        return true;
    });
    assert.equal(owner.compose().revision, 1);
});

test('validation rejects invalid fields atomically while preserving zero and false', () => {
    const owner = fixture();
    for (const bad of [
        change('unknownField', 'x'),
        change('name', null),
        change('__proto__', 'x'),
        { ...change('name', 'Ada'), unexpected: true }
    ]) {
        assert.throws(() => owner.append(input('invalid', [bad])), /contextUpdate|field|path|value/i);
        assert.equal(owner.compose().revision, 0);
    }
    assert.deepEqual(owner.append(input('valid', [change('isDead', false)])), { disposition: 'appended', revision: 1 });
    assert.match(owner.compose().generationPrefix, /false/);
});

test('no-epoch publication still validates and remembers operation identities', () => {
    const owner = new TurnPromptContext({ runtimeGeneration, projectChange: entry => ({
        components: entry.set.map(({ path, value }) => ({ key: `${entry.projection}:${entry.id}:${path}`, value, beforeCovered: false, text: `<${path}>${String(value)}</${path}>` }))
    }) });
    assert.throws(() => owner.append(input('invalid', [change('name', null)])), /contextUpdate|value/i);
    assert.throws(() => owner.append({ ...input('stale', [change('name', 'Ada')]), runtimeGeneration: 'runtime_stale' }), /runtime|generation/i);
    const update = input('before', [change('name', 'Ada')]);
    assert.deepEqual(owner.append(update), { disposition: 'included-in-next-base', revision: null });
    assert.deepEqual(owner.append(update), { disposition: 'duplicate', revision: null });
    assert.throws(() => owner.append(input('before', [change('name', 'Bea')])), /before|collision/i);
});

test('no-epoch no-op is distinct from a new eligible change', () => {
    const owner = new TurnPromptContext({ runtimeGeneration, projectChange: entry => ({ components: entry.set.map(({ path, value }) => ({
        key: path, value, beforeCovered: true, beforeValue: value, text: `<${path}>${value}</${path}>`
    })) }) });
    const operation = input('no-change-before-turn', [change('name', 'Ada')]);
    assert.deepEqual(owner.append(operation), { disposition: 'unchanged', revision: null });
    assert.deepEqual(owner.append(operation), { disposition: 'duplicate', revision: null });
});

test('zero, false, and meaningful empty lists are retained while empty optional text is omitted', () => {
    const owner = fixture();
    const item = { type: 'entity', projection: 'item', id: 'item_1', set: [{ path: 'quantity', value: 0 }] };
    assert.deepEqual(owner.append(input('zero', [item])), { disposition: 'appended', revision: 1 });
    assert.match(owner.compose().generationPrefix, /<quantity>0<\/quantity>/);
    assert.deepEqual(owner.append(input('false', [change('isDead', false)])), { disposition: 'appended', revision: 2 });
    assert.deepEqual(owner.append(input('empty-text', [change('name', '   ')])), { disposition: 'unchanged', revision: null });
    assert.deepEqual(owner.append(input('empty-list', [change('selectedImportantMemories', [])])), { disposition: 'appended', revision: 3 });
});

test('completion rejects pending handles and publishes only uncovered native components', () => {
    const scope = { kind: 'local' };
    const owner = new TurnPromptContext({ runtimeGeneration, projectChange: entry => {
        if (entry.type === 'entity-ready') return { components: [
            { key: 'npc_1:name', value: 'Ada', text: '<name>Ada</name>' },
            { key: 'npc_1:description', value: 'A scout', text: '<description>A scout</description>' }
        ] };
        return { components: [] };
    } });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' },
        baselineCoverage: new Map([['npc_1:name', 'Ada']]) });
    const completion = owner.createCompletionHandle({ entityKind: 'npc', id: 'npc_1', scope });
    const ready = { type: 'entity-ready', entityKind: 'npc', id: 'npc_1', scope, completion };
    assert.throws(() => owner.append(input('ready', [ready])), /completion/);
    owner.completeCompletionHandle(completion);
    assert.deepEqual(owner.append(input('ready', [ready])), { disposition: 'appended', revision: 1 });
    const composed = owner.compose().generationPrefix;
    assert.doesNotMatch(composed, /<name>Ada<\/name>/);
    assert.match(composed, /<description>A scout<\/description>/);
    assert.deepEqual(owner.append(input('ready', [ready])), { disposition: 'duplicate', revision: null });
});

test('party membership emits only the native short transition', () => {
    const owner = new TurnPromptContext({ runtimeGeneration, projectChange: () => ({ membershipName: 'Bob & Bea' }) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    const joined = { type: 'party-membership', actorId: 'npc_1', playerId: 'player_1', membership: 'joined' };
    assert.deepEqual(owner.append(input('join', [joined])), { disposition: 'appended', revision: 1 });
    assert.match(owner.compose().generationPrefix, /Bob &amp; Bea joined the party\./);
    assert.doesNotMatch(owner.compose().generationPrefix, /npc_1|player_1/);
});

test('a turn token cannot be silently recaptured', () => {
    const owner = fixture();
    assert.throws(() => owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'different' }, baselineCoverage: new Map() }), /turn|installed/i);
});

test('completion handles reject foreign scope kinds and missing holder identity', () => {
    const owner = fixture();
    assert.throws(() => owner.createCompletionHandle({ entityKind: 'npc', id: 'npc_1', scope: { kind: 'holder', holderId: 'player_1' } }), /scope/i);
    assert.throws(() => owner.createCompletionHandle({ entityKind: 'thing', id: 'item_1', scope: { kind: 'holder' } }), /holder/i);
});

test('registered integer schema accepts safe integers and names fractional or unsafe values', () => {
    const owner = new TurnPromptContext({ runtimeGeneration, schemas: { actor: { modInteger: 'integer' } },
        projectChange: entry => ({ components: entry.set.map(({ path, value }) => ({ key: path, value, text: `<${path}>${value}</${path}>` })) }) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    for (const value of [1.5, Number.MAX_SAFE_INTEGER + 1]) {
        assert.throws(() => owner.append(input(`invalid_${value}`, [change('modInteger', value)])), /changes\[0\]\.set\[0\]\.value/);
    }
    assert.deepEqual(owner.append(input('valid_integer', [change('modInteger', 2)])), { disposition: 'appended', revision: 1 });
});

test('core allows update-rules instructions but rejects an existing update envelope', () => {
    const owner = new TurnPromptContext({ runtimeGeneration, projectChange: () => ({ components: [] }) });
    assert.throws(() => owner.installEpoch({ turnToken: 'bad', core: { systemPrompt: '', generationPrefix: '<contextUpdate>old</contextUpdate>' }, baselineCoverage: new Map() }), /envelope/);
    assert.doesNotThrow(() => owner.installEpoch({ turnToken: 'good', core: { systemPrompt: '', generationPrefix: '<contextUpdateRules>Rules.</contextUpdateRules>' }, baselineCoverage: new Map() }));
});
