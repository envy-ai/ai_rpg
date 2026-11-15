const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const axios = require('axios');
const yaml = require('js-yaml');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const LlamaCppRouterClient = require('../LlamaCppRouterClient.js');

const SLOT_CACHE_TEST_DIRECTORY = path.join(__dirname, '..', 'tmp', 'llama-slot-cache-tests');

function deferred() {
    let resolve;
    const promise = new Promise(innerResolve => {
        resolve = innerResolve;
    });
    return { promise, resolve };
}

function flushTurn() {
    return new Promise(resolve => setImmediate(resolve));
}

function responseFor(payload) {
    return {
        status: 200,
        data: {
            model: payload.model,
            choices: [{
                finish_reason: 'stop',
                message: { role: 'assistant', content: 'ok' }
            }]
        }
    };
}

function buildConfig({ enabled = true, local = false, stream = false } = {}) {
    const config = {
        unload_model_on_switch: enabled,
        ai: {
            backend: 'openai_compatible',
            endpoint: 'http://router.example:8080/v1',
            apiKey: 'test-key',
            model: 'base-model',
            stream,
            retryAttempts: 0,
            max_concurrent_requests: 2,
            supress_seed: true
        },
        ai_model_overrides: {
            alternate: {
                prompts: ['alternate_prompt'],
                model: 'alternate-model'
            }
        }
    };
    if (stream) {
        config.prompt_progress = {
            character_targets: {
                base_prompt: 100,
                alternate_prompt: 100
            }
        };
    }
    if (local) {
        config.ai.local_startup_script_path = '/fake/start-router.sh';
        config.ai.router_slot_cache_enabled = true;
        config.ai.router_slot_cache_directory = SLOT_CACHE_TEST_DIRECTORY;
    }
    return config;
}

function slotCachePath(model) {
    return path.join(
        SLOT_CACHE_TEST_DIRECTORY,
        LlamaCppRouterClient.buildSlotCacheFilename(model)
    );
}

function removeSlotCacheIfPresent(model) {
    const cachePath = slotCachePath(model);
    if (fs.existsSync(cachePath)) {
        fs.unlinkSync(cachePath);
    }
}

async function runPrompt(metadataLabel, text = metadataLabel) {
    return LLMClient.chatCompletion({
        messages: [{ role: 'user', content: text }],
        metadataLabel,
        validateXML: false,
        output: 'silent'
    });
}

async function runVisiblePrompt(metadataLabel, text = metadataLabel) {
    // Keep the visible streaming path, but do not mix terminal control bytes
    // with the Node test runner's own structured stdout transport.
    const originalWrite = process.stdout.write;
    process.stdout.write = (_chunk, encoding, callback) => {
        const done = typeof encoding === 'function' ? encoding : callback;
        if (done) done();
        return true;
    };
    try {
        return await LLMClient.chatCompletion({
            messages: [{ role: 'user', content: text }],
            metadataLabel,
            validateXML: false,
            output: 'stdout'
        });
    } finally { process.stdout.write = originalWrite; }
}

function streamResponseFor(payload, content = 'ok') {
    const responseStream = new Readable({ read() {} });
    process.nextTick(() => {
        responseStream.push(`data: ${JSON.stringify({
            model: payload.model,
            choices: [{ delta: { content } }]
        })}\n\n`);
        responseStream.push('data: [DONE]\n\n');
        responseStream.push(null);
    });
    return {
        status: 200,
        statusText: 'OK',
        data: responseStream
    };
}

test('unload_model_on_switch defaults off and rejects non-boolean values', () => {
    const defaultConfig = yaml.load(fs.readFileSync(
        path.join(__dirname, '..', 'config.default.yaml'),
        'utf8'
    ));
    assert.equal(defaultConfig.unload_model_on_switch, false);
    assert.equal(defaultConfig.ai.router_slot_cache_enabled, false);
    assert.equal(defaultConfig.ai.router_slot_cache_directory, '/dev/shm');
    assert.equal(LLMClient.resolveUnloadModelOnSwitch({}), false);
    assert.equal(LLMClient.resolveRouterSlotCacheEnabled({}), false);
    assert.equal(LLMClient.resolveRouterSlotCacheDirectory({}), '/dev/shm');
    assert.throws(
        () => LLMClient.resolveUnloadModelOnSwitch({ unload_model_on_switch: 'yes' }),
        /unload_model_on_switch must be a boolean/
    );
    assert.throws(
        () => LLMClient.resolveRouterSlotCacheEnabled({ router_slot_cache_enabled: 'yes' }),
        /must be a boolean/
    );
    assert.throws(
        () => LLMClient.resolveRouterSlotCacheDirectory({ router_slot_cache_directory: 'relative' }),
        /must be a nonblank absolute path/
    );
});

