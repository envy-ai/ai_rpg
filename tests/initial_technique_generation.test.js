'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Thing = require('../Thing.js');
const TechniqueService = require('../TechniqueService.js');
const LLMClient = require('../LLMClient.js');
const { generateStartingTechniques, parseStartingTechniquePlan, operationIdFor, selectPendingHostileArrivalActors } = require('../StartingTechniques.js');
const { initializeGeneratedNpcTechniques, isGeneratedNpcTechniqueError } = require('../GeneratedNpcTechniques.js');
const { isTinyBrainPromptEnabled } = require('../TinyBrainPromptFamilies.js');
const { createTempDefsDir, withStandardTestConfig } = require('./helpers/needBarFixtures.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
const Utils = require('../Utils.js');

const escapeXml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const actorNode = (actor, disciplines) => `<actor><actorId>${actor.id}</actorId><disciplines>${disciplines}</disciplines></actor>`;
const knownTechnique = id => `<discipline><disciplineId>${TechniqueService.getDefinition(id)?.disciplineId || 'discipline-integration'}</disciplineId><techniques><technique><techniqueId>${id}</techniqueId></technique></techniques></discipline>`;
const responseFor = (...actors) => `<startingTechniques>${actors.join('')}</startingTechniques>`;
const itemTag = { components: 'component', aliases: 'alias', revisions: 'revision', acquisitionRequirements: 'requirement', useRequirements: 'requirement', accessRequirements: 'requirement', costs: 'cost', effects: 'effect', attributes: 'attribute', skills: 'skill', needBars: 'needBar' };
function xmlObject(value) {
    return Object.entries(value).map(([key, child]) => {
        if (Array.isArray(child)) {
            assert.ok(itemTag[key], `unknown fixture collection ${key}`);
            return `<${key}>${child.map(entry => `<${itemTag[key]}>${typeof entry === 'object' ? xmlObject(entry) : escapeXml(entry)}</${itemTag[key]}>`).join('')}</${key}>`;
        }
        return `<${key}>${child && typeof child === 'object' ? xmlObject(child) : escapeXml(child)}</${key}>`;
    }).join('');
}

function newDiscipline(name, accessRequirements = []) {
    return { name, description: `${name} tradition.`, accessRequirements, publicAccess: false };
}

function candidate({ semanticKey, name = `Technique ${semanticKey}`, disciplineId, disciplineName = 'Arcane Practice', disciplineRequirements = [{ kind: 'class', name: 'Mage' }], acquisitionRequirements = [], costs = [], effects = [{ id: 'guard', kind: 'buff', stacking: 'refresh', refreshPolicy: 'stronger', status: { name: 'Guard', description: 'A practiced defensive stance.', duration: 3, attributes: [{ attribute: 'Strength', modifier: 1 }], skills: [], needBars: [] } }], recipe, check = { kind: 'automatic' } }) {
    const definition = {
        name,
        description: 'A fully specified initial technique.',
        semanticKey,
        aliases: [],
        revisions: [{
            revision: 1,
            acquisitionRequirements,
            target: { kind: 'self', allowDead: false },
            check,
            ...(recipe ? { recipe } : { costs, effects })
        }]
    };
    const parent = disciplineId ? `<disciplineId>${escapeXml(disciplineId)}</disciplineId>` : xmlObject(newDiscipline(disciplineName, disciplineRequirements));
    return `<discipline>${parent}<techniques><technique><candidate>${xmlObject(definition)}</candidate></technique></techniques></discipline>`;
}

const techniqueChild = group => group.match(/<technique>[\s\S]*<\/technique>/)?.[0];

function withWorld(run, { includeMana = false } = {}) {
    const old = {
        currentPlayer: Globals.currentPlayer,
        baseDir: Globals.baseDir,
        config: Globals.config,
        setting: Globals.setting
    };
    const tempBaseDir = createTempDefsDir({
        prefix: 'ai-rpg-initial-techniques-',
        ...(includeMana ? {
            attributes: [{ id: 'strength', label: 'Strength', default: 5 }, { id: 'intelligence', label: 'Intelligence', default: 10 }, { id: 'constitution', label: 'Constitution', default: 5 }, { id: 'dexterity', label: 'Dexterity', default: 5 }, { id: 'wisdom', label: 'Wisdom', default: 5 }],
            needBarsYaml: fs.readFileSync(path.join(__dirname, '../defs/need_bars.yaml'), 'utf8')
        } : {})
    });
    Player.clearRuntimeRegistries();
    Thing.clear();
    TechniqueService.reset();
    Globals.baseDir = tempBaseDir;
    Globals.config = withStandardTestConfig(old.config);
    Player.reloadDefinitionCaches({ refreshInstances: false });
    const cleanup = () => {
        TechniqueService.reset();
        Player.clearRuntimeRegistries();
        Thing.clear();
        Globals.currentPlayer = old.currentPlayer;
        Globals.baseDir = old.baseDir;
        Globals.config = old.config;
        Globals.setting = old.setting;
        Player.reloadDefinitionCaches({ refreshInstances: false });
        fs.rmSync(tempBaseDir, { recursive: true, force: true });
    };
    try { return Promise.resolve(run()).finally(cleanup); }
    catch (error) { cleanup(); throw error; }
}

function mockLlm(responses, captured = {}, { logPath = null } = {}) {
    const originalCompletion = LLMClient.chatCompletion;
    const originalLogPrompt = LLMClient.logPrompt;
    let index = 0;
    LLMClient.chatCompletion = async options => {
        (captured.calls ??= []).push(options);
        const response = responses[index++];
        if (response instanceof Error) throw response;
        return typeof response === 'function' ? response(options) : response;
    };
    LLMClient.logPrompt = options => {
        (captured.logs ??= []).push(options);
        return options.filePath || logPath;
    };
    return () => {
        LLMClient.chatCompletion = originalCompletion;
        LLMClient.logPrompt = originalLogPrompt;
    };
}

for (const tinybrain of [false, true]) test(`starting techniques follow the shared prepared base context with compact task facts, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const actor = new Player({ id: `focused-${tinybrain}`, name: 'Focused Mage', description: 'An established mage.', class: 'Mage', race: 'Elf' });
    actor.setSkillValue('Spellcasting', 3);
    TechniqueService.addDiscipline({ id: 'source-discipline', name: 'Source Discipline', description: 'Existing source.', publicAccess: true });
    TechniqueService.addDefinition({ id: 'source-technique', disciplineId: 'source-discipline', name: 'Source Ward',
        description: 'LONG_MECHANICS_DESCRIPTION_SENTINEL', shortDescription: 'A brief ward.', semanticKey: 'source-ward',
        aliases: [], provenance: { kind: 'generation', reason: 'Projection fixture.' },
        revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [],
            effects: [{ id: 'SOURCE_EFFECT_SENTINEL', kind: 'healing', amount: 1 }] }] }, { origin: 'editor' });
    TechniqueService.learn({ operationId: `source-learn-${tinybrain}`, actor, techniqueId: 'source-technique',
        establishDisciplineAccess: true, provenance: { kind: 'training', reason: 'Projection fixture.' } });
    const base = buildBaseRenderContext({ overrides: {
        gameHistory: 'SHARED_HISTORY_SENTINEL', recentGameHistory: 'SHARED_RECENT_SENTINEL',
        modSceneContext: ['MOD_WORLD_RULE_SENTINEL'],
        setting: { ...buildBaseRenderContext().setting, description: 'WORLD_RULE_SENTINEL' }
    } });
    const serverSource = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = serverSource.indexOf('Globals.renderBaseContextTaskPrompt = async');
    const end = serverSource.indexOf('\nfunction buildSceneSummaryIndex(', start);
    assert.ok(start >= 0 && end > start);
    const originalRenderer = Globals.renderBaseContextTaskPrompt;
    const env = createPromptEnv();
    let separateBuilds = 0;
    let sharedPreparations = 0;
    const sandbox = {
        Globals,
        buildBasePromptContext: () => { separateBuilds += 1; return base; },
        prepareBasePromptContext: async () => { sharedPreparations += 1; return base; },
        promptEnv: env,
        parseXMLTemplate: rendered => {
            const doc = Utils.parseXmlDocumentStrict(rendered);
            return { systemPrompt: doc.getElementsByTagName('systemPrompt')[0].textContent,
                generationPrompt: doc.getElementsByTagName('generationPrompt')[0].textContent };
        }
    };
    vm.runInNewContext(serverSource.slice(start, end), sandbox);
    const captured = {};
    const response = tinybrain ? startingTechniquePlan(rosterActor(actor, [], { includeId: false })) : responseFor(actorNode(actor, ''));
    const restore = mockLlm([response], captured, { logPath: path.resolve(__dirname, '../tmp/starting-focused-context.log') });
    try {
        await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } }, setting: base.setting });
    } finally { restore(); Globals.renderBaseContextTaskPrompt = originalRenderer; }
    // Strata holds one cache: a separately built context would move its pin and evict the main conversation.
    assert.equal(sharedPreparations, 1);
    assert.equal(separateBuilds, 0);
    assert.equal(captured.calls.length, 1);
    const prompt = captured.calls[0].messages.map(message => message.content).join('\n');
    for (const fact of ['WORLD_RULE_SENTINEL', 'MOD_WORLD_RULE_SENTINEL', 'Focused Mage', 'Spellcasting']) assert.ok(prompt.includes(fact), `missing ${fact}`);
    const endMarker = prompt.indexOf('[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]');
    for (const shared of ['SHARED_HISTORY_SENTINEL', 'SHARED_RECENT_SENTINEL']) {
        assert.ok(prompt.indexOf(shared) >= 0 && prompt.indexOf(shared) < endMarker, `${shared} belongs to the shared prefix`);
    }
    assert.ok(prompt.indexOf('<startingTechniqueContext>') > endMarker, 'task facts follow the shared prefix');
    assert.match(prompt, /<startingTechniqueContext>[\s\S]*<actors>[\s\S]*<name>Focused Mage<\/name>/);
    const task = prompt.slice(prompt.indexOf('<startingTechniqueContext>'));
    const taskXml = Utils.parseXmlDocumentStrict(task.slice(0, task.indexOf('</startingTechniqueContext>') + '</startingTechniqueContext>'.length));
    const sourceList = taskXml.getElementsByTagName('techniqueContext')[0].getElementsByTagName('techniques')[0];
    assert.equal(sourceList.getElementsByTagName('technique').length, 0, 'source list is Markdown rather than full source XML');
    assert.match(sourceList.textContent, /Source Ward.*source-technique/);
    assert.match(sourceList.textContent, /A brief ward/);
    assert.match(sourceList.textContent, /Learned/);
    assert.doesNotMatch(sourceList.textContent, /SOURCE_EFFECT_SENTINEL|LONG_MECHANICS_DESCRIPTION_SENTINEL/);

    assert.match(prompt, /<formulaVariableSchema>/);
    assert.match(prompt, /<balancePolicies>/);
    assert.match(prompt, /<resourceProfiles>/);
    assert.doesNotMatch(prompt, /<startingTechniqueContext>\s*\{/);
}));

function rosterTechnique(discipline, name, description = `${name} is a compact approved technique.`) {
    return { discipline, name, description };
}

function rosterActor(actor, techniques, { includeId = true } = {}) {
    const grouped = new Map();
    for (const entry of techniques) {
        if (!grouped.has(entry.discipline)) grouped.set(entry.discipline, []);
        grouped.get(entry.discipline).push(entry);
    }
    const disciplines = [...grouped].map(([name, entries]) => `<discipline><name>${escapeXml(name)}</name><description>${escapeXml(`${name} is an established tradition.`)}</description><accessRequirements/><publicAccess>false</publicAccess><techniques>${entries.map(entry => `<technique><name>${escapeXml(entry.name)}</name><description>${escapeXml(entry.description)}</description></technique>`).join('')}</techniques></discipline>`).join('');
    return `<actor>${includeId ? `<actorId>${escapeXml(actor.id)}</actorId>` : ''}<disciplines>${disciplines}</disciplines></actor>`;
}

function startingTechniquePlan(...actors) {
    return `<startingTechniquePlan>${actors.join('')}</startingTechniquePlan>`;
}

test('starting-technique roster parser strictly validates actors, required fields, and duplicate entries', () => {
    const one = { id: 'roster-one', name: 'One' };
    const two = { id: 'roster-two', name: 'Two' };
    const parsedSingle = parseStartingTechniquePlan(startingTechniquePlan(
        rosterActor(one, [rosterTechnique('Arcane Practice', 'Ward')], { includeId: false })
    ), { actors: [one] });
    assert.deepEqual(parsedSingle, [{
        actorId: one.id,
        actorName: one.name,
        techniques: [{ discipline: 'Arcane Practice', disciplineId: 'discipline_arcane_practice', candidateDiscipline: { id: 'discipline_arcane_practice', name: 'Arcane Practice', description: 'Arcane Practice is an established tradition.', accessRequirements: [], publicAccess: false }, name: 'Ward', description: 'Ward is a compact approved technique.' }]
    }]);

    const parsedBatch = parseStartingTechniquePlan(startingTechniquePlan(
        rosterActor(one, []),
        rosterActor(two, [rosterTechnique('Medicine', 'Mend')])
    ), { actors: [one, two] });
    assert.deepEqual(parsedBatch.map(entry => entry.techniques.length), [0, 1], 'empty repertoires are explicit and valid');

    const duplicateTechnique = [rosterTechnique('Arcane Practice', 'Ward'), rosterTechnique('Arcane Practice', 'ward')];
    const invalidResponses = [
        '<wrongRoot/>',
        '<startingTechniquePlan/>',
        startingTechniquePlan(rosterActor(one, []), rosterActor(one, [])),
        startingTechniquePlan(rosterActor({ id: 'unknown-roster-actor' }, [])),
        startingTechniquePlan(`<actor><actorId>${one.id}</actorId><disciplines><discipline><name>Arcane Practice</name><description>A tradition.</description><techniques><technique><name>Ward</name></technique></techniques></discipline></disciplines></actor>`),
        startingTechniquePlan(`<actor><actorId>${one.id}</actorId><disciplines><discipline><name>Arcane Practice</name><description>A tradition.</description><techniques><technique><description>A ward.</description></technique></techniques></discipline></disciplines></actor>`),
        startingTechniquePlan(`<actor><actorId>${one.id}</actorId><disciplines><discipline><name>Arcane Practice</name><description>A tradition.</description><techniques><technique><name>Ward</name><description> </description></technique></techniques></discipline></disciplines></actor>`),
        startingTechniquePlan(`<actor><actorId>${one.id}</actorId><disciplines><discipline><name>Arcane Practice</name><description>A tradition.</description><techniques><technique><name>Ward</name><name>Ward 2</name><description>A ward.</description></technique></techniques></discipline></disciplines></actor>`),
        startingTechniquePlan(rosterActor(one, duplicateTechnique)),
        startingTechniquePlan(`<actor><actorId>${one.id}</actorId><disciplines><discipline extra="x"><name>Arcane Practice</name><description>A tradition.</description><techniques><technique><name>Ward</name><description>A ward.</description></technique></techniques></discipline></disciplines></actor>`)
    ];
    for (const [index, response] of invalidResponses.entries()) {
        assert.throws(() => parseStartingTechniquePlan(response, { actors: [one] }), undefined, `invalid fixture ${index}`);
    }
    assert.throws(() => parseStartingTechniquePlan(startingTechniquePlan(
        rosterActor(one, [rosterTechnique('Arcane Practice', 'Ward')]),
        rosterActor(two, [], { includeId: false })
    ), { actors: [one, two] }), /actorId/);
});

for (const invalidKind of ['placeholder', 'missing-technique', 'missing-discipline']) {
    test(`TinyBrain corrects ${invalidKind} in the roster before generating a technique`, async () => withWorld(async () => {
        const actor = new Player({ id: `correct-${invalidKind}`, name: 'Mara', description: 'A newly arrived mage.', class: 'Mage', race: 'Elf' });
        const good = startingTechniquePlan(rosterActor(actor, [rosterTechnique('Wilderness Medicine', 'Field Ward')], { includeId: false }));
        const bad = invalidKind === 'placeholder'
            ? good.replace('<name>Field Ward</name>', '<name>TECHNIQUE_NAME</name>')
            : good.replace('<accessRequirements/>', `<accessRequirements><requirement><kind>${invalidKind === 'missing-technique' ? 'technique' : 'discipline'}</kind><id>missing_reference</id></requirement></accessRequirements>`);
        const child = techniqueChild(candidate({ semanticKey: `field-ward-${invalidKind}`, name: 'Field Ward', disciplineName: 'Wilderness Medicine' }));
        const captured = {}, beforeWorld = TechniqueService.toJSON(), beforeActor = actor.techniques.slice();
        const restore = mockLlm([bad, good, () => {
            assert.deepEqual(actor.techniques, beforeActor, 'roster correction has not committed actor mechanics');
            assert.deepEqual(TechniqueService.toJSON(), beforeWorld, 'roster correction has not committed catalogue changes');
            return child;
        }], captured, { logPath: path.resolve(__dirname, '../tmp/starting-roster-correction.log') });
        try {
            await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain: true, retryAttempts: 1 } } });
        } finally { restore(); }
        assert.deepEqual(captured.calls.map(call => call.xmlSchema), [
            'starting-technique-plan.schema.xml', 'starting-technique-plan.schema.xml', 'starting-technique.schema.xml'
        ]);
        const feedback = captured.calls[1].messages.at(-1).content;
        assert.match(feedback, invalidKind === 'placeholder' ? /TECHNIQUE_NAME|placeholder/i : /missing_reference/);
        assert.equal(beforeActor.length, 0);
        assert.equal(actor.techniques.length, 1, 'one corrected roster commits one technique');
        assert.notDeepEqual(TechniqueService.toJSON(), beforeWorld);
    }));
}

test('TinyBrain corrects an excluded profile discipline before expanding a Miscellaneous technique', async () => withWorld(async () => {
    const actor = new Player({ id: 'profile-roster-actor', name: 'Mara', description: 'A practiced mage.', class: 'Mage', race: 'Elf' });
    TechniqueService.addDiscipline({ id: 'old-discipline', name: 'Old Practice', description: 'A former practice.', publicAccess: false });
    TechniqueService.configureProfileDisciplines([]);
    const miscId = TechniqueService.getAutomaticTechniqueDisciplines().miscellaneousId;
    const plan = id => startingTechniquePlan(`<actor><disciplines><discipline><disciplineId>${id}</disciplineId><techniques><technique><name>Field Ward</name><description>A practiced ward.</description></technique></techniques></discipline></disciplines></actor>`);
    const beforeWorld = TechniqueService.toJSON();
    const child = techniqueChild(candidate({ semanticKey: 'profile-field-ward', name: 'Field Ward', disciplineId: miscId }));
    const captured = {};
    const restore = mockLlm([plan('old-discipline'), plan(miscId), () => {
        assert.deepEqual(TechniqueService.toJSON(), beforeWorld);
        assert.deepEqual(actor.techniques, []);
        return child;
    }], captured, { logPath: path.resolve(__dirname, '../tmp/starting-profile-correction.log') });
    try {
        await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain: true, retryAttempts: 1 } } });
    } finally { restore(); }
    assert.deepEqual(captured.calls.map(call => call.xmlSchema), ['starting-technique-plan.schema.xml', 'starting-technique-plan.schema.xml', 'starting-technique.schema.xml']);
    assert.match(captured.calls[1].messages.at(-1).content, /old-discipline.*world-profile placement choice/s);
    assert.equal(actor.techniques.length, 1);
    assert.equal(TechniqueService.getDefinition(actor.techniques[0].techniqueId).disciplineId, miscId);
}));

test('starting-technique TinyBrain routing inherits the master setting and follows the effective per-prompt override', () => {
    assert.equal(isTinyBrainPromptEnabled({ ai: { tinybrain: true } }, 'starting_techniques'), true);
    assert.equal(isTinyBrainPromptEnabled({
        ai: { tinybrain: true, tinybrain_prompts: { starting_techniques: false } }
    }, 'starting_techniques'), false);
    assert.equal(isTinyBrainPromptEnabled({
        ai: { tinybrain: true },
        ai_model_overrides: {
            local_generation: { prompts: ['starting_techniques'], tinybrain: false, backend: 'openai_compatible' }
        }
    }, 'starting_techniques'), false);
});

for (const tinybrain of [false, true]) test(`gameplay continues after a reported starting prompt failure, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const { initializeGeneratedNpcTechniquesForGameplay } = require('../GeneratedNpcTechniques.js');
    const npc = new Player({ id: `failed-start-${tinybrain}`, name: 'Generated NPC', description: 'A generated character.', isNPC: true });
    const events = [];
    const oldHub = Globals.realtimeHub;
    Globals.realtimeHub = { emit: (audience, type, payload) => { if (type === 'prompt_failed') events.push(payload); } };
    const restore = mockLlm(['<invalid/>'], {}, { logPath: path.resolve(__dirname, '../tmp/starting-failure-test.log') });
    let result;
    try { result = await initializeGeneratedNpcTechniquesForGameplay([npc], { config: { ai: { tinybrain, retryAttempts: 0 } } }); }
    finally { restore(); Globals.realtimeHub = oldHub; }
    assert.equal(result.initialized, false);
    assert.equal(result.promptFailure.metadataLabel, 'starting_techniques');
    assert.equal(events.length, 1);
    assert.equal(events[0].id, result.promptFailure.id);
    assert.ok(events[0].message);
    assert.ok(events[0].stack);
    assert.deepEqual(npc.techniques, []);
    assert.deepEqual(npc.disciplineAccess, []);
    assert.equal(TechniqueService.getReceipt(operationIdFor(npc)), null);
}));

