const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { trackAdamantPromptProgress } = require('../AdamantPromptProgress.js');

function fixture(responses) {
    const controller = new AbortController();
    const calls = [];
    const progress = [];
    const errors = [];
    let unavailable = 0;
    const originalGet = axios.get;
    axios.get = async (url, options) => {
        calls.push({ url, options });
        assert.ok(responses.length, 'unexpected slot request');
        return { data: responses.shift() };
    };
    const tracker = trackAdamantPromptProgress({
        endpoint: 'http://localhost:8080/slots', model: 'model-a', headers: { Authorization: 'Bearer test' },
        signal: controller.signal, enabled: true,
        onProgress: value => progress.push(value), onUnavailable: () => { unavailable++; }, onError: error => errors.push(error)
    });
    return { tracker, calls, progress, errors, get unavailable() { return unavailable; }, cleanup() { tracker.finish(); axios.get = originalGet; } };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('Adamant attributes an idle single slot to one prefill and stops before decoding', { concurrency: false }, async () => {
    const f = fixture([
        [{ is_processing: false }],
        [{ is_processing: true, model: 'model-a', api: 'openai', state: 'prefill', prompt_tokens: 100, prefill_done: 40 }],
        [{ is_processing: true, model: 'model-a', api: 'openai', state: 'decoding' }]
    ]);
    try {
        await f.tracker.prepare();
        f.tracker.start();
        await delay(1150);
        assert.deepEqual(f.progress, [{ total: 100, processed: 40 }]);
        assert.equal(f.calls.length, 3);
        assert.equal(f.calls[0].url, 'http://localhost:8080/slots');
        assert.equal(f.calls[0].options.headers.Authorization, 'Bearer test');
        assert.deepEqual(f.errors, []);
        assert.equal(f.unavailable, 0);
    } finally { f.cleanup(); }
});

test('Adamant refuses attribution when baseline is busy or has multiple slots', { concurrency: false }, async () => {
    for (const baseline of [[{ is_processing: true }], [{ is_processing: false }, { is_processing: false }]]) {
        const f = fixture([baseline]);
        try {
            await f.tracker.prepare();
            f.tracker.start();
            await delay(550);
            assert.equal(f.calls.length, 1);
            assert.equal(f.unavailable, 1);
            assert.deepEqual(f.progress, []);
        } finally { f.cleanup(); }
    }
});
