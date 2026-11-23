const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const StrataImageContextCache = require('../StrataImageContextCache.js');
const ImageGenerationModelLifecycle = require('../ImageGenerationModelLifecycle.js');

function runtimeReplacementFixture() {
    const original = { config: Globals.config, post: axios.post, realtimeHub: Globals.realtimeHub,
        save: StrataImageContextCache.prototype.save, restore: StrataImageContextCache.prototype.restore };
    const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
    const events = [], notifications = [];
    Globals.realtimeHub = { emit(_audience, type, payload) { if (type === 'prompt_failed') notifications.push(payload); } };
    Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: false,
        retryAttempts: 0, max_concurrent_requests: 1, suppress_seed: true, strata_cache_guard: true,
        shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false },
        image_generation_handoff: { provider: 'strata', mode: 'elastic' }, strata_context_cache_directory: '/private',
        strata_runtime: { executable: '/opt/strata', profile: 'profile', resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 } } } };
    LLMClient.resetModelSwitchTracking();
    LLMClient.setComfyModelCleanupHandler(async () => {});
    LLMClient.setManagedStrataRuntimeHandler(async () => ({ ownerId: 'fixture', instanceId: 'fixture', hostPid: 1, apiStarted: 1 }));
    StrataImageContextCache.prototype.save = async function () { events.push('SAVE'); this.snapshot = {}; return { saved: true }; };
    StrataImageContextCache.prototype.restore = async function () { events.push('RESTORE'); this.snapshot = null; };
    const prefix = `World.\n<contextUpdate>\n</contextUpdate>\n${LLMClient.getBaseContextEndMarker()}`;
    const canonical = (generation, task) => LLMClient.chatCompletion({
        messages: [{ role: 'user', content: `${prefix}${task}` }],
        baseContext: { runtimeGeneration: generation, turnToken: `turn_${generation}`, revision: 0, generationPrefix: prefix },
        metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true
    });
    const side = text => LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
        messages: [{ role: 'user', content: text }], metadataLabel: 'generic_prompt',
        validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true
    }));
    const response = payload => ({ status: 200, data: { model: payload.model,
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] } });
    return { events, notifications, canonical, side, response, cleanup() {
        Globals.config = original.config; axios.post = original.post;
        Globals.realtimeHub = original.realtimeHub;
        StrataImageContextCache.prototype.save = original.save; StrataImageContextCache.prototype.restore = original.restore;
        LLMClient.setManagedStrataRuntimeHandler(null); LLMClient.setComfyModelCleanupHandler(null);
        LLMClient.resetModelSwitchTracking();
    } };
}

test('concurrent protected workflows wait for restored canonical provenance before saving', { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    const transport = [];
    let first, second;
    axios.post = async (_url, payload) => {
        transport.push(payload.messages.at(-1).content);
        return fixture.response(payload);
    };
    try {
        await fixture.canonical('runtime_1', 'first');
        first = LLMClient.withProtectedStrataWorkflow(async () => {
            await LLMClient.chatCompletion({ messages: [{ role: 'user', content: 'side A' }], metadataLabel: 'generic_prompt',
                validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true });
            entered();
            await gate;
        });
        await started;
        second = fixture.side('side B');
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(fixture.events, ['SAVE'], 'the second workflow must wait for the first restore');
        assert.equal(fixture.notifications.length, 0, 'a protected temporary displacement is not a cache failure');
        assert.deepEqual(transport.slice(1), ['side A']);
        release();
        await Promise.all([first, second]);
        assert.deepEqual(fixture.events, ['SAVE', 'RESTORE', 'SAVE', 'RESTORE']);
        assert.deepEqual(transport.slice(1), ['side A', 'side B']);
        assert.equal(fixture.notifications.length, 0);
    } finally { release(); await Promise.allSettled([first, second].filter(Boolean)); fixture.cleanup(); }
});

test('a canonical session first established inside a retained scope is saved before a later side request', { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    const transport = [];
    axios.post = async (_url, payload) => { transport.push(payload.messages.at(-1).content); return fixture.response(payload); };
    const side = text => LLMClient.chatCompletion({ messages: [{ role: 'user', content: text }], metadataLabel: 'generic_prompt',
        validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true });
    try {
        await LLMClient.withProtectedStrataWorkflow(async () => {
            await side('cold side');
            await fixture.canonical('runtime_1', 'canonical inside scope');
            await side('later side');
        });
        await fixture.side('next workflow');
        assert.deepEqual(fixture.events, ['SAVE', 'RESTORE', 'SAVE', 'RESTORE']);
        assert.equal(transport.length, 4);
        assert.equal(fixture.notifications.length, 0);
    } finally { fixture.cleanup(); }
});

