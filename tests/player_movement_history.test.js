const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { formatPlayerMovementSummary } = require('../PlayerActionCompanions.js');
const { createPromptEnv, buildBaseRenderContext, loadBuildBasePromptContext } = require('./helpers/baseContextFixtures.js');

test('successful movement summary survives history serialization and appears in native base context', () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('const EVENT_LOCATION_REFRESH_TYPES =');
    const end = source.indexOf('function recordStatusSummaryEntry(', start);
    assert.ok(start >= 0 && end > start, 'native event summary writer must be available');
    const history = [];
    const context = { chatHistory: history, console, Date, Map, Set, formatPlayerMovementSummary,
        ItemSummaryPresentation: require('../public/js/item-summary-presentation.js'),
        SanitizedStringSet: require('../SanitizedStringSet.js'), Globals: { currentPlayer: null, region: null },
        normalizeNewExitSummaryText: value => String(value || '').trim(), requireLocationId: id => id,
        pushChatEntry: value => { history.push(value); return value; } };
    vm.createContext(context);
    const record = vm.runInContext(`${source.slice(start, end)}\nrecordEventSummaryEntry;`, context);
    const text = formatPlayerMovementSummary({ playerName: 'Exis', destinationName: 'Garden', nonPartyNames: ['Bob'], partyMoved: true });
    record({ events: { parsed: { move_location: ['Garden'], move_new_location: ['Garden'] } },
        movementSummary: { playerName: 'Exis', destinationName: 'Garden', nonPartyNames: ['Bob'], partyMoved: true },
        locationId: 'garden', parentId: 'travel-entry', timestamp: '2026-01-01T00:00:00.000Z' });
    const [saved] = JSON.parse(JSON.stringify(history));
    assert.equal(saved.type, 'event-summary');
    assert.equal(saved.parentId, 'travel-entry');
    assert.equal(saved.locationId, 'garden');
    assert.match(saved.content, /Exis, Bob, and the party moved to Garden\./);
    assert.equal(saved.summary, saved.content);
    assert.equal(saved.summaryItems.length, 1);
    assert.equal(saved.summaryItems[0].text, text);
    const build = loadBuildBasePromptContext({ config: { prompt_uses_caching: false,
        summaries: { max_unsummarized_log_entries: 10, max_summarized_log_entries: 10 } },
        chatHistory: [saved], includeMysteryCleanup: true,
        sandbox: { Location: { get: id => id === 'garden' ? { id, name: 'Garden' } : null } } });
    const result = build({});
    const historyText = `${result.gameHistory}\n${result.recentGameHistory}`;
    assert.match(historyText, /Exis, Bob, and the party moved to Garden\./);
    const rendered = createPromptEnv().render('base-context.xml.njk', buildBaseRenderContext({ overrides: { gameHistory: result.gameHistory, recentGameHistory: result.recentGameHistory } }));
    assert.match(rendered, /Exis, Bob, and the party moved to Garden\./);
});
