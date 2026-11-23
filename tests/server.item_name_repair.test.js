'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Utils = require('../Utils.js');
const Globals = require('../Globals.js');
const priorConfig = Globals.config;
Globals.config = { ...(priorConfig || {}), strictXMLParsing: true };
test.after(() => { Globals.config = priorConfig; });
const { runPromptWithParseRetries } = require('../PromptRetryPolicy.js');
const PromptFailureReporter = require('../PromptFailureReporter.js');

function harness(responses = []) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const helperStart = source.indexOf('function getSlopWordsFromName(');
    const helperEnd = source.indexOf('\nfunction assertCanonicalItemNamesAllowed(', helperStart);
    const parseStart = source.indexOf('function parseThingNameRegenResponse(');
    const parseEnd = source.indexOf('\nfunction parseLocationNameRegenResponse(', parseStart);
    const start = source.indexOf('async function ensureThingNamesAllowed(');
    const end = source.indexOf('\nGlobals.ensureThingNamesAllowed', start);
    assert.ok(helperStart >= 0 && helperEnd > helperStart && parseStart >= 0 && parseEnd > parseStart && start >= 0 && end > start);
    const calls = [], logs = [];
    const context = { Array, Boolean, Error, JSON, Map, Math, Number, Object, Set, String, Utils,
        Globals: {}, PromptFailureReporter, runPromptWithParseRetries,
        getSlopWordList: () => ['scavenged'], hasConfiguredAiBackend: () => true,
        findRegionByLocationId: () => null, prepareBasePromptContext: async () => ({}),
        promptEnv: { render: () => 'rendered' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'rename' }),
        LLMClient: { chatCompletion: async options => { calls.push(structuredClone(options)); const value = responses.shift(); assert.notEqual(value, undefined, 'unexpected name completion'); if (value instanceof Error) throw value; return value; }, logPrompt: entry => { logs.push(entry); } },
        console: { warn() {}, log() {}, error() {} }
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(helperStart, helperEnd)}\n${source.slice(parseStart, parseEnd)}\n${source.slice(start, end)}\nthis.repair = ensureThingNamesAllowed;`, context);
    return { repair: context.repair, calls, logs };
}
const response = name => `<items><item><id>item_name_request_1</id><name>${name}</name></item></items>`;

test('allowed item names need no additional completion', async () => {
    const h = harness();
    const item = { id: 'item_name_request_1', name: 'Server Plating Fragment', description: 'A metal fragment.' };
    await h.repair({ things: [item] });
    assert.equal(item.name, 'Server Plating Fragment');
    assert.equal(h.calls.length, 0);
});

test('malformed XML and a banned replacement retry locally before an allowed name is applied', async () => {
    const h = harness(['<items><item>', response('Scavenged Plate'), response('Server Plating Fragment')]);
    const item = { id: 'item_name_request_1', name: 'Scavenged Server Plating Fragment', description: 'A metal fragment.' };
    await h.repair({ things: [item], maxAttempts: 3 });
    assert.equal(item.name, 'Server Plating Fragment');
    assert.equal(item.description, 'A metal fragment.');
    assert.equal(h.calls.length, 3);
    assert.equal(h.logs.length, 3);
    assert.match(h.calls[1].messages.at(-1).content, /xml|item/i);
    assert.match(h.calls[2].messages.at(-1).content, /scavenged/i);
});

test('repeated invalid replacements terminate without mutating the item and preserve the error cause', async () => {
    const h = harness([response('Scavenged Plate'), response('Scavenged Scrap')]);
    const item = { id: 'item_name_request_1', name: 'Scavenged Server Plating Fragment', description: 'A metal fragment.' };
    await assert.rejects(h.repair({ things: [item], maxAttempts: 2 }), error => {
        assert.match(`${error.message} ${error.cause?.message || ''}`, /scavenged/i);
        assert.ok(error.cause, 'terminal retry error retains its validation cause');
        return true;
    });
    assert.equal(item.name, 'Scavenged Server Plating Fragment');
    assert.equal(item.description, 'A metal fragment.');
    assert.equal(h.calls.length, 2);
});

test('completion failures preserve the original error', async () => {
    const failure = new Error('name repair transport failed');
    const h = harness([failure]);
    const item = { id: 'item_name_request_1', name: 'Scavenged Server Plating Fragment' };
    await assert.rejects(h.repair({ things: [item] }), error => {
        let current = error;
        while (current && current !== failure) current = current.cause;
        assert.equal(current, failure);
        return true;
    });
    assert.equal(item.name, 'Scavenged Server Plating Fragment');
});

test('name-only repair rejects extra fields and unknown IDs before accepting exact XML', async () => {
    const h = harness([
        '<items><item><id>item_name_request_1</id><name>Server Plate</name><description>Invented detail.</description></item></items>',
        '<items><item><id>wrong</id><name>Server Plate</name></item></items>',
        response('Server Plate')
    ]);
    const item = { id: 'item_name_request_1', name: 'Scavenged Server Plate', description: 'Original detail.' };
    await h.repair({ things: [item], namesOnly: true, maxAttempts: 3 });
    assert.equal(item.name, 'Server Plate');
    assert.equal(item.description, 'Original detail.');
    assert.equal(h.calls.length, 3);
    assert.match(h.calls[1].messages.at(-1).content, /description/i);
    assert.match(h.calls[2].messages.at(-1).content, /wrong|id/i);
});

test('a world reset during a batch name repair stops before later repairs and matching', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function createItemReuseSession(');
    const end = source.indexOf('\nfunction carryPendingRegionOwnership(', start);
    assert.ok(start >= 0 && end > start);
    let release, started, current = true, matches = 0;
    const waiting = new Promise(resolve => { started = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const repairs = [];
    const context = { Array, Error, Object, TypeError,
        sharedItemReuseService: { createSession: () => ({
            assertCurrent() { if (!current) throw new Error('world changed'); },
            async resolveBatch() { matches++; return []; }
        }) },
        repairNewCanonicalItemName: async ({ name }) => { repairs.push(name); started(); await gate; return { name: 'Server Plate' }; },
        assertCanonicalItemNamesAllowed() {}, isExistingCanonicalItemName: () => false
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.create = createItemReuseSession;`, context);
    const running = context.create().resolveBatch([{ name: 'Scavenged Plate' }, { name: 'Scavenged Wire' }]);
    await waiting;
    current = false;
    release();
    await assert.rejects(running, /world changed/);
    assert.deepEqual(repairs, ['Scavenged Plate']);
    assert.equal(matches, 0);
});

