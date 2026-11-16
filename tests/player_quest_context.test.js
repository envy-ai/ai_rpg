const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Quest = require('../Quest.js');

test('player quest acceptance retries failed birth once, and removal captures the accepted quest', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        publish: Globals.publishContextGeneratedEntity, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate, captureRelated: Globals.captureGeneratedEntityRelatedChanges };
    Globals.config = require('./helpers/needBarFixtures.js').withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'quest_context_player', name: 'Hero' });
    const quest = new Quest({ id: 'quest_context_active', name: 'Signal', originLocationLevel: 1, relativeLevel: 0, objectives: ['Repair'] });
    const done = new Quest({ id: 'quest_context_done', name: 'Done', originLocationLevel: 1, relativeLevel: 0, objectives: [{ description: 'Done', completed: true }] });
    const events = []; let attempts = 0;
    Globals.currentPlayer = player; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureGeneratedEntityRelatedChanges = () => ({});
    Globals.publishContextGeneratedEntity = (kind, entity, identity) => { events.push(['birth', kind, entity.id, identity.operationVersion]);
        if (++attempts === 1) throw new Error('birth notification failed'); };
    Globals.captureContextBeforeChange = () => { events.push(['capture']); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push(['release']);
    Globals.queueContextUpdate = input => events.push(['remove', input.changes[0].id]);
    try {
        assert.deepEqual(events, [], 'constructing pending quests cannot publish');
        assert.throws(() => player.addQuest(quest), /birth notification failed/);
        assert.ok(player.currentQuests.includes(quest));
        player.addQuest(quest);
        assert.deepEqual(events.slice(0, 2), [['birth', 'quest', quest.id, '1'], ['birth', 'quest', quest.id, '1']]);
        player.addQuest(done);
        assert.equal(events.filter(entry => entry[0] === 'birth').length, 2);
        assert.equal(player.removeQuest(quest.id), true);
        assert.deepEqual(events.slice(2), [['capture'], ['remove', quest.id], ['release']]);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.publishContextGeneratedEntity = old.publish; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Globals.captureGeneratedEntityRelatedChanges = old.captureRelated;
        Quest.clear(); Player.clearRuntimeRegistries();
    }
});

test('removing one of two active quests publishes its removal and updated player count together', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.config = require('./helpers/needBarFixtures.js').withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'quest_count_player', name: 'Hero' });
    const first = new Quest({ id: 'quest_count_1', name: 'First', originLocationLevel: 1, relativeLevel: 0, objectives: ['Find'] });
    const second = new Quest({ id: 'quest_count_2', name: 'Second', originLocationLevel: 1, relativeLevel: 0, objectives: ['Help'] });
    player.addQuest(first); player.addQuest(second);
    Globals.currentPlayer = player; Globals.contextPublicationReady = true; Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => 'capture'; Globals.releaseContextBeforeChange = () => {};
    const sent = []; Globals.queueContextUpdate = value => sent.push(value);
    try {
        assert.equal(player.removeQuest(first.id), true);
        assert.equal(player.currentQuests.length, 1);
        assert.equal(player.currentQuests[0].id, second.id);
        assert.equal(sent.length, 1);
        assert.ok(sent[0].changes.some(change => change.id === first.id && change.type === 'remove'));
        assert.ok(sent[0].changes.some(change => change.id === player.id && change.set?.some(field => field.path === 'activeQuestCount')));
        assert.equal(sent[0].changes.some(change => change.id === second.id), false);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Quest.clear(); Player.clearRuntimeRegistries();
    }
});

test('quest birth retries one ready and count envelope without reattaching the quest', async () => {
    const ContextEntityReadiness = require('../ContextEntityReadiness.js');
    const TurnPromptContext = require('../TurnPromptContext.js');
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        publish: Globals.publishContextGeneratedEntity, captureRelated: Globals.captureGeneratedEntityRelatedChanges };
    Globals.config = require('./helpers/needBarFixtures.js').withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'quest_birth_player', name: 'Hero' });
    const quest = new Quest({ id: 'quest_birth_1', name: 'Signal', originLocationLevel: 1, relativeLevel: 0, objectives: ['Repair'] });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: change => ({ components: change.type === 'entity-ready'
        ? [{ key: `quest:${change.id}`, value: change.id, text: `<quest>${change.id}</quest>` }]
        : [{ key: 'player:count', value: player.currentQuests.length, text: `<activeQuestCount>${player.currentQuests.length}</activeQuestCount>` }] }) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.' }, baselineCoverage: new Map([['player:count', 0]]) });
    let attempts = 0; const sent = [];
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true, resolveScope: () => ({ kind: 'player' }),
        append: input => { sent.push(input); if (++attempts === 1) throw new Error('append fault'); return owner.append(input); } });
    readiness.setRelatedCaptureHooks({ captureBefore: () => 'token', releaseBefore: () => {} });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true; Globals.getTurnPromptContext = () => owner;
    Globals.captureGeneratedEntityRelatedChanges = (...args) => readiness.captureRelatedChanges(...args);
    Globals.publishContextGeneratedEntity = (...args) => readiness.publish(...args);
    try {
        assert.throws(() => player.addQuest(quest), /append fault/);
        assert.equal(player.currentQuests.length, 1);
        player.addQuest(quest);
        assert.equal(player.currentQuests.length, 1);
        assert.equal(sent[0], sent[1]);
        assert.equal(owner.compose().revision, 1);
        assert.match(owner.compose().generationPrefix, /<quest>quest_birth_1<\/quest>/);
        assert.match(owner.compose().generationPrefix, /<activeQuestCount>1<\/activeQuestCount>/);
        const second = new Quest({ id: 'quest_birth_2', name: 'Other', originLocationLevel: 1, relativeLevel: 0, objectives: ['Find'] });
        await readiness.run(async () => {
            player.addQuest(second);
            assert.equal(owner.compose().revision, 1);
        });
        assert.equal(owner.compose().revision, 2);
        assert.match(owner.compose().generationPrefix, /<activeQuestCount>2<\/activeQuestCount>/);
        const failed = new Quest({ id: 'quest_birth_failed', name: 'Draft', originLocationLevel: 1, relativeLevel: 0, objectives: ['Try'] });
        await assert.rejects(readiness.run(async () => { player.addQuest(failed); throw new Error('required initialization failed'); }), /required initialization failed/);
        assert.equal(owner.compose().revision, 2);
        assert.doesNotMatch(owner.compose().generationPrefix, /quest_birth_failed|<activeQuestCount>3<\/activeQuestCount>/);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.publishContextGeneratedEntity = old.publish; Globals.captureGeneratedEntityRelatedChanges = old.captureRelated;
        Quest.clear(); Player.clearRuntimeRegistries();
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
