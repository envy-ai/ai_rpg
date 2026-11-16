const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadSlopRemover({ liveDeslop } = {}) {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const applySlopRemoval = async (prose, {');
    const end = source.indexOf('\n\n        Globals.applySlopRemoval = applySlopRemoval;', start);
    if (start < 0 || end < 0) throw new Error('Unable to locate applySlopRemoval in api.js');

    let acceptedStages = 0;
    let attempt = 0;
    const calls = { audit: 0, scrub: 0, detect: 0, completion: 0 };
    const context = {
        Globals: {
            config: { ai: { live_deslop: liveDeslop } },
            scrubGeneratedBrackets: text => { calls.scrub += 1; return text.trim(); }
        },
        config: { slop_remover_base_attempts: 1 },
        PromptAuditLog: {
            runPrompt: (_options, callback) => { calls.audit += 1; return callback(); },
            runStage: (_options, callback) => callback(),
            captureFailureBoundary: () => new Map(),
            setAttempt(value) { attempt = value; },
            recordFailure() {},
            acceptStage() { acceptedStages += 1; }
        },
        Utils: {
            extractFinalXmlBlockFromResponse: text => text,
            parseXmlDocumentStrict: () => ({
                getElementsByTagName(name) {
                    return name === 'editedText' ? [{ content: 'Clean prose.' }] : [];
                }
            })
        },
        LLMClient: {
            chatCompletion: async () => { calls.completion += 1; return '<editedText>Clean prose.</editedText>'; },
            logPrompt() {}
        },
        promptEnv: { render: () => '<prompt />' },
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generation' }),
        stripHiddenNotesFromText: text => text,
        getFilteredSlopWords: async text => { calls.detect += 1; return text.includes('forbidden') ? ['forbidden'] : []; },
        getFilteredSlopRegexes: async () => [],
        collectSlopNgrams: async () => [],
        buildSlopContextText: () => 'Recent story context.',
        loadForbiddenTropesForSlopPrompt: () => [],
        parseXmlDocumentStrict: () => ({
            getElementsByTagName(name) {
                return name === 'editedText' ? [{ content: 'Clean prose.' }] : [];
            }
        }),
        extractProseNodeContentPreservingTags: node => node.content,
        console: { warn() {} },
        Set,
        Array,
        String,
        Number,
        Object,
        Map,
        Error,
        TypeError
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.applySlopRemoval = applySlopRemoval;`, context);
    return { applySlopRemoval: context.applySlopRemoval, acceptedStages: () => acceptedStages, attempt: () => attempt, calls };
}

test('applySlopRemoval accepts a valid correction after its retry loop and settles the audit stage', async () => {
    const runtime = loadSlopRemover();

    const result = await runtime.applySlopRemoval('A forbidden phrase.', { returnDiagnostics: true });

    assert.equal(result.text, 'Clean prose.');
    assert.equal(result.ran, true);
    assert.equal(runtime.acceptedStages(), 1);
    assert.equal(runtime.attempt(), 1);
});

test('live deslop bypasses completed-response rewriting without modifying prose', async () => {
    const runtime = loadSlopRemover({ liveDeslop: true });
    const prose = '  Story with a forbidden phrase.\n<hidden>note </think> still hidden</hidden>\n';

    const result = await runtime.applySlopRemoval(prose, { returnDiagnostics: true });
    const plain = await runtime.applySlopRemoval(prose);

    assert.equal(result.text, prose);
    assert.equal(result.ran, false);
    assert.deepEqual(Array.from(result.slopWords), []);
    assert.deepEqual(Array.from(result.slopRegexes), []);
    assert.deepEqual(Array.from(result.slopNgrams), []);
    assert.equal(plain, prose);
    assert.deepEqual(runtime.calls, { audit: 0, scrub: 0, detect: 0, completion: 0 });
});

test('disabled live deslop retains completed-response rewriting', async () => {
    const runtime = loadSlopRemover({ liveDeslop: false });

    const result = await runtime.applySlopRemoval('A forbidden phrase.', { returnDiagnostics: true });

    assert.equal(result.text, 'Clean prose.');
    assert.equal(result.ran, true);
    assert.equal(runtime.calls.audit, 1);
    assert.equal(runtime.calls.completion, 1);
});

test('live deslop still rejects invalid or empty prose', async () => {
    const runtime = loadSlopRemover({ liveDeslop: true });

    for (const prose of [null, undefined, 42, '', ' \n ']) {
        await assert.rejects(runtime.applySlopRemoval(prose), /non-empty prose/i);
    }
    assert.equal(runtime.calls.completion, 0);
});
