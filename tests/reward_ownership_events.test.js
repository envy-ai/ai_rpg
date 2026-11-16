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