test('disabled local-router slot cache skips save and restore while preserving model unloads', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const events = [];
    const statuses = new Map([
        ['base-model', 'unloaded'],
        ['alternate-model', 'unloaded']
    ]);

    Globals.config = buildConfig({ local: true });
    Globals.config.ai.router_slot_cache_enabled = false;
    LLMClient.resetModelSwitchTracking();
    axios.get = async () => ({
        data: {
            data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
        }
    });
    axios.post = async (url, payload) => {
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        if (url.includes('/slots/0?action=')) {
            events.push(`slot:${payload.model}`);
            throw new Error('slot cache endpoint must not be called while disabled');
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return responseFor(payload);
    };

    try {
        await runPrompt('base_prompt');
        await runPrompt('alternate_prompt');
        await runPrompt('base_prompt');

        assert.deepEqual(events, [
            'prompt:base-model',
            'unload:base-model',
            'prompt:alternate-model',
            'unload:alternate-model',
            'prompt:base-model'
        ]);
    } finally {
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.config = originalConfig;
    }
});

test('managed local router switches save, unload, router-queued restore, and prompt in order', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const events = [];
    const statuses = new Map([
        ['base-model', 'unloaded'],
        ['alternate-model', 'unloaded']
    ]);
    fs.mkdirSync(SLOT_CACHE_TEST_DIRECTORY, { recursive: true });
    removeSlotCacheIfPresent('base-model');
    removeSlotCacheIfPresent('alternate-model');

    Globals.config = buildConfig({ local: true });
    LLMClient.resetModelSwitchTracking();
    axios.get = async () => ({
        data: {
            data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
        }
    });
    axios.post = async (url, payload) => {
        if (url.includes('/slots/0?action=save')) {
            events.push(`save:${payload.model}`);
            fs.writeFileSync(slotCachePath(payload.model), `cache:${payload.model}`);
            return { data: { id_slot: 0, filename: payload.filename, n_saved: 1 } };
        }
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        if (url.includes('/slots/0?action=restore')) {
            events.push(`restore:${payload.model}`);
            statuses.set(payload.model, 'loaded');
            return { data: { id_slot: 0, filename: payload.filename, n_restored: 1 } };
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return responseFor(payload);
    };

    try {
        await runPrompt('base_prompt');
        await runPrompt('alternate_prompt');
        assert.equal(fs.existsSync(slotCachePath('base-model')), true);

        await runPrompt('base_prompt');

        assert.deepEqual(events, [
            'prompt:base-model',
            'save:base-model',
            'unload:base-model',
            'prompt:alternate-model',
            'save:alternate-model',
            'unload:alternate-model',
            'restore:base-model',
            'prompt:base-model'
        ]);
        assert.equal(fs.existsSync(slotCachePath('base-model')), false);
        assert.equal(fs.existsSync(slotCachePath('alternate-model')), true);
    } finally {
        removeSlotCacheIfPresent('base-model');
        removeSlotCacheIfPresent('alternate-model');
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.config = originalConfig;
    }
});

