'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { formatItemFamilyMatchRequests, parseItemFamilyMatches } = require('../ItemFamilyMatch.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('../PromptRetryPolicy.js');

function harness(responses) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function itemReuseSeedXml(');
    const end = source.indexOf('\nasync function authorStandardItemFamily(', start);
    assert.ok(start >= 0 && end > start);
    const calls = [], logs = [], rendered = [];
    const context = { formatItemFamilyMatchRequests, parseItemFamilyMatches, runPromptWithParseRetries,
        resolveConfiguredPromptMaxAttempts, config: {}, prepareBasePromptContext: async () => ({}),
        promptEnv: { render: (name, data) => { rendered.push(data); return 'rendered'; } },
        parseXMLTemplate: () => ({systemPrompt: 'system', generationPrompt: 'matching task'}),
        LLMClient: { resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 1 } }), logPrompt: entry => logs.push(entry) },
        runGenerationPromptCompletion: async ({requestOptions}) => { calls.push(structuredClone(requestOptions)); return responses[calls.length - 1]; },
        formatGenerationPromptMessageForLog: value => value.content,
        assertCanonicalItemNamesAllowed() {} };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.match = matchStandardItemFamilies;`, context);
    return { match: context.match, calls, logs, rendered };
}
const request = { proposal: { name: 'Foam Sealant', rarity: 'common', designIntent: 'Seals a gap' }, collision: false,
    candidates: [{ reference: 'candidate_1', family: { id: 'itemfamily_1', name: 'Sealant Foam', rarities: ['common'],
        variants: [{ name: 'Sealant Foam', rarity: 'common', description: 'A sealant.', itemOrScenery: 'item', weight: 1 }] } }] };

for (const mode of ['standard', 'tinybrain']) test(`shared match adapter with ${mode} metadata logs rejected and accepted XML and carries actionable feedback`, async () => {
    const bad = '<itemFamilyMatches><match><row>1</row><familyReference>candidate_9</familyReference></match></itemFamilyMatches>';
    const good = bad.replace('candidate_9', 'candidate_1');
    const h = harness([bad, good]);
    const result = await h.match({ requests: [request], context: { baseContext: {}, metadataLabel: `fixture_${mode}` }, validateDecision() {} });
    assert.equal(result[0].familyReference, 'candidate_1');
    assert.equal(h.calls.length, 2); assert.equal(h.logs.length, 2);
    assert.match(h.calls[1].messages.map(message => message.content).join('\n'), /familyReference.*supplied candidate/i);
    assert.equal(h.calls[0].xmlSchema, 'item-family-matches.schema.xml');
    assert.equal(h.calls[0].allowToolCalls, false);
    assert.match(h.rendered[0].itemFamilyMatchRequestsXml, /Sealant Foam/);
});

test('over-budget single-row evidence fails explicitly before prompting', async () => {
    const large = structuredClone(request);
    large.candidates[0].family.variants[0].mechanicsDetail = 'a'.repeat(50000);
    const h = harness([]);
    await assert.rejects(h.match({ requests: [large], context: {}, validateDecision() {} }), /48000.*budget/i);
    assert.equal(h.calls.length, 0); assert.equal(h.logs.length, 0);
});

test('a genuine type conflict reaches matcher retry with actionable candidate and creation guidance', async () => {
    const Thing = require('../Thing.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const ItemReuseService = require('../ItemReuseService.js');
    Thing.clear(); ItemCatalogue.clear();
    try {
        const rarities = [{ key: 'common', label: 'Common', prevalence: 100 }];
        const family = type => ({ minimumRarity: 'common', maximumRarity: 'common', variants: [{
            itemOrScenery: 'item', description: 'A useful object.', type, value: 0
        }] });
        const initial = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => family('consumable') }).createSession();
        await initial.resolve({ name: 'Lubricant', rarity: 'common' });
        const [saved] = initial.commit();
        const selected = '<itemFamilyMatches><match><row>1</row><familyReference>candidate_1</familyReference></match></itemFamilyMatches>';
        const create = '<itemFamilyMatches><match><row>1</row><createNew>true</createNew></match></itemFamilyMatches>';
        const h = harness([selected, create]);
        const service = new ItemReuseService({ rarityDefinitions: rarities,
            searchIndex: { search: () => [{ family: ItemCatalogue.getFamilyById(saved.id) }] },
            matchFamilies: options => h.match(options), authorFamily: async () => family('equipment') });
        const result = await service.createSession().resolve({ name: 'Lubricant Tool', rarity: 'common', seed: { type: 'equipment' } });
        assert.equal(result.type, 'equipment');
        assert.equal(h.calls.length, 2);
        const feedback = h.calls[1].messages.map(message => message.content).join('\n');
        assert.match(feedback, /equipment/);
        assert.match(feedback, /consumable/);
        assert.match(feedback, /familyReference/);
        assert.match(feedback, /createNew/);
    } finally {
        Thing.clear(); ItemCatalogue.clear();
    }
});


test('caller guidance is escaped after the shared cache prefix and contributes to the evidence budget', async () => {
    const good = '<itemFamilyMatches><match><row>1</row><familyReference>candidate_1</familyReference></match></itemFamilyMatches>';
    const h = harness([good]);
    const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
    const base = buildBaseRenderContext({ promptUsesCaching: true });
    await h.match({ requests: [request], context: {baseContext: base, itemContext: 'A & B <repair>', additionalLore: 'Known & useful', abilityContext: 'Fits <slot>'}, validateDecision() {} });
    const rendered = createPromptEnv().render('base-context.xml.njk', h.rendered[0]);
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const prefix = rendered.slice(0, rendered.indexOf(marker));
    const task = rendered.slice(rendered.indexOf(marker));
    assert.ok(rendered.includes(marker));
    assert.doesNotMatch(prefix, /A &amp; B|Known &amp; useful|Fits &lt;slot&gt;/);
    assert.match(task, /A &amp; B &lt;repair&gt;/);
    assert.match(task, /Known &amp; useful/);
    assert.match(task, /Fits &lt;slot&gt;/);
    const huge = harness([]);
    await assert.rejects(huge.match({requests: [request], context: { itemContext: 'x'.repeat(48000) }, validateDecision() {}}), /48000.*budget/i);
    assert.equal(huge.calls.length, 0);
});