test('gameplay initialization still propagates cancellation and invalid fixed input', async () => withWorld(async () => {
    const { initializeGeneratedNpcTechniquesForGameplay } = require('../GeneratedNpcTechniques.js');
    const npc = new Player({ id: 'cancel-start-npc', name: 'Generated NPC', description: 'A generated character.', isNPC: true });
    const cancelled = new Error('Cancelled by user');
    cancelled.code = 'PROMPT_CANCELLED';
    const restore = mockLlm([cancelled]);
    try {
        await assert.rejects(initializeGeneratedNpcTechniquesForGameplay([npc], { config: { ai: { retryAttempts: 0 } } }), error => error === cancelled || error.cause === cancelled);
        await assert.rejects(initializeGeneratedNpcTechniquesForGameplay([npc], { config: { ai: { retryAttempts: 0 } }, explicitTechniques: new Map([[npc.id, ['missing-fixed-technique']]]) }), /missing-fixed-technique|unknown|not found/i);
    } finally { restore(); }
    assert.deepEqual(npc.techniques, []);
    assert.equal(TechniqueService.getReceipt(operationIdFor(npc)), null);
}));

for (const tinybrain of [false, true]) test(`starting technique can reference Holo-Sorcery from Heavy Hauler, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const actor = new Player({ id: `hauler-${tinybrain}`, name: 'Heavy Hauler', description: 'A practiced hauler.' });
    TechniqueService.addDiscipline({ id: 'holo-sorcery', name: 'Holo-Sorcery', description: 'Holographic magic.', publicAccess: false });
    TechniqueService.addDiscipline({ id: 'heavy-hauler', name: 'Heavy Hauler', description: 'Heavy hauling techniques.', publicAccess: false });
    TechniqueService.addDefinition({ id: 'holo-lift', disciplineId: 'holo-sorcery', name: 'Holographic Lift', description: 'Lift a heavy object.', semanticKey: 'holo-lift', aliases: [], provenance: { kind: 'generation', reason: 'Cross-discipline reference fixture.' }, revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }] }, { origin: 'editor' });
    const parent = '<discipline><disciplineId>heavy-hauler</disciplineId><techniques><technique><techniqueId>holo-lift</techniqueId></technique></techniques></discipline>';
    const plan = '<startingTechniquePlan><actor><disciplines><discipline><disciplineId>heavy-hauler</disciplineId><techniques><technique><name>Holographic Lift</name><description>Lift a heavy object.</description></technique></techniques></discipline></disciplines></actor></startingTechniquePlan>';
    const replies = tinybrain ? [plan, '<technique><techniqueId>holo-lift</techniqueId></technique>'] : [responseFor(actorNode(actor, parent))];
    const restore = mockLlm(replies, {}, { logPath: path.resolve(__dirname, '../tmp/starting-cross-discipline.log') });
    try { await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } } }); }
    finally { restore(); }
    assert.deepEqual(TechniqueService.getDefinition('holo-lift').disciplineIds, ['holo-sorcery', 'heavy-hauler']);
    assert.deepEqual(actor.techniques.map(entry => entry.techniqueId), ['holo-lift']);
    assert.deepEqual(actor.disciplineAccess.map(entry => entry.disciplineId), ['heavy-hauler']);
}));

for (const tinybrain of [false, true]) test(`starting technique catalogue uses the shared short outline, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const actor = new Player({ id: `outline-${tinybrain}`, name: 'Outline Mage', description: 'A practiced mage.', class: 'Mage', race: 'Elf' });
    TechniqueService.addDiscipline({ id: 'outline-discipline', name: 'Outline Discipline', description: 'A valid discipline.', publicAccess: true });
    for (let index = 0; index < 138; index++) {
        TechniqueService.addDefinition({
            id: `outline-technique-${index}`, disciplineId: 'outline-discipline', name: `Outline Technique ${index}`,
            description: `OUTLINE_DESCRIPTION_${index}`, semanticKey: `outline-semantic-${index}`, aliases: [`Outline Alias ${index}`],
            ...(index ? { shortDescription: `Short description ${index}` } : {}),
            provenance: { kind: 'generation', reason: 'Catalogue projection test.' },
            revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [],
                effects: [{ id: `OUTLINE_EFFECT_${index}`, kind: 'healing', amount: index + 1 }] }]
        }, { origin: 'editor' });
    }
    const reference = knownTechnique('outline-technique-57');
    const replies = tinybrain
        ? [startingTechniquePlan(rosterActor(actor, [rosterTechnique('Outline Discipline', 'Outline Technique 57')], { includeId: false })), '<technique><techniqueId>outline-technique-57</techniqueId></technique>']
        : [responseFor(actorNode(actor, reference))];
    const captured = {}, restore = mockLlm(replies, captured, { logPath: path.resolve(__dirname, '../tmp/starting-outline-test.log') });
    try { await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } } }); }
    finally { restore(); }
    const prompt = captured.calls[0].messages.map(message => message.content).join('\n');
    const contextXml = prompt.match(/<startingTechniqueContext>[\s\S]*?<\/startingTechniqueContext>/)?.[0];
    assert.ok(contextXml);
    const catalogue = Utils.parseXmlDocumentStrict(contextXml).getElementsByTagName('catalog')[0];
    const selectionContext = require('../TechniqueSelectionContext.js');
    const groups = selectionContext.buildTechniqueCatalogueOutlineGroups();
    const expectedCatalog = Utils.parseXmlDocumentStrict(selectionContext.xmlValue('catalog', { disciplines: groups })).documentElement;
    assert.equal(catalogue.toString(), expectedCatalog.toString());
    const entries = Array.from(catalogue.getElementsByTagName('technique'));
    assert.equal(entries.length, 138);
    const outline = selectionContext.renderTechniqueCatalogueOutline();
    for (let index = 0; index < 138; index++) {
        const entry = entries[index];
        assert.deepEqual(Array.from(entry.childNodes).filter(node => node.nodeType === 1).map(node => node.tagName), index ? ['id', 'name', 'shortDescription'] : ['id', 'name']);
        assert.equal(entry.getElementsByTagName('id')[0].textContent, `outline-technique-${index}`);
        assert.equal(entry.getElementsByTagName('name')[0].textContent, `Outline Technique ${index}`);
        assert.match(outline, new RegExp(`outline-technique-${index} \\(\"Outline Technique ${index}\"\\)`));
        if (index) {
            assert.equal(entry.getElementsByTagName('shortDescription')[0].textContent, `Short description ${index}`);
            assert.ok(outline.includes(`Short description ${index}`));
        }
        for (const omitted of [`OUTLINE_DESCRIPTION_${index}`, `outline-semantic-${index}`, `Outline Alias ${index}`, `OUTLINE_EFFECT_${index}`]) assert.ok(!catalogue.textContent.includes(omitted), `unexpected ${omitted}`);
    }
    assert.match(outline, /outline-technique-0 \("Outline Technique 0"\)\n/);
    assert.equal(actor.techniques[0].techniqueId, 'outline-technique-57');
    assert.equal(TechniqueService.getDefinition('outline-technique-57').revisions[0].effects[0].id, 'OUTLINE_EFFECT_57');
}));

