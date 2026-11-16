'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Player = require('../Player.js');
const Globals = require('../Globals.js');
const Location = require('../Location.js');
const Region = require('../Region.js');
const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');

const definitions = `
need_bars:
  rest:
    name: Rest
    player: true
    party: true
    non_party: true
    min: 0
    max: 100
    initial: 50
    effect_thresholds:
      0:
        name: Exhausted
        sentence: "%CHARACTER% is exhausted."
        status_effects:
          exhausted:
            name: Exhausted
            description: Exhaustion weakens strength and stamina.
            attributes:
              strength:
                percent_modifier: -10
            need_bar_maximums:
              stamina:
                percent_modifier: -10
      50:
        name: Rested
        sentence: "%CHARACTER% is rested."
      100:
        name: Fully Rested
        sentence: "%CHARACTER% is fully rested."
        status_effects:
          rested:
            name: Rested
            description: Rest improves strength and stamina.
            attributes:
              strength:
                percent_modifier: 5
            need_bar_maximums:
              stamina:
                percent_modifier: 5
  stamina:
    name: Stamina
    player: true
    party: true
    non_party: true
    min: 0
    max: 1000
    initial: 500
    change_per_minute: 50
  food:
    name: Food
    player: true
    party: true
    non_party: true
    min: 0
    max: 100
    initial: 0
    effect_thresholds:
      0:
        name: Hungry
        sentence: "%CHARACTER% is hungry."
        status_effects:
          hunger:
            name: Hungry
            description: Hunger lowers strength.
            attributes:
              strength:
                percent_modifier: -10
      50:
        name: Satisfied
        sentence: "%CHARACTER% is satisfied."
`;

function fixture(run) {
    return withTempPlayerEnvironment({ prefix: 'need-level-effects-', manageWorldTime: true,
        attributes: [{ id: 'strength', label: 'Strength', default: 10 }], needBarsYaml: definitions }, run);
}
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('need threshold change rolls back without publication and publishes only after successful world mutation', () => fixture(() => {
    const actor = new Player({ id: 'need-context-rollback', name: 'Need Tester', attributes: { strength: 10 } });
    const previous = { player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate,
        installed: Globals.isContextEntityInstalled };
    Globals.currentPlayer = actor; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    const events = [];
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'capture'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = input => events.push(input);
    try {
        Globals.isContextEntityInstalled = () => false;
        actor.setNeedBarValue('rest', 0);
        assert.equal(events.length, 0);
        actor.setNeedBarValue('rest', 50);
        Globals.isContextEntityInstalled = () => true;
        assert.throws(() => Player.withNeedBarWorldMutation(() => {
            actor.setNeedBarValue('rest', 0);
            assert.equal(actor.getNeedBarValue('rest'), 0);
            throw new Error('rollback threshold');
        }, { settle: false }), /rollback threshold/);
        assert.equal(actor.getNeedBarValue('rest'), 50);
        assert.equal(actor.getStatusEffects().some(effect => effect.needBarSource?.barId === 'rest'), false);
        assert.equal(events.some(event => typeof event === 'object'), false);
        events.length = 0;
        assert.throws(() => actor.withNeedBarMutation(() => {
            actor.setNeedBarValue('rest', 0);
            throw new Error('actor rollback');
        }, { settle: false }), /actor rollback/);
        assert.equal(actor.getNeedBarValue('rest'), 50);
        assert.equal(events.some(event => typeof event === 'object'), false);
        events.length = 0;
        Player.withNeedBarWorldMutation(() => actor.setNeedBarValue('rest', 0), { settle: false });
        assert.equal(actor.getNeedBarValue('rest'), 0);
        assert.equal(actor.getStatusEffects().some(effect => effect.needBarSource?.barId === 'rest'), true);
        const publications = events.filter(event => typeof event === 'object');
        assert.equal(publications.length, 1);
        const paths = publications[0].changes.flatMap(change => change.set?.map(field => field.path) || []);
        assert.ok(paths.includes('needs') && paths.includes('statusEffects'), JSON.stringify(paths));
    } finally {
        Globals.currentPlayer = previous.player; Globals.contextPublicationReady = previous.ready; Globals.getTurnPromptContext = previous.owner;
        Globals.captureContextBeforeChange = previous.capture; Globals.releaseContextBeforeChange = previous.release; Globals.queueContextUpdate = previous.queue;
        Globals.isContextEntityInstalled = previous.installed;
    }
}));

