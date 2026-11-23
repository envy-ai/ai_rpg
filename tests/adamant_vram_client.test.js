const test = require('node:test');
const assert = require('node:assert/strict');
const AdamantVramClient = require('../AdamantVramClient.js');

const model = 'adamant-model';
function status(overrides = {}) {
    return { service: 'basalt', model, started: 123, loaded: true, loading: false, asleep: false,
        vram: { elastic: true, reserve_mib: 24564, expert_slots: 100 }, machine: { gpu: { total_mib: 24564 } }, ...overrides };
}
function response(overrides = {}) {
    return { status: 'ok', reserve_mib: 24564, vram_free_mib: 13000, expert_slots: 100, ...overrides };
}
function makeClient({ statuses = [status(), status()], metrics = { engine: { model, expert_slots: 1000 } },
    resize = response(), restoreResponse, postError, signal } = {}) {
    const calls = [];
    let index = 0;
    let postIndex = 0;
    const httpClient = {
        get: async (url, options) => {
            calls.push({ method: 'get', url, options });
            return { data: url.endsWith('/metrics') ? metrics : statuses[Math.min(index++, statuses.length - 1)] };
        },
        post: async (url, body, options) => {
            calls.push({ method: 'post', url, body, options });
            if (postError) throw postError;
            return { data: postIndex++ === 0 ? resize : restoreResponse };
        }
    };
    return { client: new AdamantVramClient({ endpoint: 'http://adamant.test/v1/chat/completions', model,
        minFreeVramMib: 12288, httpClient, signal }), calls };
}

test('Adamant shrink requires measured free VRAM, not a successful HTTP response alone', async () => {
    const { client, calls } = makeClient({ resize: response({ vram_free_mib: 12000 }) });
    await assert.rejects(client.releaseForImages(), /12000|free/i);
    assert.equal(client.releaseMayHaveStarted, true);
    assert.equal(calls.filter(call => call.method === 'post').length, 1);
});

test('Adamant refuses a different model before changing VRAM', async () => {
    const { client, calls } = makeClient({ statuses: [status({ model: 'other-model' })] });
    await assert.rejects(client.releaseForImages(), /model/i);
    assert.equal(calls.some(call => call.method === 'post'), false);
});

test('Adamant detects a changed server identity after resize', async () => {
    const { client } = makeClient({ statuses: [status(), status({ started: 124 })] });
    await assert.rejects(client.releaseForImages(), /identity|started/i);
    assert.equal(client.releaseMayHaveStarted, true);
});

test('Adamant transport failure after resize is treated as possibly accepted', async () => {
    const failure = new Error('resize timeout');
    const { client } = makeClient({ postError: failure });
    await assert.rejects(client.releaseForImages(), error => error.cause === failure);
    assert.equal(client.releaseMayHaveStarted, true);
});

test('Adamant accepts a verified partial restoration and reports the pre-render slot count', async () => {
    const { client } = makeClient({ statuses: [status(), status(), status(), status({ vram: { elastic: true, reserve_mib: 700, expert_slots: 999 } })],
        restoreResponse: response({ reserve_mib: 700, vram_free_mib: 500, expert_slots: 999 }) });
    await client.releaseForImages();
    const result = await client.restore();
    assert.equal(result.expert_slots, 999);
    assert.equal(result.previousExpertSlots, 1000);
    assert.equal(client.releaseMayHaveStarted, false);
});

test('Adamant requires the reported restoration to match live status', async () => {
    const { client } = makeClient({ statuses: [status(), status(), status(), status({ vram: { elastic: true, reserve_mib: 700, expert_slots: 800 } })],
        restoreResponse: response({ reserve_mib: 700, vram_free_mib: 500, expert_slots: 999 }) });
    await client.releaseForImages();
    await assert.rejects(client.restore(), /did not confirm/);
    assert.equal(client.releaseMayHaveStarted, true);
});

test('Adamant restoration uses the startup reserve and accepts the original expert slot count after cancellation', async () => {
    const controller = new AbortController();
    const { client, calls } = makeClient({ signal: controller.signal,
        statuses: [status(), status(), status(), status({ vram: { elastic: true, reserve_mib: 700, expert_slots: 1000 } })],
        restoreResponse: response({ reserve_mib: 700, vram_free_mib: 500, expert_slots: 1000 }) });
    await client.releaseForImages();
    controller.abort();
    await client.restore();
    const posts = calls.filter(call => call.method === 'post');
    assert.deepEqual(posts[0].body, { reserve_mib: 24564 });
    assert.deepEqual(posts[1].body, { reserve_mib: null });
    assert.equal(posts[1].options.signal, undefined);
});

test('Adamant resize does not attach the image cancellation signal to its control POST', async () => {
    const controller = new AbortController();
    const { client, calls } = makeClient({ signal: controller.signal });
    await client.releaseForImages();
    const post = calls.find(call => call.method === 'post');
    assert.equal(post.options.signal, undefined);
});


test('Adamant requires a valid GPU total that can meet the minimum before resize', async () => {
    for (const machine of [undefined, { gpu: { total_mib: 0 } }, { gpu: { total_mib: 12000 } }]) {
        const { client, calls } = makeClient({ statuses: [status({ machine })] });
        await assert.rejects(client.releaseForImages(), /total|GPU/i);
        assert.equal(client.releaseMayHaveStarted, false);
        assert.equal(calls.some(call => call.method === 'post'), false);
    }
});