test('visible prompt progress starts before a router-queued cache restore finishes', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalBaseDir = Globals.baseDir;
    const originalRealtimeHub = Globals.realtimeHub;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const restoreStarted = deferred();
    const releaseRestore = deferred();
    const emittedEvents = [];
    const events = [];
    const statuses = new Map([
        ['base-model', 'unloaded'],
        ['alternate-model', 'unloaded']
    ]);
    fs.mkdirSync(SLOT_CACHE_TEST_DIRECTORY, { recursive: true });
    removeSlotCacheIfPresent('base-model');
    removeSlotCacheIfPresent('alternate-model');

    Globals.baseDir = fs.mkdtempSync(path.join(__dirname, '..', 'tmp', 'model-switch-progress-'));
    Globals.config = buildConfig({ local: true, stream: true });
    Globals.realtimeHub = {
        emit(_room, type, payload) {
            emittedEvents.push({ type, payload });
        }
    };
    LLMClient.resetPromptOutputCharacterStatsForTests();
    LLMClient.resetModelSwitchTracking();
    axios.get = async () => ({
        data: {
            data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
        }
    });
    axios.post = async (url, payload) => {
        if (url.includes('/slots/0?action=save')) {
            events.push(`save:${payload.model}`);
            fs.writeFileSync(slotCachePath(payload.model), `cache:${payload.model}`);
            return { data: { id_slot: 0, filename: payload.filename, n_saved: 1 } };
        }
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        if (url.includes('/slots/0?action=restore')) {
            events.push(`restore:${payload.model}`);
            restoreStarted.resolve();
            await releaseRestore.promise;
            statuses.set(payload.model, 'loaded');
            return { data: { id_slot: 0, filename: payload.filename, n_restored: 1 } };
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return streamResponseFor(payload);
    };

    try {
        await runVisiblePrompt('base_prompt');
        await runVisiblePrompt('alternate_prompt');

        const switchedPrompt = runVisiblePrompt('base_prompt');
        await restoreStarted.promise;

        assert.equal(events.at(-1), 'restore:base-model');
        assert.ok(
            emittedEvents
                .filter(event => event.type === 'prompt_progress')
                .flatMap(event => event.payload?.entries || [])
                .some(entry => entry.label?.startsWith('base_prompt[') && entry.model === 'base-model'),
            'expected visible base-model prompt progress while its cache restore was waiting'
        );

        releaseRestore.resolve();
        assert.equal(await switchedPrompt, 'ok');
        assert.deepEqual(events.slice(-2), ['restore:base-model', 'prompt:base-model']);
        assert.equal(events.some(event => event.startsWith('load:')), false);
    } finally {
        releaseRestore.resolve();
        removeSlotCacheIfPresent('base-model');
        removeSlotCacheIfPresent('alternate-model');
        LLMClient.resetPromptOutputCharacterStatsForTests();
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.realtimeHub = originalRealtimeHub;
        Globals.baseDir = originalBaseDir;
        Globals.config = originalConfig;
    }
});

test('cancel-all aborts a router-queued cache restore and never launches the replacement prompt', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalBaseDir = Globals.baseDir;
    const originalRealtimeHub = Globals.realtimeHub;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const restoreStarted = deferred();
    const restoreCancelled = deferred();
    const events = [];
    const statuses = new Map([
        ['base-model', 'unloaded'],
        ['alternate-model', 'unloaded']
    ]);
    fs.mkdirSync(SLOT_CACHE_TEST_DIRECTORY, { recursive: true });
    removeSlotCacheIfPresent('base-model');
    removeSlotCacheIfPresent('alternate-model');

    Globals.baseDir = fs.mkdtempSync(path.join(__dirname, '..', 'tmp', 'model-switch-cancel-'));
    Globals.config = buildConfig({ local: true, stream: true });
    Globals.realtimeHub = { emit() {} };
    LLMClient.resetPromptOutputCharacterStatsForTests();
    LLMClient.resetModelSwitchTracking();
    axios.get = async () => ({
        data: {
            data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
        }
    });
    axios.post = async (url, payload, options = {}) => {
        if (url.includes('/slots/0?action=save')) {
            events.push(`save:${payload.model}`);
            fs.writeFileSync(slotCachePath(payload.model), `cache:${payload.model}`);
            return { data: { id_slot: 0, filename: payload.filename, n_saved: 1 } };
        }
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        if (url.includes('/slots/0?action=restore')) {
            events.push(`restore:${payload.model}`);
            restoreStarted.resolve();
            return await new Promise((resolve, reject) => {
                const onAbort = () => {
                    restoreCancelled.resolve();
                    reject(options.signal?.reason || new Error('restore cancelled'));
                };
                if (options.signal?.aborted) {
                    onAbort();
                    return;
                }
                options.signal?.addEventListener('abort', onAbort, { once: true });
            });
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return streamResponseFor(payload);
    };

    try {
        await runVisiblePrompt('base_prompt');
        await runVisiblePrompt('alternate_prompt');

        const switchedPrompt = runVisiblePrompt('base_prompt');
        await restoreStarted.promise;
        const cancellation = LLMClient.cancelAllPrompts('Stop & Undo requested.');

        await restoreCancelled.promise;
        await assert.rejects(
            switchedPrompt,
            error => {
                assert.equal(error.code, 'PROMPT_CANCELLED');
                assert.match(error.message, /Stop & Undo requested/);
                return true;
            }
        );
        await LLMClient.waitForPromptDrain({ timeoutMs: 1000, pollIntervalMs: 5 });

        assert.equal(cancellation.canceledCount, 1);
        assert.equal(events.at(-1), 'restore:base-model');
        assert.equal(
            events.filter(event => event === 'prompt:base-model').length,
            1,
            'the only base-model transport should be the initial setup prompt'
        );
        assert.equal(fs.existsSync(slotCachePath('base-model')), true);
    } finally {
        removeSlotCacheIfPresent('base-model');
        removeSlotCacheIfPresent('alternate-model');
        LLMClient.resetPromptOutputCharacterStatsForTests();
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.realtimeHub = originalRealtimeHub;
        Globals.baseDir = originalBaseDir;
        Globals.config = originalConfig;
    }
});

