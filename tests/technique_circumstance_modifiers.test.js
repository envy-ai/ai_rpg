'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const nunjucks = require('nunjucks');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const { assessTechniqueCircumstances, parseTechniqueCircumstances } = require('../TechniqueCircumstanceModifiers.js');

const attacker = (amount, reason) => `<attackerCircumstanceModifier><amount>${amount}</amount><reason>${reason}</reason></attackerCircumstanceModifier>`;
const defender = (amount, reason) => attacker(amount, reason).replaceAll('attackerCircumstanceModifier', 'defenderCircumstanceModifier');
const wrap = (...rows) => `<techniqueCircumstances>${rows.map(row => `<check>${row}</check>`).join('')}</techniqueCircumstances>`;

test('technique modifier XML applies ordinary attack signs and validates each kind', () => {
    const checks = [{ kind: 'attack' }, { kind: 'skill' }, { kind: 'opposed' }, { kind: 'attack' }];
    const xml = wrap(attacker(3, 'steady aim') + defender(2, 'partial cover'), attacker(-2, 'slick floor'), defender(-4, 'distracted'), '');
    assert.deepEqual(parseTechniqueCircumstances(xml, checks), [
        [{ amount: 3, reason: 'steady aim' }, { amount: -2, reason: 'partial cover' }],
        [{ amount: -2, reason: 'slick floor' }],
        [{ amount: 4, reason: 'distracted' }],
        []
    ]);
    assert.throws(() => parseTechniqueCircumstances(wrap(defender(2, 'cover')), [{ kind: 'skill' }]), /unsupported for this check/);
    for (const amount of ['1.5', 11, -11]) {
        assert.throws(() => parseTechniqueCircumstances(wrap(attacker(amount, 'reason')), checks.slice(0, 1)), /amount.*integer|between -10 and 10/);
    }
    assert.throws(() => parseTechniqueCircumstances(wrap(''), checks), /exactly 4/);
});

test('circumstance assessment corrects malformed XML in the current context and logs each attempt', async () => {
    const prior = { config: Globals.config, complete: LLMClient.chatCompletion, log: LLMClient.logPrompt };
    const completions = [], logs = [];
    Globals.config = { ai: { retryAttempts: 1 } };
    LLMClient.chatCompletion = async options => {
        completions.push(options);
        return completions.length === 1 ? wrap(attacker(12, 'cover')) : wrap(defender(3, 'partial cover'));
    };
    LLMClient.logPrompt = async entry => { logs.push(entry); };
    const promptEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '../prompts')), { autoescape: false });
    const actor = { id: 'actor', name: 'Caster', getNeedSentencePromptContext: () => ['The caster is rested.'], getStatusEffects: () => [], getGear: () => ({}) };
    const target = { ...actor, id: 'target', name: 'Target <One>' };
    try {
        const result = await assessTechniqueCircumstances({ actor, technique: { name: 'Bolt' }, intent: 'Strike the target.',
            checks: [{ target, check: { kind: 'attack', skill: 'Spellcasting' } }], scene: { description: 'A fallen pillar provides cover.' }, promptEnv });
        assert.deepEqual(result, [[{ amount: -3, reason: 'partial cover' }]]);
        assert.equal(completions.length, 2);
        assert.equal(logs.length, 2);
        assert.match(completions[0].messages.at(-1).content, /Target &lt;One&gt;/);
        assert.match(completions[0].messages.at(-1).content, /fallen pillar/);
        assert.match(completions[0].messages.at(-1).content, /The caster is rested/);
        assert.match(completions[0].messages.at(-1).content, /Do not count modifiers the engine already applies/);
        assert.match(completions[1].messages.at(-1).content, /between -10 and 10/);
    } finally {
        Globals.config = prior.config;
        LLMClient.chatCompletion = prior.complete;
        LLMClient.logPrompt = prior.log;
    }
});

test('a nested circumstance assessment references present characters and supplies each participant once', async t => {
    const config = Globals.config;
    Globals.config = { ai: { retryAttempts: 1 } };
    t.after(() => { Globals.config = config; });
    const messages = [
        { role: 'system', content: 'Parent instructions' },
        { role: 'user', content: 'Caster has distinctive gear and is sitting beside a covered wall.' }
    ];
    const actor = { id: 'actor', name: 'Caster', health: 0, maxHealth: 20, description: 'Description already given' };
    const newcomer = { id: 'newcomer', name: 'Newcomer', health: 10, maxHealth: 15, description: 'A newcomer wearing a visor.',
        getNeedSentencePromptContext: () => ['Newcomer is well rested.'], getStatusEffects: () => [], getGear: () => ({}) };
    const promptEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '../prompts')), { autoescape: false });
    const attempts = [];
    t.mock.method(LLMClient, 'chatCompletion', async options => {
        attempts.push(options.messages);
        return wrap('', '', '');
    });
    await assessTechniqueCircumstances({ actor, technique: { name: 'Pulse' }, intent: 'Detect movement.', promptEnv,
        checks: [{ target: actor, check: { kind: 'skill' } }, { target: newcomer, check: { kind: 'attack' } }, { target: newcomer, check: { kind: 'opposed' } }],
        conversation: { messages, metadataLabel: 'player_action', contextActorIds: new Set([actor.id]), appendLogSection() {}, onAccepted() {} } });
    assert.equal(attempts.length, 1);
    assert.deepEqual(attempts[0].slice(0, -1), messages);
    const prompt = attempts[0].at(-1).content;
    assert.match(prompt, /<actorId>actor<\/actorId>/);
    assert.match(prompt, /<targetId>actor<\/targetId>/);
    assert.equal(prompt.match(/<targetId>newcomer<\/targetId>/g).length, 2);
    assert.equal(prompt.match(/<actor><id>actor<\/id>/g).length, 1);
    assert.equal(prompt.match(/<actor><id>newcomer<\/id>/g).length, 1);
    assert.match(prompt, /<health>0<\/health><maxHealth>20<\/maxHealth><\/actor>/);
    assert.match(prompt, /Newcomer is well rested/);
    assert.doesNotMatch(prompt, /Description already given|<scene[\s/>]/);
});