test('compatible canonical requests retain shared lifecycle concurrency', { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    Globals.config.ai.max_concurrent_requests = 2;
    let release, bothEntered, entered = 0;
    const gate = new Promise(resolve => { release = resolve; });
    const both = new Promise(resolve => { bothEntered = resolve; });
    axios.post = async (_url, payload) => {
        if (++entered > 1) {
            if (entered === 3) bothEntered();
            await gate;
        }
        return fixture.response(payload);
    };
    let requests = [];
    try {
        await fixture.canonical('runtime_1', 'first');
        requests = [fixture.canonical('runtime_1', 'parallel one'), fixture.canonical('runtime_1', 'parallel two')];
        await Promise.race([both, new Promise((_, reject) => setTimeout(() => reject(new Error('compatible requests did not overlap')), 1500))]);
        assert.deepEqual(fixture.events, []);
        assert.equal(fixture.notifications.length, 0);
        release();
        assert.deepEqual(await Promise.all(requests), ['ok', 'ok']);
    } finally { release(); await Promise.allSettled(requests); fixture.cleanup(); }
});

test('cancelled transport reports uncertain cache provenance and the original runtime proceeds', { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    let started;
    const transportStarted = new Promise(resolve => { started = resolve; });
    let calls = 0;
    axios.post = async (_url, payload, options) => {
        calls += 1;
        if (calls !== 2) return fixture.response(payload);
        started();
        return await new Promise((_resolve, reject) => {
            const abort = () => reject(options.signal.reason || new Error('cancelled'));
            if (options.signal.aborted) abort();
            else options.signal.addEventListener('abort', abort, { once: true });
        });
    };
    try {
        await fixture.canonical('runtime_1', 'first');
        const canceled = fixture.canonical('runtime_1', 'interrupted');
        const rejected = assert.rejects(canceled, error => error.code === 'PROMPT_CANCELLED');
        await transportStarted;
        LLMClient.cancelAllPrompts('Loading a save; previous runtime work cancelled.');
        await rejected;
        await LLMClient.waitForPromptDrain({ timeoutMs: 1000, pollIntervalMs: 5 });
        Globals.config.ai.retryAttempts = 6;
        assert.equal(await fixture.canonical('runtime_1', 'same runtime'), 'ok');
        assert.equal(calls, 3, 'guard diagnostics must not retry or prevent transport');
        assert.equal(fixture.notifications.length, 1);
        assert.match(fixture.notifications[0].message, /provenance is unknown/i);
        assert.match(fixture.notifications[0].stack, /provenance is unknown/i);
        await LLMClient.retireStrataSessionForRuntimeReplacement();
        await fixture.canonical('runtime_2', 'after loading');
        assert.equal(calls, 4, 'the replacement runtime can establish a fresh canonical session');
        await fixture.side('side request');
        assert.deepEqual(fixture.events, ['SAVE', 'RESTORE']);
    } finally { fixture.cleanup(); }
});

for (const operation of ['save', 'restore']) {
test(`native cache ${operation} failure is reported without blocking either workflow or later prompt`, { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    let calls = 0;
    axios.post = async (_url, payload) => { calls += 1; return fixture.response(payload); };
    try {
        await fixture.canonical('runtime_1', 'first');
        const originalError = new Error(`native cache ${operation} failed`);
        StrataImageContextCache.prototype[operation] = async () => { throw StrataImageContextCache.cacheError(originalError); };
        assert.equal(await fixture.side('displacement'), 'ok');
        assert.equal(fixture.notifications.length, 1);
        assert.match(fixture.notifications[0].message, new RegExp(`native cache ${operation} failed`));
        assert.ok(fixture.notifications[0].stack.includes(originalError.stack));
        assert.equal(fixture.notifications[0].recoverable, true);
        await LLMClient.retireStrataSessionForRuntimeReplacement();
        assert.equal(await fixture.canonical('runtime_2', 'after loading'), 'ok');
        assert.equal(calls, 3, 'each requested transport runs once despite the optional cache failure');
    } finally { fixture.cleanup(); }
});
}

