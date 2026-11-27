const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { loadBuildBasePromptContext } = require('./helpers/baseContextFixtures.js');

function fixture(queue, projection = null) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const pushStart = source.indexOf('function pushChatEntry('), pushEnd = source.indexOf('\nGlobals.appendChatEntry =', pushStart);
    const publishStart = source.indexOf('function publishFinalContextHistoryEntry('), publishEnd = source.indexOf('\nfunction getNativeBaseContextProjection()', publishStart);
    assert.ok(pushStart > 0 && pushEnd > pushStart && publishStart > 0 && publishEnd > publishStart);
    const history = [], native = projection || loadBuildBasePromptContext()().nativeHistoryProjection;
    let serial = 0;
    const sandbox = { Globals: { contextPublicationReady: true, queueContextUpdate: queue, getTurnPromptContext: () => ({ turnToken: 'turn_1' }),
        captureContextBeforeChange: () => 'token', releaseContextBeforeChange() {}, releaseSettledContextOperationReceipt() {} },
        IdGenerator: { nextSequential: () => `guidance_${++serial}` },
        normalizeChatEntry: entry => ({ ...entry }), scrubGeneratedBrackets: text => text,
        getCurrentWorldTimeSnapshotForHistoryEntry: () => null, collectNpcNamesForContext: () => [],
        getNativeBaseContextProjection: () => ({}), nativeBaseHistoryProjection: native,
        chatHistory: history, contextHistoryVersions: new WeakMap(), pendingContextHistoryPublications: new Map(),
        deferredContextUserEntry: null, runtimeGenerationId: 'world_1', Error };
    vm.runInNewContext(`${source.slice(publishStart, publishEnd)}\n${source.slice(pushStart, pushEnd)}\nglobalThis.push = pushChatEntry; globalThis.flush = flushPendingContextHistoryPublications; globalThis.prepareCorrections = prepareContextHistoryCorrections;`, sandbox);
    return { sandbox, history };
}
const entry = (id, role, type, content) => ({ id, role, type, content, locationId: 'loc_1' });

test('unrelated finalized entries do not release current input before accepted primary reply', () => {
    const sent = [], f = fixture(input => sent.push(input));
    f.sandbox.push(entry('user_1', 'user', 'user-action', 'Open the door.'));
    f.sandbox.push(entry('npc_1', 'assistant', 'npc-action', 'A guard moves.'));
    assert.equal(sent.some(input => input.operationId === 'history-entry:user_1'), false);
    f.sandbox.push(entry('reply_1', 'assistant', 'player-action', 'The door opens.'), null, null, { completesUserInput: true });
    assert.deepEqual(sent.slice(-2).map(input => input.operationId), ['history-entry:user_1', 'history-entry:reply_1']);
    assert.equal(f.history.length, 3);
});

test('user publication failure retains both accepted entries for ordered retry without reappend', () => {
    const sent = []; let fail = true;
    const f = fixture(input => { sent.push(input); if (input.operationId === 'history-entry:user_2' && fail) { fail = false; throw new Error('user publication failed'); } });
    f.sandbox.push(entry('user_2', 'user', 'user-action', 'Open the door.'));
    assert.throws(() => f.sandbox.push(entry('reply_2', 'assistant', 'player-action', 'The door opens.'), null, null, { completesUserInput: true }), /user publication failed/);
    assert.equal(f.history.length, 2);
    assert.equal(f.sandbox.pendingContextHistoryPublications.size, 2);
    f.sandbox.flush();
    assert.deepEqual(sent.map(input => input.operationId), ['history-entry:user_2', 'history-entry:user_2', 'history-entry:reply_2']);
    assert.equal(f.history.length, 2);
    assert.throws(() => f.sandbox.push(entry('reply_2', 'assistant', 'player-action', 'The door opens.'), null, null, { completesUserInput: true }), /duplicate ID/);
    assert.equal(f.history.length, 2);
    assert.equal(f.sandbox.pendingContextHistoryPublications.size, 0);
});

