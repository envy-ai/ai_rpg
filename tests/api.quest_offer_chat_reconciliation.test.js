const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const rootDir = path.join(__dirname, '..');
const apiSource = fs.readFileSync(path.join(rootDir, 'api.js'), 'utf8');

function createOffer(confirmationId, overrides = {}) {
    return {
        confirmationId,
        quest: { name: `Quest ${confirmationId}` },
        requestId: null,
        parentId: null,
        locationId: 'loc-1',
        chatEntryId: null,
        createdAt: '2026-09-10T12:00:00.000Z',
        ...overrides
    };
}

test('locking decisions updates linked rows atomically and leaves pending offers alone', () => {
    const offers = [
        createOffer('accepted', { status: 'accepted', questId: 'quest-1', chatEntryId: 'row-1' }),
        createOffer('declined', { status: 'declined', chatEntryId: 'row-2' }),
        createOffer('pending', { status: 'pending', chatEntryId: 'row-3' })
    ];
    const rows = offers.map((offer, index) => ({ id: `row-${index + 1}`, type: 'quest-offer',
        confirmationId: offer.confirmationId, status: offer.status, decisionRevisable: true }));
    const fixture = loadQuestOfferHelpers({ offers, initialChatHistory: rows });
    fixture.sealQuestOfferDecisions({ questId: 'quest-1' });
    assert.equal(fixture.chatHistory[0].decisionRevisable, false);
    assert.equal(fixture.chatHistory[1].decisionRevisable, true);
    assert.equal(fixture.chatHistory[2].decisionRevisable, true);
    fixture.sealQuestOfferDecisions();
    assert.equal(fixture.chatHistory[1].decisionRevisable, false);
    assert.equal(fixture.chatHistory[2].decisionRevisable, true);
    assert.equal(fixture.pendingOffers.length, 1);
    assert.equal(fixture.broadcasts.length, 2);
    const corrupt = loadQuestOfferHelpers({ offers: [offers[0]], initialChatHistory: [] });
    assert.throws(() => corrupt.sealQuestOfferDecisions(), /linked chat offer is missing/i);
    assert.equal(corrupt.pendingOffers.length, 1);
});

test('quest abandon seals only an existing allowed target', () => {
    let handler;
    const sealed = [];
    const quests = new Map([['q1', { id: 'q1', name: 'Quest' }], ['main', { id: 'main', name: 'Main', questLineId: 'line', completed: false }]]);
    const player = { getQuestById: id => quests.get(id), removeQuest: id => quests.delete(id) };
    const context = { app: { delete(_path, fn) { handler = fn; } }, currentPlayer: player, withRewardGameplayOperation: fn => fn,
        scope: { forgetQuestLargeItemDeliveries() {} },
        MainQuest: { getActive: () => ({ id: 'line', title: 'Plot' }) },
        sealQuestOfferDecisions: value => sealed.push(value.questId), serializeNpcForClient: () => ({}) };
    vm.createContext(context);
    const start = apiSource.indexOf("        app.delete('/api/player/quests/:questId'");
    const end = apiSource.indexOf('\n        app.', start + 1);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(apiSource.slice(start, end), context);
    const invoke = id => {
        const result = {};
        const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
        handler({ params: { questId: id } }, res);
        return result;
    };
    assert.equal(invoke('').status, 400);
    assert.equal(invoke('missing').status, 404);
    assert.equal(invoke('main').status, 409);
    assert.deepEqual(sealed, []);
    assert.equal(invoke('q1').body.success, true);
    assert.deepEqual(sealed, ['q1']);
});

test('quest edit validates before sealing the exact edited quest', () => {
    const Quest = require('../Quest.js');
    let handler;
    const sealed = [];
    const quest = new Quest({ name: 'Editable', originLocationLevel: 1, relativeLevel: 0 });
    try {
        const player = { getQuestById: id => id === quest.id ? quest : null };
        const context = { app: { post(_path, fn) { handler = fn; } }, currentPlayer: player, Quest, withRewardGameplayOperation: fn => fn,
            require: require('node:module').createRequire(require.resolve('../api.js')),
            players: new Map(), gameLocations: new Map(), scope: { resolveQuestRewardBenefitsInput(entries) { assert.equal(entries.length, 0); return []; } },
            questRewardBenefitRegistry: require('../QuestRewardBenefitRegistry.js').questRewardBenefitRegistry,
            sealQuestOfferDecisions: value => sealed.push(value.questId), serializeNpcForClient: () => ({}), serializeQuestForClient: value => value.toJSON() };
        vm.createContext(context);
        const start = apiSource.indexOf("        app.post('/api/quest/edit'");
        const end = apiSource.indexOf("        app.post('/api/quests/:questId/complete'", start);
        assert.ok(start >= 0 && end > start);
        vm.runInContext(apiSource.slice(start, end), context);
        const invoke = body => {
            const result = {};
            const res = { status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; } };
            handler({ body }, res);
            return result;
        };
        assert.equal(invoke({ questId: quest.id, name: ' ' }).status, 400);
        assert.deepEqual(sealed, []);
        const updated = invoke({ questId: quest.id, name: 'Revised' });
        assert.equal(updated.body.success, true, updated.body.error);
        assert.deepEqual(sealed, [quest.id]);
        assert.equal(quest.name, 'Revised');
    } finally { Quest.clear(); }
});

