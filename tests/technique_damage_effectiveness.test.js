'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const { assessTechniqueDamageEffectiveness, parseTechniqueDamageEffectiveness } = require('../TechniqueDamageEffectiveness.js');

test('technique damage assessment XML validates exact ordered integer ratings', () => {
    assert.deepEqual(parseTechniqueDamageEffectiveness('<damageEffectiveness><rating>1</rating><rating>5</rating></damageEffectiveness>', 2), [1, 5]);
    for (const xml of [
        '<damageEffectiveness><rating>3</rating></damageEffectiveness>',
        '<damageEffectiveness><rating>3</rating><rating>4</rating><rating>5</rating></damageEffectiveness>',
        '<damageEffectiveness><rating>0</rating><rating>3</rating></damageEffectiveness>',
        '<damageEffectiveness><rating>3.5</rating><rating>3</rating></damageEffectiveness>',
        '<damageEffectiveness><rating>6</rating><rating>3</rating></damageEffectiveness>',
        '<damageEffectiveness><rating>3</rating><rating>3</damageEffectiveness>'
    ]) assert.throws(() => parseTechniqueDamageEffectiveness(xml, 2), /rating|integer|strict|XML|effectiveness/i);
});

test('assessment reuses ordinary attack guidance, exact target facts, effective checks and local XML retry', async () => {
    const old = { config: Globals.config, completion: LLMClient.chatCompletion, log: LLMClient.logPrompt };
    const completions = [], logs = [];
    const promptEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), { autoescape: false });
    Globals.config = { ai: { retryAttempts: 1 } };
    LLMClient.chatCompletion = async options => {
        completions.push(options);
        return completions.length === 1 ? '<damageEffectiveness><rating>3</rating></damageEffectiveness>' : '<damageEffectiveness><rating>2</rating><rating>5</rating></damageEffectiveness>';
    };
    LLMClient.logPrompt = async entry => { logs.push(entry); };
    const target = { name: 'Fixture Target', description: 'A <target> & defender.', class: 'Fighter', race: 'Human', resistances: 'None', vulnerabilities: '', getStatusEffects: () => [] };
    try {
        const ratings = await assessTechniqueDamageEffectiveness({
            actor: { name: 'Caster', description: 'A caster.', class: 'Mage', race: 'Human' }, technique: { name: 'Elements', description: 'Two effects.' }, source: { sourceId: 'learned:elements', charges: 0, enabled: false }, weapon: null, promptEnv,
            assessments: [
                { target, effect: { id: 'flame', kind: 'damage' }, check: { kind: 'attack', damageType: 'fire' } },
                { target, effect: { id: 'frost', kind: 'damage', check: { damageType: 'ice' } }, check: { kind: 'attack', damageType: 'ice' } }
            ]
        });
        assert.deepEqual(ratings, [2, 5]);
        assert.equal(completions.length, 2); assert.equal(logs.length, 2);
        assert.equal(completions[0].metadataLabel, 'technique_damage_effectiveness');
        assert.match(completions[1].messages.at(-1).content, /exactly 2 rating/i);
        const prompt = completions[0].messages.map(message => message.content).join('\n');
        const ordinaryGuidance = fs.readFileSync(path.join(__dirname, '../prompts/_includes/damage-effectiveness.njk'), 'utf8').trim();
        assert.ok(prompt.includes(ordinaryGuidance));
        const factsXml = prompt.match(/<damageAssessmentFacts\b[\s\S]*?<\/damageAssessmentFacts>/)[0];
        const facts = require('../Utils.js').parseXmlDocumentStrict(factsXml).documentElement;
        assert.deepEqual([...facts.getElementsByTagName('damageType')].map(node => node.textContent), ['fire', 'ice', 'ice']);
        assert.equal(facts.getElementsByTagName('resistances')[0].textContent, 'None');
        assert.equal(facts.getElementsByTagName('vulnerabilities')[0].textContent, '');
        assert.equal(facts.getElementsByTagName('description')[2].textContent, 'A <target> & defender.');
        assert.match(factsXml, /<charges type="number">0<\/charges>/);
        assert.match(factsXml, /<enabled type="boolean">false<\/enabled>/);
        assert.match(factsXml, /<weapon type="null"\/>/);
        assert.match(factsXml, /&lt;target&gt; &amp; defender/);
        assert.ok(logs.every(log => log.metadataLabel === 'technique_damage_effectiveness'));
    } finally { Globals.config = old.config; LLMClient.chatCompletion = old.completion; LLMClient.logPrompt = old.log; }
});