test('excluded accepted primary reply still releases eligible user history only', () => {
    const sent = [], f = fixture(input => sent.push(input));
    f.sandbox.push(entry('user_3', 'user', 'user-action', 'Ask about the door.'));
    f.sandbox.push({ ...entry('reply_3', 'assistant', 'generic-prompt-response', 'Private answer.'),
        metadata: { excludeFromBaseContextHistory: true } }, null, null, { completesUserInput: true });
    assert.deepEqual(sent.map(input => input.operationId), ['history-entry:user_3']);
    assert.equal(f.history.length, 2);
});

test('NPC thoughts appear before the action in both saved and published history', () => {
    const sent = [], f = fixture(input => sent.push(input));
    const entries = [];
    const action = f.sandbox.push(entry('action', 'user', 'user-action', 'Approach the gate.'), entries);
    f.sandbox.push({
        ...entry('thoughts', 'assistant', 'npc-thoughts', '# Character thoughts as of this moment:\n- Bob: Keep the gate shut.'),
        parentId: action.id,
        metadata: { hiddenFromClient: true }
    }, entries, null, { beforeEntry: action });
    f.sandbox.push(entry('debug', 'system', 'llm-reasoning-debug', '- **Bob**\n  - Keep the gate shut.'), entries);
    f.sandbox.push(entry('reply', 'assistant', 'player-action', 'The guard bars the gate.'), entries, null, { completesUserInput: true });
    assert.deepEqual(f.history.map(item => item.id), ['thoughts', 'action', 'debug', 'reply']);
    assert.deepEqual(entries.map(item => item.id), ['thoughts', 'action', 'debug', 'reply']);
    assert.deepEqual(sent.map(item => item.operationId), ['history-entry:thoughts', 'history-entry:action', 'history-entry:reply']);
});

test('native history corrections update represented passages and ignore excluded entries', () => {
    const raw = entry('raw', 'assistant', 'player-action', 'A long old passage with a deliberately lengthy introduction that exceeds the locator boundary before its secret ending.');
    const excluded = { ...entry('excluded', 'assistant', 'generic-prompt-response', 'Private.'), metadata: { excludeFromBaseContextHistory: true } };
    for (const e of [raw, excluded]) delete e.locationId;
    const native = loadBuildBasePromptContext({ chatHistory: [raw, excluded], config: { summaries: { max_unsummarized_log_entries: 10, max_summarized_log_entries: 0 } } })().nativeHistoryProjection;
    const sent = [], f = fixture(value => sent.push(value), native);
    const finish = f.sandbox.prepareCorrections([raw, excluded]);
    raw.content = 'The corrected passage.';
    excluded.content = 'Still private.';
    finish();
    assert.equal(sent.length, 1);
    const text = sent[0].changes[0].text;
    assert.match(text, /The corrected passage/);
    assert.doesNotMatch(text, /secret ending|Still private/);
});

test('older summarized corrections withdraw only the represented summary, including after a new turn', () => {
    const old = entry('old', 'assistant', 'player-action', 'Unabridged secret source body.');
    delete old.locationId;
    old.summary = 'A concise public summary.';
    const native = loadBuildBasePromptContext({ chatHistory: [old], sandbox: { formatHiddenSummaryLine: (_entry, text) => text }, config: { summaries: { max_unsummarized_log_entries: 0, max_summarized_log_entries: 10 } } })().nativeHistoryProjection;
    assert.equal(native.reference(old).mode, 'summary');
    const sent = [], f = fixture(value => sent.push(value), native);
    f.sandbox.contextHistoryVersions.set(old, { text: 'An earlier raw journal passage with secret source body.', revision: 2, mode: 'passage', turnToken: 'previous_turn' });
    const finish = f.sandbox.prepareCorrections([old]);
    old.content = 'Edited secret source body.';
    finish();
    assert.equal(sent.length, 1);
    assert.match(sent[0].changes[0].text, /Withdraw/);
    assert.match(sent[0].changes[0].text, /concise public summary/);
    assert.doesNotMatch(sent[0].changes[0].text, /secret source body/i);
});

