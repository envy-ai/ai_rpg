const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const MysteryThread = require('../MysteryThread.js');

test('mystery update validates all fields before state or notification changes', () => {
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const thread = new MysteryThread({ id: 'mystery_fixture', name: 'Signal', status: 'active', summary: 'Old.', constraints: ['Known'] });
    const events = [];
    Globals.contextPublicationReady = true; Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'capture'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = input => events.push(input);
    try {
        assert.throws(() => thread.applyUpdate({ summary: 'Changed.', status: 'invalid' }), /status/);
        assert.throws(() => thread.applyUpdate({ summary: 'Changed.', constraints: [false] }), /constraints/);
        assert.equal(thread.summary, 'Old.');
        assert.deepEqual(thread.constraints, ['Known']);
        assert.deepEqual(events, []);
        thread.applyUpdate({ summary: 'New.' });
        assert.equal(thread.summary, 'New.');
        assert.equal(events[0], 'capture');
        assert.equal(events[1].changes[0].projection, 'mystery');
        assert.equal(events[2], 'release');
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        MysteryThread.clear();
    }
});

test('attached box edits publish their thread and invalid keys leave both unchanged', () => {
    const MysteryBox = require('../MysteryBox.js');
    const old = { ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const box = new MysteryBox({ id: 'box_fixture', name: 'Box', text: 'Old clue.' });
    const thread = new MysteryThread({ id: 'thread_fixture', name: 'Signal', status: 'active', boxIds: [box.id] });
    const events = [];
    Globals.contextPublicationReady = true; Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = input => events.push(input);
    try {
        assert.throws(() => box.applyUpdate({ text: 'Changed.', keys: [false] }), /keys/);
        assert.equal(box.text, 'Old clue.');
        assert.deepEqual(events, []);
        box.applyUpdate({ text: 'New clue.' });
        assert.equal(box.text, 'New clue.');
        assert.equal(events[1].changes[0].projection, 'mystery');
        assert.equal(events[1].changes[0].id, thread.id);
        events.length = 0;
        box.markResolved();
        assert.equal(box.resolved, true);
        assert.equal(events[1].changes[0].id, thread.id);
    } finally {
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.owner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        MysteryThread.clear(); MysteryBox.clear();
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
