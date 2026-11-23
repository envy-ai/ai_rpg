'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const nunjucks = require('nunjucks');
const { addXmlTextFilter } = require('../nunjucks_filters.js');
const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');

function environment(v4) {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false });
    addXmlTextFilter(env);
    if (v4) env.addGlobal('itemFamilySimilarityV4', true);
    return env;
}
const context = { canonicalItemFamiliesV3: true, itemBatchPlanningOnly: true,
    character: { name: 'Fixture', role: 'Merchant', description: 'A merchant.' }, attributeDefinitions: {}, gearSlots: [],
    rarityDefinitions: [{ key: 'common', label: 'Common', description: 'Ordinary' }],
    itemBatchRarityKeys: ['common'], itemBatchSeedRequirements: [], itemBatchAllowAdditionalEntries: false,
    container: { name: 'Box', containerContents: [] }, equipmentSlots: [] };

test('old server without the v4 global renders intent-free rosters; new server opts into intent', () => {
    for (const template of ['_includes/inventory-generator.njk', '_includes/thing-generator-contents.njk']) {
        const oldPrompt = environment(false).render(template, context);
        const newPrompt = environment(true).render(template, context);
        assert.doesNotMatch(oldPrompt, /designIntent/, template);
        assert.match(newPrompt, /designIntent/, template);
    }
});

test('old roster schemas reject the new designIntent field and v4 schemas accept it', () => {
    for (const [base, xml] of [
        ['items-plan', '<itemsPlan><item><name>Foam</name><rarity>common</rarity><designIntent>Seals gaps</designIntent></item></itemsPlan>'],
        ['things-plan', '<thingsPlan><item><name>Foam</name><itemOrScenery>item</itemOrScenery><rarity>common</rarity><designIntent>Seals gaps</designIntent></item></thingsPlan>'],
        ['thing-separate-plan', '<thingsPlan><item><name>Foam</name><rarity>common</rarity><designIntent>Seals gaps</designIntent></item></thingsPlan>'],
        ['craft-output-roster', '<item><name>Foam</name><rarity>common</rarity><designIntent>Seals gaps</designIntent></item>']
    ]) {
        assert.ok(new XmlClosingTagGuard({schema: loadXmlGenerationSchema(`${base}-v3.schema.xml`)}).inspect(xml), `${base} old schema`);
        assert.equal(new XmlClosingTagGuard({schema: loadXmlGenerationSchema(`${base}-v4.schema.xml`)}).inspect(xml), null, `${base} new schema`);
    }
});