test('need-level effects switch at boundaries, stack, and never enter intrinsic saves', () => fixture(() => {
    const actor = new Player({ id: 'need-level-bands', name: 'Need Tester', attributes: { strength: 10 } });
    actor.setNeedBarValue('rest', 49.999);
    const effects = actor.getStatusEffects().filter(effect => effect.needBarSource);
    assert.deepEqual(effects.map(effect => effect.needBarSource.barId).sort(), ['food', 'rest']);
    assert.equal(actor.getModifiedAttribute('strength'), 8);
    assert.deepEqual(actor.toJSON().statusEffects, []);
    actor.setNeedBarValue('rest', 50);
    assert.deepEqual(actor.getStatusEffects().filter(effect => effect.needBarSource).map(effect => effect.needBarSource.barId), ['food']);
    assert.equal(actor.getModifiedAttribute('strength'), 9);
    actor.setNeedBarValue('food', 50);
    actor.setNeedBarValue('rest', 100);
    assert.equal(actor.getModifiedAttribute('strength'), 10.5);
    assert.equal(actor.getStatusEffects().filter(effect => effect.needBarSource).length, 1);
}));

test('need capacities preserve exact fill percentage, while fixed spending and recovery stay in units', () => fixture(() => {
    const actor = new Player({ id: 'need-capacity-ratio', name: 'Need Tester', attributes: { strength: 10 } });
    actor.setNeedBarValue('stamina', 372.5);
    actor.setNeedBarValue('rest', 0);
    near(actor.getNeedBarValue('stamina'), 335.25);
    near(actor.getNeedBars().find(bar => bar.id === 'stamina').max, 900);
    actor.setNeedBarValue('stamina', actor.getNeedBarValue('stamina') - 12.5);
    near(actor.getNeedBarValue('stamina'), 322.75);
    actor.setNeedBarValue('rest', 100);
    near(actor.getNeedBarValue('stamina'), 322.75 / 900 * 1050);
    near(actor.getNeedBars().find(bar => bar.id === 'stamina').max, 1050);
}));

test('need-level sources are inactive when their bar is inapplicable and restore without duplication', () => fixture(() => {
    const actor = new Player({ id: 'need-inactive', name: 'Need Tester', attributes: { strength: 10 } });
    assert.equal(actor.getStatusEffects().filter(effect => effect.needBarSource?.barId === 'food').length, 1);
    actor.setNeedBarApplicability({ food: false });
    assert.equal(actor.getStatusEffects().filter(effect => effect.needBarSource?.barId === 'food').length, 0);
    actor.setNeedBarApplicability({ food: true });
    assert.ok(actor.getStatusEffects().filter(effect => effect.needBarSource?.barId === 'food').length <= 1);
    assert.deepEqual(actor.toJSON().statusEffects, []);
}));

test('location capacity changes preserve all local actors and invalid capacities roll back atomically', () => fixture(() => {
    Location.clear();
    try {
        new Region({ id: 'fixture-region', name: 'Fixture Region', description: 'A test region.' });
        const location = new Location({ id: 'need-capacity-room', regionId: 'fixture-region', name: 'Capacity Room', description: 'A test room.' });
        const first = new Player({ id: 'capacity-first', name: 'First' });
        const second = new Player({ id: 'capacity-second', name: 'Second', isNPC: true });
        first.setLocation(location); second.setLocation(location);
        first.setNeedBarValue('stamina', 372.5); second.setNeedBarValue('stamina', 250);
        location.setStatusEffects([{ name: 'Restful room', description: 'More stamina.', duration: -1, needBarMaximums: [{ name: 'stamina', percentModifier: 10 }] }]);
        near(first.getNeedBarValue('stamina'), 409.75);
        near(second.getNeedBarValue('stamina'), 275);
        const before = { location: location.getStatusEffects(), first: first.toJSON(), second: second.toJSON() };
        assert.throws(() => location.setStatusEffects([{ name: 'Broken room', description: 'Invalid capacity.', duration: -1, needBarMaximums: [{ name: 'stamina', percentModifier: -100 }] }]), /stamina.*(?:maximum|capacity|range)/i);
        assert.deepEqual(location.getStatusEffects(), before.location);
        assert.deepEqual(first.toJSON(), before.first);
        assert.deepEqual(second.toJSON(), before.second);
    } finally {
        Location.clear();
        Region.clear();
    }
}));

test('legacy health without a saved maximum reconstructs its pre-need ratio; invalid references fail', () => fixture(() => {
    const actor = new Player({ id: 'legacy_health', name: 'Legacy Health', attributes: { strength: 10 } });
    const saved = actor.toJSON();
    saved.health = 10;
    delete saved.maxHealth;
    delete saved.derivedNeedRatesAppliedAt;
    for (const bar of saved.needBars) { delete bar.baseMin; delete bar.baseMax; delete bar.baseCapacity; }
    Player.clearRuntimeRegistries();
    const restored = Player.fromJSON(saved);
    near(restored.maxHealth, 19);
    near(restored.health, 9.5);
    const invalid = structuredClone(saved);
    invalid.id = 'invalid_health'; invalid.maxHealth = 0;
    assert.throws(() => Player.fromJSON(invalid), /maxHealth.*missing or invalid/i);
    const newFormatMissing = structuredClone(saved);
    newFormatMissing.id = 'new_missing_health'; newFormatMissing.derivedNeedRatesAppliedAt = 0;
    assert.throws(() => Player.fromJSON(newFormatMissing), /maxHealth.*missing or invalid/i);
}));