test('routed technique attacks preserve the ordinary signed modifiers and area positioning once', () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const areaAttackPositionAdjustments');
    const end = source.indexOf('        function techniqueForAttack(', start);
    assert.ok(start >= 0 && end > start);
    const { normalizeAttackCircumstances, normalizeCircumstanceModifiers } = require('../CircumstanceModifiers.js');
    const definition = { id: 'technique-bolt', name: 'Bolt', aliases: [] };
    const runtime = new Function('TechniqueService', 'resolveTechniqueActor', 'currentTurnToken', 'activeTechniqueTurnId',
        'normalizeAttackCircumstances', 'normalizeCircumstanceModifiers',
        `${source.slice(start, end)}; return { buildTechniqueAttackOperation, combineAreaAttackCircumstances };`)({
        getAvailable: () => [{ techniqueId: definition.id }],
        getDefinitions: () => [definition],
        getReceiptsForTurn: () => []
    }, name => ({ id: name.toLowerCase(), name }), 'turn', null, normalizeAttackCircumstances, normalizeCircumstanceModifiers);
    const steady = { amount: 3, reason: 'steady aim' };
    const cover = { amount: 2, reason: 'partial cover' };
    const normalizedCover = { ...cover, amount: -2 };
    const base = { attacker: 'Caster', ability: 'Bolt' };
    const single = runtime.buildTechniqueAttackOperation({ ...base, defender: 'First',
        circumstanceModifiers: { attackerCircumstanceModifier: [steady], defenderCircumstanceModifier: [cover] } });
    assert.deepEqual(single.operation.attackCircumstances, { first: [steady, normalizedCover] });
    const area = modifiers => ({ ...base, circumstanceModifiers: [steady], targets: [
        { name: 'First', position: 'near', circumstanceModifiers: [modifiers] },
        { name: 'Second', position: 'center', circumstanceModifiers: [] }
    ] });
    const ordinary = runtime.combineAreaAttackCircumstances([steady], 'near', [normalizedCover]);
    const fromPlan = runtime.buildTechniqueAttackOperation(area(cover), true).operation.attackCircumstances;
    const fromTool = runtime.buildTechniqueAttackOperation(area(normalizedCover), true, true).operation.attackCircumstances;
    assert.deepEqual(fromPlan, fromTool);
    assert.deepEqual(fromTool, { first: ordinary, second: [steady] });
    assert.deepEqual(ordinary, [steady, { amount: -2, reason: 'Area position: near' }, normalizedCover]);
});

test('technique skill and opposed checks apply assessed amounts in the native skill resolver', async () => {
    const server = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const resolverStart = server.indexOf('function resolveActionOutcome(');
    const resolverEnd = server.indexOf('async function runPlausibilityCheck(', resolverStart);
    const api = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const adapterStart = api.indexOf('        async function prepareTechniqueCheck(');
    const adapterEnd = api.indexOf('        function techniqueTeleportDestinationContext(', adapterStart);
    assert.ok(resolverStart >= 0 && resolverEnd > resolverStart && adapterStart >= 0 && adapterEnd > adapterStart);
    const actor = { id: 'actor', name: 'Caster', level: 1 };
    const target = { id: 'target', name: 'Target', level: 1 };
    const resolveActionOutcome = new Function('resolvePlayerSkillValue', 'resolveOpposedActor', 'diceModule',
        'resolveActionLocationLevel', 'normalizeDifficultyKey', 'difficultyToDC', 'classifyOutcomeMargin',
        `${server.slice(resolverStart, resolverEnd)}; return resolveActionOutcome;`)(
        (_actor, key) => ({ key, value: 2 }), () => target, { rollDice: () => ({ total: 10 }) },
        () => 1, value => value, () => 13, margin => ({ success: margin >= 0, label: margin >= 0 ? 'success' : 'failure' }));
    const prepareCheck = new Function('resolveSkillDefinition', 'resolveActionOutcome',
        `${api.slice(adapterStart, adapterEnd)}; return prepareTechniqueCheck;`)(() => true, resolveActionOutcome);
    const checks = [{ kind: 'skill', skill: 'Athletics', difficulty: 'Medium' },
        { kind: 'opposed', skill: 'Athletics', opposedSkill: 'Athletics' }];
    for (const check of checks) {
        const circumstanceModifiers = [{ amount: -2, reason: 'Slippery footing' }];
        const result = await prepareCheck({ actor, target, technique: { name: 'Leap' }, check, circumstanceModifiers }, { dieRollOverride: 10 });
        assert.equal(result.roll.total, 11);
        assert.deepEqual(result.roll.circumstanceModifiers, circumstanceModifiers);
        assert.equal(result.margin, -2);
        assert.equal(result.success, false);
    }
});
