const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Utils = require('../Utils.js');

const {
    isPublishedStoryProseEntry,
    findStoryProseTailStartIndex
} = require('../base_context_history.js');
const { buildSceneSummaryEntryIndexMap } = require('../scene_summary_index.js');
const { loadBuildBasePromptContext } = require('./helpers/baseContextFixtures.js');

const history = [
    { id: 'player', role: 'user', content: 'I reach for the latch.' },
    { id: 'first', role: 'assistant', type: 'player-action', content: 'The latch turns.' },
    { id: 'npc-plan', role: 'Angel', type: 'npc-action', isNpcTurn: true, content: 'Angel plans to watch the latch.' },
    { id: 'second', role: 'assistant', isNpcTurn: true, content: 'Angel watches the latch turn.' },
    { id: 'thoughts', role: 'assistant', type: 'npc-thoughts', content: 'Angel: I should be cautious.' },
    { id: 'travel', role: 'user', travel: true, content: 'The party moves to the hall.' },
    { id: 'generic', role: 'assistant', type: 'generic-prompt-response', content: 'Administrative reply.' },
    { id: 'third', role: 'assistant', type: 'while-you-were-away-player', content: 'The hall is quiet.' },
    { id: 'event', role: 'assistant', type: 'event-summary', content: 'The latch opened.' },
    { id: 'debug', role: 'system', type: 'llm-reasoning-debug', content: 'Audit.' },
    { id: 'fourth', role: 'assistant', type: 'while-you-were-crafting', content: 'Angel polishes a lens.' }
];

test('only published story narration contributes to prose counts', () => {
    assert.deepEqual(history.filter(isPublishedStoryProseEntry).map(entry => entry.id),
        ['first', 'second', 'third', 'fourth']);
    for (const type of ['player-action', 'random-event', 'quest-reward', 'game-intro', 'scheduled-event-prose', 'player-action-open-container']) {
        assert.equal(isPublishedStoryProseEntry({ role: 'assistant', type, content: 'Published story.' }), true, type);
    }
    assert.equal(isPublishedStoryProseEntry({ role: 'user', type: 'player-action', content: 'Player input.' }), false);
    assert.equal(isPublishedStoryProseEntry({ role: 'assistant', type: 'player-action', metadata: { excludeFromBaseContextHistory: true }, content: 'Pending action.' }), false);
});

test('scene index retains all eligible context while the prose count ignores it', () => {
    const index = buildSceneSummaryEntryIndexMap(history);
    const ids = index.map(entry => entry.entryId);
    for (const id of ['player', 'npc-plan', 'thoughts', 'travel', 'first', 'second', 'third', 'fourth']) {
        assert.ok(ids.includes(id), id);
    }
    assert.equal(ids.filter(id => isPublishedStoryProseEntry(history.find(entry => entry.id === id))).length, 4);
    assert.equal(ids.includes('event'), false);
    assert.equal(ids.includes('debug'), false);
});

test('prose tail budget counts narratives and retains trailing context', () => {
    const start = findStoryProseTailStartIndex(history, 2);
    const tail = history.slice(start);
    assert.deepEqual(tail.filter(isPublishedStoryProseEntry).map(entry => entry.id), ['third', 'fourth']);
    assert.ok(tail.some(entry => entry.id === 'event'));
    assert.ok(tail.some(entry => entry.id === 'debug'));
    assert.equal(findStoryProseTailStartIndex(history, 10), 0);
});

test('recent prose window ignores action plans, travel notes and thoughts', () => {
    const config = {
        recent_history_turns: 2,
        recent_history_batch_interval: 1,
        summaries: { max_unsummarized_log_entries: 20, max_summarized_log_entries: 0 }
    };
    const context = loadBuildBasePromptContext({ chatHistory: history, config })();
    assert.match(context.recentGameHistory, /The hall is quiet\./);
    assert.match(context.recentGameHistory, /Angel polishes a lens\./);
    assert.doesNotMatch(context.recentGameHistory, /Angel watches the latch turn\./);
    assert.match(context.fullGameHistory, /Angel plans to watch the latch\./);
    assert.match(context.fullGameHistory, /The party moves to the hall\./);
});