test('TinyBrain assessment keeps the actual parent transcript and retains only the accepted ordered exchange', async () => {
    const old = { config: Globals.config, completion: LLMClient.chatCompletion, log: LLMClient.logPrompt };
    const completions = [], sections = [], accepted = [];
    const promptEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), { autoescape: false });
    const prefix = [{ role: 'system', content: 'Actual parent system' }, { role: 'user', content: 'Actual player action' }, { role: 'assistant', content: 'Prior checkpoint answer' }, { role: 'user', content: 'Authoritative prior receipt' }];
    const queueReservation = Object.freeze({ fixture: true });
    Globals.config = { ai: { retryAttempts: 1 } };
    LLMClient.chatCompletion = async options => {
        completions.push(options);
        return completions.length === 1 ? '<damageEffectiveness><rating>7</rating></damageEffectiveness>' : '<damageEffectiveness><rating>2</rating><rating>5</rating></damageEffectiveness>';
    };
    LLMClient.logPrompt = () => { throw new Error('TinyBrain should use its parent prompt log'); };
    const target = { name: 'Target', description: 'Resistant construct', class: 'Guard', race: 'Golem', resistances: 'fire', vulnerabilities: 'ice', getStatusEffects: () => [] };
    try {
        const ratings = await assessTechniqueDamageEffectiveness({ actor: { name: 'Caster' }, technique: { name: 'Elements' }, source: {}, weapon: null, promptEnv,
            assessments: [{ target, effect: { id: 'fire', kind: 'damage' }, check: { kind: 'attack', damageType: 'fire' } }, { target, effect: { id: 'ice', kind: 'damage' }, check: { kind: 'attack', damageType: 'ice' } }],
            conversation: { messages: prefix, metadataLabel: 'player_action', queueReservation, appendLogSection: section => sections.push(section), onAccepted: value => accepted.push(value) } });
        assert.deepEqual(ratings, [2, 5]);
        assert.deepEqual(completions[0].messages.slice(0, prefix.length), prefix);
        assert.equal(completions[0].metadataLabel, 'player_action');
        assert.equal(completions[0].queueReservation, queueReservation);
        assert.equal(completions[0].allowToolCalls, false);
        assert.match(completions[0].messages.at(-1).content, /Resistant construct/);
        assert.match(completions[1].messages.at(-1).content, /rating|exactly 2/i);
        assert.equal(sections.length, 2);
        assert.match(sections[1].content, /<rating>7<\/rating>[\s\S]*Return corrected/);
        assert.doesNotMatch(sections[1].content, /Actual parent system|Actual player action/);
        assert.equal(accepted.length, 1);
        assert.deepEqual(accepted[0].messages.slice(0, prefix.length), prefix);
        assert.deepEqual(accepted[0].messages.slice(prefix.length), [accepted[0].question, accepted[0].answer]);
        assert.match(accepted[0].answer.content, /<rating>2<\/rating><rating>5<\/rating>/);
        assert.doesNotMatch(accepted[0].messages.map(message => message.content).join('\n'), /<rating>7<\/rating>/);
    } finally { Globals.config = old.config; LLMClient.chatCompletion = old.completion; LLMClient.logPrompt = old.log; }
});

