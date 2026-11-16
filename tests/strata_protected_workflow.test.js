const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const StrataImageContextCache = require('../StrataImageContextCache.js');
const ImageGenerationModelLifecycle = require('../ImageGenerationModelLifecycle.js');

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
    const endpoint = 'http://127.0.0.1:8080/v1/chat/completions';
    Globals.config = { ai: { backend: 'openai_compatible', endpoint, apiKey: 'fixture', model: 'model', stream: false,
        retryAttempts: 0, max_concurrent_requests: 1, supress_seed: true,
        shared_prefix_cache: { provider: 'strata', endpoint, prime_base_context: false } } };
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
    } finally {
        release();
        Globals.config = originalConfig;
        axios.post = originalPost;
        LLMClient.resetModelSwitchTracking();
    }
});
