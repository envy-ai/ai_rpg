const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Effects = require('../TechniqueUtilityEffects.js');

test('world clock retains committed time and expiry when publication fails, then retries before another advance', () => {
    const names = ['contextPublicationReady', 'getTurnPromptContext', 'captureContextBeforeChange', 'releaseContextBeforeChange', 'queueContextUpdate',
        'ensureWorldTimeInitialized', 'getWorldTimeContext', 'getTimeConfig', 'getTotalWorldMinutes', 'syncWorldTimeToPlayer', 'worldTime'];
    const old = Object.fromEntries(names.map(name => [name, Globals[name]]));
    const oldExpire = Effects.expireDue;
    const events = [];
    Globals.rotateContextRuntime('world_1', { projectChange: () => ({ components: [] }) });
    Globals.contextPublicationReady = true;
    Globals.worldTime = { dayIndex: 0, timeMinutes: 10 };
    Globals.ensureWorldTimeInitialized = () => {};
    Globals.getTimeConfig = () => ({ cycleLengthMinutes: 1440 });
    Globals.getTotalWorldMinutes = () => Globals.worldTime.dayIndex * 1440 + Globals.worldTime.timeMinutes;
    Globals.getWorldTimeContext = () => ({ ...Globals.worldTime, segment: 'day' });
    Globals.syncWorldTimeToPlayer = () => {};
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    let sends = 0;
    Globals.queueContextUpdate = input => { events.push(`publish:${input.operationVersion}`); if (++sends === 1) throw new Error('publish failed'); };
    Effects.expireDue = value => events.push(`expire:${value}`);
    try {
        assert.equal(Globals.advanceTime(0).advancedMinutes, 0);
        assert.deepEqual(events, []);
        assert.throws(() => Globals.advanceTime(5), /committed|publish failed/);
        assert.equal(Globals.worldTime.timeMinutes, 15);
        assert.deepEqual(events, ['capture', 'publish:1', 'expire:15']);
        Globals.advanceTime(1);
        assert.equal(Globals.worldTime.timeMinutes, 16);
        assert.deepEqual(events, ['capture', 'publish:1', 'expire:15', 'publish:1', 'release', 'capture', 'publish:2', 'release', 'expire:16']);
    } finally {
        for (const name of names) Globals[name] = old[name];
        Effects.expireDue = oldExpire;
    }
});

test('direct elapsed-time assignment captures and publishes current conditions after mutation', () => {
    const names = ['contextPublicationReady', 'captureContextBeforeChange', 'releaseContextBeforeChange', 'queueContextUpdate',
        'ensureWorldTimeInitialized', 'getTimeConfig', 'worldTime', 'currentPlayer'];
    const old = Object.fromEntries(names.map(name => [name, Globals[name]]));
    const events = [];
    Globals.rotateContextRuntime('world_2', { projectChange: () => ({ components: [] }) });
    Globals.contextPublicationReady = true;
    Globals.currentPlayer = { id: 'player_1', elapsedTime: 10, currentVehicle: { name: 'Ferry' } };
    Globals.worldTime = { dayIndex: 0, timeMinutes: 10 };
    Globals.ensureWorldTimeInitialized = () => {};
    Globals.getTimeConfig = () => ({ cycleLengthMinutes: 1440 });
    Globals.captureContextBeforeChange = () => { events.push(['capture', Globals.worldTime.timeMinutes]); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push(['release']);
    Globals.queueContextUpdate = input => { events.push(['publish', Globals.worldTime.timeMinutes, input.changes[0].projection]);
        assert.ok(input.changes.some(change => change.projection === 'world' && change.id === 'world' && change.set.some(field => field.path === 'vehicle')));
        assert.ok(input.changes.some(change => change.projection === 'rights' && change.set.some(field => field.path === 'repeatableFavors'))); };
    try {
        Globals.elapsedTime = 15;
        assert.equal(Globals.currentPlayer.elapsedTime, 15);
        assert.deepEqual(events, [['capture', 10], ['publish', 15, 'world'], ['release']]);
    } finally { for (const name of names) Globals[name] = old[name]; }
});
