'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict');
const Events = require('../Events'); const Globals = require('../Globals'); const Ownership = require('../CharacterOwnershipService'); const PropertyEvents = require('../PropertyRewardEvents'); const Reprocessor = require('../EventReprocessor');

test('standard, TinyBrain and grouped ownership events preserve ordered commands and durable replay', () => {
    const player = { id: 'owner-p1', name: 'Hero', health: 10 }, npc = { id: 'owner-n1', name: 'Ally', health: 10, isNPC: true }, last = { id: 'owner-n2', name: 'Successor', health: 10, isNPC: true };
    const actors = new Map([player, npc, last].map(actor => [actor.id, actor])); const target = { id: 'owner-l1', name: 'House', controllingFactionId: 'faction-x' };
    const service = new Ownership({ getLocation: id => id === target.id ? target : null, getCharacter: id => actors.get(id), now: () => '2026-01-01T00:00:00Z' });
    const old = { service: Globals.characterOwnershipService, emit: Globals.emitToClient, assert: Globals.assertRewardGameplayCurrent };
    Globals.characterOwnershipService = service; Globals.emitToClient = () => {}; Globals.assertRewardGameplayCurrent = () => {};
    const xml = `<events><gainOwnership><targetKind>location</targetKind><targetId>${target.id}</targetId><recipientCharacterId>${player.id}</recipientCharacterId><reason>Deed awarded.</reason></gainOwnership><transferOwnership><targetKind>location</targetKind><targetId>${target.id}</targetId><recipientCharacterId>${npc.id}</recipientCharacterId><authority>owner-consent</authority><reason>Owner transferred it.</reason></transferOwnership></events>`;
    try {
        const grouped = PropertyEvents.parseRaw(xml, 'ownership');
        const standard = Events._parseXmlEventCheckResponse(xml).structured.parsed.ownership_change;
        const tiny = Events.parseTinyBrainEventXmlStage(xml, { stageId: 'ownership', allowedTags: ['gainOwnership', 'transferOwnership'] });
        const tinyParsed = Events._parseXmlEventCheckResponse(`<events>${tiny.value.xml}</events>`).structured.parsed.ownership_change;
        assert.deepEqual(standard, grouped); assert.deepEqual(tinyParsed, grouped); assert.deepEqual(grouped.map(row => row.command), ['gain', 'transfer']);
        const malformed = xml.replace('<targetId>owner-l1</targetId>', '<targetId><id>owner-l1</id></targetId>');
        assert.throws(() => Events.parseTinyBrainEventXmlStage(malformed, { stageId: 'ownership', allowedTags: ['gainOwnership', 'transferOwnership'] }), /targetId|scalar/);
        assert.throws(() => Events.parseTinyBrainEventXmlStage(xml, { sectionKind: 'between', stageId: 'ownership', allowedTags: ['gainOwnership', 'transferOwnership'] }), /not allowed|not permitted|section/i);
        const pass = { sourceEntryId: 'source-entry', eventSectionKind: 'origin', textToCheck: 'The deed was awarded then transferred.' };
        const context = {}; const results = Reprocessor.runPass(pass, () => PropertyEvents.applyOwnership(standard, context));
        assert.equal(results.length, 2); assert.equal(service.read(target).ownerCharacterId, npc.id); assert.equal(target.controllingFactionId, 'faction-x');
        assert.equal(Object.keys(pass.domainCommands).length, 1);
        service.commit(service.prepareTransfer({ targetKind: 'location', targetId: target.id, recipientCharacterId: last.id, source: { source: 'admin', reason: 'Later transfer.', authority: 'administrative' } }));
        actors.delete(npc.id);
        const replay = Reprocessor.runPass(pass, () => PropertyEvents.applyOwnership(grouped, {}));
        assert.deepEqual(replay, results); assert.equal(service.read(target).ownerCharacterId, last.id); assert.equal(target.controllingFactionId, 'faction-x');
        const destinationPass = { sourceEntryId: 'source-entry', eventSectionKind: 'destination', textToCheck: 'The successor gave it back.' };
        const destinationCommand = [{ command: 'transfer', targetKind: 'location', targetId: target.id, recipientCharacterId: player.id, authority: 'owner-consent', reason: 'Successor returned it.' }];
        const destination = Reprocessor.runPass(destinationPass, () => PropertyEvents.applyOwnership(destinationCommand, {}));
        assert.notEqual(destination[0].operationId, results[1].operationId); assert.equal(service.read(target).ownerCharacterId, player.id);
        assert.throws(() => Events.parseTinyBrainEventXmlStage(xml, { sectionKind: 'tracker', stageId: 'ownership', allowedTags: ['gainOwnership', 'transferOwnership'] }), /not allowed|not permitted|section/i);
        const altered = structuredClone(grouped); altered[0].reason = 'Changed evidence.';
        assert.throws(() => Reprocessor.runPass(pass, () => PropertyEvents.applyOwnership(altered, {})), /candidates changed/);
    } finally { Globals.characterOwnershipService = old.service; Globals.emitToClient = old.emit; Globals.assertRewardGameplayCurrent = old.assert; }
});