for (const guard of [false, true]) {
    test(`a cache-only model displacement continues with cache guard ${guard}`, { concurrency: false, timeout: 5000 }, async () => {
        const fixture = runtimeReplacementFixture();
        Globals.config.ai.strata_cache_guard = guard;
        const models = [];
        axios.post = async (_url, payload) => { models.push(payload.model); return fixture.response(payload); };
        try {
            await fixture.canonical('runtime_1', 'first');
            const result = await LLMClient.chatCompletion({ messages: [{ role: 'user', content: 'different model task' }],
                model: 'different-model', metadataLabel: 'generic_prompt', validateXML: false, output: 'silent', retryAttempts: 6, throwOnError: true });
            assert.equal(result, 'ok');
            assert.deepEqual(models, ['model', 'different-model']);
            assert.equal(fixture.notifications.length, guard ? 1 : 0);
            if (guard) {
                assert.equal(fixture.notifications[0].recoverable, true);
                assert.match(fixture.notifications[0].message, /model|session/i);
            }
        } finally { fixture.cleanup(); }
    });
}

test('world replacement waits for an existing snapshot workflow before discarding its provenance', { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    axios.post = async (_url, payload) => {
        if (payload.messages.some(message => message.content === 'slow side')) { entered(); await gate; }
        return fixture.response(payload);
    };
    try {
        await fixture.canonical('runtime_1', 'first');
        const side = fixture.side('slow side');
        await started;
        let retired = false;
        const retirement = LLMClient.retireStrataSessionForRuntimeReplacement().then(() => { retired = true; });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(retired, false, 'retirement must wait for the snapshot owner to finish');
        release();
        await side;
        await retirement;
        assert.deepEqual(fixture.events, ['SAVE', 'RESTORE']);
        await fixture.canonical('runtime_2', 'after loading');
        assert.deepEqual(fixture.events, ['SAVE', 'RESTORE'], 'the completed old workflow must not resurrect the old held session');
    } finally { release(); fixture.cleanup(); }
});

