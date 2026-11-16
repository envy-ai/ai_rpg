const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Quest = require('../Quest.js');

test('player quest acceptance retries failed birth once, and removal captures the accepted quest', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        publish: Globals.publishContextGeneratedEntity, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.config = require('./helpers/needBarFixtures.js').withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'quest_context_player', name: 'Hero' });
    const quest = new Quest({ id: 'quest_context_active', name: 'Signal', originLocationLevel: 1, relativeLevel: 0, objectives: ['Repair'] });
    const done = new Quest({ id: 'quest_context_done', name: 'Done', originLocationLevel: 1, relativeLevel: 0, objectives: [{ description: 'Done', completed: true }] });
    const events = []; let attempts = 0;
    Globals.currentPlayer = player; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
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
        Quest.clear(); Player.clearRuntimeRegistries();
    }
});