test('adapter leaves valid proposals and explicitly bound canonical identities unchanged without name completions', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const fragment = (start, end) => {
        const first = source.indexOf(start), last = source.indexOf(end, first);
        assert.ok(first >= 0 && last > first);
        return source.slice(first, last);
    };
    let repairCalls = 0;
    const received = [];
    const context = { Array, Error, Map, Object, Set, String, TypeError,
        getSlopWordList: () => ['scavenged'], findThingByName: () => null,
        ItemCatalogue: { getFamiliesByName: () => [] },
        ensureThingNamesAllowed: async () => { repairCalls++; throw new Error('unexpected completion'); },
        sharedItemReuseService: { createSession: () => ({
            assertCurrent() {},
            async resolve(request) { received.push(request); return { name: request.name, shortDescription: 'A useful plate.', itemReuseResolution: { proposedName: request.name, canonicalName: request.name, familyId: request.familyId || null } }; }
        }) }
    };
    vm.createContext(context);
    vm.runInContext(`${fragment('function getSlopWordsFromName(', '\nasync function ensureLocationNameAllowed(')}\n${fragment('function createItemReuseSession(', '\nfunction carryPendingRegionOwnership(')}\nthis.create = createItemReuseSession;`, context);
    const session = context.create();
    const good = await session.resolve({ name: 'Server Plate', rarity: 'common', count: 2 });
    const bound = await session.resolve({ name: 'Scavenged Legacy Plate', familyId: 'family_1', rarity: 'common', count: 1 });
    assert.equal(good.name, 'Server Plate');
    assert.equal(bound.name, 'Scavenged Legacy Plate');
    assert.equal(received[1].familyId, 'family_1');
    assert.equal(repairCalls, 0);
});
