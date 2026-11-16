'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict');
const Presentation = require('../RewardEventPresentation'); const Ownership = require('../CharacterOwnershipService');

test('public event envelopes and summary rows project committed receipts without private evidence', () => {
    const target = { id: 'loc1', name: 'House' }; const actor = { id: 'p1', name: 'Hero', health: 10 };
    const service = new Ownership({ getLocation: () => target, getCharacter: () => actor, now: () => '2026-01-01T00:00:00Z' });
    const receipt = service.commit(service.prepareGain({ targetKind: 'location', targetId: target.id, recipientCharacterId: actor.id, operationId: 'owner-op', source: { source: 'event', reason: 'Private reason', passage: 'Secret passage' } }));
    const favor = { operationId: 'favor-op', requestFingerprint: 'fingerprint', outcome: 'granted', providerKind: 'individual', providerId: 'npc1', providerName: 'Healer', beneficiaryCharacterId: actor.id, beneficiaryName: actor.name, favorId: 'favor1', favorName: 'Aid', source: { reason: 'Private favor evidence' }, definition: { hidden: 'secret definition' } };
    const original = structuredClone(receipt); const envelope = { ownershipChanges: [receipt, receipt], followupResults: [{ eventChecks: { individualFavorChanges: [favor, favor] } }] };
    const safe = Presentation.publicEventResult(envelope); assert.equal(safe.ownershipChanges.length, 1); assert.equal(safe.followupResults[0].eventChecks.individualFavorChanges.length, 1);
    assert.doesNotMatch(JSON.stringify(safe), /Secret passage|Private reason|Private favor evidence|secret definition/); assert.deepEqual(receipt, original);
    const rows = Presentation.summaryRows({ ownershipChanges: [receipt], individualFavorChanges: [favor] });
    assert.equal(rows.length, 2); assert.match(rows[0].text, /Hero gained.*House/); assert.match(rows[1].text, /repeatable access.*Aid/);
    assert.doesNotMatch(JSON.stringify(rows), /Secret passage|Private reason|Private favor evidence|secret definition/);
    const copy = Presentation.copyChanges({}, { ownershipChanges: [receipt, receipt], individualFavorChanges: [favor] });
    assert.equal(copy.ownershipChanges.length, 1); assert.equal(copy.locationRefreshRequested, true);
    assert.throws(() => Presentation.safeOwnershipChanges([receipt, { ...receipt, targetName: 'Different' }]), /conflicting historical results/);
    assert.throws(() => Presentation.publicEventResult({ npcTurns: {} }), /must be a list/);
});
