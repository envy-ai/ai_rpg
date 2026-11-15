const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Player = require('../Player.js');
const Quest = require('../Quest.js');
const QuestConfirmationManager = require('../QuestConfirmationManager.js');
const Utils = require('../Utils.js');
const Events = require('../Events.js');
const Globals = require('../Globals.js');

const rootDir = path.join(__dirname, '..');

function withPlayerRegistryStub(run) {
    const previousGetById = Player.getById;
    const acceptedQuests = [];
    const player = {
        id: 'player-quest-test',
        addQuest(quest) {
            acceptedQuests.push(quest);
        },
        removeQuest(id) {
            const index = acceptedQuests.findIndex(quest => quest.id === id);
            if (index < 0) return false;
            acceptedQuests.splice(index, 1);
            return true;
        },
        getQuestById(id) {
            return acceptedQuests.find(quest => quest.id === id) || null;
        },
        getQuestByName(name) {
            return acceptedQuests.find(quest => quest.name === name) || null;
        }
    };
    Player.getById = id => id === player.id ? player : null;
    Quest.clear();
    return Promise.resolve()
        .then(() => run({ player, acceptedQuests }))
        .finally(() => {
            Quest.clear();
            Player.getById = previousGetById;
        });
}

test('pending quest offers serialize, hydrate, and can be accepted from another client', async () => {
    await withPlayerRegistryStub(async ({ player, acceptedQuests }) => {
        const manager = new QuestConfirmationManager({ timeoutMs: 1 });
        const offer = manager.requestConfirmation({
            playerId: player.id,
            requestId: 'turn-request-1',
            locationId: 'location-1',
            quest: {
                name: 'Repair the Beacon',
                description: 'Restore the mountaintop beacon.',
                secretNotes: 'The lens is cursed.',
                objectives: [{ description: 'Replace the lens.', optional: false, completed: false }],
                rewardItems: [{ name: 'Signal Lens', description: 'A polished spare lens.' }],
                rewardCurrency: 12,
                rewardXp: 30,
                originLocationLevel: 7,
                relativeLevel: -2
            },
            preview: {
                name: 'Repair the Beacon',
                description: 'Restore the mountaintop beacon.',
                objectives: [{ description: 'Replace the lens.', optional: false }],
                rewardItems: [{ name: 'Signal Lens', description: 'A polished spare lens.' }],
                rewardCurrency: 12,
                rewardXp: 30,
                originLocationLevel: 7,
                relativeLevel: -2
            }
        });
        manager.attachChatEntry(offer.confirmationId, { chatEntryId: 'chat-offer-1' });

        await new Promise(resolve => setTimeout(resolve, 5));
        assert.equal(manager.hasPending(), true, 'the legacy timeout option must not expire an offer');

        const restored = new QuestConfirmationManager();
        restored.hydratePending(manager.serializePending());
        assert.equal(restored.getPendingConfirmations()[0].chatEntryId, 'chat-offer-1');
        assert.equal(restored.getPendingConfirmations()[0].quest.level, 5);
        player.currentLocation = 'another-location';

        const result = restored.resolveConfirmation({
            confirmationId: offer.confirmationId,
            clientId: 'different-client',
            accepted: true
        });
        assert.equal(result.accepted, true);
        assert.equal(acceptedQuests.length, 1);
        assert.equal(acceptedQuests[0].name, 'Repair the Beacon');
        assert.equal(acceptedQuests[0].secretNotes, 'The lens is cursed.');
        assert.equal(acceptedQuests[0].originLocationLevel, 7);
        assert.equal(acceptedQuests[0].relativeLevel, -2);
        assert.equal(acceptedQuests[0].level, 5);
        assert.equal(restored.hasPending(), false);
        restored.resolveConfirmation({ confirmationId: offer.confirmationId, clientId: 'first-client', accepted: false });
        assert.equal(acceptedQuests.length, 0);
    });
});

