'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Utils = require('../Utils.js');
const { sanitizeLiveSlopText } = require('../LiveDeslop.js');
const { prepareSlopHistorySnapshot, LiveSlopDraftAccumulator, countBoundaryNgramOccurrences } = require('../SlopAnalysisSnapshot.js');

const rules = ['bright torch', 'torch flickers', 'strange signal'].map(name => ({ normalizedNgram: name, normalizedTokens: name.split(' ') }));
const npcNames = new Set(['mara', 'smith']);
const tokenize = text => text.trim().toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || [];
const counts = words => { const out = new Map(); for (const word of words) out.set(word, (out.get(word) || 0) + 1); return out; };
const countNgram = (words, pattern) => words.reduce((total, _word, index) => total + (pattern.every((part, offset) => words[index + offset] === part) ? 1 : 0), 0);

test('incremental draft matches native token and ngram counts on append, rewinds and alternatives', () => {
    const state = new LiveSlopDraftAccumulator({ npcNameStopwords: npcNames, ngramEntries: rules });
    const drafts = ['', 'Mara bright', 'Mara bright ', 'Mara bright tor', 'Mara bright torch', 'Mara bright torch!',
        "Mara bright torch! Don't", "Mara bright torch! Don't élan", 'Mara bright', 'Mara bright signal',
        "Mara bright torch! Don't élan", "Mara bright torch! Don't élan", 'the and Mara'];
    for (const prose of drafts) {
        state.update(prose);
        const words = tokenize(prose), tokens = Utils.normalizeKgramTokens(prose, { npcNameStopwords: npcNames });
        assert.equal(state.wordTotal, words.length, prose);
        assert.deepEqual(state.wordCounts, counts(words), prose);
        assert.deepEqual(state.ngramTokens, tokens, prose);
        for (const rule of rules) assert.equal(state.ngramCounts.get(rule.normalizedNgram), countNgram(tokens, rule.normalizedTokens), `${prose}: ${rule.normalizedNgram}`);
    }
});

test('every character prefix and branch matches native normalization', () => {
    const state = new LiveSlopDraftAccumulator({ npcNameStopwords: npcNames, ngramEntries: rules });
    const line = "Mara's bright torch—torch flickers. Café, strange signal! Kite";
    const prefixes = Array.from({ length: line.length + 1 }, (_, index) => line.slice(0, index));
    const inputs = [...prefixes, 'K', 'Kite', line.slice(0, 14), 'Mara bright signal', ...prefixes.slice(13)];
    for (const prose of inputs) {
        state.update(prose);
        const words = tokenize(prose), normalized = Utils.normalizeKgramTokens(prose, { npcNameStopwords: npcNames });
        assert.equal(state.wordTotal, words.length, prose);
        assert.deepEqual(state.wordCounts, counts(words), prose);
        assert.deepEqual(state.ngramTokens, normalized, prose);
        for (const rule of rules) assert.equal(state.ngramCounts.get(rule.normalizedNgram), countNgram(normalized, rule.normalizedTokens), prose);
    }
});

test('prepared history preserves native XML/hidden sanitation and cross-boundary ngram windows', () => {
    const raw = ['<turnResult><prose>A strange</prose><hidden>bright torch</hidden></turnResult>', 'Mara bright'];
    const snapshot = prepareSlopHistorySnapshot({ historySegments: raw, npcNameStopwords: [...npcNames], ngramEntries: rules });
    const expected = raw.map(segment => sanitizeLiveSlopText(segment).trim()).filter(Boolean).join('\n\n');
    assert.equal(snapshot.historyText, expected);
    assert.equal(snapshot.wordTotal, tokenize(expected).length);
    assert.deepEqual(snapshot.wordCounts, counts(tokenize(expected)));
    const current = 'the torch flickers';
    const before = Utils.normalizeKgramTokens(expected, { npcNameStopwords: npcNames });
    const after = Utils.normalizeKgramTokens(current, { npcNameStopwords: npcNames });
    const combined = Utils.normalizeKgramTokens(`${expected}\n\n${current}`, { npcNameStopwords: npcNames });
    for (const rule of rules) {
        const sum = snapshot.ngramCounts.get(rule.normalizedNgram) + countNgram(after, rule.normalizedTokens) + countBoundaryNgramOccurrences(before, after, rule.normalizedTokens);
        assert.equal(sum, countNgram(combined, rule.normalizedTokens), rule.normalizedNgram);
    }
});

function nativeAnalyzerRuntime() {
    const fs = require('node:fs'), vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function loadSlopwordConfig');
    const end = source.indexOf('\nfunction shouldGenerateNpcImage', start);
    assert.ok(start >= 0 && end > start);
    const snapshot = require('../SlopAnalysisSnapshot.js');
    const config = { default: 250000, ngram_default: 200000,
        slopwords: { bright: 250000, torch: 100000, signal: 0 }, ngrams: { 'bright torch': 200000, 'strange signal': 0 },
        regexes: [{ name: 'cross-boundary', pattern: '/bright\\s+torch/gi', ppm: 0.1 },
            { name: 'lookbehind', pattern: '/(?<=torch )flickers/gi', ppm: 2 }, { name: 'zero', pattern: '/vile/gi', ppm: 0 }] };
    const context = { __dirname: '/tmp', Number, Object, Set, Map, RegExp, String, TypeError, Error, console, Utils,
        Globals: { baseDir: '/tmp' }, loadMergedDefinitionFile: () => ({ value: config }),
        getActiveSettingSnapshot: () => ({ customSlopWords: ['flickers', 'torch flickers'] }),
        normalizeSettingList: value => Array.isArray(value) ? value : [],
        tokenizePreparedSlopText: snapshot.tokenizeSlopText,
        countPreparedNgramOccurrences: snapshot.countNormalizedNgramOccurrences,
        countBoundaryNgramOccurrences: snapshot.countBoundaryNgramOccurrences };
    vm.createContext(context);
    vm.runInContext(source.slice(start, end), context);
    return context.Globals;
}

