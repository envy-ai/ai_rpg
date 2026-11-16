const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Location = require('../Location.js');

test('live location edit publishes after commit, while construction and invalid status do not', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const events = [];
    Globals.contextPublicationReady = true; Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = input => events.push(input);
    let location;
    try {
        location = new Location({ id: 'location_context_fixture', name: 'Docks', description: 'Old.', regionId: 'region_1', checkRegionId: false });
        assert.deepEqual(events, []);
        assert.equal(location.addStatusEffect({}), null);
        assert.deepEqual(events, []);
        location.description = 'New.';
        assert.equal(location.description, 'New.');
        assert.equal(events[0], 'capture');
        assert.equal(events[1].changes[0].projection, 'location');
        assert.equal(events[1].changes[0].set[0].path, 'description');
        assert.equal(events[2], 'release');
    } finally {
        if (location) Location.removeFromIndex(location);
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