function loadQuestOfferHelpers({ offers = [], initialChatHistory = [], currentLocation = 'loc-current' } = {}) {
    const start = apiSource.indexOf('        function appendPendingQuestOffersToChat({');
    const end = apiSource.indexOf('\n        const mergeEventArrays =', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate quest-offer chat helpers in api.js.');
    }

    const pendingOffers = offers.map(offer => ({ ...offer }));
    const chatHistory = initialChatHistory.map(entry => ({ ...entry }));
    const attachments = [];
    const broadcasts = [];
    let nextEntryId = 1;
    const questConfirmationManager = {
        getPendingConfirmations() {
            return pendingOffers.map(offer => ({ ...offer, quest: { ...offer.quest } }));
        },
        getRevisableConfirmations() {
            return pendingOffers.map(offer => ({ status: 'pending', ...offer, quest: { ...offer.quest } }));
        },
        sealDecisions({ questId = null } = {}) {
            const sealed = pendingOffers.filter(offer => offer.status !== 'pending' && (!questId || offer.questId === questId));
            for (const offer of sealed) pendingOffers.splice(pendingOffers.indexOf(offer), 1);
            return sealed;
        },
        attachChatEntry(confirmationId, linkage) {
            const offer = pendingOffers.find(candidate => candidate.confirmationId === confirmationId);
            if (!offer) {
                throw new Error(`Unknown confirmation ${confirmationId}`);
            }
            offer.chatEntryId = linkage.chatEntryId;
            offer.parentId = linkage.parentId || offer.parentId;
            offer.locationId = linkage.locationId || offer.locationId;
            attachments.push({ confirmationId, ...linkage });
            return { ...offer };
        }
    };
    const pushChatEntry = (entry, collector, locationId) => {
        const stored = {
            ...entry,
            id: entry.id || `generated-offer-${nextEntryId++}`,
            locationId
        };
        chatHistory.push(stored);
        if (Array.isArray(collector)) collector.push(stored);
        return stored;
    };
    const context = {
        Array,
        Date,
        Error,
        Map,
        Set,
        TypeError,
        Globals: { emitToClient: (...args) => broadcasts.push(args) },
        questConfirmationManager,
        chatHistory,
        currentPlayer: { currentLocation },
        pushChatEntry
    };
    vm.createContext(context);
    vm.runInContext(`${apiSource.slice(start, end)}
this.appendPendingQuestOffersToChat = appendPendingQuestOffersToChat;
this.reconcilePendingQuestOfferChatEntries = reconcilePendingQuestOfferChatEntries;
this.sealQuestOfferDecisions = sealQuestOfferDecisions;`, context);

    return {
        appendPendingQuestOffersToChat: context.appendPendingQuestOffersToChat,
        reconcilePendingQuestOfferChatEntries: context.reconcilePendingQuestOfferChatEntries,
        sealQuestOfferDecisions: context.sealQuestOfferDecisions,
        broadcasts,
        pendingOffers,
        chatHistory,
        attachments
    };
}

test('confirmationIds limits append to the offers returned by one event pass', () => {
    const helpers = loadQuestOfferHelpers({
        offers: [createOffer('older-orphan'), createOffer('while-away-offer')]
    });
    const collector = [];

    const stored = helpers.appendPendingQuestOffersToChat({
        confirmationIds: ['while-away-offer'],
        parentId: 'while-away-visible-entry',
        locationId: 'loc-while-away'
    }, collector);

    assert.equal(stored.length, 1);
    assert.equal(stored[0].confirmationId, 'while-away-offer');
    assert.equal(stored[0].parentId, 'while-away-visible-entry');
    assert.equal(stored[0].locationId, 'loc-1');
    assert.equal(collector.length, 1);
    assert.equal(collector[0], stored[0]);
    assert.equal(helpers.pendingOffers[0].chatEntryId, null);
    assert.equal(helpers.pendingOffers[1].chatEntryId, stored[0].id);
    assert.equal(helpers.appendPendingQuestOffersToChat({
        confirmationIds: ['while-away-offer'],
        parentId: 'unrelated-parent'
    }).length, 0);
});

test('confirmationIds filter rejects malformed and unknown confirmation references', () => {
    const helpers = loadQuestOfferHelpers({ offers: [createOffer('known-offer')] });
    assert.throws(
        () => helpers.appendPendingQuestOffersToChat({ confirmationIds: [''] }),
        /must be a non-empty string/
    );
    assert.throws(
        () => helpers.appendPendingQuestOffersToChat({ confirmationIds: ['missing-offer'] }),
        /was not found/
    );
});

