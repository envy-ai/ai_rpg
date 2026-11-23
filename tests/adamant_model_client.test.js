const test = require('node:test');
const assert = require('node:assert/strict');
const AdamantModelClient = require('../AdamantModelClient.js');

function setup(identity = { service: 'basalt', loaded: false, loading: false, models: [{ id: 'model-a' }, { id: 'model-b' }] }) {
    const calls = [];
    const httpClient = {
        async get(url, options) {
            calls.push({ method: 'GET', url, options });
            return { data: url.endsWith('/status') ? identity : { data: [{ id: 'model-a', status: { value: 'unloaded' } }, { id: 'model-b', status: { value: 'loaded' } }] } };
        },
        async post(url, body, options) {
            calls.push({ method: 'POST', url, body, options });
            const loaded = url.endsWith('/load');
            return { data: { model: body.model, loaded, loading: false, status: loaded ? 'loaded' : 'unloaded' } };
        }
    };
    const client = new AdamantModelClient({ endpoint: 'http://localhost:8080/v1/chat/completions', model: 'model-a', headers: { Authorization: 'Bearer test' }, timeoutMs: 1000, httpClient });
    return { client, calls };
}

test('Adamant reads and controls the exact configured model with authenticated API calls', async () => {
    const { client, calls } = setup();
    assert.equal(await client.getModelStatus(), 'unloaded');
    await client.loadModel();
    await client.unloadModel();
    assert.deepEqual(calls.map(call => [call.method, call.url]), [
        ['GET', 'http://localhost:8080/v1/models'], ['GET', 'http://localhost:8080/v1/status'],
        ['POST', 'http://localhost:8080/v1/load'], ['GET', 'http://localhost:8080/v1/status'],
        ['POST', 'http://localhost:8080/v1/unload']
    ]);
    assert.deepEqual(calls.filter(call => call.body).map(call => call.body), [{ model: 'model-a' }, { model: 'model-a' }]);
    assert.ok(calls.every(call => call.options.headers.Authorization === 'Bearer test'));
});

test('Adamant refuses control of the wrong service or an unadvertised model', async () => {
    for (const identity of [
        { service: 'other', loaded: false, loading: false, models: [{ id: 'model-a' }] },
        { service: 'basalt', loaded: false, loading: false, models: [{ id: 'model-b' }] }
    ]) {
        const { client, calls } = setup(identity);
        await assert.rejects(client.loadModel());
        assert.equal(calls.some(call => call.method === 'POST'), false);
    }
});

test('Adamant skips a redundant load for the exact awake model, but wakes a sleeping model', async () => {
    for (const asleep of [false, true]) {
        const { client, calls } = setup({ service: 'basalt', model: 'model-a', loaded: true, loading: false, asleep, models: [{ id: 'model-a', status: { value: 'loaded' } }] });
        await client.loadModel();
        assert.equal(calls.some(call => call.method === 'POST'), asleep);
    }
});
