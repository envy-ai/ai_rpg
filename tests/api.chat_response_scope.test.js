'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const api = fs.readFileSync(require.resolve('../api.js'), 'utf8');
const server = fs.readFileSync(require.resolve('../server.js'), 'utf8');
function between(source, start, end) {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first);
    assert.ok(first >= 0 && last > first, `Missing source boundary: ${start}`);
    return source.slice(first, last);
}

function fixture() {
    const hooks = [];
    const context = {
        hooks, chatHistory: [], deliveries: [], currentPlayer: { id: 'player_1' },
        req: { body: {} }, requestRuntimeGenerationId: 7,
        rewardGameplayRuntime: { assertCurrent() {} },
        scope: { reconcileLargeItemDeliveryChat: () => context.deliveries },
        modExtensionRegistry: { runTurnCompletionContributors: event => hooks.push(event) },
        res: { status(code) { this.statusCode = code; return this; }, json(payload) { return { status: this.statusCode, payload }; } },
        favorActivationResult: null, processDueVehicleArrivals: async () => [],
        processDueScheduledEvents: async () => [], travelAssistantEntry: null, stream: null,
        gameLocations: new Map(), location: null, filterVehicleArrivalRecordsForContext: () => [],
        processLocationChangeMemoriesIfNeeded: async () => {}, partyMemoryTurnCompleted: false,
        currentActionIsTravel: false, filterOrphanedChatEntries: entries => entries
    };
    vm.createContext(context);
    const filters = between(server, 'function shouldShowHiddenNotes(', '\nGlobals.stripHiddenNotesFromText =');
    const wrappers = between(api, '        const adventureHiddenNotesConfig =', '        const filterHiddenNotesForConfiguredEntries =');
    const direct = between(api, '            const respondDirect =', '            try {\n            if (gameLoadInProgress)');
    const collector = between(api, '            const getClientMessages =', '            const stringifyToolCallDebugValue =');
    const respond = between(api, '            const respond = async', '\n            try {\n                travelMetadata =');
    vm.runInContext(`${filters}\nscope.filterHiddenNotesFromChatEntriesForClient = filterHiddenNotesFromChatEntriesForClient;
        scope.filterHiddenNotesFromClientPayload = filterHiddenNotesFromClientPayload;
        ${wrappers}
        let turnCompletionNotified = false;
        ${direct}
        this.early = (payload, status) => respondDirect(status, payload);
        this.normal = async (payload, entries, status) => {
            try {
                const newChatEntries = entries;
                ${collector}
                ${respond}
                return await respond(payload, status);
            } catch (error) { throw error; }
        };`, context);
    return context;
}

const row = (id, content) => ({ id, content, role: 'assistant' });

test('normal chat response keeps selected messages, strips hidden notes and appends each pending delivery once', async () => {
    const f = fixture();
    const selected = row('selected', 'Visible <hidden>secret</hidden>');
    const existing = row('delivery_1', 'Existing delivery');
    const added = row('delivery_2', 'New <hidden>private</hidden> delivery');
    f.chatHistory.push(existing, added, row('delivery_3', 'Settled'));
    f.deliveries.push({ status: 'pending', chatEntryId: 'delivery_1' }, { status: 'pending', chatEntryId: 'delivery_2' }, { status: 'delivered', chatEntryId: 'delivery_3' });
    const result = await f.normal({ messages: [selected, existing] }, [row('different', 'Not selected')], 200);
    assert.equal(result.status, 200);
    assert.deepEqual(Array.from(result.payload.messages, entry => [entry.id, entry.content]), [
        ['selected', 'Visible'], ['delivery_1', 'Existing delivery'], ['delivery_2', 'New  delivery']
    ]);
    assert.equal(f.hooks.length, 1);
    assert.equal(f.hooks[0].statusCode, 200);
    assert.equal(f.hooks[0].responseData, result.payload);
});

test('early response before collector preserves explicit messages and status', () => {
    const f = fixture();
    f.chatHistory.push(row('delivery_1', 'Pending'));
    f.deliveries.push({ status: 'pending', chatEntryId: 'delivery_1' });
    const result = f.early({ messages: [row('offer', 'Offer <hidden>secret</hidden>')] }, 409);
    assert.equal(result.status, 409);
    assert.deepEqual(Array.from(result.payload.messages, entry => [entry.id, entry.content]), [['offer', 'Offer'], ['delivery_1', 'Pending']]);
    assert.equal(f.hooks.length, 1);
    assert.equal(f.hooks[0].statusCode, 409);
});

test('plain error response does not gain messages', () => {
    const f = fixture();
    f.deliveries.push({ status: 'pending', chatEntryId: 'delivery_1' });
    const result = f.early({ error: 'No game loaded' }, 500);
    assert.equal(result.status, 500);
    assert.equal(result.payload.error, 'No game loaded');
    assert.equal(Object.hasOwn(result.payload, 'messages'), false);
    assert.equal(f.hooks.length, 1);
});
