const test = require('node:test');
const assert = require('node:assert/strict');

const MainQuest = require('../MainQuest.js');
const Quest = require('../Quest.js');

test.afterEach(() => MainQuest.clear());

function record(overrides = {}) {
    return {
        title: 'The Drowned Choir',
        premise: 'Bells ring beneath the harbor.',
        hiddenTruth: 'The harbor master is the choir leader.',
        antagonist: { description: 'A cult that drowns the city.' },
        roles: [{ key: 'informant', description: 'Knows the bells.' }],
        stages: [
            { title: 'Listen', outline: 'Hear the bells.', exitCondition: 'The player knows where the bells are.' },
            { title: 'Descend', outline: 'Go below.', exitCondition: 'The player reaches the drowned chapel.' }
        ],
        endings: [{ description: 'The choir is silenced.' }, { description: 'The city floods.' }],
        ...overrides
    };
}

test('construction validates, allocates ids, and round-trips', () => {
    const quest = new MainQuest(record());
    assert.match(quest.id, /^mquest_the_drowned_choir/);
    assert.equal(quest.stages[0].id, 'stage_1');
    assert.equal(quest.endings[1].id, 'ending_2');
    assert.equal(quest.currentStage.title, 'Listen');
    const payload = MainQuest.serializeAll();
    MainQuest.loadAll(JSON.parse(JSON.stringify(payload)));
    assert.deepEqual(MainQuest.getById(quest.id).toJSON(), quest.toJSON());
    assert.deepEqual(MainQuest.getOffer(), { state: 'pending', followUpOf: null });
});

test('validation names the field and valid values', () => {
    assert.throws(() => new MainQuest(record({ stages: [] })), /needs at least one stage/);
    assert.throws(() => new MainQuest(record({ endings: [] })), /at least one possible ending/);
    assert.throws(() => new MainQuest(record({ status: 'paused' })), /Use one of: active, completed, abandoned/);
    assert.throws(() => new MainQuest(record({ roles: [{ key: 'x', description: 'y', boundTo: { type: 'place', id: 'a' } }] })), /Use one of: npc, faction/);
    assert.throws(() => MainQuest.setOffer({ state: 'maybe' }), /Use one of: pending, declined, started/);
});

test('only one main quest can be active', () => {
    new MainQuest(record());
    assert.throws(() => new MainQuest(record({ title: 'Second' })), /already active/);
    assert.doesNotThrow(() => new MainQuest(record({ title: 'Old', status: 'completed', reachedEnding: { description: 'Done.' } })));
});

test('older saves without mainQuests.json get a pending offer; present payloads restore it', () => {
    MainQuest.setOffer({ state: 'declined' });
    MainQuest.loadAll(null);
    assert.deepEqual(MainQuest.getOffer(), { state: 'pending', followUpOf: null });
    const done = new MainQuest(record({ status: 'completed', reachedEnding: { description: 'Done.' } }));
    MainQuest.setOffer({ state: 'pending', followUpOf: done.id });
    const payload = JSON.parse(JSON.stringify(MainQuest.serializeAll()));
    MainQuest.loadAll(payload);
    assert.equal(MainQuest.getOffer().followUpOf, done.id);
    assert.throws(() => MainQuest.loadAll([]), /must be an object/);
});

test('replanning keeps history, renumbers future stages, and locked facts dedupe', () => {
    const quest = new MainQuest(record());
    quest.stages[0].status = 'completed';
    quest.currentStageIndex = 0;
    quest.replanFutureStages([{ title: 'New', outline: 'o', exitCondition: 'e' }, { title: 'Newer', outline: 'o', exitCondition: 'e' }]);
    assert.deepEqual(quest.stages.map(stage => stage.id), ['stage_1', 'stage_2', 'stage_3']);
    assert.equal(quest.stages[0].status, 'completed');
    quest.addLockedFacts(['The bells are real.', 'the bells are real.']);
    assert.equal(quest.lockedFacts.length, 1);
    quest.bindRole('informant', { type: 'npc', id: 'char_vey', name: 'Vey' }, 'Met at the docks.');
    assert.equal(quest.roles[0].boundTo.name, 'Vey');
    assert.equal(quest.roles[0].history.length, 1);
    assert.throws(() => quest.bindRole('traitor', { type: 'npc', id: 'x' }), /no role "traitor"/);
});

test('player view hides hidden truth, future stages, endings and stage count', () => {
    const quest = new MainQuest(record());
    quest.setStageDetail('stage_1', { objective: 'Find the bells.', hiddenDirection: 'They are under the pier.', hooks: [] });
    const view = quest.toPlayerView();
    const text = JSON.stringify(view);
    assert.equal(view.currentStage.objective, 'Find the bells.');
    for (const hidden of ['harbor master', 'under the pier', 'Descend', 'city floods']) {
        assert.ok(!text.includes(hidden), `player view leaks "${hidden}"`);
    }
    assert.equal(view.stageCount, undefined);
});

test('quests carry main quest link fields as a pair', () => {
    Quest.clear();
    const quest = new Quest({ name: 'Stage quest', originLocationLevel: 3, relativeLevel: 0, questLineId: 'mquest_x', stageId: 'stage_1' });
    const restored = (() => { const json = quest.toJSON(); Quest.clear(); return Quest.fromJSON(json); })();
    assert.equal(restored.questLineId, 'mquest_x');
    assert.equal(restored.stageId, 'stage_1');
    assert.throws(() => new Quest({ name: 'Half', originLocationLevel: 1, relativeLevel: 0, stageId: 'stage_1' }), /both questLineId and stageId/);
    Quest.clear();
});

