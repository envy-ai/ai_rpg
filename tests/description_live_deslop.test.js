'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadXmlGenerationSchema, compileXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const { resolveDescriptionLiveDeslopTags } = require('../DescriptionLiveDeslop.js');

function fields(schemaName) {
    return resolveDescriptionLiveDeslopTags({ schema: loadXmlGenerationSchema(schemaName) });
}

test('entity generation schemas expose their description fields to live checking', () => {
    for (const schema of [
        'short-description-npc.schema.xml',
        'short-description-region.schema.xml',
        'short-description-location.schema.xml',
        'short-description-item.schema.xml',
        'short-description-faction.schema.xml',
        'short-description-ability.schema.xml',
        'short-description-technique.schema.xml'
    ]) {
        assert.ok(fields(schema).includes('shortDescription'), schema);
    }
    for (const schema of ['location-npc-plan.schema.xml', 'location.schema.xml', 'factions.schema.xml', 'skills.schema.xml', 'technique-candidate.schema.xml']) {
        assert.ok(fields(schema).includes('description'), schema);
    }
    assert.ok(fields('region.schema.xml').includes('regionDescription'));
    assert.deepEqual(fields('revision-decision.schema.xml'), []);
});

test('selector ignores fields that copy source state and non-description prose', () => {
    const schema = compileXmlGenerationSchema('<root><description>D</description><shortDescription>S</shortDescription>'
        + '<sourceDescription>Source</sourceDescription><sourceLocationDescription>Location source</sourceLocationDescription>'
        + '<destinationLocationDescription>Destination source</destinationLocationDescription>'
        + '<effectDescription>Effect</effectDescription><otherEffectDescription>Other effect</otherEffectDescription>'
        + '<reason>Reason</reason></root>');
    assert.deepEqual(resolveDescriptionLiveDeslopTags({ schema }).sort(), ['description', 'shortDescription']);
});

test('description extraction isolates fields, CDATA, and source offsets', () => {
    const { extractLiveDescriptionProse } = require('../LiveDeslop.js');
    const xml = '<entities><name>Do not check this</name><description>Scarred armor.</description>'
        + '<notes>These words stay private.</notes><shortDescription><![CDATA[A calm scout.]]></shortDescription>'
        + '<description><![CDATA[Worn boots.]]></description></entities>';
    const fragments = extractLiveDescriptionProse(xml, { proseTags: ['description', 'shortDescription'] });
    assert.deepEqual(fragments.map(item => item.prose.trim()), ['Scarred armor.', 'A calm scout.', 'Worn boots.']);
    for (const item of fragments) {
        const text = item.prose.trim();
        assert.equal(xml.slice(item.toRawOffset(item.prose.indexOf(text)), item.toRawOffset(item.prose.indexOf(text)) + text.length), text);
    }
    assert.ok(fragments.every(item => !/Do not check|stay private/.test(item.prose)));
});

test('description extraction ignores fake tags in comments, unrelated CDATA and hidden blocks', () => {
    const { extractLiveDescriptionProse } = require('../LiveDeslop.js');
    const xml = '<root><!-- <description>Bad comment.</description> -->'
        + '<notes><![CDATA[<description>Bad note.</description>]]></notes>'
        + '<hidden><description>Private text.</description></hidden>'
        + '<description>Public text.</description></root>';
    const fragments = extractLiveDescriptionProse(xml, { proseTags: ['description'] });
    assert.deepEqual(fragments.map(field => field.prose.trim()), ['Public text.']);
});

test('schema-less selection is limited to entity output scopes', () => {
    assert.ok(resolveDescriptionLiveDeslopTags({ expectedRootTags: ['npcInfo'] }).includes('description'));
    assert.ok(resolveDescriptionLiveDeslopTags({ metadataLabel: 'location_npc_generation', expectedRootTags: ['response'] }).includes('description'));
    assert.deepEqual(resolveDescriptionLiveDeslopTags({ metadataLabel: 'player_action', expectedRootTags: ['turnResult'] }), []);
    assert.deepEqual(resolveDescriptionLiveDeslopTags({ metadataLabel: 'location_npc_generation', expectedRootTags: ['revisionDecision'] }), []);
});

