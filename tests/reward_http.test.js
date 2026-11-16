'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { GameplayMutationGate } = require('../GameplayMutationGate');
const RewardGameplayRuntime = require('../RewardGameplayRuntime');
const { create, assertFreshChatRequest } = require('../RewardGameplayHttp');

function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
async function fixture(t) {
    const gate = new GameplayMutationGate();
    const player = { id: 'player_1' }; let generation = 0; let pending = false; let continuation = null;
    const events = []; const started = deferred(); const released = deferred();
    const runtime = new RewardGameplayRuntime({ gate, getPlayer: () => player, getNativeGeneration: () => generation, isDecisionBusy: () => false,
        assertRequestAllowed: (_request, options) => { if (pending && !options.allowPending) throw Object.assign(new Error('Delivery required'), { code: 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' }); }, onAdmitted: () => () => released.resolve() });
    const wrap = create({ runtime, getPlayer: () => player, getNativeGeneration: () => generation,
        waitForContextWork: async () => { events.push('wait'); if (continuation) await continuation.promise; },
        reconcile: () => { runtime.assertCurrent(); events.push('reconcile'); } });
    const app = express(); app.use(express.json());
    app.post('/operation', wrap(async (req, res) => { events.push('handler'); started.resolve(); if (req.body.waitBeforeResponse) await continuation.promise; res.json({ ok: true }); }));
    app.post('/decision', wrap((_req, res) => { pending = false; res.json({ decided: true }); }, { allowPending: true, decision: true }));
    app.post('/input', (_req, res) => { continuation.resolve(); res.json({ resumed: true }); });
    app.use((error, _req, res, _next) => { events.push(`error:${error.code || error.message}`); if (!res.headersSent) res.status(500).json({ error: error.message }); });
    const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}`;
    const post = (route, body = {}, signal) => fetch(url + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    return { gate, events, started, released, post, setPending: value => { pending = value; }, setContinuation: value => { continuation = value; }, replace: () => { generation += 1; } };
}

test('HTTP response reconciles under lease and tracked continuation retains admission until input resumes it', async t => {
    const f = await fixture(t); const work = deferred(); f.setContinuation(work);
    const response = await f.post('/operation'); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
    assert.deepEqual(f.events, ['handler', 'reconcile', 'wait']);
    const busy = await f.post('/operation'); assert.equal(busy.status, 409); assert.equal((await busy.json()).code, 'GAMEPLAY_BUSY');
    const resumed = await f.post('/input'); assert.equal(resumed.status, 200);
    await f.released.promise;
    assert.deepEqual(f.events, ['handler', 'reconcile', 'wait', 'reconcile']);
    f.setContinuation(null); const next = await f.post('/operation'); assert.equal(next.status, 200);
});

test('pending delivery blocks gameplay but allows its decision', async t => {
    const f = await fixture(t); f.setPending(true);
    const blocked = await f.post('/operation'); assert.equal(blocked.status, 409); assert.equal((await blocked.json()).code, 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED');
    const decision = await f.post('/decision'); assert.equal(decision.status, 200); assert.equal((await decision.json()).decided, true);
    assert.equal((await f.post('/operation')).status, 200);
});

test('disconnect does not release a live handler and replacement skips old generation settlement', async t => {
    const f = await fixture(t); const work = deferred(); f.setContinuation(work); const controller = new AbortController();
    const abandoned = f.post('/operation', { waitBeforeResponse: true }, controller.signal).catch(error => error);
    await f.started.promise; controller.abort(); await abandoned;
    assert.equal((await f.post('/operation')).status, 409);
    f.replace(); work.resolve();
    await f.released.promise;
    assert.deepEqual(f.events.filter(event => event === 'wait' || event === 'reconcile'), []);
    f.setContinuation(null); assert.equal((await f.post('/operation')).status, 200);
});

test('chat freshness permits its own admission but rejects another active or historical ID', () => {
    const request = { body: { requestId: 'chat_1' } }; const activeRequestIds = new Set(['chat_1']);
    assert.doesNotThrow(() => assertFreshChatRequest({ request, admittedRequest: request, activeRequestIds, history: [] }));
    assert.throws(() => assertFreshChatRequest({ request, admittedRequest: {}, activeRequestIds, history: [] }), { status: 409, code: 'CHAT_REQUEST_ID_REUSED' });
    assert.throws(() => assertFreshChatRequest({ request, admittedRequest: request, activeRequestIds, history: [{ id: 'chat_1' }] }), { status: 409, code: 'CHAT_REQUEST_ID_REUSED' });
});