test('canonical session survives a nested no-base workflow and cancellation at concurrency one', { concurrency: false, timeout: 5000 }, async () => {
    const originals = { config: Globals.config, post: axios.post, save: StrataImageContextCache.prototype.save,
        restore: StrataImageContextCache.prototype.restore };
    const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
    const events = [];
    const payloads = [];
    Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: false,
        retryAttempts: 0, max_concurrent_requests: 1, supress_seed: true,
        shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false },
        image_generation_handoff: { provider: 'strata', mode: 'elastic' }, strata_context_cache_directory: '/private',
        strata_runtime: { executable: '/opt/strata', profile: 'profile', resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 } } } };
    LLMClient.resetModelSwitchTracking();
    LLMClient.setComfyModelCleanupHandler(async () => {});
    LLMClient.setManagedStrataRuntimeHandler(async () => ({ ownerId: 'fixture', instanceId: 'fixture', hostPid: 1, apiStarted: 1 }));
    StrataImageContextCache.prototype.save = async function () { events.push('SAVE'); this.snapshot = {}; return { saved: true }; };
    StrataImageContextCache.prototype.restore = async function () { events.push('RESTORE'); this.snapshot = null; };
    axios.post = async (_url, payload) => {
        const copied = structuredClone(payload);
        payloads.push(copied);
        events.push(copied.strata_prefix?.message !== undefined ? 'canonical' : copied.strata_prefix?.messages ? 'legacy' : 'side');
        return { status: 200, data: { model: payload.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'accepted' } }] } };
    };
    const marker = LLMClient.getBaseContextEndMarker();
    const prefix = `World.\n<contextUpdate>\n</contextUpdate>\n${marker}`;
    const baseContext = { runtimeGeneration: 'runtime_1', turnToken: 'turn_1', revision: 0, generationPrefix: prefix };
    const canonical = async (task, context = baseContext) => LLMClient.chatCompletion({ messages: [{ role: 'user', content: `${context.generationPrefix}${task}` }],
        baseContext: context, metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0 });
    const side = async text => LLMClient.chatCompletion({ messages: [{ role: 'user', content: text }],
        metadataLabel: 'generic_prompt', validateXML: false, output: 'silent', retryAttempts: 0 });
    const image = new ImageGenerationModelLifecycle({
        resolveRouterTarget: async () => ({}), resolveStrataTarget: async () => ({ contextCacheDirectory: '/private' }),
        withExclusiveModelLifecycle: callback => LLMClient.withExclusiveModelLifecycle(callback),
        createStrataClient: () => ({ releaseForImages: async () => { events.push('shrink'); return { vram_free_mib: 1 }; }, restore: async () => events.push('reserve') }),
        createStrataContextCache: () => { throw new Error('nested image must not overwrite the outer snapshot'); },
        getComfyClient: () => ({ releaseVram: async () => events.push('cleanup') }), logger: { log() {}, warn() {} }
    });
    const cancelled = Object.assign(new Error('cancelled after accepted side output'), { name: 'AbortError' });
    try {
        await canonical('First task.');
        await assert.rejects(LLMClient.withProtectedStrataWorkflow(async () => {
            await side('side attempt one');
            await LLMClient.withProtectedStrataWorkflow(async () => {
                await side('side retry');
                await image.run({ mode: 'strata_vram', renderBatch: async () => events.push('image') });
            });
            throw cancelled;
        }), error => error === cancelled);
        const updatedPrefix = `World.\n<contextUpdate>\n<event>Lantern lit.</event>\n</contextUpdate>\n${marker}`;
        await canonical('Continue task.', { ...baseContext, revision: 1, generationPrefix: updatedPrefix });
        const legacy = `Legacy world.${LLMClient.getStableContextMessageBoundaryMarker()}Variant scene.${marker}Variant task.`;
        await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
            messages: [{ role: 'system', content: 'Different system policy.' }, { role: 'user', content: legacy }],
            metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0
        }));
        await canonical('Resume after variant.', { ...baseContext, revision: 1, generationPrefix: updatedPrefix });
        const updated = { ...baseContext, revision: 1, generationPrefix: updatedPrefix };
        await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
            messages: [{ role: 'system', content: 'Alternative policy.' }, { role: 'user', content: `${updatedPrefix}Different policy task.` }],
            baseContext: updated, metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true
        }));
        await canonical('Resume canonical.', updated);
        Globals.config.ai.shared_prefix_cache = null;
        await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
            messages: [{ role: 'user', content: 'Standalone manually pinned task.' }],
            metadataLabel: 'generic_prompt', additionalPayload: { strata_prefix: { messages: 1 } },
            validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true
        }));
        Globals.config.ai.shared_prefix_cache = { provider: 'strata', endpoint, prime_base_context: false };
        await canonical('Resume after manual pin.', updated);
        assert.deepEqual(events, ['canonical', 'SAVE', 'side', 'side', 'shrink', 'image', 'cleanup', 'reserve', 'RESTORE', 'canonical', 'SAVE', 'legacy', 'RESTORE', 'canonical', 'SAVE', 'canonical', 'RESTORE', 'canonical', 'SAVE', 'legacy', 'RESTORE', 'canonical']);
        assert.ok(payloads[0].strata_prefix.chars > 0);
        assert.ok(payloads.at(-1).strata_prefix.chars > payloads[0].strata_prefix.chars);
        assert.ok(payloads.at(-1).messages.some(message => String(message.content).includes('Lantern lit.')));
        assert.ok(payloads[0].messages.every(message => !String(message.content).includes('Lantern lit.')));
    } finally {
        Globals.config = originals.config;
        axios.post = originals.post;
        StrataImageContextCache.prototype.save = originals.save;
        StrataImageContextCache.prototype.restore = originals.restore;
        LLMClient.setManagedStrataRuntimeHandler(null);
        LLMClient.setComfyModelCleanupHandler(null);
        LLMClient.resetModelSwitchTracking();
    }
});

