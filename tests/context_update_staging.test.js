const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const generation = 'stage_world';
const change = value => ({ type: 'entity', projection: 'actor', id: 'npc_1', set: [{ path: 'name', value }] });
const input = (operationId, changes) => ({ runtimeGeneration: generation, operationId, operationVersion: '1', changes });
function setup() {
    Globals.rotateContextRuntime(generation, { projectChange: entry => ({ components: entry.set.map(({ path, value }) => ({
        key: `${entry.id}:${path}`, value, text: `<${path}>${value}</${path}>`
    })) }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    Globals.contextPublicationReady = true;
}

test('nested postcommit work waits for outer publication and is discarded on native rollback', () => {
    setup();
    const events = [], oldAppend = Globals.appendContextUpdate;
    Globals.appendContextUpdate = () => events.push('append');
    try {
        Globals.withStagedContextUpdates(input('postcommit_success', []), () => {
            Globals.withStagedContextUpdates(input('nested_success', []), () => {
                Globals.queueContextUpdate(input('write', [change('Ada')]));
                Globals.deferUntilContextCommit(() => events.push('handler'));
            });
            assert.deepEqual(events, []);
        });
        assert.deepEqual(events, ['append', 'handler']);
        assert.throws(() => Globals.withStagedContextUpdates(input('postcommit_rollback', []), () => {
            Globals.deferUntilContextCommit(() => events.push('discarded'));
            throw new Error('native rollback');
        }), /native rollback/);
        assert.deepEqual(events, ['append', 'handler']);
    } finally { Globals.appendContextUpdate = oldAppend; }
});

test('postcommit callback waits for append retry and a throwing callback is not relaunched', () => {
    setup();
    const oldAppend = Globals.appendContextUpdate; let appends = 0, handlers = 0, mutations = 0;
    Globals.appendContextUpdate = () => { if (++appends === 1) throw new Error('append fault'); };
    try {
        assert.throws(() => Globals.withStagedContextUpdates(input('postcommit_retry', []), () => {
            mutations++; Globals.queueContextUpdate(input('write', [change('Ada')]));
            Globals.deferUntilContextCommit(() => { handlers++; throw new Error('handler fault'); });
        }), /append fault/);
        assert.equal(handlers, 0);
        assert.throws(() => Globals.withStagedContextUpdates(input('postcommit_retry', []), () => { mutations++; }), /handler fault/);
        assert.equal(handlers, 1);
        Globals.withStagedContextUpdates(input('postcommit_retry', []), () => { mutations++; });
        assert.equal(handlers, 1);
        assert.equal(mutations, 1);
        assert.equal(appends, 2);
    } finally { Globals.appendContextUpdate = oldAppend; }
});

test('postcommit work waits for capture cleanup retry without reappending', () => {
    setup();
    const oldCapture = Globals.captureContextBefore, oldRelease = Globals.releaseContextBefore, oldAppend = Globals.appendContextUpdate;
    let appends = 0, releases = 0, handlers = 0;
    Globals.captureContextBefore = () => {};
    Globals.releaseContextBefore = () => { if (++releases === 1) throw new Error('cleanup fault'); };
    Globals.appendContextUpdate = () => { appends++; };
    try {
        assert.throws(() => Globals.withStagedContextUpdates(input('cleanup_retry', [change('Ada')]), () => {
            Globals.queueContextUpdate(input('write', [change('Ada')]));
            Globals.deferUntilContextCommit(() => { handlers++; });
        }), /cleanup fault/);
        assert.equal(handlers, 0);
        Globals.retryStagedContextUpdates(input('cleanup_retry', []));
        assert.equal(appends, 1);
        assert.equal(releases, 2);
        assert.equal(handlers, 1);
    } finally { Globals.captureContextBefore = oldCapture; Globals.releaseContextBefore = oldRelease; Globals.appendContextUpdate = oldAppend; }
});

test('next base flush retries committed stage once even when its handler reenters the flush', () => {
    setup();
    const oldAppend = Globals.appendContextUpdate; let appends = 0, mutations = 0, handlers = 0;
    Globals.appendContextUpdate = () => { if (++appends === 1) throw new Error('append fault'); };
    try {
        assert.throws(() => Globals.withStagedContextUpdates(input('base_flush', []), () => {
            mutations++; Globals.queueContextUpdate(input('write', [change('Ada')]));
            Globals.deferUntilContextCommit(() => { handlers++; Globals.retryPendingContextStages(); });
        }), /append fault/);
        Globals.retryPendingContextStages();
        assert.equal(appends, 2); assert.equal(mutations, 1); assert.equal(handlers, 1);
        Globals.retryPendingContextStages();
        assert.equal(handlers, 1);
    } finally { Globals.appendContextUpdate = oldAppend; }
});

test('runtime rotation discards pending old-world stage and its deferred callback', () => {
    setup();
    const oldAppend = Globals.appendContextUpdate; let handlers = 0;
    Globals.appendContextUpdate = () => { throw new Error('append fault'); };
    try {
        assert.throws(() => Globals.withStagedContextUpdates(input('old_world', []), () => {
            Globals.queueContextUpdate(input('write', [change('Ada')]));
            Globals.deferUntilContextCommit(() => { handlers++; });
        }), /append fault/);
        Globals.rotateContextRuntime('replacement_world', { projectChange: () => ({ components: [] }) });
        Globals.retryPendingContextStages();
        assert.equal(handlers, 0);
    } finally { Globals.appendContextUpdate = oldAppend; }
});

test('outer commit batches changes; nested failed scope is discarded without erasing surviving work', async () => {
    setup();
    const result = await Globals.withStagedContextUpdates(input('outer', []), async () => {
        Globals.queueContextUpdate(input('first', [change('Ada')]));
        await assert.rejects(Globals.withStagedContextUpdates(input('nested', []), async () => {
            Globals.queueContextUpdate(input('discarded', [change('Bea')]));
            throw new Error('rolled back');
        }), /rolled back/);
        Globals.queueContextUpdate(input('second', [change('Cara')]));
        return 'committed';
    });
    assert.equal(result, 'committed');
    const current = Globals.getTurnPromptContext().compose();
    assert.equal(current.revision, 1);
    assert.match(current.generationPrefix, /Ada/);
    assert.match(current.generationPrefix, /Cara/);
    assert.doesNotMatch(current.generationPrefix, /Bea/);
});

test('before capture from a nested scope is released once even if the outer scope began empty', () => {
    setup();
    const oldCapture = Globals.captureContextBefore, oldRelease = Globals.releaseContextBefore;
    const events = [];
    Globals.captureContextBefore = () => events.push('capture');
    Globals.releaseContextBefore = () => events.push('release');
    try {
        Globals.withStagedContextUpdates(input('outer', []), () => {
            Globals.withStagedContextUpdates(input('nested', [change('Ada')]), () => {});
        });
        assert.deepEqual(events, ['capture', 'release']);
    } finally { Globals.captureContextBefore = oldCapture; Globals.releaseContextBefore = oldRelease; }
});

test('committed stage failure retries exact batch without repeating its callback', () => {
    setup();
    const oldCapture = Globals.captureContextBefore, oldRelease = Globals.releaseContextBefore, oldAppend = Globals.appendContextUpdate;
    const failure = new Error('publication failed');
    let releases = 0, appends = 0, mutations = 0;
    Globals.captureContextBefore = () => {};
    Globals.releaseContextBefore = () => { releases++; };
    Globals.appendContextUpdate = () => { if (++appends === 1) throw failure; };
    try {
        assert.throws(() => Globals.withStagedContextUpdates(input('outer', [change('Ada')]), () => {
            mutations++; Globals.queueContextUpdate(input('write', [change('Ada')])); return 'accepted';
        }), error => error.cause === failure && error.committedOperationId === 'outer');
        assert.equal(releases, 0);
        const result = Globals.withStagedContextUpdates(input('outer', [change('Ada')]), () => { mutations++; });
        assert.equal(result, 'accepted');
        assert.equal(mutations, 1);
        assert.equal(appends, 2);
        assert.equal(releases, 1);
    } finally { Globals.captureContextBefore = oldCapture; Globals.releaseContextBefore = oldRelease; Globals.appendContextUpdate = oldAppend; }
});

test('migration absorbs retired source updates across its outer stage and preserves unrelated changes', () => {
    setup();
    const oldAppend = Globals.appendContextUpdate;
    const batches = [];
    Globals.appendContextUpdate = input => { batches.push(input.changes); return { disposition: 'appended', revision: 1 }; };
    const item = (id, path, value) => ({ type: 'entity', projection: 'item', id, set: [{ path, value }] });
    const remove = { type: 'remove', projection: 'item', id: 'source_1' };
    try {
        Globals.withStagedContextUpdates(input('outer_migration', []), () => {
            const earlier = item('source_1', 'name', 'Earlier');
            Globals.queueContextUpdate(input('earlier', [earlier]));
            Globals.queueContextUpdate(input('unrelated', [item('other_1', 'name', 'Preserved')]));
            const slice = Globals.captureMigrationContextStageSlice();
            Globals.queueContextUpdate(input('intermediate', [item('source_1', 'name', 'Renamed')]));
            Globals.queueContextUpdate(input('merge', [remove, item('keeper_1', 'quantity', 2)]));
            Globals.finalizeMigrationSourceRetirements(slice, ['source_1']);
        });
        assert.equal(batches.length, 1);
        assert.deepEqual(batches[0].map(change => [change.type, change.id]), [
            ['entity', 'other_1'], ['remove', 'source_1'], ['entity', 'keeper_1']
        ]);
        assert.equal(batches[0][0].set[0].value, 'Preserved');
        assert.throws(() => Globals.withStagedContextUpdates(input('rollback_migration', []), () => {
            const slice = Globals.captureMigrationContextStageSlice();
            Globals.queueContextUpdate(input('candidate', [item('source_1', 'name', 'Rejected')]));
            Globals.finalizeMigrationSourceRetirements(slice, ['source_1']);
        }), /final native remove/);
        assert.equal(batches.length, 1);
        Globals.withStagedContextUpdates(input('outer_after_abort', []), () => {
            Globals.queueContextUpdate(input('parent', [item('source_1', 'name', 'Parent')]));
            assert.throws(() => Globals.withStagedContextUpdates(input('nested', []), () => {
                const slice = Globals.captureMigrationContextStageSlice();
                Globals.queueContextUpdate(input('candidate', [item('source_1', 'name', 'Rejected')]));
                Globals.finalizeMigrationSourceRetirements(slice, ['source_1']);
            }), /final native remove/);
        });
        assert.equal(batches.length, 2);
        assert.equal(batches[1][0].set[0].value, 'Parent');
    } finally { Globals.appendContextUpdate = oldAppend; }
});

test('rollback callbacks run once in reverse order and nested failure only undoes its own work', () => {
    setup();
    const events = [];
    assert.equal(Globals.registerContextRollback(() => events.push('outside')), false);
    assert.throws(() => Globals.withStagedContextUpdates(input('rollback_callbacks', []), () => {
        Globals.registerContextRollback(() => events.push('outer first'));
        assert.throws(() => Globals.withStagedContextUpdates(input('nested_rollback_callbacks', []), () => {
            Globals.registerContextRollback(() => events.push('nested first'));
            Globals.registerContextRollback(() => events.push('nested second'));
            throw new Error('nested native failure');
        }), /nested native failure/);
        assert.deepEqual(events, ['nested second', 'nested first']);
        Globals.registerContextRollback(() => events.push('outer second'));
        throw new Error('outer native failure');
    }), /outer native failure/);
    assert.deepEqual(events, ['nested second', 'nested first', 'outer second', 'outer first']);
    Globals.withStagedContextUpdates(input('successful_callbacks', []), () => Globals.registerContextRollback(() => events.push('committed')));
    assert.equal(events.includes('committed'), false);
});

test('rollback callback failures retain both the native failure and undo cause', () => {
    setup();
    const native = new Error('native failure'), undo = new Error('undo failure');
    assert.throws(() => Globals.withStagedContextUpdates(input('rollback_errors', []), () => {
        Globals.registerContextRollback(() => { throw undo; });
        throw native;
    }), error => error instanceof AggregateError && error.cause === native
        && error.errors.some(cause => cause === undo || (cause instanceof AggregateError && cause.errors.includes(undo))));
});
