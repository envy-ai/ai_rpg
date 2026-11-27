const test = require('node:test');
const assert = require('node:assert/strict');
const Quest = require('../Quest.js');
const Events = require('../Events.js');
const LLMClient = require('../LLMClient.js');
const Utils = require('../Utils.js');
const { buildBaseRenderContext, createPromptEnv } = require('./helpers/baseContextFixtures.js');

function checkQuestXml(xml) {
    const doc = Utils.parseXmlDocumentStrict(xml, 'text/xml');
    const quest = doc.getElementsByTagName('quest')[0];
    assert.ok(quest, 'rendered prompt contains the active quest');
    for (const [tag, expected] of Object.entries({ originLocationLevel: '7', relativeLevel: '-2', level: '5', rewardXp: '42' })) {
        assert.equal(quest.getElementsByTagName(tag)[0]?.textContent, expected, tag);
    }
}

function extractXml(rendered, root) {
    const start = rendered.indexOf(`<${root}>`);
    const end = rendered.indexOf(`</${root}>`, start);
    assert.ok(start >= 0 && end >= 0, `rendered prompt has ${root}`);
    return rendered.slice(start, end + root.length + 3);
}

test('base context and quest check render getter-derived quest level and XP', async () => {
    const quest = new Quest({ name: 'Signal', originLocationLevel: 7, relativeLevel: -2,
        rewardXp: 42, objectives: ['Repair beacon'] });
    const env = createPromptEnv();
    env.opts.throwOnUndefined = false;
    const base = buildBaseRenderContext();
    base.currentPlayer.currentQuests = [quest];
    const generation = env.render('_includes/quest-generate.njk', { quest, shortDescription: 'Repair beacon', questOriginLocationLevel: 7 });
    assert.ok(generation.includes('25 base XP per required objective as the baseline'));
    assert.ok(generation.includes('adjust that authored value when the quest warrants it'));
    assert.ok(generation.includes('Use 0 only for quests that should intentionally grant no XP'));
    checkQuestXml(extractXml(env.render('base-context.xml.njk', base), 'gameState'));

    const oldDeps = Events._deps;
    const oldCompletion = LLMClient.chatCompletion;
    const oldLog = LLMClient.logPrompt;
    let renderedCheck;
    try {
        Events._deps = {
            config: { quest_checks: { enabled: true, interval: 1 }, event_checks: { enabled: true } },
            currentPlayer: { currentQuests: [quest], getQuestByIndex: i => i === 0 ? quest : null },
            promptEnv: { render: (template, context) => (renderedCheck = env.render(template, context)) },
            prepareBasePromptContext: async () => base,
            parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generation' })
        };
        LLMClient.chatCompletion = async () => '<quests></quests>';
        LLMClient.logPrompt = () => {};
        await Events.runQuestChecks({ bypassInterval: true, committedMovement: 'Bart moves to South & East Bridge.' });
        checkQuestXml(extractXml(renderedCheck, 'quests'));
        const movement = Utils.parseXmlDocumentStrict(extractXml(renderedCheck, 'committedMovement'), 'text/xml');
        assert.equal(movement.documentElement.textContent, 'Bart moves to South & East Bridge.');
    } finally {
        Events._deps = oldDeps;
        LLMClient.chatCompletion = oldCompletion;
        LLMClient.logPrompt = oldLog;
        Quest.clear();
    }
});