test('LLM transport enables description checking on eligible XML while preserving existing token hooks', { concurrency: false }, async () => {
    const axios = require('axios');
    const Globals = require('../Globals.js');
    const LLMClient = require('../LLMClient.js');
    const old = { post: axios.post, config: Globals.config, configure: Globals.configureDescriptionLiveDeslopRequest };
    const configured = [];
    const originalHook = async () => null;
    Globals.config = {
        slop_buster: true,
        repetition_buster: true,
        ai: { backend: 'openai_compatible', endpoint: 'http://fixture.invalid/v1/chat/completions', model: 'mock', apiKey: 'test',
            stream: false, retryAttempts: 0, max_concurrent_requests: 1, suppress_seed: true, live_deslop: true, xml_closing_tag_guard: false }
    };
    Globals.configureDescriptionLiveDeslopRequest = async (options, selection) => {
        configured.push({ options, selection });
        return options;
    };
    axios.post = async (_url, payload) => ({ status: 200, statusText: 'OK', data: {
        id: 'fixture', model: payload.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '<npcs><npc><name>Mara</name><shortDescription>A scout.</shortDescription></npc></npcs>' } }]
    } });
    try {
        const base = { messages: [{ role: 'user', content: 'Generate NPCs.' }], xmlSchema: 'short-description-npc.schema.xml', metadataLabel: 'short_description_npc',
            output: 'silent', validateXML: false, retryAttempts: 0, throwOnError: true, stream: false };
        await LLMClient.chatCompletion(base);
        assert.equal(configured.length, 1);
        assert.ok(configured[0].selection.proseTags.includes('shortDescription'));
        Globals.config.ai.live_deslop = false;
        await LLMClient.chatCompletion(base);
        assert.equal(configured.length, 1);
        Globals.config.ai.live_deslop = true;
        await LLMClient.chatCompletion({ ...base, forceOutput: '<npcs/>' });
        assert.equal(configured.length, 1);
        await LLMClient.chatCompletion({ ...base, xmlSchema: 'revision-decision.schema.xml' });
        assert.equal(configured.length, 1);
        await LLMClient.chatCompletion({ ...base, xmlSchema: null, xmlOutput: false });
        assert.equal(configured.length, 1);
        // A supplied callback must be forwarded to the shared configurator for composition.
        const hookObserved = new Error('existing hook observed');
        Globals.configureDescriptionLiveDeslopRequest = async (options, selection) => {
            configured.push({ options, selection });
            throw hookObserved;
        };
        await assert.rejects(
            LLMClient.chatCompletion({ ...base, onStreamToken: originalHook, stream: true }),
            error => error === hookObserved
        );
        assert.equal(configured.length, 2);
        assert.equal(configured[1].options.onStreamToken, originalHook);
    } finally {
        axios.post = old.post;
        Globals.config = old.config;
        Globals.configureDescriptionLiveDeslopRequest = old.configure;
        LLMClient.resetLiveTokenStreamCapabilitiesForTests();
    }
});

function sampledToken(responseText, token, alternatives = []) {
    const start = responseText.indexOf(token);
    assert.ok(start >= 0, `Missing token ${token}`);
    return { id: 1, token, start, end: start + token.length, logprob: -0.1,
        top_logprobs: [{ id: 1, token, logprob: -0.1 }, ...alternatives] };
}

test('live field checking rewinds matching word and regex inside a description only', async () => {
    const { LiveDeslopController } = require('../LiveDeslop.js');
    for (const [bad, substitute, type] of [['delve', 'explore', 'word'], ['臭氧', 'ozone', 'regex']]) {
        const xml = `<npcs><npc><name>delve 臭氧</name><description>A ${bad} traveler.</description></npc></npcs>`;
        const seen = [];
        const detector = async prose => {
            seen.push(prose);
            const index = prose.indexOf(bad);
            return index < 0 ? null : {
                start: index, end: index + bad.length, type, label: bad,
                slopWords: type === 'word' ? [bad] : [],
                slopRegexes: type === 'regex' ? [bad] : [], slopNgrams: []
            };
        };
        const controller = new LiveDeslopController({ detectSlop: detector });
        const descriptionOffset = xml.indexOf(`<description>A ${bad}`) + '<description>A '.length;
        const record = { ...sampledToken(xml.slice(descriptionOffset), bad, [{ id: 2, token: substitute, logprob: -0.2 }]), start: descriptionOffset, end: descriptionOffset + bad.length };
        const decision = await controller.inspect({ responseText: xml, tokenRecords: [record], proseMode: 'description', proseTags: ['description'], responseComplete: true });
        assert.equal(decision.rewindOffset, descriptionOffset);
        assert.equal(decision.alternative.token, substitute);
        assert.ok(seen.every(value => !value.includes('delve 臭氧')));
    }
});