test('queued canonical transport rematerializes its latest journal and pins Unicode code points', { concurrency: false, timeout: 5000 }, async () => {
    const originalConfig = Globals.config, originalPost = axios.post;
    const originalSave = StrataImageContextCache.prototype.save, originalRestore = StrataImageContextCache.prototype.restore;
    const events = [];
    LLMClient.setComfyModelCleanupHandler(async () => {});
    LLMClient.setManagedStrataRuntimeHandler(async () => ({ ownerId: 'fixture', instanceId: 'fixture', hostPid: 1, apiStarted: 1 }));
    StrataImageContextCache.prototype.save = async function () { events.push('SAVE'); this.snapshot = {}; return { saved: true }; };
    StrataImageContextCache.prototype.restore = async function () { events.push('RESTORE'); this.snapshot = null; };
    const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
    Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: false,
        retryAttempts: 0, max_concurrent_requests: 1, supress_seed: true,
        shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false },
        image_generation_handoff: { provider: 'strata', mode: 'elastic' }, strata_context_cache_directory: '/private',
        strata_runtime: { executable: '/opt/strata', profile: 'profile', resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 } } } };
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    let payload, revision = 0;
    const marker = LLMClient.getBaseContextEndMarker();
    const context = () => ({ runtimeGeneration: 'runtime_1', turnToken: 'turn_1', revision,
        generationPrefix: `World 🐉.\n<contextUpdate>\n${revision ? 'A lantern shines.\n' : ''}</contextUpdate>\n${marker}` });
    const messages = c => [{ role: 'user', content: `${c.generationPrefix}Task.` }];
    axios.post = async (_url, value) => {
        payload = structuredClone(value);
        return { status: 200, data: { model: value.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] } };
    };
    try {
        const exclusive = LLMClient.withExclusiveModelLifecycle(async () => { entered(); await gate; });
        await started;
        const first = context();
        const request = LLMClient.chatCompletion({ messages: messages(first), baseContext: first,
            materializeBaseContext: () => { const latest = context(); return { messages: messages(latest), baseContext: latest }; },
            metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0 });
        await new Promise(resolve => setImmediate(resolve));
        revision = 1;
        release();
        await exclusive;
        await request;
        const { message, chars } = payload.strata_prefix;
        const text = payload.messages[message].content;
        assert.match(text, /A lantern shines\./);
        assert.equal(chars, Array.from(text.slice(0, text.indexOf('</contextUpdate>'))).length);
        assert.equal(Array.from(text)[chars], '<');
        await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
            messages: [{ role: 'user', content: 'standalone' }], metadataLabel: 'generic_prompt',
            validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true }));
        assert.deepEqual(events, ['SAVE', 'RESTORE']);
    } finally {
        release();
        Globals.config = originalConfig;
        axios.post = originalPost;
        StrataImageContextCache.prototype.save = originalSave; StrataImageContextCache.prototype.restore = originalRestore;
        LLMClient.setManagedStrataRuntimeHandler(null); LLMClient.setComfyModelCleanupHandler(null);
        LLMClient.resetModelSwitchTracking();
    }
});

