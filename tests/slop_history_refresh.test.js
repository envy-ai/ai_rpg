'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const SlopHistoryRefresh = require('../SlopHistoryRefresh.js');

const payload = text => ({ historySegments: [text], npcNameStopwords: [], ngramEntries: [] });
const finished = worker => new Promise((resolve, reject) => {
    worker.ref();
    const cleanup = () => { worker.off('message', onMessage); worker.off('error', onError); worker.unref(); };
    const onMessage = value => { cleanup(); resolve(value); };
    const onError = error => { cleanup(); reject(error); };
    worker.once('message', onMessage);
    worker.once('error', onError);
});

test('late worker results cannot replace a newer synchronous history snapshot', async () => {
    const manager = new SlopHistoryRefresh();
    try {
        manager.queueRefresh(payload('old history'));
        const completion = finished(manager.worker);
        const latest = manager.getReadyOrPrepareSync(payload('new history'));
        assert.equal(latest.historyText, 'new history');
        await completion;
        assert.equal(manager.getReadyOrPrepareSync(payload('new history')), latest);
        manager.invalidate();
        assert.equal(manager.getReadyOrPrepareSync(payload('after reset')).historyText, 'after reset');
    } finally { await manager.close(); }
});

test('reset invalidates an in-flight result instead of publishing old history', async () => {
    const manager = new SlopHistoryRefresh();
    try {
        manager.queueRefresh(payload('before reset'));
        const completion = finished(manager.worker);
        manager.invalidate();
        const latest = manager.getReadyOrPrepareSync(payload('after reset'));
        await completion;
        assert.equal(manager.getReadyOrPrepareSync(payload('after reset')), latest);
        assert.equal(latest.historyText, 'after reset');
    } finally { await manager.close(); }
});

test('failure from an obsolete worker job does not poison newer history', async () => {
    const manager = new SlopHistoryRefresh();
    try {
        manager.queueRefresh({ historySegments: [null], npcNameStopwords: [], ngramEntries: [] });
        const completion = finished(manager.worker);
        const latest = manager.getReadyOrPrepareSync(payload('valid current history'));
        await completion;
        assert.equal(manager.getReadyOrPrepareSync(payload('valid current history')), latest);
    } finally { await manager.close(); }
});

test('history refresh coalesces pending updates and retains the latest result', async () => {
    const manager = new SlopHistoryRefresh();
    try {
        manager.queueRefresh(payload('first'));
        const first = finished(manager.worker);
        manager.queueRefresh(payload('discarded intermediate'));
        manager.queueRefresh(payload('latest'));
        await first;
        const second = finished(manager.worker);
        await second;
        assert.equal(manager.getReadyOrPrepareSync(payload('latest')).historyText, 'latest');
        assert.equal(manager.pending, null);
        assert.equal(manager.inFlight, null);
    } finally { await manager.close(); }
});

test('a lazy old-prompt snapshot does not cancel a newer queued history refresh', async () => {
    const manager = new SlopHistoryRefresh();
    try {
        manager.queueRefresh(payload('prompt history'));
        const first = finished(manager.worker);
        manager.queueRefresh(payload('newer turn'));
        assert.equal(manager.getReadyOrPrepareSync(payload('prompt history'), { publish: false }).historyText, 'prompt history');
        assert.equal(manager.ready, null, 'a private prompt snapshot cannot replace the shared ready snapshot');
        await first;
        const second = finished(manager.worker);
        await second;
        assert.equal(manager.ready.snapshot.historyText, 'newer turn');
        assert.equal(manager.getReadyOrPrepareSync(payload('newer turn')), manager.ready.snapshot);
    } finally { await manager.close(); }
});