test('quest check renders committed movement safely and keeps original unfinished objective indices', () => {
    const env = createPromptEnv();
    env.opts.throwOnUndefined = false;
    const rendered = env.render('_includes/quest-check.njk', {
        committedMovement: 'Bart moves to South & East <Bridge>.',
        currentQuestPromptList: [{ index: 4, name: 'Journey', description: 'Travel.', rewardXp: 0, giver: 'Guide', objectives: [
            { description: 'First completed step', completed: true },
            { description: 'Reach the bridge', completed: false },
            { description: 'Another completed step', completed: true },
            { description: 'Return home', completed: false }
        ] }]
    });
    const movement = Utils.parseXmlDocumentStrict(extractXml(rendered, 'committedMovement'), 'text/xml');
    assert.equal(movement.documentElement.textContent, 'Bart moves to South & East <Bridge>.');
    const quests = Utils.parseXmlDocumentStrict(extractXml(rendered, 'quests'), 'text/xml');
    const quest = quests.getElementsByTagName('quest')[0];
    assert.equal(quest.getAttribute('index'), '4');
    const objectives = Array.from(quest.getElementsByTagName('objective'));
    assert.deepEqual(objectives.map(objective => [objective.getAttribute('index'), objective.textContent]), [
        ['2', 'Reach the bridge'], ['4', 'Return home']
    ]);
    assert.match(rendered, /all supplied recentStoryHistory/);
    assert.match(rendered, /recorded arrival can confirm a travel objective/i);
});

test('accepted objective changes publish and final completion removes the quest; detached quests do not', () => {
    const Globals = require('../Globals.js');
    const old = { player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const events = [], publications = [];
    const quest = new Quest({ name: 'Signal', originLocationLevel: 1, relativeLevel: 0, objectives: ['Find key', 'Repair beacon'] });
    const detached = new Quest({ name: 'Draft', originLocationLevel: 1, relativeLevel: 0, objectives: ['Draft step'] });
    const other = new Quest({ name: 'Other', originLocationLevel: 1, relativeLevel: 0, objectives: ['Other step'] });
    Globals.currentPlayer = { id: 'player_1', currentQuests: [quest, other] };
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = input => { events.push(['capture', input.changes[0].type]); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push(['release']);
    Globals.queueContextUpdate = input => { publications.push(input); events.push(['publish', input.changes[0].type]); };
    try {
        detached.completeObjective(0);
        assert.deepEqual(events, []);
        quest.completeObjective(0);
        assert.equal(quest.objectives[0].completed, true);
        quest.completeObjective(1);
        assert.equal(quest.completed, true);
        assert.ok(publications[1].changes.some(change => change.id === 'player_1' && change.set?.some(field => field.path === 'activeQuestCount')));
        assert.equal(publications[1].changes.some(change => change.id === other.id), false);
        assert.deepEqual(events, [['capture', 'entity'], ['publish', 'entity'], ['release'],
            ['capture', 'remove'], ['publish', 'remove'], ['release']]);
    } finally {
        Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Quest.clear();
    }
});

test('replacing objectives to complete an accepted quest also updates active quest count', () => {
    const Globals = require('../Globals.js');
    const old = { player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const quest = new Quest({ name: 'Signal', originLocationLevel: 1, relativeLevel: 0, objectives: ['Repair'] });
    const other = new Quest({ name: 'Other', originLocationLevel: 1, relativeLevel: 0, objectives: ['Find'] });
    Globals.currentPlayer = { id: 'player_1', currentQuests: [quest, other] }; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    const sent = []; Globals.queueContextUpdate = input => sent.push(input);
    try {
        quest.replaceObjectives([{ description: 'Repair', completed: true }]);
        assert.equal(quest.completed, true);
        assert.equal(sent.length, 1);
        assert.ok(sent[0].changes.some(change => change.id === quest.id && change.type === 'remove'));
        assert.ok(sent[0].changes.some(change => change.id === 'player_1' && change.set?.some(field => field.path === 'activeQuestCount')));
        assert.equal(sent[0].changes.some(change => change.id === other.id), false);
    } finally {
        Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Quest.clear();
    }
});

// These fixtures replace the active owner; release receipts through that same fixture owner.
let savedContextReceiptRelease;
test.beforeEach(() => {
    const globals = require('../Globals.js');
    savedContextReceiptRelease = globals.releaseSettledContextOperationReceipt;
    globals.releaseSettledContextOperationReceipt = input => globals.getTurnPromptContext()?.releaseOperationReceipts?.([input.operationId]);
});
test.afterEach(() => { require('../Globals.js').releaseSettledContextOperationReceipt = savedContextReceiptRelease; });