test('protected reserved Strata workflow corrects a deliberately rewound stream and preserves canonical session', { timeout: 5000 }, async () => {
    const { Readable } = require('node:stream');
    const old = { config: Globals.config, post: axios.post, save: StrataImageContextCache.prototype.save, restore: StrataImageContextCache.prototype.restore };
    const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
    Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: true,
        retryAttempts: 0, max_concurrent_requests: 1, suppress_seed: true, stream_start_timeout: 5, stream_continue_timeout: 5, strata_cache_guard: true,
        shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false },
        image_generation_handoff: { provider: 'strata', mode: 'elastic' }, strata_context_cache_directory: '/private',
        strata_runtime: { executable: '/opt/strata', profile: 'profile', resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 } } } };
    LLMClient.resetModelSwitchTracking();
    LLMClient.setComfyModelCleanupHandler(async () => {});
    LLMClient.setManagedStrataRuntimeHandler(async () => ({ ownerId: 'fixture', instanceId: 'fixture', hostPid: 1, apiStarted: 1 }));
    const events = [], payloads = [];
    StrataImageContextCache.prototype.save = async function () { events.push('SAVE'); this.snapshot = {}; return { saved: true }; };
    StrataImageContextCache.prototype.restore = async function () { events.push('RESTORE'); this.snapshot = null; };
    const chunk = (token, id, alternatives = [], finish = null) => ({ choices: [{ delta: { content: token }, finish_reason: finish,
        logprobs: { content: [{ id, token, bytes: [...Buffer.from(token)], logprob: -0.1,
            top_logprobs: [{ id, token, logprob: -0.1 }, ...alternatives] }] } }] });
    const stream = chunks => { const body = new Readable({ read() {} }); process.nextTick(() => {
        for (const value of chunks) { if (body.destroyed) break; body.push(`data: ${JSON.stringify(value)}\n\n`); }
        if (!body.destroyed) { body.push('data: [DONE]\n\n'); body.push(null); }
    }); return body; };
    axios.post = async (_url, payload) => {
        payloads.push(structuredClone(payload));
        const n = payloads.length;
        const chunks = n === 1 ? [chunk('Canonical.', 1, [], 'stop')]
            : n === 2 ? [chunk('<answer>', 2), chunk('Bad', 3, [{ id: 22, token: 'Good', logprob: -0.2 }]), chunk(' ', 4)]
                : n === 3 ? [chunk(' answer</answer>', 5, [], 'stop')] : [chunk('Side.', 6, [], 'stop')];
        return { status: 200, statusText: 'OK', data: stream(chunks) };
    };
    const prefix = `World.\n<contextUpdate>\n</contextUpdate>\n${LLMClient.getBaseContextEndMarker()}`;
    const base = { runtimeGeneration: 'runtime_1', turnToken: 'turn_1', revision: 0, generationPrefix: prefix };
    const options = { baseContext: base, metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true };
    try {
        await LLMClient.chatCompletion({ ...options, messages: [{ role: 'user', content: `${prefix}First task` }] });
        let corrected = false;
        const result = await LLMClient.withProtectedStrataWorkflow(() => LLMClient.withPromptQueueReservation(queueReservation =>
            LLMClient.chatCompletion({ ...options, queueReservation, messages: [{ role: 'user', content: `${prefix}TinyBrain checkpoint` }],
                additionalPayload: { logprobs: true, top_logprobs: 20 },
                onStreamToken: async ({ responseText, tokenRecords }) => {
                    if (corrected || responseText !== '<answer>Bad ') return null;
                    corrected = true;
                    const bad = tokenRecords.find(record => record.token === 'Bad');
                    return { rewindOffset: bad.start, alternative: { id: 22, token: 'Good', logprob: -0.2, top_logprobs: bad.top_logprobs }, disableTools: false };
                } })));
        assert.equal(result, '<answer>Good answer</answer>');
        assert.equal(payloads.length, 3);
        assert.equal(payloads[2].messages.at(-1).content, '<answer>Good');
        await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({ messages: [{ role: 'user', content: 'side workflow' }],
            metadataLabel: 'generic_prompt', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true }));
        assert.deepEqual(events, ['SAVE', 'RESTORE']);
        axios.post = async () => { throw new Error('genuine transport failure'); };
        await LLMClient.withProtectedStrataWorkflow(async () => {
            await assert.rejects(LLMClient.chatCompletion({ ...options, messages: [{ role: 'user', content: `${prefix}Broken transport` }] }), /genuine transport failure/);
            axios.post = async () => ({ status: 200, statusText: 'OK', data: stream([chunk('Recovered.', 7, [], 'stop')]) });
            assert.equal(await LLMClient.chatCompletion({ ...options, messages: [{ role: 'user', content: `${prefix}Unrelated later request` }] }), 'Recovered.');
        });
    } finally {
        Globals.config = old.config; axios.post = old.post; StrataImageContextCache.prototype.save = old.save; StrataImageContextCache.prototype.restore = old.restore;
        LLMClient.setManagedStrataRuntimeHandler(null); LLMClient.setComfyModelCleanupHandler(null); LLMClient.resetModelSwitchTracking();
    }
});