test('parent-context correction completes before technique cost, check, or target mutation', async () => {
    const { withTechniqueWorld, mechanics, addDefinition, learn } = require('./helpers/techniqueIntegrationFixtures.js');
    const TechniqueService = require('../TechniqueService.js');
    await withTechniqueWorld(async ({ player, target }) => {
        const definition = addDefinition('technique-judge-before-cost', mechanics({ target: 'single', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' }, costs: [{ resource: 'health', amount: 1 }], effects: [{ id: 'damage', kind: 'damage', damageMode: 'technique', amount: 2 }] }));
        learn(player, definition.id);
        const old = { config: Globals.config, completion: LLMClient.chatCompletion }, before = [player.health, target.health], events = [];
        const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), { autoescape: false });
        Globals.config = { ...old.config, ai: { ...(old.config?.ai || {}), retryAttempts: 1 } };
        LLMClient.chatCompletion = async () => {
            assert.deepEqual([player.health, target.health], before);
            assert.equal(events.includes('roll'), false);
            events.push('judge');
            return events.length === 1 ? '<damageEffectiveness><rating>0</rating></damageEffectiveness>' : '<damageEffectiveness><rating>3</rating></damageEffectiveness>';
        };
        try {
            await TechniqueService.execute({ actor: player, techniqueId: definition.id, operationId: 'judge-before-cost', turnId: 'judge-before-cost-turn', targetIds: [target.id],
                assessDamageEffectiveness: options => assessTechniqueDamageEffectiveness({ ...options, promptEnv: env, conversation: { messages: [{ role: 'system', content: 'parent' }, { role: 'user', content: 'plan' }], metadataLabel: 'player_action', queueReservation: {}, appendLogSection() {}, onAccepted() {} } }),
                prepareCheck: async () => { events.push('roll'); return { success: true }; } });
            assert.deepEqual(events, ['judge', 'judge', 'roll']);
            assert.equal(player.health, before[0] - 1);
            assert.equal(target.health, before[1] - 2);
        } finally { Globals.config = old.config; LLMClient.chatCompletion = old.completion; }
    });
});

test('damage assessment rejects invalid nonfinite XML facts before dispatch', async () => {
    const old = LLMClient.chatCompletion;
    let dispatched = false;
    LLMClient.chatCompletion = async () => { dispatched = true; return ''; };
    try {
        await assert.rejects(assessTechniqueDamageEffectiveness({ actor: { name: 'Caster' }, technique: { name: 'Strike' }, source: { invalid: NaN }, weapon: null,
            assessments: [], promptEnv: { render: () => 'unused' } }), /finite|number/i);
        assert.equal(dispatched, false);
    } finally { LLMClient.chatCompletion = old; }
});

test('cancelled parent-context judge propagates without correction or accepted transcript', async () => {
    const old = { config: Globals.config, completion: LLMClient.chatCompletion };
    const cancelled = Object.assign(new Error('cancelled judge'), { code: 'PROMPT_CANCELLED' });
    let calls = 0, accepted = 0;
    Globals.config = { ai: { retryAttempts: 2 } };
    LLMClient.chatCompletion = async () => { calls++; throw cancelled; };
    try {
        await assert.rejects(assessTechniqueDamageEffectiveness({ actor: { name: 'Caster' }, technique: { name: 'Strike' }, source: {}, weapon: null,
            assessments: [], promptEnv: { render: () => 'Judge facts' }, conversation: { messages: [{ role: 'system', content: 'parent' }], metadataLabel: 'player_action', appendLogSection() {}, onAccepted() { accepted++; } } }), error => error === cancelled);
        assert.equal(calls, 1);
        assert.equal(accepted, 0);
    } finally { Globals.config = old.config; LLMClient.chatCompletion = old.completion; }
});

test('native TinyBrain reservation and schema keep the judge in its parent conversation ahead of detached work', { concurrency: false, timeout: 10000 }, async () => {
    const axios = require('axios');
    const old = { config: Globals.config, post: axios.post, log: LLMClient.logPrompt };
    const posts = [];
    let deferredStarted, deferredResult;
    const started = new Promise(resolve => { deferredStarted = resolve; });
    Globals.config = { max_concurrent_requests_all_models: 1, ai: { backend: 'openai_compatible', endpoint: 'https://example.invalid/v1/chat/completions', apiKey: 'test', model: `judge-native-${Date.now()}`, stream: false, retryAttempts: 0, max_concurrent_requests: 1 } };
    LLMClient.logPrompt = () => {};
    axios.post = async (_url, payload) => {
        posts.push(JSON.parse(JSON.stringify(payload)));
        const last = payload.messages.at(-1).content;
        const content = last.includes('Authoritative facts') ? '<damageEffectiveness><rating>3</rating></damageEffectiveness>' : last === 'independent' ? 'independent answer' : last === 'parent next' ? 'next answer' : 'first answer';
        return { status: 200, data: { model: payload.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] } };
    };
    const request = (messages, reservation) => LLMClient.chatCompletion({ messages, metadataLabel: 'player_action', queueReservation: reservation, validateXML: false, retryAttempts: 0, output: 'silent', throwOnError: true });
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), { autoescape: false });
    const target = { name: 'Target', description: 'A guard.', class: 'Guard', race: 'Human', resistances: '', vulnerabilities: '', getStatusEffects: () => [] };
    try {
        await LLMClient.withPromptQueueReservation(reservation => LLMClient.withTinyBrainToolSchema({ metadataLabel: 'player_action', queueReservation: reservation, toolDefinitions: [] }, () => LLMClient.withPromptQueueReservationNested(reservation, async () => {
            const parent = [{ role: 'system', content: 'Canonical parent system' }, { role: 'user', content: 'parent first' }];
            const first = await request(parent, reservation);
            const stageMessages = [...parent, { role: 'assistant', content: first }, { role: 'user', content: 'Authoritative checkpoint receipt' }];
            LLMClient.withDetachedPromptScope(() => setImmediate(() => {
                deferredStarted();
                deferredResult = LLMClient.chatCompletion({ messages: [{ role: 'user', content: 'independent' }], metadataLabel: 'other', validateXML: false, retryAttempts: 0, output: 'silent', throwOnError: true });
            }));
            await started;
            let retained;
            const ratings = await assessTechniqueDamageEffectiveness({ actor: { name: 'Hero' }, technique: { name: 'Strike' }, source: {}, weapon: null, promptEnv: env,
                assessments: [{ target, effect: { id: 'damage', kind: 'damage' }, check: { kind: 'attack' } }],
                conversation: { messages: stageMessages, metadataLabel: 'player_action', queueReservation: reservation, appendLogSection() {}, onAccepted: result => { retained = result.messages; } } });
            assert.deepEqual(ratings, [3]);
            assert.equal(await request([...retained, { role: 'user', content: 'parent next' }], reservation), 'next answer');
            assert.equal(posts.length, 3, 'detached provider request remains queued until the entire parent ends');
            assert.deepEqual(posts[1].messages.slice(0, stageMessages.length), stageMessages);
            assert.equal(posts[1].messages.filter(message => message.role === 'system').length, 1);
            assert.equal(posts[1].tools, undefined);
            assert.equal(posts[1].tool_choice, 'none');
            assert.deepEqual(posts[2].messages.slice(0, retained.length), retained);
        })));
        assert.equal(await deferredResult, 'independent answer');
        assert.equal(posts.length, 4);
        assert.equal(posts[3].messages.at(-1).content, 'independent');
    } finally { Globals.config = old.config; axios.post = old.post; LLMClient.logPrompt = old.log; }
});
