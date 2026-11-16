const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { loadBuildBasePromptContext } = require('./helpers/baseContextFixtures.js');

test('native final history projection excludes user/system diagnostics while routing plot guidance', () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function publishFinalContextHistoryEntry('), end = source.indexOf('\nfunction getNativeBaseContextProjection()', start);
    assert.ok(start > 0 && end > start);
    const build = loadBuildBasePromptContext();
    const native = build().nativeHistoryProjection;
    const emitted = [];
    const sandbox = { Globals: { contextPublicationReady: true, queueContextUpdate: input => emitted.push(input),
        releaseContextBeforeChange() {}, releaseSettledContextOperationReceipt() {} },
        getNativeBaseContextProjection: () => ({}), nativeBaseHistoryProjection: native,
        contextHistoryVersions: new WeakMap(), pendingContextHistoryPublications: new Map(), deferredContextUserEntry: null, runtimeGenerationId: 'world_1', Error };
    vm.runInNewContext(`${source.slice(start, end)}\nglobalThis.publish = publishFinalContextHistoryEntry; globalThis.flush = flushPendingContextHistoryPublications;`, sandbox);
    for (const entry of [
        { id: 'user_1', role: 'user', content: 'Current input.' },
        { id: 'system_1', role: 'system', content: 'Internal system.' },
        { id: 'debug_1', role: 'assistant', type: 'tool-call-debug', content: 'Tool call debug: 1 call' },
        { id: 'ephemeral_1', role: 'assistant', ephemeral: true, content: 'Pending.' }
    ]) sandbox.publish(entry);
    assert.equal(emitted.length, 0);
    const passage = { id: 'story_1', role: 'assistant', content: 'The lantern lights.' };
    sandbox.publish(passage); sandbox.publish(passage);
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0].changes[0].type, 'evidence');
    assert.match(emitted[0].changes[0].text, /The lantern lights\./);
    sandbox.publish({ id: 'plot_1', role: 'system', type: 'plot-summary', content: 'A hidden direction.' });
    assert.equal(emitted.length, 2);
    assert.equal(emitted[1].changes[0].guidanceKind, 'plot-summary');
    const attempts = [];
    const failure = new Error('queue failed');
    sandbox.Globals.queueContextUpdate = input => { attempts.push(input); if (attempts.length === 1) throw failure; };
    const committed = { id: 'story_committed', role: 'assistant', content: 'Accepted prose.' };
    assert.throws(() => sandbox.publish(committed), error => error === failure);
    assert.equal(sandbox.pendingContextHistoryPublications.size, 1);
    sandbox.flush();
    assert.equal(sandbox.pendingContextHistoryPublications.size, 0);
    assert.equal(attempts[0], attempts[1]);
    assert.equal(attempts[1].operationId, 'history-entry:story_committed');
    sandbox.publish(committed);
    assert.equal(attempts.length, 2);
});
