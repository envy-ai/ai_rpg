const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Tracker = require('../Tracker.js');

test('tracker preflight is atomic and failed publication retries the same accepted revision before removal', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const events = [];
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = input => { events.push(['capture', input.operationVersion]); return input.operationVersion; };
    Globals.releaseContextBeforeChange = token => events.push(['release', token]);
    let fail = true;
    Globals.queueContextUpdate = input => { events.push(['publish', input.operationVersion, input.changes]); if (fail) { fail = false; throw new Error('notification failed'); } };
    const tracker = new Tracker({ id: 'tracker_fixture', name: 'Fuse', type: 'countdown', value: '5 minutes',
        description: 'Time remaining.', lastUpdatedWorldMinute: 10, note: 'Stable.' });
    try {
        assert.throws(() => tracker.updateValue('4 minutes', { worldMinute: 11, countdownUntilWorldMinute: -1 }), /countdownUntilWorldMinute/);
        assert.throws(() => tracker.updateValue('4 minutes', { worldMinute: 11, note: {} }), /note/);
        assert.equal(tracker.value, '5 minutes');
        assert.equal(tracker.note, 'Stable.');
        assert.deepEqual(events, []);
        assert.throws(() => tracker.updateValue('4 minutes', { worldMinute: 11 }), /committed.*notification failed/);
        assert.equal(tracker.value, '4 minutes');
        Tracker.removeById(tracker.id);
        assert.equal(Tracker.getById(tracker.id), null);
        const publications = events.filter(entry => entry[0] === 'publish');
        assert.deepEqual(publications.map(entry => entry[1]), ['1', '1', '2']);
        assert.equal(publications[0][2][0].set.find(entry => entry.path === 'value').value, '4 minutes');
        assert.equal(publications[2][2][0].type, 'remove');
        assert.deepEqual(events.filter(entry => entry[0] === 'release').map(entry => entry[1]), ['1', '2']);
    } finally {
        Tracker.clear();
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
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