test('description detector checks words and regexes without evaluating either n-gram detector', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const detectLiveSlop = async');
    const end = source.indexOf('        const LIVE_DESLOP_TOKEN_CHUNK_SIZE', start);
    assert.ok(start >= 0 && end > start);
    let checkedWords = 0, checkedRegexes = 0, checkedNgrams = 0;
    const context = {
        Globals: { findSlopRegexMatchDetails: async text => text.includes('臭氧')
            ? [{ name: 'Han', index: text.indexOf('臭氧'), length: 2 }] : [] },
        getFilteredSlopWords: async text => { checkedWords++; return text.includes('delve') ? ['delve'] : []; },
        getFilteredSlopRegexes: async text => { checkedRegexes++; return text.includes('臭氧') ? ['Han'] : []; },
        getFilteredConfiguredNgrams: async () => { checkedNgrams++; throw new Error('configured n-grams must not run'); },
        LiveRepeatedNgramDetector: class { find() { checkedNgrams++; throw new Error('repeated n-grams must not run'); } },
        Utils: { pruneContainedKgrams() { checkedNgrams++; throw new Error('n-gram pruning must not run'); } },
        locateDetectedSlop: require('../LiveDeslop.js').locateDetectedSlop,
        markFatalLiveSlopPreparationError: error => error,
        Set, Promise, TypeError
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.detect = detectLiveSlop;`, context);
    assert.equal((await context.detect('A delve traveler.', { includeNgrams: false })).type, 'word');
    assert.equal((await context.detect('A 臭氧 traveler.', { includeNgrams: false })).type, 'regex');
    assert.equal(await context.detect('A repeated phrase.', { includeNgrams: false }), null);
    assert.equal(checkedWords, 3);
    assert.equal(checkedRegexes, 3);
    assert.equal(checkedNgrams, 0);
});

test('description request composes an existing token callback and generation reset', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const createLiveDeslopControllerForPrompt = async ({ includeNgrams = true } = {}) =>');
    const end = source.indexOf('        const formatLiveTokenStreamFallbackLogContent', start);
    assert.ok(start >= 0 && end > start);
    const calls = [];
    const context = {
        Globals: { createSlopAnalysisSession: async ({ includeNgrams }) => {
            assert.equal(includeNgrams, false);
            return { ngramEntries: [] };
        } },
        LIVE_DESLOP_TOKEN_CHUNK_SIZE: 500,
        LiveDeslopController: class { constructor() { this.resets = 0; } beginGeneration() { calls.push('reset-description'); } },
        configureLiveDeslopRequest: (options, _controller, { proseMode, proseTags }) => {
            assert.equal(proseMode, 'description');
            assert.deepEqual(Array.from(proseTags), ['description']);
            return { ...options, onStreamToken: async state => { calls.push('description'); return state.correction || null; } };
        }
    };
    vm.createContext(context);
    vm.runInContext(`let preparedDescriptionSlopHistory, latestLiveSlopRuleSession;\n${source.slice(start, end)}`, context);
    const originalCorrection = { rewindOffset: 3 };
    const options = await context.Globals.configureDescriptionLiveDeslopRequest({
        stream: false,
        onTokenGenerationReset() { calls.push('reset-original'); },
        onStreamToken: async () => { calls.push('original'); return originalCorrection; }
    }, { proseTags: ['description'] });
    options.onTokenGenerationReset();
    assert.deepEqual(calls, ['reset-original', 'reset-description']);
    assert.equal(options.stream, false);
    assert.equal(options.nonStreamTokenChunkSize, 500);
    const answer = await options.onStreamToken({});
    assert.equal(answer, originalCorrection);
    assert.deepEqual(calls.slice(-2), ['description', 'original']);
    const descriptionCorrection = { rewindOffset: 5 };
    assert.equal(await options.onStreamToken({ correction: descriptionCorrection }), descriptionCorrection);
    assert.equal(calls.at(-1), 'description');
    assert.equal(await options.onStreamToken({ hasToolCalls: true }), originalCorrection);
    assert.equal(calls.at(-1), 'original');
});
