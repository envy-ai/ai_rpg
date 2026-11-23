const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const AdamantModelClient = require('../AdamantModelClient.js');
const { ManagedLocalLlmController, registerLocalLlmControlRoutes, inspectWithPromptAwareDeadline } = require('../ManagedLocalLlmController.js');
const LLMClient = require('../LLMClient.js');

const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const begin = source.indexOf('function resolveAdamantModelLifecycleTarget(');
const end = source.indexOf('\nLLMClient.setManagedLocalLlmGuard(', begin);
assert.ok(begin >= 0 && end > begin);

test('server controller uses Adamant with retained Strata settings and refuses target changes', async () => {
    let loaded = true;
    const calls = [];
    const transport = {
        async get(url) {
            calls.push(['GET', url]);
            if (url.endsWith('/models')) return { data: { data: [{ id: 'model-a', status: { value: loaded ? 'loaded' : 'unloaded' } }] } };
            return { data: { service: 'basalt', loaded, loading: false, models: [{ id: 'model-a' }] } };
        },
        async post(url, body) {
            calls.push(['POST', url, body]);
            loaded = url.endsWith('/load');
            return { data: { model: body.model, loaded, loading: false, status: loaded ? 'loaded' : 'unloaded' } };
        }
    };
    class FakeClient extends AdamantModelClient { constructor(options) { super({ ...options, httpClient: transport }); } }
    const config = { ai: { backend: 'openai_compatible', local_llm_provider: 'adamant', endpoint: 'http://localhost:8080/v1', model: 'model-a', strata_runtime: { retained: true }, image_generation_handoff: { provider: 'strata' } } };
    const llm = {
        resolveBackend: LLMClient.resolveBackend.bind(LLMClient), resolveChatEndpoint: LLMClient.resolveChatEndpoint.bind(LLMClient),
        resolveUnloadModelOnSwitch: () => false, resolveAdamantManagementTarget: async ({ ai }) => ({ endpoint: LLMClient.resolveChatEndpoint(ai.endpoint), model: ai.model }),
        hasActivePrompts: () => false, withExclusiveModelLifecycle: fn => fn()
    };
    const context = { config, LLMClient: llm, AdamantModelClient: FakeClient, ManagedLocalLlmController, inspectWithPromptAwareDeadline, startupAdamantModelTarget: { baseUrl: 'http://localhost:8080/v1', model: 'model-a' }, cliNoLlmAutostart: true };
    vm.createContext(context);
    vm.runInContext(`${source.slice(begin, end)}\nthis.controller = managedLocalLlmController; this.validate = validateAdamantModelLifecycleConfiguration;`, context);
    const handlers = {};
    registerLocalLlmControlRoutes({ get: (path, fn) => { handlers[`GET ${path}`] = fn; }, post: (path, fn) => { handlers[`POST ${path}`] = fn; } }, context.controller);
    async function invoke(method, body) {
        const result = { code: 200 };
        await handlers[`${method} /api/local-llm`]({ body }, { status(code) { result.code = code; return this; }, json(value) { result.body = value; } });
        return result;
    }
    assert.equal((await invoke('GET')).body.kind, 'adamant');
    assert.equal(calls.some(call => call[0] === 'POST'), false);
    assert.equal((await invoke('POST', { enabled: true })).code, 200);
    assert.equal((await invoke('POST', { enabled: false })).code, 200);
    assert.deepEqual(calls.filter(call => call[0] === 'POST').map(call => [call[1], call[2].model]), [['http://localhost:8080/v1/load', 'model-a'], ['http://localhost:8080/v1/unload', 'model-a']]);
    assert.throws(() => context.validate({ ai: { ...config.ai, model: 'model-b' } }), /restart/i);
    assert.throws(() => context.validate({ ai: { ...config.ai, local_llm_provider: 'strata' } }), /restart/i);
});