test('managed local router cache save and restore failures warn without blocking the prompt', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const originalWarn = console.warn;
    const warnings = [];
    const events = [];
    const statuses = new Map([
        ['base-model', 'unloaded'],
        ['alternate-model', 'unloaded']
    ]);
    fs.mkdirSync(SLOT_CACHE_TEST_DIRECTORY, { recursive: true });
    removeSlotCacheIfPresent('base-model');
    removeSlotCacheIfPresent('alternate-model');
    fs.writeFileSync(slotCachePath('alternate-model'), 'previous alternate cache');

    Globals.config = buildConfig({ local: true });
    LLMClient.resetModelSwitchTracking();
    console.warn = message => warnings.push(message);
    axios.get = async () => ({
        data: {
            data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
        }
    });
    axios.post = async (url, payload) => {
        if (url.includes('/slots/0?action=save')) {
            events.push(`save-failed:${payload.model}`);
            const error = new Error('save rejected');
            error.response = { status: 500, data: { error: 'save rejected' } };
            throw error;
        }
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        if (url.includes('/slots/0?action=restore')) {
            events.push(`restore-failed:${payload.model}`);
            const error = new Error('restore rejected');
            error.response = { status: 500, data: { error: 'restore rejected' } };
            throw error;
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return responseFor(payload);
    };

    try {
        await runPrompt('base_prompt');
        await runPrompt('alternate_prompt');

        assert.deepEqual(events, [
            'prompt:base-model',
            'save-failed:base-model',
            'unload:base-model',
            'restore-failed:alternate-model',
            'prompt:alternate-model'
        ]);
        assert.equal(warnings.length, 2);
        assert.match(warnings[0], /Failed to save llama\.cpp context cache.*continuing model switch/);
        assert.match(warnings[1], /Failed to restore llama\.cpp context cache.*continuing without it/);
        assert.equal(fs.existsSync(slotCachePath('alternate-model')), true);
    } finally {
        removeSlotCacheIfPresent('base-model');
        removeSlotCacheIfPresent('alternate-model');
        console.warn = originalWarn;
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.config = originalConfig;
    }
});

test('a switched prompt unloads the previous effective model before transport', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const events = [];
    const statuses = new Map([
        ['base-model', 'loaded'],
        ['alternate-model', 'unloaded']
    ]);

    Globals.config = buildConfig();
    LLMClient.resetModelSwitchTracking();
    axios.get = async (url) => {
        events.push(`status:${url}`);
        return {
            data: {
                data: Array.from(statuses, ([id, value]) => ({
                    id,
                    status: { value }
                }))
            }
        };
    };
    axios.post = async (url, payload) => {
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return responseFor(payload);
    };

    try {
        await runPrompt('base_prompt_1');
        await runPrompt('base_prompt_2');
        await runPrompt('alternate_prompt');

        assert.deepEqual(events, [
            'prompt:base-model',
            'prompt:base-model',
            'status:http://router.example:8080/models',
            'unload:base-model',
            'status:http://router.example:8080/models',
            'prompt:alternate-model'
        ]);
    } finally {
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.config = originalConfig;
    }
});