test('line-summary raw history budget retains two full prose entries regardless of context rows', () => {
    const entries = [
        { id: 'old-input', role: 'user', content: 'Old player action.' },
        { id: 'old-story', role: 'assistant', type: 'player-action', content: 'The oldest full prose.', summary: 'The oldest summary.' },
        { id: 'input-1', role: 'user', content: 'First recent player action.' },
        { id: 'plan-1', role: 'Angel', type: 'npc-action', content: 'Angel plans a response.' },
        { id: 'story-1', role: 'assistant', type: 'player-action', content: 'The first retained prose.', summary: 'First retained summary.' },
        { id: 'thought-1', role: 'assistant', type: 'npc-thoughts', content: 'A private thought.' },
        { id: 'input-2', role: 'user', content: 'Second recent player action.' },
        { id: 'plan-2', role: 'Angel', type: 'npc-action', content: 'Angel makes another plan.' },
        { id: 'story-2', role: 'assistant', content: 'The second retained prose.', summary: 'Second retained summary.' },
        { id: 'travel-note', role: 'user', travel: true, content: 'The party moves to the hall.' }
    ];
    const context = loadBuildBasePromptContext({
        chatHistory: entries,
        sandbox: { formatHiddenSummaryLine: (_entry, text) => text },
        config: {
            recent_history_turns: 0,
            summaries: { max_unsummarized_log_entries: 2, max_summarized_log_entries: 100 }
        }
    })();
    assert.match(context.fullGameHistory, /The oldest summary\./);
    assert.doesNotMatch(context.fullGameHistory, /The oldest full prose\./);
    assert.match(context.fullGameHistory, /The first retained prose\./);
    assert.match(context.fullGameHistory, /The second retained prose\./);
    assert.match(context.fullGameHistory, /The party moves to the hall\./);
});

test('scene summary trigger counts prose while retaining indexed non-prose in its requested range', async () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const summarizePendingEntriesIfThresholdReached = async () => {');
    const end = source.indexOf('\n        const findChatEntryIndexByTimestamp', start);
    assert.ok(start > 0 && end > start);
    const calls = [];
    const chatHistory = history.map(entry => ({ ...entry }));
    const sandbox = {
        chatHistory,
        summariesEnabled: () => true,
        getMaxUnsummarizedEntries: () => 5,
        getSummaryStyle: () => 'scene',
        invalidateSceneSummariesForDeletedHistoryEntries: () => {},
        buildSceneSummaryEntryIndexMap,
        isPublishedStoryProseEntry,
        Globals: {
            getSceneSummaries: () => ({ getFirstUnsummarizedIndex: () => 1 }),
            summarizeScenesForHistoryRange: async options => calls.push(options)
        }
    };
    vm.runInNewContext(source.slice(start, end) + '\nthis.runThreshold = summarizePendingEntriesIfThresholdReached;', sandbox);
    await sandbox.runThreshold();
    assert.equal(calls.length, 0, 'four prose entries do not meet a threshold of five');
    chatHistory.push({ id: 'fifth', role: 'assistant', type: 'player-action', content: 'A fifth scene.' });
    await sandbox.runThreshold();
    assert.equal(calls.length, 1);
    const map = buildSceneSummaryEntryIndexMap(chatHistory);
    assert.equal(calls[0].startIndex, 1);
    assert.equal(calls[0].endIndex, map.length);
    assert.ok(map.some(entry => entry.entryId === 'npc-plan'));
    assert.ok(map.some(entry => entry.entryId === 'thoughts'));
});

test('line-summary queue waits for the configured number of prose entries', () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        const getReadySummaryBatchLength = (batchSize) => {');
    const end = source.indexOf('\n        const processSummaryQueue', start);
    assert.ok(start > 0 && end > start);
    const previous = Utils.peekChatSummaryQueue();
    if (previous.length) Utils.dequeueChatSummaryBatch(previous.length);
    try {
        const enqueue = (entryId, countsAsProse) => Utils.enqueueChatSummaryCandidate({
            entryId, content: entryId, countsAsProse
        });
        enqueue('player-input', false);
        enqueue('first-story', true);
        enqueue('thoughts', false);
        const sandbox = { Utils };
        vm.runInNewContext(source.slice(start, end) + '\nthis.ready = getReadySummaryBatchLength;', sandbox);
        assert.equal(sandbox.ready(2), 0);
        enqueue('second-story', true);
        enqueue('later-input', false);
        assert.equal(sandbox.ready(2), 4, 'the batch includes preceding non-prose context');
    } finally {
        const pending = Utils.peekChatSummaryQueue();
        if (pending.length) Utils.dequeueChatSummaryBatch(pending.length);
        previous.forEach(entry => Utils.enqueueChatSummaryCandidate(entry));
    }
});
