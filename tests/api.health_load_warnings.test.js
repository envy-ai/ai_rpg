'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
function snippet(startMarker, endMarker) {
    const start = source.indexOf(startMarker), end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, 'native API route must exist');
    return source.slice(start, end);
}
test('native load route forwards warnings and a fatal load returns an error', async () => {
    let handler, fail = false;
    const warning = { code: 'HEALTH_OUTSIDE_SAVED_REFERENCE', actorId: 'char_57', savedHealth: 40, savedMaxHealth: 20, message: 'Saved Health exceeded its reference.' };
    const result = { saveName: 'save', metadata: {}, loadedData: { loadWarnings: [warning] }, loadWarnings: [warning], loadWarningsId: 'load-1' };
    const context = { app: { post: (_, fn) => { handler = fn; } }, console: { error() {} }, performGameLoad: async () => { if (fail) throw new Error('Invalid saved maxHealth'); return result; } };
    vm.runInNewContext(snippet("        app.post('/api/load'", "        app.post('/api/turn/cancel-and-rollback'"), context);
    const call = async () => { const output = { status: 200 }; await handler({ body: { saveName: 'save' } }, { status(n) { output.status = n; return this; }, json(body) { output.body = body; } }); return output; };
    const ok = await call();
    assert.equal(ok.body.success, true); assert.strictEqual(ok.body.loadWarnings, result.loadWarnings); assert.equal(ok.body.loadWarningsId, 'load-1');
    fail = true; const bad = await call(); assert.equal(bad.status, 500); assert.equal(bad.body.success, false); assert.match(bad.body.error, /maxHealth/); assert.equal(bad.body.loadWarnings, undefined);
});
test('native pending-load receipt is restricted to the current runtime generation', () => {
    let handler, generation = 3;
    const warning = { message: 'Saved Health exceeded its reference.' };
    const context = { app: { get: (_, fn) => { handler = fn; } }, console, readPendingLoadIntent: () => null, resolveBaseDirectory: () => '.', getContextRuntimeGeneration: () => generation,
        latestSuccessfulLoadWarningReceipt: { runtimeGenerationId: 3, loadWarningsId: 'load-1', loadWarnings: [warning] } };
    vm.runInNewContext(snippet("        app.get('/api/pending-load'", "        app.delete('/api/pending-load'"), context);
    const call = () => { let body; handler({}, { json(value) { body = value; } }); return body; };
    assert.equal(call().loadWarningsId, 'load-1'); assert.equal(call().loadWarnings[0].message, warning.message);
    generation = 4; assert.equal(call().loadWarningsId, null); assert.equal(call().loadWarnings.length, 0);
});