test('TinyBrain authors a roster then one technique at a time, retries only the bad entry, and commits shared recipes atomically', async () => withWorld(async () => {
    const first = new Player({ id: 'staged-technique-first', name: 'Mara', description: 'A newly arrived mage.', class: 'Mage', race: 'Elf' });
    const second = new Player({ id: 'staged-technique-second', name: 'Tomas', description: 'A trained mage.', class: 'Mage', race: 'Human' });
    for (const actor of [first, second]) {
        actor.setSkillValue('Spellcasting', 3);
        actor.setAttribute('intelligence', 18);
    }
    TechniqueService.addDiscipline({ id: 'staged-arcane-practice', name: 'Arcane Practice', description: 'A public magical tradition.', publicAccess: true });
    TechniqueService.addDefinition({
        id: 'staged-known-ward', disciplineId: 'staged-arcane-practice', name: 'Known Ward', description: 'An existing defensive technique.',
        semanticKey: 'known-ward', aliases: [], provenance: { kind: 'generation', reason: 'Staged catalogue reuse fixture.' },
        revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'guard', kind: 'buff', stacking: 'refresh', refreshPolicy: 'stronger', status: { name: 'Guard', description: 'A practiced defensive stance.', duration: 3, attributes: [{ attribute: 'Strength', modifier: 1 }], skills: [], needBars: [] } }] }]
    }, { origin: 'editor' });

    const plan = startingTechniquePlan(
        rosterActor(first, [
            rosterTechnique('Wilderness Medicine', 'Technique shared', 'A common healing technique.'),
            rosterTechnique('Wilderness--Medicine', 'Technique second'),
            rosterTechnique('Arcane Practice', 'Known Ward')
        ])
    );
    const secondPlan = startingTechniquePlan(rosterActor(second, [rosterTechnique('Wilderness Medicine', 'Technique shared', 'A common healing technique.')], { includeId: false }));
    const sharedHealing = candidate({
        semanticKey: 'shared-mend',
        name: 'Technique shared',
        disciplineName: 'Wilderness Medicine',
        recipe: { recipeId: 'standard-healing', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', effectId: 'mend' }
    });
    const wrongSecond = candidate({ semanticKey: 'wrong-second', name: 'Not the approved second', disciplineName: 'Wilderness Medicine' });
    const correctSecond = candidate({ semanticKey: 'second', name: 'Technique second', disciplineName: 'Wilderness Medicine' });
    const knownWard = '<technique><techniqueId>staged-known-ward</techniqueId></technique>';
    const responses = [plan, techniqueChild(sharedHealing), techniqueChild(wrongSecond), techniqueChild(correctSecond), knownWard, secondPlan, techniqueChild(sharedHealing)];
    const captured = {};
    const restore = mockLlm(responses, captured, { logPath: path.resolve(__dirname, '../tmp/starting-techniques-tinybrain-mock.log') });
    const firstHealth = first.health;
    try {
        await generateStartingTechniques({
            actors: [first, second],
            config: { ai: { tinybrain: true, retryAttempts: 1, max_concurrent_requests: 1 } },
            setting: { name: 'Test World' }
        });
    } finally { restore(); }

    assert.equal(captured.calls.length, 7, 'each actor has a roster and the local result builder needs no final response');
    assert.deepEqual(captured.calls.map(call => call.xmlSchema), ['starting-technique-plan.schema.xml', ...Array(4).fill('starting-technique.schema.xml'), 'starting-technique-plan.schema.xml', 'starting-technique.schema.xml']);
    assert.equal(captured.calls.every(call => call.metadataLabel === 'starting_techniques'), true);
    assert.equal(captured.calls.every(call => call.allowToolCalls === false && call.additionalPayload.tool_choice === 'none' && call.additionalPayload.tools.length === 0), true);
    const promptText = call => call.messages.map(message => `${message.role}:${message.content || ''}`).join('\n');
    assert.match(promptText(captured.calls[0]), /startingTechniquePlan/);
    for (const call of captured.calls) {
        const prompt = promptText(call);
        assert.equal((prompt.match(/<startingTechniqueContext>/g) || []).length, 1, 'the fixed facts appear once per checkpoint');
        assert.equal((prompt.match(/<formulaVariableSchema>/g) || []).length, 1, 'formula definitions are shared across actors');
        assert.equal((prompt.match(/<balancePolicies>/g) || []).length, 1, 'recipe policy definitions are shared across actors');
    }
    assert.match(promptText(captured.calls[1]), /Expand ONLY technique 1 for Mara/);
    assert.match(promptText(captured.calls[2]), /Expand ONLY technique 2 for Mara/);
    assert.match(promptText(captured.calls[3]), /Expand ONLY technique 2 for Mara/);
    assert.match(promptText(captured.calls[3]), /Validation feedback:[\s\S]*Use the approved name Technique second/);
    assert.match(promptText(captured.calls[4]), /Expand ONLY technique 3 for Mara/);
    assert.match(promptText(captured.calls[6]), /Expand ONLY technique 1 for Tomas/);
    assert.doesNotMatch(promptText(captured.calls[4]), /Not the approved second|Use the approved name Technique second/,
        'after the corrected section is accepted, later context drops the rejected response and correction');
    for (const call of captured.calls.slice(5)) {
        assert.doesNotMatch(promptText(call), /Mara|staged-technique-first|Not the approved second|Use the approved name Technique second|shared-mend/, 'the next actor starts with an isolated transcript');
    }

    assert.equal(first.techniques.length, 3);
    assert.equal(second.techniques.length, 1);
    assert.equal(first.techniques[0].techniqueId, second.techniques[0].techniqueId,
        'the same common semantic key shares one canonical definition across actors');
    const stagedDiscipline = TechniqueService.getDisciplines().filter(entry => entry.name === 'Wilderness Medicine');
    assert.equal(stagedDiscipline.length, 1, 'a new discipline introduced on the first entry is reused by later entries and actors');
    assert.equal(stagedDiscipline[0].id, 'discipline_wilderness_medicine');
    assert.equal(TechniqueService.getDefinition(first.techniques[0].techniqueId).disciplineId, stagedDiscipline[0].id);
    assert.equal(TechniqueService.getDefinition(first.techniques[1].techniqueId).disciplineId, stagedDiscipline[0].id);
    assert.equal(first.techniques[2].techniqueId, 'staged-known-ward', 'existing catalogue entries are reused by ID');
    const healing = TechniqueService.getDefinition(first.techniques[0].techniqueId);
    assert.equal(healing.revisions[0].balance.recipeId, 'standard-healing');
    assert.equal(first.health, firstHealth, 'authoring a healing recipe learns it without applying its effect');
    assert.ok(TechniqueService.getReceipt(operationIdFor(first)));
    assert.ok(TechniqueService.getReceipt(operationIdFor(second)));
}, { includeMana: true }));

