const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const axios = require('axios');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const { ModelThinkTagPreview } = require('../ModelThinkTags.js');
const PromptAuditLog = require('../PromptAuditLog.js');

test('preview withholds split delimiter fragments and preserves neighboring text', () => {
    const preview = new ModelThinkTagPreview();
    assert.deepEqual(preview.push('before </th'), { text: 'before ', hadClosingTag: false });
    assert.deepEqual(preview.push('ink> after'), { text: ' after', hadClosingTag: true });
    assert.deepEqual(preview.push(' <thi'), { text: ' ', hadClosingTag: false });
    assert.deepEqual(preview.push('nk>reason'), { text: 'reason', hadClosingTag: false });
    assert.equal(preview.finish(), '');
});

test('rejected response progress publishes filtered text without emitting a model warning', () => {
    const previousHub = Globals.realtimeHub;
    const previousEmit = Globals.emitToClient;
    const events = [];
    Globals.realtimeHub = { emit(_room, type, payload) { events.push({ type, payload }); } };
    Globals.emitToClient = (...args) => events.push({ type: args[1] });
    try {
        LLMClient.recordPromptProgressGroupFailure('think-failed-response', 'Before </think> after <think>private</think> end');
        const event = events.find(item => item.type === 'prompt_progress_group_failure');
        assert.deepEqual(event.payload.failedResponses, ['Before  after  end']);
        assert.equal(events.some(item => item.type === 'model_think_tag_filtered'), false);
    } finally {
        LLMClient.clearPromptProgressGroup('think-failed-response');
        Globals.realtimeHub = previousHub;
        Globals.emitToClient = previousEmit;
    }
});

test('live SSE and non-stream filter think tags while preserving raw token offsets and warn once per runtime', { concurrency: false }, async () => {
    const saved = { post: axios.post, config: Globals.config, baseDir: Globals.baseDir, hub: Globals.realtimeHub, emit: Globals.emitToClient };
    const tmp = path.resolve(__dirname, '..', 'tmp');
    fs.mkdirSync(tmp, { recursive: true });
    Globals.baseDir = fs.mkdtempSync(path.join(tmp, 'think-filter-'));
    Globals.config = { ai: { backend: 'openai_compatible', endpoint: 'https://example.invalid/v1/chat/completions', apiKey: 'test', model: 'test', stream: true, retryAttempts: 0, max_concurrent_requests: 1, suppress_seed: true, stream_start_timeout: 5, stream_continue_timeout: 5 } };
    const events = [], progress = [], observed = [];
    Globals.emitToClient = (...args) => events.push(args);
    Globals.realtimeHub = { emit(_room, type, payload) { if (type === 'prompt_progress') progress.push(...(payload.entries || [])); } };
    const pieces = ['Start ', '</th', 'ink>', ' middle ', '<think>', 'private', '</think>', ' end'];
    axios.post = async (_url, payload) => payload.stream
        ? { status: 200, data: Readable.from([...pieces.map(piece => `data: ${JSON.stringify({ choices: [{ delta: { content: piece }, logprobs: { content: [{ token: piece, bytes: [...Buffer.from(piece)], logprob: -0.1, top_logprobs: [] }] } }] })}\n\n`), 'data: [DONE]\n\n']) }
        : { status: 200, data: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Before </think> after' } }] } };
    const options = {
        messages: [{ role: 'user', content: 'Continue.' }], metadataLabel: 'think_filter_test',
        validateXML: false, retryAttempts: 0, output: 'stdout',
        additionalPayload: { chat_template_kwargs: { enable_thinking: false } }
    };
    try {
        Globals.rotateContextRuntime('think-test-1', { projectChange: () => null });
        let response;
        const result = await PromptAuditLog.runTurn({ requestId: 'think-tag-test' }, () =>
            PromptAuditLog.runPrompt({ metadataLabel: options.metadataLabel }, () =>
                PromptAuditLog.runStage({ stage: 'checkpoint_5', parser: 'draft', checkpoint: 5 }, () => {
                    PromptAuditLog.setAttempt(2);
                    return LLMClient.chatCompletion({
                        ...options,
                        stream: true,
                        onResponse: value => { response = value; },
                        onStreamToken: state => { observed.push(structuredClone(state)); }
                    });
                })));
        assert.equal(result, 'Start  middle  end');
        assert.equal(response.data.choices[0].message.content, result);
        assert.ok(observed.some(state => state.responseText.includes('</think>')), 'token inspection retains raw response text');
        for (const state of observed) for (const record of state.tokenRecords || []) {
            assert.equal(state.responseText.slice(record.start, record.end), record.token);
        }
        assert.ok(progress.every(entry => !String(entry.previewText || '').includes('</think>')));
        const warnings = () => events.filter(args => args[1] === 'model_think_tag_filtered');
        assert.equal(warnings().length, 1);
        assert.equal(await LLMClient.chatCompletion({ ...options, stream: false }), 'Before  after');
        assert.equal(warnings().length, 1);
        Globals.rotateContextRuntime('think-test-2', { projectChange: () => null });
        assert.equal(await LLMClient.chatCompletion({ ...options, stream: false }), 'Before  after');
        assert.equal(warnings().length, 2);

        axios.post = async () => ({ status: 200, data: { choices: [{ finish_reason: 'stop', message: {
            role: 'assistant', content: 'Clean answer.', reasoning_content: 'Separate reasoning </think>'
        } }] } });
        assert.equal(await LLMClient.chatCompletion({ ...options, stream: false }), 'Clean answer.');
        const logDir = Globals.getLogDirectory();
        const rows = fs.readdirSync(logDir).filter(name => name.startsWith('completion-timing-')).flatMap(name =>
            fs.readFileSync(path.join(logDir, name), 'utf8').trim().split('\n').map(line => JSON.parse(line))
        );
        assert.equal(rows.length, 4);
        const flagged = rows.filter(row => row.filteredThinkTag);
        assert.deepEqual(flagged.map(row => row.streaming), [true, false, false]);
        assert.equal(flagged[0].requestId, 'think-tag-test');
        assert.equal(flagged[0].stage, 'checkpoint_5');
        const { at, ...observation } = flagged[0].filteredThinkTag;
        assert.ok(Number.isFinite(Date.parse(at)));
        assert.deepEqual(observation, {
            source: 'provider_content', checkpoint: 5, parser: 'draft', stageAttempt: 2, templateEnableThinking: false
        });
        assert.ok(flagged.every(row => !JSON.stringify(row).includes('private')));
    } finally {
        axios.post = saved.post; Globals.config = saved.config; Globals.baseDir = saved.baseDir; Globals.realtimeHub = saved.hub; Globals.emitToClient = saved.emit;
    }
});