test('repeated references to one pending offer create one inline row', () => {
    const helpers = loadQuestOfferHelpers({ offers: [createOffer('shared-offer')] });
    const collector = [];
    const stored = helpers.appendPendingQuestOffersToChat({ confirmationIds: ['shared-offer', 'shared-offer'] }, collector);
    assert.equal(stored.length, 1);
    assert.equal(collector.length, 1);
    assert.equal(helpers.chatHistory.length, 1);
    assert.equal(helpers.appendPendingQuestOffersToChat({ confirmationIds: ['shared-offer'] }).length, 0);
});

test('reconciliation attaches an existing row, creates only missing rows, and is idempotent', () => {
    const helpers = loadQuestOfferHelpers({
        offers: [createOffer('existing-offer', { quest: { name: 'Existing quest', level: 1, rewardXp: 25 } }), createOffer('missing-offer')],
        initialChatHistory: [{
            id: 'existing-row',
            role: 'system',
            type: 'quest-offer',
            confirmationId: 'existing-offer',
            quest: { name: 'Existing quest' },
            status: 'pending',
            locationId: 'loc-1'
        }]
    });

    const created = helpers.reconcilePendingQuestOfferChatEntries();

    assert.equal(created.length, 1);
    assert.equal(created[0].confirmationId, 'missing-offer');
    assert.equal(helpers.chatHistory.length, 2);
    assert.equal(helpers.pendingOffers[0].chatEntryId, 'existing-row');
    assert.equal(helpers.chatHistory[0].quest.level, 1);
    assert.equal(helpers.chatHistory[0].quest.rewardXp, 25);
    assert.equal(helpers.pendingOffers[1].chatEntryId, created[0].id);
    assert.equal(helpers.reconcilePendingQuestOfferChatEntries().length, 0);
    assert.equal(helpers.chatHistory.length, 2);
});

test('reconciliation preserves explicit corruption failures', () => {
    const dangling = loadQuestOfferHelpers({
        initialChatHistory: [{
            id: 'dangling-row',
            type: 'quest-offer',
            confirmationId: 'no-record',
            status: 'pending'
        }]
    });
    assert.throws(
        () => dangling.reconcilePendingQuestOfferChatEntries(),
        /has no saved confirmation record/
    );

    const unrelatedLink = loadQuestOfferHelpers({
        offers: [createOffer('offer-1', { chatEntryId: 'ordinary-row' })],
        initialChatHistory: [{ id: 'ordinary-row', type: 'assistant', content: 'Not an offer' }]
    });
    assert.throws(
        () => unrelatedLink.reconcilePendingQuestOfferChatEntries(),
        /links to an unrelated chat entry/
    );

    const missingLink = loadQuestOfferHelpers({
        offers: [createOffer('offer-2', { chatEntryId: 'missing-row' })]
    });
    assert.throws(
        () => missingLink.reconcilePendingQuestOfferChatEntries(),
        /links to missing chat entry "missing-row"/
    );
});

test('while-you-were-away and the pre-turn gate wire reconciliation and global refreshes', () => {
    const whileAwayStart = apiSource.indexOf('        async function runWhileYouWereAwayPrompt({');
    const whileAwayEnd = apiSource.indexOf('\n        let scheduledEventResolutionInProgress', whileAwayStart);
    const whileAwaySource = apiSource.slice(whileAwayStart, whileAwayEnd);
    assert.match(whileAwaySource, /eventResult\.pendingQuestOffers/);
    assert.match(whileAwaySource, /appendPendingQuestOffersToChat\(\{[\s\S]*confirmationIds: pendingQuestOfferConfirmationIds[\s\S]*parentId: summaryParentEntry\?\.id[\s\S]*locationId: resolvedLocationId[\s\S]*\}, entryCollector\)/);
    assert.match(whileAwaySource, /Globals\.emitToClient\(null, 'chat_history_updated'/);

    const gateStart = apiSource.indexOf("        app.post('/api/chat', withTurnPromptAudit(");
    const gateEnd = apiSource.indexOf('            const newTurnToken =', gateStart);
    assert.ok(gateStart >= 0 && gateEnd > gateStart, 'expected the chat gate boundaries');
    const gateSource = apiSource.slice(gateStart, gateEnd);
    const reconcileIndex = gateSource.indexOf('reconcilePendingQuestOfferChatEntries()');
    const refreshIndex = gateSource.lastIndexOf('questConfirmationManager.getPendingConfirmations()');
    const responseIndex = gateSource.indexOf("code: 'QUEST_CONFIRMATION_REQUIRED'");
    assert.ok(reconcileIndex >= 0, 'expected the pending-offer gate to reconcile chat rows');
    assert.ok(refreshIndex > reconcileIndex, 'expected the gate to refresh public records after reconciliation');
    assert.ok(responseIndex > refreshIndex, 'expected reconciliation before QUEST_CONFIRMATION_REQUIRED');
    assert.match(gateSource, /Globals\.emitToClient\(null, 'chat_history_updated'/);
});