test('a queued API history refresh cancelled by reset cannot poison a later prompt', async () => {
    const fs = require('node:fs'), vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const captureLiveSlopHistoryPayload = session =>');
    const end = source.indexOf('        const resolveSlopHistorySegments =', start);
    assert.ok(start >= 0 && end > start);
    const calls = [];
    const context = { Globals: {}, setImmediate, Utils: { getNpcNameStopwords: () => new Set() },
        getSlopHistorySegments: () => ['current'], slopHistoryRefresh: {
            invalidate: () => calls.push('reset'), queueRefresh: value => calls.push(value),
            recordFailure: error => calls.push(error), close: () => Promise.resolve()
        } };
    vm.createContext(context);
    vm.runInContext(`let latestLiveSlopRuleSession = { ngramEntries: [] }; let slopRefreshQueued = false; let slopRefreshClosed = false; let slopRefreshGeneration = 0;\n${source.slice(start, end)}\nthis.setRules = value => { latestLiveSlopRuleSession = value; };`, context);
    context.Globals.notifySlopHistoryChanged();
    context.Globals.notifySlopHistoryReset();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['reset']);
    context.setRules({ ngramEntries: [] });
    context.Globals.notifySlopHistoryChanged();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 2);
    assert.deepEqual(Array.from(calls[1].historySegments), ['current']);
});

test('live controller marks preparation failures terminal for TinyBrain retries', async () => {
    const fs = require('node:fs'), vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const createLiveDeslopControllerForPrompt = async ({ includeNgrams = true } = {}) =>');
    const end = source.indexOf('        const formatLiveTokenStreamFallbackLogContent', start);
    assert.ok(start >= 0 && end > start);
    for (const failurePoint of ['queue', 'acquire']) {
        const failure = new Error(`snapshot ${failurePoint} failed`);
        const context = {
            Globals: { createSlopAnalysisSession: async () => ({ ngramEntries: [] }) },
            captureLiveSlopHistoryPayload: () => ({ historySegments: [], npcNameStopwords: [], ngramEntries: [] }),
            slopHistoryRefresh: {
                queueRefresh: () => { if (failurePoint === 'queue') throw failure; },
                getReadyOrPrepareSync: () => { if (failurePoint === 'acquire') throw failure; }
            },
            markFatalLiveSlopPreparationError: error => { error.fatalTinyBrainExecution = true; return error; },
            getRecentSlopHistorySegments: () => [], getRecentAssistantProseHistorySegments: () => [],
            LiveRepeatedNgramDetector: class {}, LiveSlopDraftAccumulator: class {},
            LiveDeslopController: class { constructor(options) { this.detectSlop = options.detectSlop; } },
            detectLiveSlop: async () => null
        };
        vm.createContext(context);
        vm.runInContext(`let latestLiveSlopRuleSession;\n${source.slice(start, end)}\nthis.create = createLiveDeslopControllerForPrompt;`, context);
        if (failurePoint === 'queue') {
            await assert.rejects(context.create(), error => error === failure && error.fatalTinyBrainExecution === true);
        } else {
            const controller = await context.create();
            await assert.rejects(async () => controller.detectSlop('prose'), error => error === failure && error.fatalTinyBrainExecution === true);
        }
    }
});

test('worker failure surfaces; closing cannot poison a replacement or restart a closed manager', async () => {
    const manager = new SlopHistoryRefresh();
    try {
        manager.queueRefresh({ historySegments: [null], npcNameStopwords: [], ngramEntries: [] });
        await finished(manager.worker);
        assert.throws(() => manager.getReadyOrPrepareSync(payload('next')), /slop history refresh failed/i);
    } finally { await manager.close(); }
    const old = new SlopHistoryRefresh();
    const fresh = new SlopHistoryRefresh();
    try {
        old.queueRefresh(payload('old worker'));
        const oldClose = old.close();
        assert.throws(() => old.queueRefresh(payload('forbidden')), /closed/i);
        fresh.queueRefresh(payload('replacement'));
        const replacementFinished = finished(fresh.worker);
        await oldClose;
        await replacementFinished;
        assert.equal(fresh.getReadyOrPrepareSync(payload('replacement')).historyText, 'replacement');
    } finally { await fresh.close(); }
});