test('saved effective bounds round-trip exactly; missing new-format bounds fail without guessing', () => fixture(() => {
    const actor = new Player({ id: 'need_roundtrip', name: 'Roundtrip', attributes: { strength: 10 } });
    actor.setNeedBarValue('rest', 0);
    actor.setNeedBarValue('stamina', 333.125);
    actor.setHealth(actor.maxHealth * 0.3725);
    const saved = actor.toJSON();
    const sources = actor.getStatusEffects().filter(effect => effect.needBarSource).map(effect => effect.id).sort();
    Player.clearRuntimeRegistries();
    const restored = Player.fromJSON(saved);
    near(restored.getNeedBarValue('stamina'), 333.125);
    near(restored.getNeedBars().find(bar => bar.id === 'stamina').max, 900);
    near(restored.health, saved.health);
    assert.deepEqual(restored.getStatusEffects().filter(effect => effect.needBarSource).map(effect => effect.id).sort(), sources);
    const malformed = structuredClone(saved);
    malformed.id = 'missing_reference_bounds';
    const stamina = malformed.needBars.find(bar => bar.id === 'stamina');
    delete stamina.min; delete stamina.max;
    assert.throws(() => Player.fromJSON(malformed), error => error.code === 'NEED_BAR_STATE_INVALID' && /stamina.*min\/max/i.test(error.message));
}));

test('saved finite out-of-reference health warns and preserves its ratio on direct and deferred restore', () => fixture(() => {
    const actor = new Player({ id: 'warning_source', name: 'Warning Source', attributes: { strength: 10 } });
    const saved = actor.toJSON();
    Player.clearRuntimeRegistries();
    const warnings = [];
    const above = Player.fromJSON({ ...saved, id: 'above_reference', name: 'Above Reference', health: 30, maxHealth: 20 }, { loadWarnings: warnings });
    near(above.health, 30 / 20 * above.maxHealth);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].code, 'HEALTH_OUTSIDE_SAVED_REFERENCE');
    assert.equal(warnings[0].field, 'players.above_reference.health');
    assert.equal(warnings[0].savedHealth, 30);
    assert.equal(warnings[0].savedMaxHealth, 20);
    near(warnings[0].loadedHealth, above.health);
    const deferredWarnings = [];
    const negative = Player.fromJSON({ ...saved, id: 'negative_reference', name: 'Negative Reference', health: -4, maxHealth: 20 }, { deferNeedBarFinalization: true });
    const valid = Player.fromJSON({ ...saved, id: 'normal_reference', name: 'Normal Reference', health: 10, maxHealth: 20 }, { deferNeedBarFinalization: true });
    assert.strictEqual(Player.finalizeNeedBarStateAfterWorldRestore(deferredWarnings), deferredWarnings);
    near(negative.health, -4 / 20 * negative.maxHealth);
    near(valid.health, 10 / 20 * valid.maxHealth);
    assert.deepEqual(deferredWarnings.map(w => w.actorId), ['negative_reference']);
    assert.equal(deferredWarnings[0].savedHealth, -4);
    for (const health of [NaN, Infinity, -Infinity]) {
        assert.throws(() => Player.fromJSON({ ...saved, id: `bad_${String(health)}`, health, maxHealth: 20 }), /health.*finite|finite.*health/i);
    }
    assert.throws(() => Player.fromJSON({ ...saved, id: 'bad_saved_max', health: 1, maxHealth: 0 }), /maxHealth.*invalid/i);
}));

test('world finalization rolls back all actors and publishes no warnings on a fatal saved reference', () => fixture(() => {
    const actor = new Player({ id: 'atomic_source', name: 'Atomic Source', attributes: { strength: 10 } });
    const saved = actor.toJSON();
    Player.clearRuntimeRegistries();
    const first = Player.fromJSON({ ...saved, id: 'atomic_warning', health: 30, maxHealth: 20 }, { deferNeedBarFinalization: true });
    const second = Player.fromJSON({ ...saved, id: 'atomic_invalid', health: 10, maxHealth: 0 }, { deferNeedBarFinalization: true });
    const before = [first, second].map(value => value.toJSON());
    const warnings = [{ code: 'EXISTING' }];
    assert.throws(() => Player.finalizeNeedBarStateAfterWorldRestore(warnings), /maxHealth.*invalid/i);
    assert.deepEqual(warnings, [{ code: 'EXISTING' }]);
    assert.deepEqual([first, second].map(value => value.toJSON()), before);
}));

// These fixtures replace the active owner; release receipts through that same fixture owner.
let savedContextReceiptRelease;
test.beforeEach(() => {
    const globals = require('../Globals.js');
    savedContextReceiptRelease = globals.releaseSettledContextOperationReceipt;
    globals.releaseSettledContextOperationReceipt = input => globals.getTurnPromptContext()?.releaseOperationReceipts?.([input.operationId]);
});
test.afterEach(() => { require('../Globals.js').releaseSettledContextOperationReceipt = savedContextReceiptRelease; });