test('Hero’s Journey choice survives save hydration; legacy omission remains false', () => {
    const stages = Array.from({ length: 12 }, (_, i) => ({ title: `Stage ${i + 1}`, outline: 'outline', exitCondition: 'outcome' }));
    const quest = new MainQuest(record({ followHeroJourney: true, stages }));
    const payload = JSON.parse(JSON.stringify(MainQuest.serializeAll()));
    MainQuest.loadAll(payload);
    const restored = MainQuest.getById(quest.id);
    assert.equal(restored.followHeroJourney, true);
    assert.equal(restored.toJSON().followHeroJourney, true);
    assert.equal(restored.toPlayerView().followHeroJourney, true);
    assert.throws(() => restored.replanFutureStages(stages.slice(1, 11)), /exactly 11 future stages/);
    restored.replanFutureStages(stages.slice(1));
    assert.equal(restored.stages.length, 12);
    MainQuest.clear();
    const legacy = new MainQuest(record());
    const old = JSON.parse(JSON.stringify(MainQuest.serializeAll()));
    delete old.mainQuests[legacy.id].followHeroJourney;
    MainQuest.loadAll(old);
    assert.equal(MainQuest.getById(legacy.id).followHeroJourney, false);
});

test('substage plans preserve IDs, inherited exit, progress and player secrecy across saves and replans', () => {
    const quest = new MainQuest(record({ stageRange: { min: 2, max: 2 }, substageRange: { min: 3, max: 3 } }));
    const outlines = [
        { title: 'Gather clues', outline: 'Speak to witnesses.', exitCondition: 'A clue is found.' },
        { title: 'Secret middle', outline: 'Follow the clue.', exitCondition: 'The trail is known.' },
        { title: 'Secret finale', outline: 'Reach the bells.', exitCondition: 'Ignored.' }
    ];
    assert.equal(quest.usesSubstages, true);
    assert.equal(quest.currentQuestStep, null);
    assert.throws(() => quest.setSubstagePlan(outlines.slice(0, 2)), /3–3 substages/);
    quest.setSubstagePlan(outlines);
    const ids = quest.currentStage.substages.map(item => item.id);
    assert.equal(new Set(ids).size, 3);
    assert.equal(quest.currentStage.substages[2].exitCondition, quest.currentStage.exitCondition);
    quest.setSubstageDetail({ objective: 'Ask a witness.', hiddenDirection: 'The witness lies.', hooks: [] });
    quest.currentSubstage.questId = 'quest_1';
    quest.recordOutcome('stage_1', 'A clue was found.', 42, ids[0]);
    const view = JSON.stringify(quest.toPlayerView());
    assert.match(view, /Ask a witness/);
    for (const secret of ['Secret middle', 'Secret finale', 'The witness lies', 'Descend']) assert.ok(!view.includes(secret));
    const saved = JSON.parse(JSON.stringify(MainQuest.serializeAll()));
    MainQuest.loadAll(saved);
    const restored = MainQuest.getById(quest.id);
    assert.deepEqual(restored.currentStage.substages.map(item => item.id), ids);
    assert.equal(restored.currentQuestStep.questId, 'quest_1');
    assert.deepEqual(restored.outcomeLog[0], { stageId: 'stage_1', substageId: ids[0], summary: 'A clue was found.', worldMinute: 42 });
    restored.replanFutureSubstages([
        { title: 'New trail', outline: 'Follow a new lead.', exitCondition: 'Lead found.' },
        { title: 'New end', outline: 'Reach the bells.' }
    ]);
    assert.deepEqual(restored.currentStage.substages.map(item => item.id), ids);
    assert.equal(restored.currentSubstage.title, 'Gather clues');
    assert.equal(restored.currentStage.substages[2].exitCondition, restored.currentStage.exitCondition);
    assert.throws(() => restored.replanFutureSubstages([]), /exactly 2 replacement/);
});

test('one-to-one or absent substage ranges retain legacy stage quest behavior', () => {
    const quest = new MainQuest(record({ substageRange: { min: 1, max: 1 } }));
    assert.equal(quest.usesSubstages, false);
    assert.equal(quest.currentQuestStep, quest.currentStage);
    MainQuest.clear();
    const legacy = new MainQuest(record());
    assert.equal(legacy.usesSubstages, false);
    assert.equal(legacy.currentQuestStep, legacy.currentStage);
});

test('ordinary quest persists its optional substage link and rejects an orphan link', () => {
    Quest.clear();
    const quest = new Quest({ name: 'Child quest', originLocationLevel: 1, relativeLevel: 0, questLineId: 'mquest_x', stageId: 'stage_1', substageId: 'substage_1' });
    const json = quest.toJSON();
    Quest.clear();
    assert.equal(Quest.fromJSON(json).substageId, 'substage_1');
    assert.throws(() => new Quest({ name: 'Orphan', originLocationLevel: 1, relativeLevel: 0, substageId: 'substage_1' }), /questLineId and stageId/);
    Quest.clear();
});
