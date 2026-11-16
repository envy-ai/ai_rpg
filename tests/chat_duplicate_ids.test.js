'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const api = fs.readFileSync(require.resolve('../api.js'), 'utf8');
const server = fs.readFileSync(require.resolve('../server.js'), 'utf8');

test('duplicate chat request is rejected before turn or world mutations', async () => {
    const history = [{ id: 'request_159745', role: 'user', content: 'Earlier question' }];
    const before = JSON.stringify(history);
    let handler;
    const context = {
        require: require('node:module').createRequire(require.resolve('../api.js')), rewardGameplayRuntime: { current: () => null },
        app: { post(path, fn) { assert.equal(path, '/api/chat'); handler = fn; } },
        withTurnPromptAudit: (_path, fn) => fn,
        chatHistory: history,
        activeChatRequestIds: new Set(),
        scope: { getManagedLocalLlmController() { throw new Error('must reject before prompting'); } },
        trackActiveChatTurn() { throw new Error('must reject before starting a turn'); },
        console
    };
    vm.createContext(context);
    const start = api.indexOf("        app.post('/api/chat', withTurnPromptAudit");
    const end = api.indexOf("        app.post('/api/quests/confirm'", start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(api.slice(start, end), context);
    const result = {};
    const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
    await handler({ body: { requestId: ' request_159745 ', travel: true, messages: [{ role: 'user', content: '#travel' }] } }, res);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, 'CHAT_REQUEST_ID_REUSED');
    assert.match(result.body.error, /request_159745/);
    assert.equal(JSON.stringify(history), before);
});

test('an in-flight request ID is rejected and released when its tracked turn ends', async () => {
    let handler;
    const activeChatRequestIds = new Set();
    const activeChatTurnPromises = new Set();
    const context = { app: { post(_path, fn) { handler = fn; } }, withTurnPromptAudit: (_path, fn) => fn,
        require: require('node:module').createRequire(require.resolve('../api.js')), rewardGameplayRuntime: { current: () => null },
        activeChatRequestIds, activeChatTurnPromises, chatHistory: [], scope: {},
        getContextRuntimeGeneration: () => 1, gameLoadInProgress: true,
        modExtensionRegistry: null, currentPlayer: null, console };
    vm.createContext(context);
    const trackerStart = api.indexOf('        function trackActiveChatTurn(');
    const trackerEnd = api.indexOf('        // Observe actual handler settlement', trackerStart);
    const routeStart = api.indexOf("        app.post('/api/chat', withTurnPromptAudit");
    const routeEnd = api.indexOf("        app.post('/api/quests/confirm'", routeStart);
    vm.runInContext(`${api.slice(trackerStart, trackerEnd)}\nthis.track = trackActiveChatTurn;\n${api.slice(routeStart, routeEnd)}`, context);
    const finish = context.track('request_77');
    const request = { body: { requestId: 'request_77', messages: [{ role: 'user', content: '#comment' }] } };
    const invoke = async () => {
        const result = {};
        const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
        await handler(request, res);
        return result;
    };
    const duplicate = await invoke();
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.code, 'CHAT_REQUEST_ID_REUSED');
    assert.match(duplicate.body.error, /in progress/i);
    finish();
    assert.equal(activeChatRequestIds.has('request_77'), false);
    const afterRelease = await invoke();
    assert.equal(afterRelease.status, 409);
    assert.match(afterRelease.body.error, /game load/i);
    assert.equal(activeChatRequestIds.size, 0);
    assert.equal(activeChatTurnPromises.size, 0);
});

test('central history append rejects a duplicate before mutating the entry or history', () => {
    const history = [{ id: 'chat_3', content: 'Existing' }];
    const context = { chatHistory: history, normalizeChatEntry: entry => entry,
        scrubGeneratedBrackets() { throw new Error('must reject before scrubbing'); }, console };
    vm.createContext(context);
    const start = server.indexOf('function pushChatEntry(');
    const end = server.indexOf('Globals.appendChatEntry =', start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(`${server.slice(start, end)}\nthis.append = pushChatEntry;`, context);
    const entry = { id: 'chat_3', role: 'assistant', content: '[original]' };
    const collector = [];
    assert.throws(() => context.append(entry, collector, 'location_1'), error => error.code === 'CHAT_ENTRY_ID_DUPLICATE');
    assert.deepEqual(entry, { id: 'chat_3', role: 'assistant', content: '[original]' });
    assert.deepEqual(history, [{ id: 'chat_3', content: 'Existing' }]);
    assert.deepEqual(collector, []);
});

test('lazy ID bootstrap marks only responses that consume it as no-store', () => {
    let middleware;
    const context = {
        app: { use(fn) { middleware = fn; } },
        managedLocalLlmController: { isConfigured: () => false },
        modExtensionRegistry: { getUiPages: () => [] },
        IdGenerator: { reserveSequential: category => ({ category, start: 1, end: 1024 }) }
    };
    vm.createContext(context);
    const start = server.indexOf("app.use((req, res, next) => {\n    res.locals.managedLocalLlmConfigured");
    const end = server.indexOf("app.post('/api/ids/reserve'", start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(server.slice(start, end), context);
    const response = () => ({ locals: {}, headers: {}, setHeader(name, value) { this.headers[name] = value; } });
    const apiResponse = response();
    middleware({ path: '/api/example' }, apiResponse, () => {});
    assert.equal(apiResponse.headers['Cache-Control'], undefined);
    const htmlResponse = response();
    middleware({ path: '/' }, htmlResponse, () => {});
    htmlResponse.locals.sequentialIdsBootstrapJson();
    assert.equal(htmlResponse.headers['Cache-Control'], 'no-store');
});