test('TinyBrain empty rosters commit an explicit empty initialization receipt without extra calls', async () => withWorld(async () => {
    const citizen = new Player({ id: 'staged-empty-citizen', name: 'Tomas', description: 'A porter.', class: 'Commoner' });
    const captured = {};
    const restore = mockLlm([startingTechniquePlan(rosterActor(citizen, [], { includeId: false }))], captured, {
        logPath: path.resolve(__dirname, '../tmp/starting-techniques-empty-mock.log')
    });
    try {
        await generateStartingTechniques({ actors: [citizen], config: { ai: { tinybrain: true, retryAttempts: 1 } } });
    } finally { restore(); }
    assert.equal(captured.calls.length, 1, 'empty roster needs no per-technique stage or terminal completion');
    assert.equal(citizen.techniques.length, 0);
    assert.deepEqual(TechniqueService.getReceipt(operationIdFor(citizen)).request.techniqueIds, []);
}, { includeMana: true }));

test('TinyBrain failure in a later technique leaves the entire catalogue and learned state uncommitted', async () => withWorld(async () => {
    const mage = new Player({ id: 'staged-atomic-mage', name: 'Atomic Mage', description: 'A mage.', class: 'Mage' });
    TechniqueService.addDiscipline({ id: 'staged-atomic-discipline', name: 'Arcane Practice', description: 'A public tradition.', publicAccess: true });
    const plan = startingTechniquePlan(rosterActor(mage, [
        rosterTechnique('Arcane Practice', 'Technique first'),
        rosterTechnique('Arcane Practice', 'Technique second')
    ]));
    const acceptedFirst = candidate({ semanticKey: 'atomic-first', name: 'Technique first', disciplineId: 'staged-atomic-discipline' });
    const wrongSecond = candidate({ semanticKey: 'atomic-wrong', name: 'Wrong name', disciplineId: 'staged-atomic-discipline' });
    const captured = {};
    const restore = mockLlm([plan, acceptedFirst, wrongSecond], captured, {
        logPath: path.resolve(__dirname, '../tmp/starting-techniques-atomic-mock.log')
    });
    try {
        await assert.rejects(generateStartingTechniques({
            actors: [mage], config: { ai: { tinybrain: true, retryAttempts: 0 } }
        }), /approved name Technique second/);
    } finally { restore(); }
    assert.equal(captured.calls.length, 3);
    assert.equal(TechniqueService.getDefinitions().length, 0);
    assert.equal(mage.techniques.length, 0);
    assert.equal(TechniqueService.getReceipt(operationIdFor(mage)), null);
}, { includeMana: true }));

test('new caster gets managed healing while an ordinary citizen may remain untrained', async () => withWorld(async () => {
    const caster = new Player({ id: 'initial-caster', name: 'Mara', description: 'A newly arrived mage.', class: 'Mage', race: 'Elf' });
    const citizen = new Player({ id: 'initial-citizen', name: 'Tomas', description: 'A market porter.', class: 'Commoner', race: 'Human' });
    caster.setLevel(3);
    caster.setSkillValue('Spellcasting', 3);
    caster.setAttribute('intelligence', 18);
    const initialHealth = caster.health;
    TechniqueService.addDiscipline({ id: 'private-grant-discipline', name: 'Item Forms', description: 'A grant fixture.', publicAccess: true });
    TechniqueService.addDefinition({
        id: 'private-grant-technique', disciplineId: 'private-grant-discipline', name: 'Hidden Grant', description: 'A grant fixture.',
        semanticKey: 'hidden-grant', aliases: [], provenance: { kind: 'generation', reason: 'Prompt projection fixture.' },
        revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'mend', kind: 'healing', amount: 1 }] }]
    }, { origin: 'editor' });
    const privateItem = new Thing({
        id: 'private-grant-item', name: 'Private Focus', description: 'An equipped prompt fixture.', thingType: 'item',
        techniqueGrants: [{ id: 'private-grant-id', sourceItemId: 'private-grant-item', techniqueId: 'private-grant-technique', definitionRevision: 1, teaches: false, provenance: { kind: 'item', reason: 'PRIVATE_GRANT_SENTINEL', private: true } }]
    });
    caster.addInventoryItem(privateItem);
    const proposal = candidate({
        semanticKey: 'arcane-mend',
        acquisitionRequirements: [{ kind: 'class', name: 'Mage' }],
        recipe: { recipeId: 'standard-healing', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', effectId: 'mend' }
    });
    const captured = {};
    const restore = mockLlm([responseFor(actorNode(caster, proposal)), responseFor(actorNode(citizen, ''))], captured);
    try {
        await generateStartingTechniques({ actors: [caster, citizen], config: { ai: { retryAttempts: 0 }, privateApiKey: 'DO_NOT_PROMPT' }, setting: { name: 'Test World' } });
    } finally { restore(); }

    assert.equal(caster.techniques.length, 1);
    assert.equal(citizen.techniques.length, 0);
    const known = TechniqueService.getDefinition(caster.techniques[0].techniqueId);
    assert.equal(known.name, 'Technique arcane-mend');
    assert.equal(known.revisions[0].balance.recipeId, 'standard-healing');
    assert.equal(known.revisions[0].effects[0].amount.formula, 'round(10 + 3 * level + 1 * skill_spellcasting + 0.5 * attribute_intelligence_modifier)');
    assert.deepEqual(known.revisions[0].acquisitionRequirements, [{ kind: 'class', name: 'Mage' }]);
    assert.equal(caster.health, initialHealth, 'learning does not pay the recipe cost or apply its healing effect');
    assert.equal(TechniqueService.getReceipt(operationIdFor(caster)).kind, 'initialization');
    assert.deepEqual(TechniqueService.getReceipt(operationIdFor(citizen)).request.techniqueIds, []);
    assert.equal(TechniqueService.getReceiptsForTurn('unused-turn').length, 0);
    assert.equal(captured.calls.length, 2);
    assert.equal(captured.calls[0].allowToolCalls, false);
    assert.deepEqual(captured.calls[0].additionalPayload.tools, []);
    const sent = JSON.stringify(captured.calls[0].messages);
    const projected = Utils.parseXmlDocumentStrict(captured.calls[0].messages[1].content);
    const contextRoot = projected.getElementsByTagName('startingTechniqueContext')[0];
    assert.ok(contextRoot);
    assert.deepEqual(Array.from(contextRoot.childNodes).filter(node => node.nodeType === 1).map(node => node.tagName).sort(), ['actors', 'catalog', 'disciplines', 'explicitTechniques', 'location', 'setting', 'techniqueContext'].sort());
    assert.match(sent, /formulaVariables/);
    assert.match(sent, /level/);
    assert.match(sent, /<techniqueId>private-grant-technique<\/techniqueId>/);
    assert.match(sent, /<teaches>false<\/teaches>/);
    assert.match(sent, /<balancePolicies>/);
    assert.match(sent, /<resourceProfiles>/);
    assert.doesNotMatch(sent, /DO_NOT_PROMPT/);
    assert.doesNotMatch(sent, /PRIVATE_GRANT_SENTINEL/);
    assert.equal(captured.logs.length, 2);
    assert.doesNotMatch(JSON.stringify(captured.logs), /DO_NOT_PROMPT/);
    const retryCapture = {};
    const retryRestore = mockLlm([new Error('Completed initialization must not call the model.')], retryCapture);
    try {
        const replay = await generateStartingTechniques({ actors: [caster, citizen], config: { ai: { retryAttempts: 0 } } });
        assert.equal(replay.length, 2);
    } finally { retryRestore(); }
    assert.equal(retryCapture.calls?.length ?? 0, 0, 'both learned and empty repertoires have durable completion receipts');
}, { includeMana: true }));