test('batch deletion retains all correction notifications when the first append fails', () => {
    const first = entry('delete_1', 'assistant', 'player-action', 'First removed passage.');
    const second = entry('delete_2', 'assistant', 'player-action', 'Second removed passage.');
    delete first.locationId; delete second.locationId;
    const native = loadBuildBasePromptContext({ chatHistory: [first, second], config: { summaries: { max_unsummarized_log_entries: 10, max_summarized_log_entries: 0 } } })().nativeHistoryProjection;
    let fail = true; const attempts = [];
    const f = fixture(value => { attempts.push(value); if (fail) { fail = false; throw new Error('append failed'); } }, native);
    const finish = f.sandbox.prepareCorrections([first, second]);
    assert.throws(() => finish({ removed: true }), /append failed/);
    assert.equal(f.sandbox.pendingContextHistoryPublications.size, 2);
    f.sandbox.flush();
    assert.deepEqual(attempts.map(value => value.operationId), ['history-entry:delete_1', 'history-entry:delete_1', 'history-entry:delete_2']);
    assert.ok(attempts.every(value => value.changes[0].text.startsWith('Withdraw ')));
    assert.equal(f.sandbox.pendingContextHistoryPublications.size, 0);
});

test('editing a scene-covered entry withdraws its native scene label without revealing source', () => {
    const first = { id: 'story-1', role: 'assistant', type: 'player-action', content: 'Secret first source.' };
    const second = { id: 'story-2', role: 'assistant', type: 'player-action', content: 'Secret second source.' };
    const scenes = new (require('../SceneSummaies.js'))();
    scenes.addSummaryResult({ summarizedRange: { start: 1, end: 2 }, entryIndexMap: [
        { entryId: first.id, index: 1 }, { entryId: second.id, index: 2 }
    ], scenes: [{ startIndex: 1, endIndex: 2, startEntryId: first.id, endEntryId: second.id, summary: 'Public scene summary.' }] });
    const native = loadBuildBasePromptContext({ chatHistory: [first, second], sceneSummaries: scenes,
        saveMetadata: { summaryStyle: 'scene' }, config: { summaries: { max_unsummarized_log_entries: 10, max_summarized_log_entries: 10 } } })().nativeHistoryProjection;
    assert.equal(native.reference(first).mode, 'scene');
    const sent = [], f = fixture(value => sent.push(value), native);
    const finish = f.sandbox.prepareCorrections([first]);
    first.content = 'A newly edited secret source.';
    finish();
    assert.equal(sent.length, 1);
    assert.match(sent[0].changes[0].text, /^Withdraw Scene 1;/);
    assert.doesNotMatch(sent[0].changes[0].text, /secret|Public scene summary/i);
});

test('selected plot guidance edits, fallback deletion, and last deletion publish exact current guidance', () => {
    const sent = [], f = fixture(value => sent.push(value));
    const older = entry('plot_old', 'assistant', 'plot-summary', 'Older guidance.');
    const latest = entry('plot_new', 'assistant', 'plot-summary', 'Latest guidance.');
    f.history.push(older, latest);
    const ignored = f.sandbox.prepareCorrections([older]); older.content = 'Edited older guidance.'; ignored();
    assert.equal(sent.length, 0);
    const edit = f.sandbox.prepareCorrections([latest]); latest.content = 'Edited latest guidance.'; edit();
    assert.equal(sent[0].changes[0].text, 'Edited latest guidance.');
    const removeLatest = f.sandbox.prepareCorrections([latest]); f.history.splice(f.history.indexOf(latest), 1); removeLatest({ removed: true });
    assert.equal(sent[1].changes[0].text, 'Edited older guidance.');
    const removeLast = f.sandbox.prepareCorrections([older]); f.history.splice(f.history.indexOf(older), 1); removeLast({ removed: true });
    assert.deepEqual(Array.from(sent[2].changes[0].remove), ['plotSummary']);
});

test('failed selected plot guidance correction retries the same pending notification', () => {
    let fail = true; const sent = [];
    const f = fixture(value => { sent.push(value); if (fail) { fail = false; throw new Error('append fault'); } });
    const latest = entry('expander', 'assistant', 'plot-expander', 'Original.'); f.history.push(latest);
    const finish = f.sandbox.prepareCorrections([latest]); latest.content = 'Revised.';
    assert.throws(() => finish(), /append fault/);
    assert.equal(f.sandbox.pendingContextHistoryPublications.size, 1);
    f.sandbox.flush();
    assert.equal(sent[0], sent[1]);
    assert.equal(sent[1].changes[0].text, 'Revised.');
});
