'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Utils = require('../Utils.js');
const Globals = require('../Globals.js');
const { formatItemFamilyMatchRequests, parseItemFamilyMatches } = require('../ItemFamilyMatch.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('../PromptRetryPolicy.js');
const PromptFailureReporter = require('../PromptFailureReporter.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

const previousConfig = Globals.config;
Globals.config = { ...(previousConfig || {}), strictXMLParsing: true };
test.after(() => { Globals.config = previousConfig; });

function fragment(source, start, end) {
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert.ok(a >= 0 && b > a, `missing source fragment ${start}`);
    return source.slice(a, b);
}

test('matching repairs a banned newName and revalidates the repaired name for collisions', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const matchResponses = [
        '<itemFamilyMatches><match><row>1</row><createNew>true</createNew><newName>Scavenged Plate</newName></match></itemFamilyMatches>',
        '<itemFamilyMatches><match><row>1</row><createNew>true</createNew><newName>Scavenged Panel</newName></match></itemFamilyMatches>'
    ];
    const names = ['Existing Plate', 'Fresh Panel'];
    const matchCalls = [], nameCalls = [], logs = [], seen = [];
    const context = { Utils, Globals: {}, PromptFailureReporter, runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts,
        formatItemFamilyMatchRequests, parseItemFamilyMatches, config: {},
        getSlopWordList: () => ['scavenged'], hasConfiguredAiBackend: () => true,
        ItemCatalogue: { getFamiliesByName: () => [] }, findRegionByLocationId: () => null,
        prepareBasePromptContext: async () => ({}), promptEnv: { render: () => 'rendered' },
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'task' }),
        LLMClient: { resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 1 } }),
            chatCompletion: async options => { nameCalls.push(structuredClone(options)); const name = names.shift(); assert.ok(name); return `<items><item><id>item_name_request_1</id><name>${name}</name></item></items>`; },
            logPrompt: entry => logs.push(entry) },
        runGenerationPromptCompletion: async ({ requestOptions }) => { matchCalls.push(structuredClone(requestOptions)); const response = matchResponses.shift(); assert.ok(response); return response; },
        formatGenerationPromptMessageForLog: value => value.content,
        console: { warn() {}, log() {}, error() {} } };
    vm.createContext(context);
    vm.runInContext([
        fragment(source, 'function itemReuseSeedXml(', '\nasync function authorStandardItemFamily('),
        fragment(source, 'function getSlopWordsFromName(', '\nasync function ensureLocationNameAllowed('),
        fragment(source, 'function parseThingNameRegenResponse(', '\nfunction parseLocationNameRegenResponse('),
        fragment(source, 'async function ensureThingNamesAllowed(', '\nGlobals.ensureThingNamesAllowed'),
        'this.match = matchStandardItemFamilies;'
    ].join('\n'), context);
    const requests = [{ proposal: { name: 'Existing Plate', rarity: 'common', designIntent: 'Protects circuitry' }, collision: true, candidates: [] }];
    const result = await context.match({ requests, context: { baseContext: {} }, validateDecision(decision) {
        seen.push(decision.newName);
        if (decision.newName === 'Existing Plate') throw new Error('newName collides with existing family; choose a distinct name');
    } });
    assert.equal(result[0].newName, 'Fresh Panel');
    assert.deepEqual(seen, ['Scavenged Plate', 'Existing Plate', 'Scavenged Panel', 'Fresh Panel']);
    assert.equal(nameCalls.length, 2);
    assert.ok(nameCalls.every(call => call.xmlSchema === 'item-name-repair.schema.xml' && call.allowToolCalls === false));
    assert.match(matchCalls[1].messages.at(-1).content, /collides.*distinct/i);
    assert.equal(logs.filter(entry => entry.prefix === 'thing_name_regen').length, 2);
    assert.equal(logs.filter(entry => entry.prefix === 'item_family_matching').length, 2);
});

test('real name-only insert escapes evidence after the shared prefix and retains the legacy protocol', () => {
    const env = createPromptEnv();
    const base = buildBaseRenderContext({ promptUsesCaching: true });
    const item = { id: 'id<&', name: 'Scavenged <plate>', description: 'A & B', nameRepairContextXml: '<designIntent>fits &lt;slot&gt;</designIntent>' };
    const render = namesOnly => env.render('base-context.xml.njk', { ...base, promptType: 'item-name-regen', itemNameRegen: { items: [item], bannedWords: ['scavenged', 'x&y'], namesOnly } });
    const modern = render(true), legacy = render(false);
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    assert.ok(modern.includes(marker) && legacy.includes(marker));
    assert.equal(modern.slice(0, modern.indexOf(marker)), legacy.slice(0, legacy.indexOf(marker)));
    const task = modern.slice(modern.indexOf(marker));
    assert.match(task, /<id>id&lt;&amp;<\/id>/);
    assert.match(task, /<disallowedName>Scavenged &lt;plate&gt;<\/disallowedName>/);
    assert.match(task, /<descriptionHint>A &amp; B<\/descriptionHint>/);
    assert.match(task, /<immutableDesign><designIntent>fits &lt;slot&gt;<\/designIntent><\/immutableDesign>/);
    assert.match(task, /<word>x&amp;y<\/word>/);
    assert.doesNotMatch(task, /<oldName>original item name<\/oldName>/);
    assert.match(legacy.slice(legacy.indexOf(marker)), /<oldName>original item name<\/oldName>/);
    assert.match(legacy, /<description>updated description<\/description>/);
});
