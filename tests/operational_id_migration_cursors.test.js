'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { migrateOperationalIds } = require('../OperationalIdMigration.js');
const DomainIdMigration = require('../DomainIdMigration.js');

test('migrated chat identities remain consistent with housekeeping and saved scene boundaries', () => {
    const first = 'e581178b-cd44-4f6c-95e2-a9b90266d5dd';
    const second = 'a2c66c12-8b4f-420f-a9fd-ea24e1d12cb1';
    const source = { chatHistory: [{ id: first, content: `Original prose ${first}` }, { id: second, content: 'Later prose' }],
        sceneSummaries: { scenes: [{ startEntryId: first, endEntryId: second, entryId: first, timestamp: '2026-11-08T10:00:00Z', summary: `Scene ${second}` }] },
        housekeeping: { lastHousekeepingTurnId: first, lastReviewedTurnId: second } };
    const migrated = migrateOperationalIds(source).serialized;
    const [newFirst, newSecond] = migrated.chatHistory.map(entry => entry.id);
    assert.match(newFirst, /^chat_\d+$/);
    assert.match(newSecond, /^chat_\d+$/);
    assert.notEqual(newFirst, newSecond);
    assert.equal(migrated.housekeeping.lastHousekeepingTurnId, newFirst);
    assert.equal(migrated.housekeeping.lastReviewedTurnId, newSecond);
    const scene = migrated.sceneSummaries.scenes[0];
    assert.equal(scene.startEntryId, newFirst);
    assert.equal(scene.endEntryId, newSecond);
    assert.equal(scene.entryId, newFirst);
    assert.equal(scene.timestamp, '2026-11-08T10:00:00Z');
    assert.equal(scene.summary, `Scene ${second}`);
    assert.equal(migrated.chatHistory[0].content, `Original prose ${first}`);
    assert.equal(source.chatHistory[0].id, first);
});

test('faction review migration preserves trigger identity and remaps exact source citations and faction references', () => {
    const turnId = 'e581178b-cd44-4f6c-95e2-a9b90266d5dd';
    const passageId = 'a2c66c12-8b4f-420f-a9fd-ea24e1d12cb1';
    const oldFactionId = 'legacy_faction';
    const triggerId = 'faction_trigger_234';
    const source = {
        factions: { [oldFactionId]: { id: oldFactionId, name: 'Harbor Watch' } },
        chatHistory: [{ id: turnId, content: 'Open the sluice.' }, { id: passageId, content: 'The guild knew the deadline.' }],
        metadata: { factionHousekeepingState: {
            factionPlans: [{ factionRef: oldFactionId, activities: [{
                id: triggerId,
                condition: `After the condition in [${passageId}] changes, and identifier_x${passageId} remains literal.`,
                role: 'Guard', plan: 'Watch the channel.', nextSteps: ['Send a lookout.'],
                awarenessConstraints: `See (${passageId}) and (${turnId}).`
            }] }],
            reviewedFactionIds: [oldFactionId],
            consumedStandingEvidence: { [oldFactionId]: [{ reference: passageId, turnId }] },
            lastReviewedTurnId: turnId
        } }
    };
    const { serialized, replacements } = DomainIdMigration.prepare(source);
    const newFactionId = replacements[oldFactionId];
    const newTurnId = replacements[turnId];
    const newPassageId = replacements[passageId];
    const state = serialized.metadata.factionHousekeepingState;
    assert.deepEqual(state.reviewedFactionIds, [newFactionId]);
    assert.deepEqual(state.consumedStandingEvidence, { [newFactionId]: [{ reference: newPassageId, turnId: newTurnId }] });
    assert.equal(state.lastReviewedTurnId, newTurnId);
    assert.equal(state.factionPlans[0].factionRef, newFactionId);
    assert.deepEqual(state.factionPlans[0].activities[0], {
        id: triggerId,
        condition: `After the condition in [${newPassageId}] changes, and identifier_x${passageId} remains literal.`,
        role: 'Guard', plan: 'Watch the channel.', nextSteps: ['Send a lookout.'],
        awarenessConstraints: `See (${newPassageId}) and (${newTurnId}).`
    });
});
