'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Events = require('../Events.js');
const { runPostEventQuestAndMaintenance } = require('../PlayerTurnPostEventPhases.js');

for (const signaled of [false, true]) test(`post-event quest observes completed event and need changes before maintenance; signaled=${signaled}`, async () => {
    const previousRun = Events.runQuestChecks;
    const previousCounters = Events.getMaintenancePromptTurnCounters();
    const state = { item: 'before', need: 0, events: [] };
    const result = { structured: { parsed: { any_quest_objectives_completed: signaled } } };
    try {
        Events.hydrateMaintenancePromptTurnCounters({ questCheckTurnCounter: 3 });
        // Represent two awaited native event handlers, including need-bar application.
        await Promise.resolve().then(() => { state.item = 'after'; state.events.push('event'); });
        await Promise.resolve().then(() => { state.need = 7; state.events.push('need'); });
        Events.runQuestChecks = async options => {
            assert.equal(state.item, 'after');
            assert.equal(state.need, 7);
            state.events.push(options?.bypassInterval ? 'forced' : 'quest');
            return signaled && !options?.bypassInterval ? null : '<quests/>';
        };
        const questResult = await runPostEventQuestAndMaintenance({
            eventResult: result, questChecks: Events,
            runMaintenance: async () => { state.events.push('regular'); state.events.push('faction'); }
        });
        assert.equal(questResult, '<quests/>');
        assert.deepEqual(state.events, signaled ? ['event', 'need', 'quest', 'forced', 'regular', 'faction'] : ['event', 'need', 'quest', 'regular', 'faction']);
        assert.equal(Events.getMaintenancePromptTurnCounters().questCheckTurnCounter, signaled ? 0 : 3);
    } finally { Events.runQuestChecks = previousRun; Events.hydrateMaintenancePromptTurnCounters(previousCounters); }
});

test('existing same-turn result suppresses a signaled second quest request', async () => {
    const original = Events.runQuestChecks, counters = Events.getMaintenancePromptTurnCounters();
    let calls = 0, maintenance = 0;
    try {
        Events.runQuestChecks = async () => { calls++; return '<quests/>'; };
        const eventResult = { structured: { parsed: { any_quest_objectives_completed: true } } };
        assert.equal(await runPostEventQuestAndMaintenance({ eventResult, questChecks: Events, runMaintenance: async () => { maintenance++; } }), '<quests/>');
        assert.equal(calls, 1);
        assert.equal(maintenance, 1);
    } finally { Events.runQuestChecks = original; Events.hydrateMaintenancePromptTurnCounters(counters); }
});

test('recoverable quest failure runs deferred maintenance once; fatal failure skips it', async () => {
    const failure = new Error('quest transport failed');
    const calls = [];
    const service = { runQuestChecks: async () => { calls.push('quest'); throw failure; }, eventResultIndicatesAnyQuestObjectivesCompleted: () => false, resolveEventSignaledQuestCheck: async () => null };
    const options = { eventResult: {}, questChecks: service, runMaintenance: async () => { calls.push('regular'); calls.push('faction'); } };
    await assert.rejects(runPostEventQuestAndMaintenance(options), error => error === failure);
    assert.deepEqual(calls, ['quest', 'regular', 'faction']);
    calls.length = 0;
    await assert.rejects(runPostEventQuestAndMaintenance({ ...options, shouldSkipMaintenanceOnError: () => true }), error => error === failure);
    assert.deepEqual(calls, ['quest']);
});

test('failed signaled retry is reported once and does not block maintenance', async () => {
    const failure = new Error('signaled quest failed'), calls = [];
    const service = { runQuestChecks: async () => null, eventResultIndicatesAnyQuestObjectivesCompleted: () => true, resolveEventSignaledQuestCheck: async () => { calls.push('forced'); throw failure; } };
    const value = await runPostEventQuestAndMaintenance({ eventResult: {}, questChecks: service,
        onSignaledQuestCheckError: error => { assert.equal(error, failure); calls.push('reported'); },
        runMaintenance: async () => calls.push('maintenance') });
    assert.equal(value, null);
    assert.deepEqual(calls, ['forced', 'reported', 'maintenance']);
});
