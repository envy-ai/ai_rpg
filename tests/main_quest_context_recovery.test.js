const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('native MainQuest observer retains accepted guidance on operation and append failures', async () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('const pendingMainQuestContextNotifications = new WeakMap();');
    const end = source.indexOf('\n        const mainQuestRuntime =', start);
    assert.ok(start >= 0 && end > start);
    const owner = { runtimeGeneration: 'world_1' }, active = { id: 'quest_1', text: 'Old guidance' };
    const failure = new Error('later prose failed'); let attempts = 0, mutations = 0; const sent = [];
    const Globals = { contextPublicationReady: true, getTurnPromptContext: () => owner,
        captureContextBeforeChange: () => 'capture', releaseContextBeforeChange() {}, releaseSettledContextOperationReceipt() {},
        queueContextUpdate: input => { sent.push(input); if (++attempts === 1) throw new Error('append fault'); } };
    const context = { Globals, MainQuest: { getActive: () => active }, IdGenerator: { nextSequential: () => 'main_op' },
        scope: { renderMainQuestContext: () => active.text }, WeakMap, Set, Error, AggregateError };
    vm.runInNewContext(`${source.slice(start, end)}\nglobalThis.observe = withMainQuestContextUpdates; globalThis.retry = retryPendingMainQuestContextNotifications;`, context);
    await assert.rejects(context.observe(async () => { mutations++; active.text = 'Accepted guidance'; throw failure; }), error => error instanceof AggregateError && error.cause === failure);
    assert.equal(active.text, 'Accepted guidance');
    context.retry();
    assert.equal(sent.length, 2); assert.equal(sent[0], sent[1]);
    assert.equal(sent[1].changes[0].text, 'Accepted guidance');
    assert.equal(mutations, 1);
    assert.equal(context.retry(), 0);
});

test('ending reward host completes the indexed canonical quest objective through native processing', async () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('async function completeMainQuestEndingReward(');
    const end = source.indexOf('\n        const pendingMainQuestContextNotifications', start);
    assert.ok(start >= 0 && end > start);
    const quest = { id: 'q_reward', name: 'Reward', questLineId: 'm1', objectives: [{}], rewardClaimed: false };
    const other = { id: 'q_other' };
    const mainQuest = { id: 'm1', title: 'Story', endingRewardQuestId: quest.id };
    const player = { getQuestById: id => id === quest.id ? quest : null, getQuestByIndex: i => [other, quest][i] };
    let received;
    const context = {
        currentPlayer: player, scope: { assertRewardGameplayCurrent() {} },
        getCurrentPlayerLocation: () => ({ id: 'loc' }), findRegionByLocationId: () => null,
        Events: { async processQuestObjectiveCompletionEntries(entries, state) { received = entries; quest.rewardClaimed = true; state.questCompletionErrors = []; state.questCompletionRewards = []; } },
        Error
    };
    vm.runInNewContext(`${source.slice(start, end)}\nglobalThis.complete = completeMainQuestEndingReward;`, context);
    await context.complete({ mainQuest, quest, stageOutcome: 'The threat ended.' });
    assert.equal(received.length, 1);
    assert.equal(received[0].questIndex, 2);
    assert.equal(received[0].objectiveIndex, 1);
    assert.equal(received[0].statusReason, 'The threat ended.');
});