for (const guard of [undefined, false]) {
    test(`disabled cache guard (${guard === undefined ? 'omitted' : 'false'}) abandons ambiguous state and reestablishes canonical cache`, { timeout: 5000 }, async () => {
        const old = { config: Globals.config, post: axios.post, save: StrataImageContextCache.prototype.save, restore: StrataImageContextCache.prototype.restore };
        const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
        Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: false,
            retryAttempts: 0, max_concurrent_requests: 1, suppress_seed: true,
            ...(guard === undefined ? {} : { strata_cache_guard: guard }),
            shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false },
            image_generation_handoff: { provider: 'strata', mode: 'elastic' }, strata_context_cache_directory: '/private',
            strata_runtime: { executable: '/opt/strata', profile: 'profile', resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 } } } };
        LLMClient.resetModelSwitchTracking(); LLMClient.setComfyModelCleanupHandler(async () => {});
        LLMClient.setManagedStrataRuntimeHandler(async () => ({ ownerId: 'fixture', instanceId: 'fixture', hostPid: 1, apiStarted: 1 }));
        const events = [], payloads = []; let fail = false;
        StrataImageContextCache.prototype.save = async function () { events.push('SAVE'); this.snapshot = {}; return { saved: true }; };
        StrataImageContextCache.prototype.restore = async function () { events.push('RESTORE'); this.snapshot = null; };
        axios.post = async (_url, payload) => { payloads.push(structuredClone(payload)); if (fail) { fail = false; throw new Error('transport interrupted'); }
            return { status: 200, data: { model: payload.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] } }; };
        const prefix = `World.\n<contextUpdate>\n</contextUpdate>\n${LLMClient.getBaseContextEndMarker()}`;
        const base = { runtimeGeneration: 'runtime_1', turnToken: 'turn_1', revision: 0, generationPrefix: prefix };
        const canonical = task => LLMClient.chatCompletion({ messages: [{ role: 'user', content: `${prefix}${task}` }], baseContext: base,
            metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true });
        const side = text => LLMClient.chatCompletion({ messages: [{ role: 'user', content: text }],
            metadataLabel: 'generic_prompt', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true });
        try {
            await canonical('first');
            await LLMClient.withProtectedStrataWorkflow(() => side('safe side'));
            assert.deepEqual(events, ['SAVE', 'RESTORE']);
            fail = true;
            await LLMClient.withProtectedStrataWorkflow(async () => {
                await assert.rejects(canonical('interrupted'), /transport interrupted/);
                await side('continue after interruption');
            });
            assert.deepEqual(events, ['SAVE', 'RESTORE'], 'unknown state must not create or restore an invented snapshot');
            await canonical('new canonical');
            await LLMClient.withProtectedStrataWorkflow(() => side('safe side again'));
            assert.deepEqual(events, ['SAVE', 'RESTORE', 'SAVE', 'RESTORE']);
            assert.ok(payloads.at(-2).strata_prefix, 'new canonical request is pinned');
            StrataImageContextCache.prototype.save = async () => { throw StrataImageContextCache.cacheError(new Error('cache disk failure')); };
            assert.equal(await LLMClient.withProtectedStrataWorkflow(() => side('failed save')), 'ok');
            assert.equal(await LLMClient.withProtectedStrataWorkflow(() => side('after failed save')), 'ok');
        } finally {
            Globals.config = old.config; axios.post = old.post; StrataImageContextCache.prototype.save = old.save; StrataImageContextCache.prototype.restore = old.restore;
            LLMClient.setManagedStrataRuntimeHandler(null); LLMClient.setComfyModelCleanupHandler(null); LLMClient.resetModelSwitchTracking();
        }
    });
}

for (const guard of [false, true]) {
    test(`missing captured Strata cache target continues with guard ${guard}`, { timeout: 5000 }, async () => {
        const old = { config: Globals.config, post: axios.post, realtimeHub: Globals.realtimeHub };
        const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
        Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: false,
            retryAttempts: 0, max_concurrent_requests: 1, suppress_seed: true, strata_cache_guard: guard,
            shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false } } };
        LLMClient.resetModelSwitchTracking();
        const payloads = [], notifications = [];
        Globals.realtimeHub = { emit(_audience, type, value) { if (type === 'prompt_failed') notifications.push(value); } };
        axios.post = async (_url, payload) => { payloads.push(structuredClone(payload));
            return { status: 200, data: { model: payload.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] } }; };
        const prefix = `World.\n<contextUpdate>\n</contextUpdate>\n${LLMClient.getBaseContextEndMarker()}`;
        const base = { runtimeGeneration: 'runtime_1', turnToken: 'turn_1', revision: 0, generationPrefix: prefix };
        const canonical = () => LLMClient.chatCompletion({ messages: [{ role: 'user', content: `${prefix}canonical` }], baseContext: base,
            metadataLabel: 'player_action', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true });
        const side = () => LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({ messages: [{ role: 'user', content: 'side' }],
            metadataLabel: 'generic_prompt', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true }));
        try {
            await canonical();
            await side();
            assert.equal(payloads.length, 2);
            assert.equal(notifications.length, guard ? 1 : 0);
            if (guard) assert.match(notifications[0].message, /no captured managed elastic cache target/);
            await canonical();
            assert.ok(payloads.at(-1).strata_prefix);
        } finally { Globals.config = old.config; Globals.realtimeHub = old.realtimeHub; axios.post = old.post; LLMClient.resetModelSwitchTracking(); }
    });
}