test('same-player pending offers reuse the first normalized name without overwriting saved quest data', async () => {
    await withPlayerRegistryStub(({ player }) => {
        const originalGetById = Player.getById;
        const other = { id: 'second-player', getQuestByName: () => null, addQuest() {} };
        Player.getById = id => id === other.id ? other : originalGetById(id);
        try {
            const manager = new QuestConfirmationManager();
            const candidate = { name: 'Café  Repair', description: 'Original.', objectives: [{ description: 'First objective', optional: false }], rewardCurrency: 12, originLocationLevel: 1, relativeLevel: 0 };
            const original = manager.requestConfirmation({ playerId: player.id, requestId: 'turn-1', quest: candidate });
            manager.attachChatEntry(original.confirmationId, { chatEntryId: 'first-row' });
            const before = manager.serializePending();
            const duplicate = manager.requestConfirmation({ playerId: player.id, requestId: 'turn-2', quest: { ...candidate,
                name: '  CAFE\u0301  REPAIR ', description: 'Replacement.', objectives: [{ description: 'Different objective' }], rewardCurrency: 99 } });
            assert.equal(duplicate.confirmationId, original.confirmationId);
            assert.equal(duplicate.chatEntryId, 'first-row');
            assert.deepEqual(manager.serializePending(), before, 'duplicate cannot replace candidate, rewards, request or linkage');
            const references = [];
            const Events = require('../Events.js');
            Events.mergePendingQuestOfferReferences(references, [original]);
            Events.mergePendingQuestOfferReferences(references, [duplicate]);
            assert.equal(references.length, 1, 'event and follow-up references must not duplicate the same offer');
            const different = manager.requestConfirmation({ playerId: player.id, quest: { ...candidate, name: 'Different repair' } });
            assert.notEqual(different.confirmationId, original.confirmationId);
            assert.equal(Number(different.confirmationId.match(/\d+$/)[0]), Number(original.confirmationId.match(/\d+$/)[0]) + 1, 'reusing a pending offer does not allocate an ID');
            assert.notEqual(manager.requestConfirmation({ playerId: other.id, quest: candidate }).confirmationId, original.confirmationId);
            assert.equal(manager.getPendingConfirmations().length, 3);
            const restored = new QuestConfirmationManager();
            restored.hydratePending(manager.serializePending());
            assert.deepEqual(restored.serializePending(), manager.serializePending());
            restored.resolveConfirmation({ confirmationId: original.confirmationId, clientId: 'client', accepted: true });
            assert.equal(restored.getPendingConfirmations().length, 2);
        } finally { Player.getById = originalGetById; }
    });
});

test('legacy pending offer migration updates the public preview before acceptance', async () => {
    await withPlayerRegistryStub(({ player, acceptedQuests }) => {
        const manager = new QuestConfirmationManager();
        manager.hydratePending([{
            confirmationId: 'legacy-offer', playerId: player.id,
            quest: { name: 'Old Offer', objectives: [{ description: 'Find it' }], rewardXp: 0 },
            preview: { name: 'Old Offer', objectives: [{ description: 'Find it' }], rewardXp: 0 },
            createdAt: '2026-09-09T12:00:00.000Z'
        }]);
        const preview = manager.getPendingConfirmations()[0].quest;
        assert.equal(preview.level, 1);
        assert.equal(preview.rewardXp, 25);
        const saved = manager.serializePending();
        const again = new QuestConfirmationManager();
        again.hydratePending(saved);
        again.resolveConfirmation({ confirmationId: 'legacy-offer', clientId: 'client', accepted: true });
        assert.equal(acceptedQuests[0].level, 1);
        assert.equal(acceptedQuests[0].rewardXp, 25);
    });
});

test('declining a pending quest removes it without adding a quest', async () => {
    await withPlayerRegistryStub(({ player, acceptedQuests }) => {
        const manager = new QuestConfirmationManager();
        const offer = manager.requestConfirmation({
            playerId: player.id,
            quest: { name: 'Optional Errand', originLocationLevel: 1, relativeLevel: 0 }
        });
        const result = manager.resolveConfirmation({
            confirmationId: offer.confirmationId,
            clientId: 'client-2',
            accepted: false
        });
        assert.equal(result.accepted, false);
        assert.equal(acceptedQuests.length, 0);
        assert.equal(manager.hasPending(), false);
    });
});

test('decisions can be reversed across clients and saved state until sealed', async () => {
    await withPlayerRegistryStub(({ player, acceptedQuests }) => {
        const manager = new QuestConfirmationManager();
        const offer = manager.requestConfirmation({ playerId: player.id, quest: {
            name: 'Revisable', secretNotes: 'Private clue', originLocationLevel: 3, relativeLevel: 0,
            objectives: [{ description: 'Find the clue' }], rewardFactionReputation: { faction_1: 8 }
        } });
        const decide = (target, accepted, clientId = 'client-a') => target.resolveConfirmation({ confirmationId: offer.confirmationId, clientId, accepted });
        decide(manager, false);
        assert.equal(manager.hasPending(), false);
        assert.equal(acceptedQuests.length, 0);
        const accepted = decide(manager, true, 'client-b');
        const questId = accepted.questId;
        const objectiveId = acceptedQuests[0].objectives[0].id;
        assert.equal(acceptedQuests[0].secretNotes, 'Private clue');
        decide(manager, true);
        assert.equal(acceptedQuests.length, 1, 'repeating the same decision must not create a quest');
        decide(manager, false);
        assert.equal(acceptedQuests.length, 0);
        assert.equal(Quest.getById(questId), null);
        const restored = new QuestConfirmationManager();
        restored.hydratePending(manager.serializePending());
        assert.equal(restored.getConfirmation(offer.confirmationId).status, 'declined');
        assert.equal(restored.hasPending(), false);
        const acceptedAgain = decide(restored, true);
        assert.equal(acceptedAgain.questId, questId);
        assert.equal(acceptedQuests[0].objectives[0].id, objectiveId);
        assert.deepEqual(acceptedQuests[0].rewardFactionReputation, { faction_1: 8 });
        const acceptedRestored = new QuestConfirmationManager();
        acceptedRestored.hydratePending(restored.serializePending());
        assert.equal(acceptedRestored.getConfirmation(offer.confirmationId).status, 'accepted');
        decide(acceptedRestored, false, 'client-b');
        assert.equal(acceptedQuests.length, 0);
        decide(acceptedRestored, true);
        acceptedRestored.sealDecisions();
        assert.throws(() => decide(acceptedRestored, false), error => error?.code === 'QUEST_CONFIRMATION_RESOLVED');
        assert.equal(acceptedQuests.length, 1);
    });
});

