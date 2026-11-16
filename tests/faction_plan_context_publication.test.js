const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');

test('faction plan committed notification retries before another save; no-op needs no publication', () => {
    const old = { state: Globals.factionHousekeepingState, ready: Globals.contextPublicationReady,
        prepare: Globals.prepareFactionHousekeepingContext };
    Globals.rotateContextRuntime('faction_world', { projectChange: () => ({ components: [] }) });
    Globals.contextPublicationReady = true;
    Globals.factionHousekeepingState = { factionPlans: [], lastReviewedTurnId: null, lastReviewedTurnTimestamp: null };
    const events = []; let attempts = 0;
    Globals.prepareFactionHousekeepingContext = (before, after) => {
        if (JSON.stringify(before.factionPlans) === JSON.stringify(after.factionPlans)) return null;
        const plan = after.factionPlans[0].plan;
        return () => { events.push(plan); if (++attempts === 1) throw new Error('publication failed'); };
    };
    const state = { factionPlans: [{ factionRef: 'faction_1', role: 'ally', plan: 'Guard', awarenessConstraints: 'private', nextSteps: ['watch'] }] };
    try {
        Globals.setFactionHousekeepingState(null);
        assert.deepEqual(events, []);
        assert.throws(() => Globals.setFactionHousekeepingState(state), /publication failed/);
        assert.equal(Globals.getFactionHousekeepingState().factionPlans[0].plan, 'Guard');
        Globals.setFactionHousekeepingState(state);
        assert.deepEqual(events, ['Guard', 'Guard']);
    } finally {
        Globals.factionHousekeepingState = old.state; Globals.contextPublicationReady = old.ready; Globals.prepareFactionHousekeepingContext = old.prepare;
    }
});