test('noncanonical live XML and prose rewinds retain the protected snapshot without masking a later failed transport', { concurrency: false, timeout: 5000 }, async () => {
    const { Readable } = require('node:stream');
    const fixture = runtimeReplacementFixture();
    Globals.config.ai.stream = true;
    const payloads = [];
    const chunk = (token, id, alternatives = [], finish = null) => ({ choices: [{ delta: { content: token }, finish_reason: finish,
        logprobs: { content: [{ id, token, bytes: [...Buffer.from(token)], logprob: -0.1,
            top_logprobs: [{ id, token, logprob: -0.1 }, ...alternatives] }] } }] });
    const stream = chunks => { const body = new Readable({ read() {} }); process.nextTick(() => {
        for (const value of chunks) { if (body.destroyed) break; body.push(`data: ${JSON.stringify(value)}\n\n`); }
        if (!body.destroyed) { body.push('data: [DONE]\n\n'); body.push(null); }
    }); return body; };
    axios.post = async (_url, payload) => {
        payloads.push(structuredClone(payload));
        const index = payloads.length;
        const chunks = index === 1 ? [chunk('<answer>', 2), chunk('Bad', 3, [{ id: 23, token: 'Good', logprob: -0.2 }]), chunk(' ', 4)]
            : index === 2 ? [chunk('bad', 5, [{ id: 25, token: 'fine', logprob: -0.2 }]), chunk(' ', 6)]
                : [chunk('</answer>', 7, [], 'stop')];
        return { status: 200, statusText: 'OK', data: stream(chunks) };
    };
    try {
        let corrections = 0;
        const result = await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
            messages: [{ role: 'user', content: 'Author a small XML response.' }], metadataLabel: 'generic_prompt',
            validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true,
            additionalPayload: { logprobs: true, top_logprobs: 20 },
            onStreamToken: async ({ responseText, tokenRecords }) => {
                if (corrections === 0 && responseText === '<answer>Bad ') {
                    corrections++;
                    const bad = tokenRecords.find(token => token.token === 'Bad');
                    return { rewindOffset: bad.start, alternative: { id: 23, token: 'Good', logprob: -0.2, top_logprobs: bad.top_logprobs }, disableTools: false };
                }
                if (corrections === 1 && responseText === '<answer>Goodbad ') {
                    corrections++;
                    const bad = tokenRecords.find(token => token.token === 'bad');
                    return { rewindOffset: bad.start, alternative: { id: 25, token: 'fine', logprob: -0.2, top_logprobs: bad.top_logprobs }, disableTools: false };
                }
                return null;
            }
        }));
        assert.equal(result, '<answer>Goodfine</answer>');
        assert.equal(corrections, 2);
        assert.equal(fixture.notifications.length, 0);
        await fixture.canonical('runtime_1', 'canonical');
        await fixture.side('after canonical');
        assert.deepEqual(fixture.events, ['SAVE', 'RESTORE']);
        axios.post = async () => { throw new Error('real transport failure'); };
        await LLMClient.withProtectedStrataWorkflow(async () => {
            await assert.rejects(fixture.canonical('runtime_1', 'broken canonical'), /real transport failure/);
            axios.post = async () => ({ status: 200, statusText: 'OK', data: stream([chunk('Recovered', 8, [], 'stop')]) });
            await LLMClient.chatCompletion({ messages: [{ role: 'user', content: 'unrelated' }], metadataLabel: 'generic_prompt', validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true });
        });
        assert.ok(fixture.notifications.some(notification => /provenance is unknown/i.test(notification.message)));
    } finally { fixture.cleanup(); }
});

test('noncanonical bounded nonstream continuation does not report a cache failure', { concurrency: false, timeout: 5000 }, async () => {
    const fixture = runtimeReplacementFixture();
    let calls = 0;
    const completion = (content, token, finish) => ({ status: 200, data: { model: 'model', choices: [{ finish_reason: finish,
        message: { role: 'assistant', content }, logprobs: { content: [{ token, bytes: [...Buffer.from(token)], logprob: -0.1, top_logprobs: [] }] } }] } });
    axios.post = async () => ++calls === 1 ? completion('One', 'One', 'length') : completion('One two', ' two', 'stop');
    try {
        const result = await LLMClient.withProtectedStrataWorkflow(() => LLMClient.chatCompletion({
            messages: [{ role: 'user', content: 'Continue.' }], metadataLabel: 'generic_prompt', stream: false,
            validateXML: false, output: 'silent', retryAttempts: 0, throwOnError: true, maxTokens: 20,
            nonStreamTokenChunkSize: 2, additionalPayload: { logprobs: true, top_logprobs: 2 }, onStreamToken: async () => null }));
        assert.equal(result, 'One two');
        assert.equal(calls, 2);
        assert.equal(fixture.notifications.length, 0);
    } finally { fixture.cleanup(); }
});