test('ownership retries publication after a committed notification failure without repeating the transfer', () => {
    const owner = { id: 'player_1', name: 'Hero', health: 10 };
    const target = { id: 'house_1', name: 'House' };
    const service = new Ownership({ getLocation: () => target, getCharacter: () => owner, now: () => '2026-01-01T00:00:00Z' });
    const old = { service: Globals.characterOwnershipService, player: Globals.currentPlayer,
        ready: Globals.contextPublicationReady, getOwner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    let calls = 0, releases = 0;
    Globals.characterOwnershipService = service;
    Globals.currentPlayer = owner;
    Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => 'capture';
    Globals.releaseContextBeforeChange = () => { releases++; };
    Globals.queueContextUpdate = input => { calls++; assert.equal(input.operationId, 'ownership_1'); if (calls === 1) throw new Error('notification failed'); };
    try {
        const command = { command: 'gain', targetKind: 'location', targetId: target.id, recipientCharacterId: owner.id,
            operationId: 'ownership_1', source: { source: 'admin', reason: 'Deed.', authority: 'administrative' } };
        service.prepareSequence([command]);
        assert.equal(calls, 0, 'simulation cannot publish');
        const prepared = service.prepareGain(command);
        assert.throws(() => service.commit(prepared), /committed.*notification failed/);
        assert.equal(service.read(target).ownerCharacterId, owner.id);
        assert.equal(service.read(target).revision, 1);
        service.commit(prepared);
        assert.equal(service.read(target).revision, 1);
        assert.equal(calls, 2);
        assert.equal(releases, 1);
    } finally {
        Globals.characterOwnershipService = old.service; Globals.currentPlayer = old.player;
        Globals.contextPublicationReady = old.ready; Globals.getTurnPromptContext = old.getOwner;
        Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
    }
});

test('failed ownership commit restores native state and releases before-capture without notification', () => {
    const owner = { id: 'player_1', name: 'Hero', health: 10 }, target = { id: 'house_1', name: 'House' };
    const service = new Ownership({ getLocation: () => target, getCharacter: () => owner, now: () => '2026-01-01T00:00:00Z' });
    const old = { service: Globals.characterOwnershipService, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        getOwner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    const events = [];
    Globals.characterOwnershipService = service; Globals.currentPlayer = owner; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = () => events.push('publish');
    try {
        const prepared = service.prepareGain({ targetKind: 'location', targetId: target.id, recipientCharacterId: owner.id,
            operationId: 'ownership_2', source: { source: 'admin', reason: 'Deed.', authority: 'administrative' } });
        assert.throws(() => service.commit(prepared, { writeResult: () => { throw new Error('receipt write failed'); } }), /receipt write failed/);
        assert.equal(service.read(target).ownerCharacterId, null);
        assert.equal(service.read(target).revision, 0);
        assert.deepEqual(events, ['capture', 'release']);
    } finally {
        Globals.characterOwnershipService = old.service; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.getOwner; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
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