test('live prepared analyzers match native combined-text results across streaming and rewind', { concurrency: false }, async () => {
    const Player = require('../Player.js'), original = Player.getAll;
    Player.getAll = () => [{ isNPC: true, name: 'Mara Smith', getAliases: () => [] }];
    try {
        const runtime = nativeAnalyzerRuntime();
        const base = await runtime.createSlopAnalysisSession();
        const history = ['<turnResult><prose>Mara bright</prose><hidden>signal torch</hidden></turnResult>', 'strange'];
        const prepared = prepareSlopHistorySnapshot({ historySegments: history, npcNameStopwords: [...npcNames], ngramEntries: base.ngramEntries });
        const savedWordCounts = new Map(prepared.wordCounts), savedNgramCounts = new Map(prepared.ngramCounts), savedTokens = [...prepared.ngramTokens];
        const liveDraft = new LiveSlopDraftAccumulator({ npcNameStopwords: prepared.npcNameStopwords, ngramEntries: base.ngramEntries });
        const session = { ...base, preparedHistory: prepared, liveDraft };
        const drafts = ['torch', 'torch ', 'torch flickers', 'torch flickers K', 'torch flickers Kite', 'torch', 'vile torch', 'torch flickers Kite', 'the and Mara'];
        for (const prose of drafts) {
            liveDraft.update(prose);
            const combined = `${prepared.historyText}\n\n${prose}`;
            for (const method of ['analyzeSlopwordsForText', 'analyzeConfiguredNgramsForText']) {
                const expected = await runtime[method](combined, { session: base });
                const actual = await runtime[method](prose, { session, currentText: prose });
                assert.deepEqual(Array.from(actual), Array.from(expected), `${method}: ${prose}`);
            }
            for (const defaultPpmOverride of [0, 500000]) {
                const expected = await runtime.analyzeSlopwordsForText(combined, { session: base, defaultPpmOverride });
                const actual = await runtime.analyzeSlopwordsForText(prose, { session, currentText: prose, defaultPpmOverride });
                assert.deepEqual(Array.from(actual), Array.from(expected), `override ${defaultPpmOverride}: ${prose}`);
            }
            const allPositive = await runtime.analyzeSlopRegexesForText(combined, { session: base, includeZeroPpm: false });
            const prior = await runtime.findSlopRegexesInText(prose, { session: base, includeZeroPpm: false, names: allPositive });
            const currentMatches = await runtime.findSlopRegexesInText(prose, { session: base, includeZeroPpm: false });
            const gated = await runtime.analyzeSlopRegexesForText(combined, { session: base, includeZeroPpm: false, names: currentMatches });
            assert.deepEqual(Array.from(gated), Array.from(prior), `regex candidate gate: ${prose}`);
            const cached = await runtime.analyzeSlopRegexesForText(combined, { session, currentText: prose, includeZeroPpm: false, names: currentMatches });
            assert.deepEqual(Array.from(cached), Array.from(prior), `regex denominator: ${prose}`);
        }
        assert.deepEqual(prepared.wordCounts, savedWordCounts);
        assert.deepEqual(prepared.ngramCounts, savedNgramCounts);
        assert.deepEqual(prepared.ngramTokens, savedTokens);
    } finally { Player.getAll = original; }
});

test('word-only snapshots keep word frequencies without building n-gram state', () => {
    const snapshot = prepareSlopHistorySnapshot({
        historySegments: ['Bright torch flickers.'],
        npcNameStopwords: [...npcNames],
        ngramEntries: rules,
        includeNgrams: false
    });
    assert.equal(snapshot.wordTotal, 3);
    assert.equal(snapshot.wordCounts.get('bright'), 1);
    assert.deepEqual(snapshot.ngramTokens, []);
    assert.equal(snapshot.ngramCounts.size, 0);
    const draft = new LiveSlopDraftAccumulator({ npcNameStopwords: snapshot.npcNameStopwords, ngramEntries: rules, includeNgrams: false });
    draft.update('bright torch');
    assert.equal(draft.wordCounts.get('bright'), 1);
    assert.deepEqual(draft.ngramTokens, []);
    assert.equal(draft.ngramCounts.size, 0);
});

test('description regex matching counts the history and current field separately', async () => {
    const runtime = nativeAnalyzerRuntime();
    const base = await runtime.createSlopAnalysisSession({ includeNgrams: false });
    const prepared = prepareSlopHistorySnapshot({
        historySegments: ['bright'], npcNameStopwords: [], ngramEntries: [], includeNgrams: false
    });
    const liveDraft = new LiveSlopDraftAccumulator({ npcNameStopwords: new Set(), ngramEntries: [], includeNgrams: false });
    const session = { ...base, preparedHistory: prepared, liveDraft };
    const nextField = 'torch flickers';
    liveDraft.update(nextField);
    const matches = await runtime.analyzeSlopRegexesForText(prepared.historyText, {
        session, currentText: nextField, separateCurrentText: true, includeZeroPpm: false, names: ['cross-boundary']
    });
    assert.deepEqual(Array.from(matches), []);
    liveDraft.update('bright torch');
    const localMatches = await runtime.analyzeSlopRegexesForText(prepared.historyText, {
        session, currentText: 'bright torch', separateCurrentText: true, includeZeroPpm: false, names: ['cross-boundary']
    });
    assert.deepEqual(Array.from(localMatches), ['cross-boundary']);
});