test('a progressed accepted quest cannot be reversed or lose progress', async () => {
    await withPlayerRegistryStub(({ player, acceptedQuests }) => {
        const manager = new QuestConfirmationManager();
        const offer = manager.requestConfirmation({ playerId: player.id, quest: {
            name: 'Progressed', originLocationLevel: 1, relativeLevel: 0,
            objectives: [{ description: 'Finish' }]
        } });
        const decide = accepted => manager.resolveConfirmation({ confirmationId: offer.confirmationId, clientId: 'client', accepted });
        decide(true);
        const quest = acceptedQuests[0];
        quest.objectives[0].completed = true;
        assert.throws(() => decide(false), error => error.code === 'QUEST_CONFIRMATION_CHANGED' && /changed or progressed/i.test(error.message));
        assert.equal(acceptedQuests[0], quest);
        assert.equal(quest.objectives[0].completed, true);
        assert.equal(manager.getConfirmation(offer.confirmationId), null);
    });
});

test('objective progress seals its quest before mutation, while invalid entries do not', async () => {
    const original = Globals.sealQuestOfferDecisions;
    const calls = [];
    const quest = new Quest({ name: 'Progress boundary', originLocationLevel: 1, relativeLevel: 0,
        objectives: [{ description: 'Optional', optional: true }, { description: 'Required' }] });
    try {
        Globals.sealQuestOfferDecisions = ({ questId }) => {
            calls.push(questId);
            assert.equal(quest.objectives[0].completed, false);
        };
        const player = { getQuestByName: name => name === quest.name ? quest : null, getQuestByIndex: index => index === 0 ? quest : null };
        const context = { player, completedQuestObjectives: [], questCompletionRewards: [], questCompletionErrors: [] };
        await Events.processQuestObjectiveCompletionEntries([{ questIndex: 1, objectiveIndex: 99 }], context);
        assert.deepEqual(calls, []);
        await Events.processQuestObjectiveCompletionEntries([{ questIndex: 1, objectiveIndex: 1 }], context);
        assert.deepEqual(calls, [quest.id]);
        assert.equal(quest.objectives[0].completed, true);
    } finally {
        Globals.sealQuestOfferDecisions = original;
        Quest.clear();
    }
});

test('save directories persist pendingQuestConfirmations as a separate file', async () => {
    const saveDir = path.join(rootDir, 'tmp', `quest-confirmation-save-${process.pid}`);
    await fs.promises.rm(saveDir, { recursive: true, force: true });
    try {
        await Utils.writeSerializedGameState(saveDir, {
            pendingQuestConfirmations: [{
                confirmationId: 'confirmation-save-1',
                playerId: 'player-1',
                quest: { name: 'Saved Offer' },
                preview: { name: 'Saved Offer' },
                createdAt: '2026-09-09T12:00:00.000Z'
            }]
        });
        const pendingFile = path.join(saveDir, 'pendingQuestConfirmations.json');
        assert.equal(fs.existsSync(pendingFile), true);
        const loaded = Utils.loadSerializedGameState(saveDir);
        assert.equal(loaded.pendingQuestConfirmations[0].confirmationId, 'confirmation-save-1');
    } finally {
        await fs.promises.rm(saveDir, { recursive: true, force: true });
    }
});

test('chat and API source enforce inline offers, global refresh, and a pre-turn gate', () => {
    const apiSource = fs.readFileSync(path.join(rootDir, 'api.js'), 'utf8');
    const chatSource = fs.readFileSync(path.join(rootDir, 'public', 'js', 'chat.js'), 'utf8');
    const viewSource = fs.readFileSync(path.join(rootDir, 'views', 'index.njk'), 'utf8');
    assert.match(apiSource, /type: 'quest-offer'/);
    assert.match(apiSource, /code: 'QUEST_CONFIRMATION_REQUIRED'/);
    assert.match(apiSource, /Globals\.emitToClient\(null, 'chat_history_updated'/);
    assert.match(chatSource, /createQuestOfferElement\(entry\)/);
    assert.match(chatSource, /openQuestDecisionReminderModal\(\)/);
    assert.match(viewSource, /id="questDecisionReminderModal" class="modal quest-decision-reminder-modal"/);
    assert.doesNotMatch(chatSource, /quest_confirmation_request/);
});
