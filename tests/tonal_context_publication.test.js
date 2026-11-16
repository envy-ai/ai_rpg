const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('native tonal counter is silent and stored evaluation retries its exact notification', () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const counterStart = source.indexOf('function syncTonalScaleEvaluationTurnCounterMetadata()');
    const counterEnd = source.indexOf('\n        function shouldRunTonalScaleEvaluationThisTurn()', counterStart);
    const resultStart = source.indexOf('let pendingTonalScaleContextNotification = null;');
    const resultEnd = source.indexOf('\n        function runTonalScaleEvaluationPrompt(', resultStart);
    assert.ok(counterStart >= 0 && counterEnd > counterStart && resultStart >= 0 && resultEnd > resultStart);
    let metadata = {}, attempts = 0; const sent = [];
    const Globals = { contextPublicationReady: true, getSaveMetadata: () => metadata, setSaveMetadata: value => { metadata = value; },
        getTurnPromptContext: () => ({ runtimeGeneration: 'world_1' }), releaseSettledContextOperationReceipt() {},
        queueContextUpdate: input => { sent.push(input); if (++attempts === 1) throw new Error('append fault'); } };
    const context = { Globals, tonalScaleEvaluationTurnCounter: 3, IdGenerator: { nextSequential: () => 'tonal_1' }, Date };
    vm.runInNewContext(`${source.slice(counterStart, counterEnd)}\n${source.slice(resultStart, resultEnd)}\nglobalThis.sync = syncTonalScaleEvaluationTurnCounterMetadata; globalThis.update = updateTonalScaleEvaluationResultMetadata; globalThis.retry = retryPendingTonalScaleContextNotification;`, context);
    context.sync();
    assert.equal(metadata.tonalScaleEvaluationTurnCounter, 3);
    assert.equal(sent.length, 0);
    assert.throws(() => context.update({ evaluation: '  Tense but hopeful.  ', sourceRequestId: 'chat_1' }), /append fault/);
    assert.equal(metadata.tonalScaleEvaluationResult, 'Tense but hopeful.');
    context.retry();
    assert.equal(sent.length, 2);
    assert.equal(sent[0], sent[1]);
    assert.equal(sent[1].changes[0].text, 'Tense but hopeful.');
    assert.equal(context.retry(), false);
});