test('one common catalogue definition can be reused by two actors without sharing personal revisions', async () => withWorld(async () => {
    const first = new Player({ id: 'initial-reuse-one', name: 'One', description: 'A trained mage.', class: 'Mage', race: 'Human' });
    const second = new Player({ id: 'initial-reuse-two', name: 'Two', description: 'A trained mage.', class: 'Mage', race: 'Elf' });
    TechniqueService.addDiscipline({ id: 'existing-arcane-discipline', name: 'Arcane Practice', description: 'An established tradition.', publicAccess: true });
    TechniqueService.addDefinition({
        id: 'existing-arcane-mend', disciplineId: 'existing-arcane-discipline', name: 'Mend', description: 'A common healing art.',
        semanticKey: 'arcane-mend', aliases: [], provenance: { kind: 'generation', reason: 'Existing common technique fixture.' },
        revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'mend', kind: 'healing', amount: 1 }] }]
    }, { origin: 'editor' });
    const captured = {};
    const restore = mockLlm([responseFor(actorNode(first, knownTechnique('existing-arcane-mend'))), responseFor(actorNode(second, knownTechnique('existing-arcane-mend')))], captured);
    try { await generateStartingTechniques({ actors: [first, second], config: { ai: { retryAttempts: 0 } } }); }
    finally { restore(); }

    assert.equal(first.techniques.length, 1);
    assert.equal(second.techniques.length, 1);
    assert.equal(first.techniques[0].techniqueId, second.techniques[0].techniqueId);
    assert.equal(TechniqueService.getDefinitions().length, 1);
    const definitionId = first.techniques[0].techniqueId;
    const actorOneOriginal = JSON.stringify(first.techniques[0]);
    const actorTwoOriginal = JSON.stringify(second.techniques[0]);
    TechniqueService.improve({ operationId: 'starting-reuse-improve-one', actor: first, techniqueId: definitionId, mechanics: { ...TechniqueService.getDefinition(definitionId).revisions[0], revision: 2, effects: [{ id: 'guard', kind: 'buff', stacking: 'refresh', refreshPolicy: 'stronger', status: { name: 'Guard', description: 'Improved guard.', duration: 3, attributes: [{ attribute: 'Strength', modifier: 2 }], skills: [], needBars: [] } }] }, evidenceIds: [], provenance: { kind: 'editor', reason: 'Ownership isolation fixture.' }, origin: 'editor' });
    assert.notEqual(JSON.stringify(first.techniques[0]), actorOneOriginal);
    assert.equal(JSON.stringify(second.techniques[0]), actorTwoOriginal);
    assert.equal(TechniqueService.getDefinition(definitionId).revisions[0].effects[0].amount, 1);
}));

test('semantic reuse reports the invalid saved revision and leaves the catalogue untouched', async () => withWorld(async () => {
    const actor = new Player({ id: 'saved-check-actor', name: 'Saved Check Actor', description: 'A trained mage.', class: 'Mage', race: 'Human' });
    actor.setSkillValue('Spellcasting', 3);
    TechniqueService.addDiscipline({ id: 'saved-check-discipline', name: 'Arcane Practice', description: 'An established practice.', publicAccess: true });
    TechniqueService.addDefinition({ id: 'saved-check-technique', disciplineId: 'saved-check-discipline', name: 'Saved Shock', description: 'A saved action.', semanticKey: 'saved-shock', aliases: [], provenance: { kind: 'generation', reason: 'Saved invalid check fixture.' }, revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'heal', kind: 'healing', amount: 1, check: { kind: 'skill', skill: 'Constitution', difficulty: 'Easy' } }] }] }, { origin: 'editor' });
    const before = TechniqueService.toJSON();
    const proposal = candidate({ semanticKey: 'saved-shock', name: 'Saved Shock', disciplineId: 'saved-check-discipline' });
    const restore = mockLlm([responseFor(actorNode(actor, proposal))], {}, { logPath: path.resolve(__dirname, '../tmp/starting-saved-check.log') });
    try {
        await assert.rejects(generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain: false, retryAttempts: 0 } }, setting: {} }), error => {
            assert.match(error.message, /candidate\.semanticKey/);
            assert.match(error.message, /saved-check-technique/);
            assert.match(error.message, /revision 1/);
            assert.match(error.message, /effects\[0\]\.check\.skill/);
            assert.match(error.message, /Constitution/);
            assert.match(error.message, /saved mechanics/i);
            return true;
        });
    } finally { restore(); }
    const restoreReference = mockLlm([responseFor(actorNode(actor, knownTechnique('saved-check-technique')))], {}, { logPath: path.resolve(__dirname, '../tmp/starting-saved-check-reference.log') });
    try {
        await assert.rejects(generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain: false, retryAttempts: 0 } }, setting: {} }), error => {
            assert.match(error.message, /techniqueId saved-check-technique/);
            assert.match(error.message, /catalogue technique/i);
            assert.match(error.message, /revision 1/);
            assert.match(error.message, /effects\[0\]\.check\.skill/);
            assert.match(error.message, /Constitution/);
            assert.match(error.message, /omit this reference/i);
            return true;
        });
    } finally { restoreReference(); }
    assert.deepEqual(TechniqueService.toJSON(), before);
    assert.equal(actor.techniques.length, 0);
}, { includeMana: true }));

test('rejected malformed proposal receives logged correction feedback and commits no candidate state', async () => withWorld(async () => {
    const mage = new Player({ id: 'initial-retry-mage', name: 'Retry Mage', description: 'A mage.', class: 'Mage' });
    const malformed = responseFor(actorNode(mage, candidate({ semanticKey: 'bad-recipe', recipe: { recipeId: 'unknown-healing-recipe', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana' } })));
    const captured = {};
    const restore = mockLlm([malformed, malformed], captured);
    try {
        await assert.rejects(generateStartingTechniques({ actors: [mage], config: { ai: { retryAttempts: 1 } } }), /failed to parse after 2 attempts/i);
    } finally { restore(); }
    assert.equal(captured.calls.length, 2);
    assert.match(JSON.stringify(captured.calls[1].messages), /Initial technique validation failed/);
    assert.match(captured.logs.map(entry => JSON.stringify(entry)).join('\n'), /recipe\.recipeId.*unsupported/);
    assert.equal(TechniqueService.getDefinitions().length, 0);
    assert.equal(TechniqueService.getDisciplines().length, 0);
    assert.equal(mage.techniques.length, 0);
    assert.equal(TechniqueService.getReceipt(operationIdFor(mage)), null);
}));

test('failed batch preflight leaves catalog clean and transport cancellation propagates unchanged', async () => withWorld(async () => {
    const citizen = new Player({ id: 'initial-failure-citizen', name: 'Citizen', description: 'An ordinary worker.', class: 'Commoner' });
    const forbidden = candidate({ semanticKey: 'invalid-resource', costs: [{ resource: 'need', needId: 'missing-resource', amount: 1, direction: 'decrease' }] });
    const badRestore = mockLlm([responseFor(actorNode(citizen, forbidden))]);
    try { await assert.rejects(generateStartingTechniques({ actors: [citizen], config: { ai: { retryAttempts: 0 } } }), /need|resource/i); }
    finally { badRestore(); }
    assert.equal(TechniqueService.getDefinitions().length, 0);
    assert.equal(TechniqueService.getDisciplines().length, 0);
    assert.equal(citizen.techniques.length, 0);

    const cancelled = new Error('Prompt transport canceled.');
    cancelled.name = 'AbortError';
    const transportRestore = mockLlm([cancelled]);
    try { await assert.rejects(generateStartingTechniques({ actors: [citizen], config: { ai: { retryAttempts: 0 } } }), error => error === cancelled); }
    finally { transportRestore(); }
    assert.equal(TechniqueService.getDefinitions().length, 0);
    assert.equal(TechniqueService.getReceipt(operationIdFor(citizen)), null);
}));

test('starting discipline access and acquisition skill requirements are bypassed', async () => withWorld(async () => {
    const humanMage = new Player({ id: 'initial-gate-human-mage', name: 'Human Mage', description: 'A mage.', class: 'Mage', race: 'Human' });
    const wrongRace = candidate({ semanticKey: 'elf-only-art', disciplineRequirements: [{ kind: 'race', name: 'Elf' }] });
    const raceRestore = mockLlm([responseFor(actorNode(humanMage, wrongRace))]);
    try { await generateStartingTechniques({ actors: [humanMage], config: { ai: { retryAttempts: 0 } } }); }
    finally { raceRestore(); }
    const learned = TechniqueService.getDefinition(humanMage.techniques[0].techniqueId);
    assert.ok(humanMage.disciplineAccess.some(entry => entry.disciplineId === learned.disciplineId));

    const qualifiedRace = new Player({ id: 'initial-gate-skill-mage', name: 'Skill Mage', description: 'A mage with novice skill.', class: 'Mage', race: 'Elf', skills: { Arcana: 1 } });
    const arcana = [...qualifiedRace.getSkills()].find(([name]) => name.toLowerCase() === 'arcana');
    assert.ok(arcana, 'the configured test world exposes an Arcana skill');
    assert.equal(arcana[1], 1, 'new characters begin with a rank-one skill');
    const rankGate = candidate({ semanticKey: 'advanced-arcane-art', disciplineRequirements: [{ kind: 'race', name: 'Elf' }], acquisitionRequirements: [{ kind: 'skill', name: arcana[0], minimum: 2 }] });
    const skillRestore = mockLlm([responseFor(actorNode(qualifiedRace, rankGate))]);
    try { await generateStartingTechniques({ actors: [qualifiedRace], config: { ai: { retryAttempts: 0 } } }); }
    finally { skillRestore(); }
    assert.equal(qualifiedRace.techniques.length, 1);
    assert.equal(qualifiedRace.disciplineAccess.length, 1);
}));

test('standard and TinyBrain starting selections bypass missing abilities while ordinary learning still checks them', async () => {
    for (const tinybrain of [false, true]) await withWorld(async () => {
        const actor = new Player({ id: 'initial-missing-ability', name: 'Drone', description: 'A newly generated drone.' });
        TechniqueService.addDiscipline({ id: 'laser-discipline', name: 'Laser Practice', description: 'Laser techniques.', publicAccess: true });
        TechniqueService.addDefinition({ id: 'initial-laser', disciplineId: 'laser-discipline', name: 'Erratic Laser Burst',
            description: 'A laser technique.', semanticKey: 'initial-laser', aliases: [],
            provenance: { kind: 'generation', reason: 'Initial selection fixture.' },
            revisions: [{ revision: 1, acquisitionRequirements: [{ kind: 'ability', name: 'Erratic Laser Burst' }],
                useRequirements: [{ kind: 'ability', name: 'Laser Focus' }],
                target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [],
                effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }]
        }, { origin: 'editor' });
        const responses = tinybrain
            ? [startingTechniquePlan(rosterActor(actor, [], { includeId: false }))]
            : [responseFor(actorNode(actor, ''))];
        const restore = mockLlm(responses, {}, { logPath: path.resolve(__dirname, '../tmp/starting-missing-ability.log') });
        try {
            await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } },
                explicitTechniques: new Map([[actor.id, ['initial-laser']]]) });
        } finally { restore(); }
        assert.equal(actor.techniques[0].techniqueId, 'initial-laser');
        await assert.rejects(TechniqueService.prepare({ operationId: 'initial-laser-use', turnId: 'initial-laser-turn', actor,
            techniqueId: 'initial-laser', targetIds: [actor.id] }), /Laser Focus/);
        const outsider = new Player({ id: 'initial-laser-outsider', name: 'Outsider', description: 'An ordinary learner.' });
        assert.throws(() => TechniqueService.learn({ operationId: 'ordinary-laser-learning', actor: outsider,
            techniqueId: 'initial-laser', provenance: { kind: 'training', reason: 'Ordinary training.' } }), /Requires ability Erratic Laser Burst/);
    });
});

test('completed receipt makes setup retry idempotent and preserves later personal upgrades', async () => withWorld(async () => {
    const mage = new Player({ id: 'initial-idempotent-mage', name: 'Idempotent Mage', description: 'A mage.', class: 'Mage' });
    const reply = responseFor(actorNode(mage, candidate({ semanticKey: 'arcane-mend' })));
    const captured = {};
    const restore = mockLlm([reply, '<malformed should never be requested/>'], captured);
    try {
        await generateStartingTechniques({ actors: [mage], config: { ai: { retryAttempts: 0 } } });
        const id = mage.techniques[0].techniqueId;
        TechniqueService.improve({ operationId: 'starting-retry-upgrade', actor: mage, techniqueId: id, mechanics: { ...TechniqueService.getDefinition(id).revisions[0], revision: 2, effects: [{ id: 'guard', kind: 'buff', stacking: 'refresh', refreshPolicy: 'stronger', status: { name: 'Guard', description: 'Improved guard.', duration: 3, attributes: [{ attribute: 'Strength', modifier: 2 }], skills: [], needBars: [] } }] }, evidenceIds: [], provenance: { kind: 'editor', reason: 'Retry preservation fixture.' }, origin: 'editor' });
        const afterUpgrade = JSON.stringify(mage.techniques);
        const replay = await generateStartingTechniques({ actors: [mage], config: { ai: { retryAttempts: 0 } } });
        assert.equal(replay[0].operationId, operationIdFor(mage));
        assert.equal(JSON.stringify(mage.techniques), afterUpgrade);
    } finally { restore(); }
    assert.equal(captured.calls.length, 1);
}));

test('NPC batch initialization includes every generated role and lets ordinary NPCs remain empty', async () => withWorld(async () => {
    const civilian = new Player({ id: 'initial-npc-civilian', name: 'Baker', description: 'A village baker.', class: 'Commoner', isNPC: true });
    const trainer = new Player({ id: 'initial-npc-trained', name: 'Sela', description: 'A trained mage.', class: 'Mage', race: 'Elf', isNPC: true });
    const captured = {};
    const restore = mockLlm([responseFor(actorNode(civilian, '')), responseFor(
        actorNode(trainer, candidate({ semanticKey: 'arcane-mend', acquisitionRequirements: [{ kind: 'class', name: 'Mage' }] }))
    )], captured);
    try { await initializeGeneratedNpcTechniques([civilian, trainer], { config: { ai: { retryAttempts: 0 } }, setting: { name: 'World' } }); }
    finally { restore(); }
    assert.equal(civilian.techniques.length, 0);
    assert.equal(trainer.techniques.length, 1);
    assert.ok(TechniqueService.getReceipt(operationIdFor(civilian)));
    assert.ok(TechniqueService.getReceipt(operationIdFor(trainer)));
    assert.equal(captured.calls.length, 2);
    assert.match(JSON.stringify(captured.calls[0].messages), /Baker/);
    assert.match(JSON.stringify(captured.calls[1].messages), /Sela/);
}));

for (const tinybrain of [false, true]) test(`legacy unique starting references can be shared without retry, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const first = new Player({ id: 'initial-unique-one', name: 'First', description: 'A character.', isNPC: true });
    const second = new Player({ id: 'initial-unique-two', name: 'Second', description: 'A character.', isNPC: true });
    TechniqueService.addDiscipline({ id: 'initial-unique-discipline', name: 'Singular', description: 'Unique arts.', publicAccess: true });
    TechniqueService.addDefinition({
        id: 'initial-unique-technique', disciplineId: 'initial-unique-discipline', name: 'One of One', description: 'A unique technique.',
        semanticKey: 'one-of-one', aliases: [], provenance: { kind: 'generation', reason: 'Saved legacy fixture.' },
        revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'mend', kind: 'healing', amount: 1 }] }]
    }, { origin: 'editor' });
    const saved = TechniqueService.toJSON();
    saved.definitions.find(item => item.id === 'initial-unique-technique').unique = true;
    TechniqueService.hydrate(saved);
    const captured = {};
    const responses = tinybrain ? [startingTechniquePlan(rosterActor(first, [], { includeId: false })), startingTechniquePlan(rosterActor(second, [], { includeId: false }))] : [responseFor(actorNode(first, '')), responseFor(actorNode(second, ''))];
    const restore = mockLlm(responses, captured, { logPath: path.resolve(__dirname, '../tmp/starting-legacy-share.log') });
    const explicitTechniques = new Map([[first.id, ['initial-unique-technique']], [second.id, ['initial-unique-technique']]]);
    try { await generateStartingTechniques({ actors: [first, second], config: { ai: { tinybrain, retryAttempts: 6 } }, explicitTechniques }); }
    finally { restore(); }
    assert.equal(captured.calls.length, 2);
    for (const actor of [first, second]) {
        assert.equal(actor.techniques[0].techniqueId, 'initial-unique-technique');
        assert.ok(TechniqueService.getReceipt(operationIdFor(actor)));
    }
    assert.equal(TechniqueService.getDefinition('initial-unique-technique').revisions[0].effects[0].id, 'mend');
    assert.equal(TechniqueService.toJSON().definitions.find(item => item.id === 'initial-unique-technique').unique, true);
}));

for (const tinybrain of [false, true]) test(`invalid fixed starting technique fails before model call, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const actor = new Player({ id: `bad-explicit-${tinybrain}`, name: 'Fixed input', description: 'A character.' });
    const captured = {}, restore = mockLlm([new Error('Unexpected model request')], captured);
    try {
        await assert.rejects(generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 6 } }, explicitTechniques: new Map([[actor.id, ['missing-fixed-technique']]]) }), /missing-fixed-technique|unknown|not found/i);
    } finally { restore(); }
    assert.equal(captured.calls?.length ?? 0, 0);
    assert.equal(actor.techniques.length, 0);
    assert.equal(TechniqueService.getReceipt(operationIdFor(actor)), null);
}));