test('a failed previous-model unload warns the client and still submits the replacement prompt', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalRealtimeHub = Globals.realtimeHub;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const originalWarn = console.warn;
    const events = [];
    const warnings = [];
    const emittedEvents = [];
    const statuses = new Map([
        ['base-model', 'loaded'],
        ['alternate-model', 'unloaded']
    ]);

    Globals.config = buildConfig();
    Globals.realtimeHub = {
        emit(_room, type, payload) {
            emittedEvents.push({ type, payload });
        }
    };
    LLMClient.resetModelSwitchTracking();
    console.warn = message => warnings.push(String(message));
    axios.get = async () => ({
        data: {
            data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
        }
    });
    axios.post = async (url, payload) => {
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            throw new Error('router unload request was rejected');
        }
        events.push(`prompt:${payload.model}`);
        statuses.set(payload.model, 'loaded');
        return responseFor(payload);
    };

    try {
        await runPrompt('base_prompt');
        const response = await runPrompt('alternate_prompt');

        assert.equal(response, 'ok');
        assert.deepEqual(events, [
            'prompt:base-model',
            'unload:base-model',
            'prompt:alternate-model'
        ]);
        assert.equal(warnings.length, 1);
        assert.match(warnings[0], /Failed to unload llama\.cpp model "base-model"/);
        assert.equal(emittedEvents.length, 1);
        assert.equal(emittedEvents[0].type, 'llama_router_unload_warning');
        assert.equal(
            emittedEvents[0].payload.message,
            'Failed to unload llama.cpp model "base-model" before switching to "alternate-model". The game will continue and submit the prompt to the router anyway.'
        );
        assert.equal(emittedEvents[0].payload.promptLabel, 'alternate_prompt');
        assert.equal(emittedEvents[0].payload.previousModel, 'base-model');
        assert.equal(emittedEvents[0].payload.currentModel, 'alternate-model');
        assert.match(emittedEvents[0].payload.details, /router unload request was rejected/);
    } finally {
        LLMClient.resetModelSwitchTracking();
        console.warn = originalWarn;
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.realtimeHub = originalRealtimeHub;
        Globals.config = originalConfig;
    }
});

test('model switching waits for the previous prompt transport to finish', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const firstTransport = deferred();
    const events = [];
    const statuses = new Map([
        ['base-model', 'loaded'],
        ['alternate-model', 'unloaded']
    ]);

    Globals.config = buildConfig();
    LLMClient.resetModelSwitchTracking();
    axios.get = async () => {
        events.push('status');
        return {
            data: {
                data: Array.from(statuses, ([id, value]) => ({ id, status: { value } }))
            }
        };
    };
    axios.post = async (url, payload) => {
        if (url.endsWith('/models/unload')) {
            events.push(`unload:${payload.model}`);
            statuses.set(payload.model, 'unloaded');
            return { data: { success: true } };
        }
        events.push(`prompt:${payload.model}`);
        if (payload.model === 'base-model') {
            await firstTransport.promise;
        }
        statuses.set(payload.model, 'loaded');
        return responseFor(payload);
    };

    try {
        const first = runPrompt('base_prompt');
        await flushTurn();
        assert.deepEqual(events, ['prompt:base-model']);

        const second = runPrompt('alternate_prompt');
        await flushTurn();
        assert.deepEqual(events, ['prompt:base-model']);

        firstTransport.resolve();
        await Promise.all([first, second]);
        assert.deepEqual(events, [
            'prompt:base-model',
            'status',
            'unload:base-model',
            'status',
            'prompt:alternate-model'
        ]);
    } finally {
        firstTransport.resolve();
        LLMClient.resetModelSwitchTracking();
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.config = originalConfig;
    }
});

test('model-switch unload failure still submits the replacement prompt', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalGet = axios.get;
    const originalPost = axios.post;
    const originalWarn = console.warn;
    const promptModels = [];
    const warnings = [];

    Globals.config = buildConfig();
    LLMClient.resetModelSwitchTracking();
    console.warn = message => warnings.push(String(message));
    axios.get = async () => ({
        data: {
            data: [
                { id: 'base-model', status: { value: 'loaded' } },
                { id: 'alternate-model', status: { value: 'unloaded' } }
            ]
        }
    });
    axios.post = async (url, payload) => {
        if (url.endsWith('/models/unload')) {
            const error = new Error('router rejected unload');
            error.response = { status: 500, data: { error: 'busy' } };
            throw error;
        }
        promptModels.push(payload.model);
        return responseFor(payload);
    };

    try {
        await runPrompt('base_prompt');
        assert.equal(await runPrompt('alternate_prompt'), 'ok');
        assert.deepEqual(promptModels, ['base-model', 'alternate-model']);
        assert.match(warnings[0], /Failed to unload llama\.cpp model "base-model".*busy/);
    } finally {
        LLMClient.resetModelSwitchTracking();
        console.warn = originalWarn;
        axios.get = originalGet;
        axios.post = originalPost;
        Globals.config = originalConfig;
    }
});
