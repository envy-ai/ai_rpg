const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('native memory chooser retains committed selection and retries its exact notification', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function kickOffChooseImportantMemoriesJob(');
    const end = source.indexOf('\nfunction scheduleChooseImportantMemoriesJob(', start);
    const flushStart = source.indexOf('function flushPendingContextMemoryPublications()');
    const flushEnd = source.indexOf('\nfunction findLatestPlotGuidance(', flushStart);
    assert.ok(start > 0 && end > start && flushStart > 0 && flushEnd > flushStart);
    const actor = { id: 'npc_1', name: 'Ada', importantMemories: ['first', 'second'] };
    const cache = { turnKey: 'turn_1', selections: new Map([['npc_1', { fromFallback: true }]]) };
    const sent = []; let modelCalls = 0; let fail = true; let running;
    const Globals = { contextPublicationReady: true, captureContextBeforeChange: () => 'capture',
        releaseContextBeforeChange: () => {}, releaseSettledContextOperationReceipt: () => {},
        queueContextUpdate: input => { sent.push(input); if (fail) { fail = false; throw new Error('append failed'); } } };
    const sandbox = { require, Map, Date, JSON, console: { warn() {} }, Globals, runtimeGenerationId: 'world_1',
        baseContextMemoryCache: cache, pendingContextMemoryPublications: new Map(), chooseImportantMemoriesInFlight: null,
        players: new Map([[actor.id, actor]]), hasConfiguredAiBackend: () => true,
        promptEnv: { render: () => 'prompt' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'prompt' }),
        LLMClient: { chatCompletion: async () => { modelCalls++; return 'response'; }, logPrompt() {} },
        parseChooseImportantMemoriesResponse: () => new Map([['ada', [1]]]),
        sanitizeImportantMemories: values => values, createSelectedEntries: (indices, values) => indices.map(index => ({ memory: values[index - 1] })),
        cloneSelectedEntries: values => values.map(value => ({ ...value })),
        PromptFailureReporter: { run: (_metadata, callback) => { running = callback(); return running; } } };
    vm.createContext(sandbox);
    vm.runInContext(`${source.slice(start, end)}\n${source.slice(flushStart, flushEnd)}\nglobalThis.kick = kickOffChooseImportantMemoriesJob; globalThis.flush = flushPendingContextMemoryPublications;`, sandbox);
    sandbox.kick({ actors: [{ actorId: actor.id, actor, important: actor.importantMemories }], maxMemories: 1,
        baseContext: { fullGameHistory: 'History' }, turnKey: 'turn_1' });
    await assert.rejects(running, /append failed/);
    assert.equal(modelCalls, 1);
    assert.equal(cache.selections.get(actor.id).selected[0].memory, 'first');
    assert.equal(sandbox.pendingContextMemoryPublications.size, 1);
    sandbox.flush();
    assert.equal(sandbox.pendingContextMemoryPublications.size, 0);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].operationId, sent[1].operationId);
    assert.equal(sent[0].operationVersion, sent[1].operationVersion);
    assert.equal(modelCalls, 1);
});