test('NPC initialization wraps full failure causes and preserves typed cancellation identity', async () => withWorld(async () => {
    const npc = new Player({ id: 'initial-wrapper-npc', name: 'Wrapper NPC', description: 'A generated character.', isNPC: true });
    const rootCause = new Error('Root provider failure.');
    rootCause.stack = 'Error: Root provider failure.\n    at RootCauseFrame (fixture.js:2:3)';
    const transportError = new Error('Transport failed.', { cause: rootCause });
    transportError.stack = 'Error: Transport failed.\n    at TransportCauseFrame (fixture.js:1:2)';
    const restore = mockLlm([transportError]);
    try {
        await assert.rejects(initializeGeneratedNpcTechniques([npc], { config: { ai: { retryAttempts: 0 } } }), error => {
            assert.equal(error.code, 'NPC_TECHNIQUE_INITIALIZATION_FAILED');
            assert.equal(error.cause, transportError);
            assert.match(error.stack, /TransportCauseFrame/);
            assert.match(error.stack, /RootCauseFrame/);
            assert.equal(isGeneratedNpcTechniqueError(error), true);
            return true;
        });
    } finally { restore(); }

    for (const [name, code] of [['PromptCancellationError', 'PROMPT_CANCELLED'], ['CanceledError', 'ERR_CANCELED'], ['AbortError', undefined]]) {
        const cancellation = new Error(`Canceled via ${name}.`);
        cancellation.name = name;
        if (code) cancellation.code = code;
        const cancelRestore = mockLlm([cancellation]);
        try {
            await assert.rejects(initializeGeneratedNpcTechniques([npc], { config: { ai: { retryAttempts: 0 } } }), error => {
                assert.equal(error, cancellation, 'the cancellation error object must pass through unchanged');
                assert.equal(error.npcTechniqueInitializationFailed, true);
                assert.equal(isGeneratedNpcTechniqueError(error), true);
                return true;
            });
        } finally { cancelRestore(); }
    }
    assert.equal(npc.techniques.length, 0);
    assert.equal(TechniqueService.getReceipt(operationIdFor(npc)), null);
}));

test('hostile arrival technique repair selects only unreceipted NPCs at the exact destination and arrival', async () => withWorld(async () => {
    const exact = new Player({ id: 'arrival-exact', name: 'Exact', description: 'Exact arrival.', isNPC: true, location: 'destination-a' });
    exact.hostileArrivalProvenance = { arrivalId: 'arrival-1', pendingAttemptId: 'pending-1', source: 'wild' };
    const otherArrival = new Player({ id: 'arrival-other-id', name: 'Other arrival', description: 'Different arrival.', isNPC: true, location: 'destination-a' });
    otherArrival.hostileArrivalProvenance = { arrivalId: 'arrival-2', pendingAttemptId: 'pending-2', source: 'wild' };
    const otherDestination = new Player({ id: 'arrival-other-destination', name: 'Other destination', description: 'Different destination.', isNPC: true, location: 'destination-b' });
    otherDestination.hostileArrivalProvenance = { arrivalId: 'arrival-1', pendingAttemptId: 'pending-1', source: 'wild' };
    const alreadyInitialized = new Player({ id: 'arrival-complete', name: 'Complete', description: 'Has a completion marker.', isNPC: true, location: 'destination-a' });
    alreadyInitialized.hostileArrivalProvenance = { arrivalId: 'arrival-1', pendingAttemptId: 'pending-1', source: 'wild' };
    TechniqueService.commitLearningBatch(TechniqueService.prepareLearningBatch([{ actor: alreadyInitialized, operationId: operationIdFor(alreadyInitialized), techniques: [] }]));
    const player = new Player({ id: 'arrival-player', name: 'Player', description: 'Not an NPC.', location: 'destination-a' });
    player.hostileArrivalProvenance = { arrivalId: 'arrival-1', pendingAttemptId: 'pending-1', source: 'wild' };
    const actors = [exact, otherArrival, otherDestination, alreadyInitialized, player];
    assert.deepEqual(selectPendingHostileArrivalActors(actors, { destinationId: 'destination-a', arrivalId: 'arrival-1' }).map(actor => actor.id), ['arrival-exact']);
    assert.deepEqual(selectPendingHostileArrivalActors(actors, { destinationId: 'destination-a', arrivalId: 'arrival-2' }).map(actor => actor.id), ['arrival-other-id']);
    assert.deepEqual(selectPendingHostileArrivalActors(actors, { destinationId: 'destination-c', arrivalId: 'arrival-1' }), []);
}));

test('standard and TinyBrain initial repertoires persist explicit access for rank-one disciplines without opening ordinary learning', async () => {
    for (const tinybrain of [false, true]) await withWorld(async () => {
        const actor = new Player({ id: `rank-one-${tinybrain}`, name: 'Novice', description: 'A newly trained practitioner.', class: 'Commoner', race: 'Human' });
        actor.setSkillValue('Spellcasting', 1);
        const proposal = candidate({ semanticKey: `novice-${tinybrain}`, name: 'Novice Guard', disciplineName: 'Novice Practice', disciplineRequirements: [{ kind: 'skill', name: 'Spellcasting', minimum: 1 }] });
        const responses = tinybrain
            ? [startingTechniquePlan(rosterActor(actor, [rosterTechnique('Novice Practice', 'Novice Guard')], { includeId: false })), proposal]
            : [responseFor(actorNode(actor, proposal))];
        const restore = mockLlm(responses, {}, { logPath: path.resolve(__dirname, '../tmp/starting-rank-one.log') });
        try { await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } } }); }
        finally { restore(); }
        assert.equal(actor.techniques.length, 1);
        const learned = TechniqueService.getDefinition(actor.techniques[0].techniqueId);
        assert.ok(actor.disciplineAccess.some(entry => entry.disciplineId === learned.disciplineId));
        const restored = Player.fromJSON(JSON.parse(JSON.stringify(actor.toJSON())));
        assert.deepEqual(restored.disciplineAccess, actor.disciplineAccess);
        assert.ok(TechniqueService.getPromptContext([restored])[0].disciplineAccess.some(entry => entry.id === learned.disciplineId));
        const outsider = new Player({ id: `rank-one-outsider-${tinybrain}`, name: 'Untrained', description: 'An untrained practitioner.', class: 'Commoner', race: 'Human' });
        outsider.setSkillValue('Spellcasting', 1);
        assert.throws(() => TechniqueService.learn({ operationId: `ordinary-learning-${tinybrain}`, actor: outsider, techniqueId: learned.id, provenance: { kind: 'training', reason: 'Test ordinary learning.' } }), /access|baseline/i);
        assert.equal(outsider.techniques.length, 0);
    });
});

test('starting technique plan and final response allow omitted empty actor repertoires', () => {
    const actor = { id: 'npc_1', name: 'Villager' };
    const plan = parseStartingTechniquePlan('<startingTechniquePlan><actor><actorId>npc_1</actorId></actor></startingTechniquePlan>', { actors: [actor] });
    assert.deepEqual(plan[0].techniques, []);
    const result = require('../StartingTechniques.js').parseStartingTechniques('<startingTechniques><actor><actorId>npc_1</actorId></actor></startingTechniques>', { actors: [actor], disciplines: [] });
    assert.deepEqual(result.get('npc_1'), []);
    assert.throws(() => parseStartingTechniquePlan('<startingTechniquePlan><actor><actorId>npc_1</actorId><disciplines/><disciplines/></actor></startingTechniquePlan>', { actors: [actor] }), /disciplines/i);
    assert.throws(() => parseStartingTechniquePlan('<startingTechniquePlan/>', { actors: [actor] }), /actor/i);
});

test('starting roster optional actor ID accepts empty text only for a known sole actor', () => {
    const actor = { id: 'roster-empty-one', name: 'One' };
    const other = { id: 'roster-empty-two', name: 'Two' };
    const omitted = '<startingTechniquePlan><actor><disciplines/></actor></startingTechniquePlan>';
    for (const empty of ['<actorId/>', '<actorId></actorId>', '<actorId> \n </actorId>']) {
        const xml = omitted.replace('<actor>', `<actor>${empty}`);
        assert.deepEqual(parseStartingTechniquePlan(xml, { actors: [actor] }), parseStartingTechniquePlan(omitted, { actors: [actor] }));
        assert.throws(() => parseStartingTechniquePlan(xml, { actors: [actor, other] }), /nonempty/);
    }
    for (const invalid of ['<actorId extra="x"/>', '<actorId><unknown/></actorId>', '<actorId/><actorId>roster-empty-one</actorId>']) {
        assert.throws(() => parseStartingTechniquePlan(omitted.replace('<actor>', `<actor>${invalid}`), { actors: [actor] }));
    }
});

test('starting candidates permit empty optional reference IDs without weakening entry choice validation', async () => withWorld(async () => {
    const { parseStartingTechniques } = require('../StartingTechniques.js');
    const actor = new Player({ name: 'Empty ID Tester', description: 'A mage.', class: 'Mage', race: 'Human', level: 1 });
    const entry = candidate({ semanticKey: 'empty-reference' });
    for (const empty of ['<techniqueId/>', '<techniqueId></techniqueId>', '<techniqueId> \n </techniqueId>']) {
        const xml = responseFor(actorNode(actor, entry.replace('<technique><candidate>', `<technique>${empty}<candidate>`)));
        assert.equal(parseStartingTechniques(xml, { actors: [actor] }).get(actor.id)[0].candidate.semanticKey, 'empty-reference');
        assert.throws(() => parseStartingTechniques(responseFor(actorNode(actor, `<discipline><name>Empty Parent</name><description>A new practice.</description><accessRequirements/><publicAccess>true</publicAccess><techniques><technique>${empty}</technique></techniques></discipline>`)), { actors: [actor] }), /exactly one techniqueId or candidate/);
    }
    for (const invalid of [
        '<techniqueId>known-ward</techniqueId>', '<techniqueId extra="x"/>',
        '<techniqueId><unknown/></techniqueId>', '<techniqueId/><techniqueId>known-ward</techniqueId>'
    ]) {
        assert.throws(() => parseStartingTechniques(responseFor(actorNode(actor, entry.replace('<technique><candidate>', `<technique>${invalid}<candidate>`))), { actors: [actor] }));
    }
    assert.throws(() => parseStartingTechniques('<startingTechniques><actor><actorId/></actor></startingTechniques>', { actors: [actor] }), /nonempty/);
}));

test('named schemas accept parser-valid nested candidates and reject discipline nested inside candidate', async () => withWorld(async () => {
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
    const { parseStartingTechniques } = require('../StartingTechniques.js');
    const actor = new Player({ name: 'Schema Tester', description: 'A mage.', class: 'Mage', race: 'Human', level: 1 });
    const entry = candidate({ semanticKey: 'schema-test' });
    const xml = responseFor(actorNode(actor, entry));
    assert.ok(parseStartingTechniques(xml, { actors: [actor] }).get(actor.id));
    assert.equal(new XmlClosingTagGuard({ schema: loadXmlGenerationSchema('starting-techniques.schema.xml') }).inspect(xml), null);
    assert.equal(new XmlClosingTagGuard({ schema: loadXmlGenerationSchema('technique-authoring-discipline.schema.xml') }).inspect(entry), null);
    const wrong = entry.replace('<candidate>', '<candidate><disciplineId>nested-parent</disciplineId>');
    assert.ok(new XmlClosingTagGuard({ schema: loadXmlGenerationSchema('technique-authoring-discipline.schema.xml') }).inspect(wrong));
    assert.throws(() => parseStartingTechniques(responseFor(actorNode(actor, wrong)), { actors: [actor] }), /disciplineId.*unsupported|Put the discipline ID/i);
}));

test('standard and TinyBrain starting authoring compile semantic damage recipes', async () => {
    for (const tinybrain of [false, true]) await withWorld(async () => {
        const actor = new Player({ name: 'Mage', description: 'A practiced caster.', class: 'Mage', race: 'Human', level: 3 });
        actor.setSkillValue('Spellcasting', 3);
        const proposal = candidate({ semanticKey: `starter-strike-${tinybrain}`, name: 'Starter Strike', recipe: { kind: 'damage', skillName: 'Spellcasting', attributeName: 'intelligence' }, check: { kind: 'skill', skill: 'Spellcasting', difficulty: 'Medium' } });
        const replies = tinybrain ? [startingTechniquePlan(rosterActor(actor, [rosterTechnique('Arcane Practice', 'Starter Strike')])), proposal] : [responseFor(actorNode(actor, proposal))];
        const captured = {}, restore = mockLlm(replies, captured, { logPath: path.resolve(__dirname, '../tmp/starting-damage-test.log') });
        try { await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } }, setting: {} }); }
        finally { restore(); }
        assert.equal(actor.techniques.length, 1);
        const definition = TechniqueService.getDefinition(actor.techniques[0].techniqueId);
        assert.equal(definition.revisions[0].balance.recipeId, 'standard-damage');
        assert.equal(definition.revisions[0].effects[0].kind, 'damage');
        assert.equal(definition.revisions[0].balance.selections.resourceProfileId, 'mana');
    }, { includeMana: true });
});

for (const tinybrain of [false, true]) test(`each starting authoring task isolates actor facts and fixed references, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const first = new Player({ id: 'isolation-first', name: 'Mara Unique', description: 'FIRST_PRIVATE_FACT', isNPC: true });
    const second = new Player({ id: 'isolation-second', name: 'Tomas Unique', description: 'SECOND_PRIVATE_FACT', isNPC: true });
    for (let i = 0; i < 150; i++) new Player({ id: `registry-npc-${i}`, name: `Registry Sentinel ${i}`, description: 'Registry inhabitant.', isNPC: true });
    TechniqueService.addDiscipline({ id: 'isolation-discipline', name: 'Shared Forms', description: 'Shared catalogue.', publicAccess: true });
    for (const [id, name] of [['fixed-first', 'First Fixed'], ['fixed-second', 'Second Fixed']]) {
        TechniqueService.addDefinition({ id, disciplineId: 'isolation-discipline', name, description: 'Shared technique.', shortDescription: 'Catalogue summary.',
            semanticKey: id, aliases: [], provenance: { kind: 'generation', reason: 'Isolation fixture.' },
            revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'mend', kind: 'healing', amount: 1 }] }] }, { origin: 'editor' });
    }
    const replies = [first, second].map(actor => tinybrain
        ? startingTechniquePlan(rosterActor(actor, [], { includeId: false }))
        : responseFor(actorNode(actor, '')));
    const captured = {}, restore = mockLlm(replies, captured, { logPath: path.resolve(__dirname, '../tmp/starting-isolation.log') });
    try {
        await generateStartingTechniques({ actors: [first, second], config: { ai: { tinybrain, retryAttempts: 0 } },
            explicitTechniques: new Map([[first.id, ['fixed-first']], [second.id, ['fixed-second']]]) });
    } finally { restore(); }
    assert.equal(captured.calls.length, 2);
    for (const [index, own, other, ownFixed, otherFixed] of [[0, first, second, 'fixed-first', 'fixed-second'], [1, second, first, 'fixed-second', 'fixed-first']]) {
        const text = captured.calls[index].messages.map(message => message.content).join('\n');
        const task = text.slice(text.indexOf('<startingTechniqueContext>'));
        const xml = task.match(/<startingTechniqueContext>[\s\S]*?<\/startingTechniqueContext>/)?.[0];
        assert.ok(xml);
        const root = Utils.parseXmlDocumentStrict(xml);
        const actors = root.getElementsByTagName('actors')[0];
        assert.equal(actors.getElementsByTagName('actor').length, 1);
        assert.ok(actors.textContent.includes(own.name));
        assert.ok(!actors.textContent.includes(other.name));
        assert.doesNotMatch(task, /Registry Sentinel|summonActors/);
        assert.ok(!task.includes(other.description));
        const explicit = root.getElementsByTagName('explicitTechniques')[0].textContent;
        assert.ok(explicit.includes(ownFixed));
        assert.ok(!explicit.includes(otherFixed));
        assert.match(root.getElementsByTagName('catalog')[0].textContent, /First Fixed/);
        assert.match(root.getElementsByTagName('catalog')[0].textContent, /Second Fixed/);
    }
}));

for (const tinybrain of [false, true]) test(`later actor failure preserves atomic batch and fixed inputs preflight first, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const first = new Player({ id: 'atomic-first', name: 'First Atomic', description: 'First actor.' });
    const second = new Player({ id: 'atomic-second', name: 'Second Atomic', description: 'Second actor.' });
    const proposal = candidate({ semanticKey: 'atomic-first-proposal' });
    const replies = tinybrain
        ? [startingTechniquePlan(rosterActor(first, [rosterTechnique('Arcane Practice', 'Technique atomic-first-proposal')], { includeId: false })), techniqueChild(proposal), new Error('later transport failure')]
        : [responseFor(actorNode(first, proposal)), new Error('later transport failure')];
    const captured = {}, restore = mockLlm(replies, captured, { logPath: path.resolve(__dirname, '../tmp/starting-isolation.log') });
    try {
        await assert.rejects(generateStartingTechniques({ actors: [first, second], config: { ai: { tinybrain, retryAttempts: 0 } } }), /later transport failure/);
    } finally { restore(); }
    assert.equal(first.techniques.length, 0);
    assert.equal(second.techniques.length, 0);
    assert.equal(TechniqueService.getDefinitions().length, 0);
    assert.equal(TechniqueService.getReceipt(operationIdFor(first)), null);
    assert.equal(TechniqueService.getReceipt(operationIdFor(second)), null);
    const preflightCapture = {}, preflightRestore = mockLlm([new Error('unexpected call')], preflightCapture);
    try {
        await assert.rejects(generateStartingTechniques({ actors: [first, second], config: { ai: { tinybrain, retryAttempts: 0 } },
            explicitTechniques: new Map([[second.id, ['missing-second-fixed']]]) }), /missing-second-fixed|unknown|not found/i);
    } finally { preflightRestore(); }
    assert.equal(preflightCapture.calls?.length ?? 0, 0);
}));

for (const tinybrain of [false, true]) test(`later actor can reference the exact staged discipline and technique IDs, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const first = new Player({ id: 'staged-ref-first', name: 'First Staged', description: 'First actor.' });
    const second = new Player({ id: 'staged-ref-second', name: 'Second Staged', description: 'Second actor.' });
    const proposal = candidate({ semanticKey: 'staged-ref', name: 'Staged Reference', disciplineName: 'Staged Forms' });
    let stagedId;
    const later = options => {
        assert.equal(TechniqueService.getDefinitions().length, 0, 'earlier proposals are not committed before later authoring');
        const text = options.messages.map(message => message.content).join('\n');
        const xml = text.match(/<startingTechniqueContext>[\s\S]*?<\/startingTechniqueContext>/)?.[0];
        assert.ok(xml);
        const catalog = Utils.parseXmlDocumentStrict(xml).getElementsByTagName('catalog')[0];
        const entry = Array.from(catalog.getElementsByTagName('technique')).find(node => node.textContent.includes('Staged Reference'));
        assert.ok(entry, 'the later actor sees the staged canonical catalogue entry');
        stagedId = entry.getElementsByTagName('id')[0]?.textContent || entry.getElementsByTagName('techniqueId')[0]?.textContent;
        assert.ok(stagedId, 'the staged catalogue entry provides its exact ID');
        assert.match(xml, /discipline_staged_forms/);
        return tinybrain
            ? startingTechniquePlan(`<actor><disciplines><discipline><disciplineId>discipline_staged_forms</disciplineId><techniques><technique><name>Staged Reference</name><description>A compact approved technique.</description></technique></techniques></discipline></disciplines></actor>`)
            : responseFor(actorNode(second, `<discipline><disciplineId>discipline_staged_forms</disciplineId><techniques><technique><techniqueId>${stagedId}</techniqueId></technique></techniques></discipline>`));
    };
    const replies = tinybrain
        ? [startingTechniquePlan(rosterActor(first, [rosterTechnique('Staged Forms', 'Staged Reference')], { includeId: false })), techniqueChild(proposal), later, () => `<technique><techniqueId>${stagedId}</techniqueId></technique>`]
        : [responseFor(actorNode(first, proposal)), later];
    const restore = mockLlm(replies, {}, { logPath: path.resolve(__dirname, '../tmp/starting-staged-reference.log') });
    try { await generateStartingTechniques({ actors: [first, second], config: { ai: { tinybrain, retryAttempts: 0 } } }); }
    finally { restore(); }
    assert.equal(first.techniques[0].techniqueId, stagedId);
    assert.equal(second.techniques[0].techniqueId, stagedId);
    assert.equal(TechniqueService.getDefinitions().length, 1);
    assert.equal(TechniqueService.getDefinition(stagedId).disciplineId, 'discipline_staged_forms');
}));

for (const tinybrain of [false, true]) test(`completed actor is skipped in a mixed pending batch, tinybrain=${tinybrain}`, async () => withWorld(async () => {
    const completed = new Player({ id: 'mixed-complete', name: 'Completed Copy', description: 'An initialized actor.' });
    const pending = new Player({ id: 'mixed-pending', name: 'Pending Copy', description: 'A new actor.' });
    const reply = actor => tinybrain ? startingTechniquePlan(rosterActor(actor, [], { includeId: false })) : responseFor(actorNode(actor, ''));
    const captured = {}, restore = mockLlm([reply(completed), reply(pending)], captured, { logPath: path.resolve(__dirname, '../tmp/starting-mixed.log') });
    try {
        await generateStartingTechniques({ actors: [completed], config: { ai: { tinybrain, retryAttempts: 0 } } });
        const receipt = TechniqueService.getReceipt(operationIdFor(completed));
        await generateStartingTechniques({ actors: [completed, pending], config: { ai: { tinybrain, retryAttempts: 0 } } });
        assert.deepEqual(TechniqueService.getReceipt(operationIdFor(completed)), receipt);
    } finally { restore(); }
    assert.equal(captured.calls.length, 2);
    const task = captured.calls[1].messages.map(message => message.content).join('\n');
    assert.match(task, /Pending Copy/);
    assert.doesNotMatch(task, /Completed Copy|mixed-complete/);
    assert.ok(TechniqueService.getReceipt(operationIdFor(pending)));
}));

for (const tinybrain of [false, true]) {
    test(`incomplete status recipe receives actionable correction, tinybrain=${tinybrain}`, async () => withWorld(async () => {
        const actor = new Player({ name: 'Signal Hound', description: 'A practiced scout.', class: 'Mage', race: 'Human', level: 3 });
        actor.setSkillValue('Spellcasting', 3);
        const makeProposal = recipe => candidate({ semanticKey: 'signal-focus', name: 'Signal Focus', recipe });
        const partial = makeProposal({ components: [{ kind: 'buff', statusStatKind: 'skill' }] });
        const complete = makeProposal({ components: [{ kind: 'buff', skillName: 'Spellcasting', resourceProfileId: 'mana', statusStatKind: 'skill', statusStatName: 'Spellcasting', statusModifierKind: 'fixed', statusName: 'Focus', statusDescription: 'Improves focus.' }] });
        const wrap = proposal => tinybrain ? techniqueChild(proposal) : responseFor(actorNode(actor, proposal));
        const replies = tinybrain ? [startingTechniquePlan(rosterActor(actor, [rosterTechnique('Arcane Practice', 'Signal Focus')])), wrap(partial), wrap(complete)] : [wrap(partial), wrap(complete)];
        const captured = {};
        const restore = mockLlm(replies, captured, { logPath: path.resolve(__dirname, '../tmp/starting-status-correction.log') });
        try { await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 1 } }, setting: {} }); }
        finally { restore(); }
        const prompt = captured.calls[tinybrain ? 1 : 0].messages.map(message => message.content).join('\n');
        const retry = captured.calls.at(-1).messages.map(message => message.content).join('\n');
        for (const field of ['statusModifierKind', 'statusName', 'statusDescription']) {
            assert.match(prompt, new RegExp(`<${field}>`));
            assert.match(retry, new RegExp(`recipe\\.components\\[0\\]\\.${field}`));
            assert.match(retry, new RegExp(`<${field}>`));
        }
        assert.equal(actor.techniques.length, 1);
    }, { includeMana: true }));

    test(`starting mixed weapon strike inherits revision attack toughness, tinybrain=${tinybrain}`, async () => withWorld(async () => {
        const actor = new Player({ name: 'Crowd Guard', description: 'A practiced combatant.', class: 'Mage', race: 'Human', level: 3 });
        actor.setSkillValue('Spellcasting', 3);
        const proposal = candidate({ semanticKey: `crowd-control-${tinybrain}`, name: 'Crowd Control Strike',
            check: { kind: 'attack', skill: 'Spellcasting', attribute: 'Intelligence', toughnessAttribute: 'Strength', damageEffectiveness: 3 },
            recipe: { components: [
                { kind: 'damage', skillName: 'Spellcasting', attributeName: 'Intelligence', resourceProfileId: 'mana', effectId: 'strike', damageMode: 'weapon' },
                { kind: 'debuff', skillName: 'Spellcasting', resourceProfileId: 'mana', effectId: 'hinder',
                    statusStatKind: 'attribute', statusStatName: 'Strength', statusModifierKind: 'fixed', statusName: 'Off Balance', statusDescription: 'Unsteady.' }
            ] } })
            .replace('<target><kind>self</kind>', '<target><kind>single</kind>');
        const replies = tinybrain ? [startingTechniquePlan(rosterActor(actor, [rosterTechnique('Arcane Practice', 'Crowd Control Strike')])), proposal]
            : [responseFor(actorNode(actor, proposal))];
        const restore = mockLlm(replies, {}, { logPath: path.resolve(__dirname, '../tmp/starting-crowd-strike.log') });
        try { await generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } }, setting: {} }); }
        finally { restore(); }
        assert.equal(actor.techniques.length, 1);
        const revision = TechniqueService.getDefinition(actor.techniques[0].techniqueId).revisions[0];
        assert.equal(revision.check.toughnessAttribute.toLowerCase(), 'strength');
        assert.deepEqual(revision.effects.map(effect => effect.kind), ['damage', 'debuff']);
        assert.equal(revision.effects[0].damageMode, 'weapon');
    }, { includeMana: true }));

    test(`starting strike rejects an unknown toughness attribute atomically, tinybrain=${tinybrain}`, async () => withWorld(async () => {
        const actor = new Player({ name: 'Invalid Guard', description: 'A combatant.', class: 'Mage', race: 'Human', level: 3 });
        actor.setSkillValue('Spellcasting', 3);
        const before = TechniqueService.toJSON();
        const proposal = candidate({ semanticKey: `invalid-toughness-${tinybrain}`, name: 'Invalid Strike',
            check: { kind: 'attack', skill: 'Spellcasting', attribute: 'Intelligence', toughnessAttribute: 'ImaginaryAttribute' },
            effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }] })
            .replace('<target><kind>self</kind>', '<target><kind>single</kind>');
        const replies = tinybrain ? [startingTechniquePlan(rosterActor(actor, [rosterTechnique('Arcane Practice', 'Invalid Strike')])), proposal]
            : [responseFor(actorNode(actor, proposal))];
        const restore = mockLlm(replies, {}, { logPath: path.resolve(__dirname, '../tmp/starting-invalid-toughness.log') });
        try { await assert.rejects(generateStartingTechniques({ actors: [actor], config: { ai: { tinybrain, retryAttempts: 0 } }, setting: {} }), /ImaginaryAttribute/i); }
        finally { restore(); }
        assert.equal(actor.techniques.length, 0); assert.deepEqual(TechniqueService.toJSON(), before);
    }, { includeMana: true }));
}
