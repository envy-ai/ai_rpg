const test = require('node:test');
const assert = require('node:assert/strict');
const nunjucks = require('nunjucks');

const env = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false });
require('../nunjucks_filters.js').addXmlTextFilter(env);
env.addGlobal('itemFamilySimilarityV4', true);
const catalogueRow = '* itemfamily_clamp: Loose Conduit Clamp (common)';
const context = name => ({
    itemBatchPlanningOnly: true,
    attributeDefinitions: { strength: { description: 'Power.' } },
    gearSlots: ['head'],
    character: { name, role: 'Merchant', description: `${name} sells things.` },
    rarityDefinitions: [{ key: 'common', label: 'Common', description: 'Common.' }],
    itemReuseFamilies: [{ id: 'itemfamily_clamp', name: 'Loose Conduit Clamp', rarities: ['common'] }]
});

test('inventory and container proposal prompts omit the saved family catalogue', () => {
    for (const template of ['_includes/inventory-generator.njk', '_includes/thing-generator-contents.njk']) {
        for (const name of ['Ada', 'Bo']) {
            const output = env.render(template, context(name));
            assert.doesNotMatch(output, /itemfamily_clamp|Loose Conduit Clamp/);
        }
    }
});

test('inventory proposal retains its shared base prefix while omitting catalogue entries', () => {
    const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
    const renderEnv = createPromptEnv();
    renderEnv.addGlobal('itemFamilySimilarityV4', true);
    require('../nunjucks_filters.js').addItemContextFilter(renderEnv);
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const sharedLocation = { id: 'origin', name: 'Origin', description: 'Origin.', exits: [], items: [], statusEffects: [] };
    const sharedRegion = { name: 'Region', description: 'Region.', locations: [], connectedRegions: [] };
    const make = (owner, scene) => ({ ...buildBaseRenderContext({ promptUsesCaching: true }), ...context(owner),
        promptType: 'inventory-generator', gearSlots: ['head'], character: { name: owner, role: 'Merchant', description: `${owner} sells.`, class: 'Trader', level: 1, race: 'Human' },
        currentLocation: { ...sharedLocation, id: 'target', name: 'Target', description: scene }, regionContext: sharedRegion, npcs: [], itemsInScene: [],
        sharedLocationScope: { currentLocation: sharedLocation, regionContext: sharedRegion, npcs: [], itemsInScene: [] } });
    for (const canonicalItemFamiliesV3 of [false, true]) {
        const a = renderEnv.render('base-context.xml.njk', { ...make('Ada', 'First scene.'), canonicalItemFamiliesV3 });
        const b = renderEnv.render('base-context.xml.njk', { ...make('Bo', 'Changed scene.'), canonicalItemFamiliesV3 });
        assert.ok(a.includes(marker));
        assert.equal(a.slice(0, a.indexOf(marker)), b.slice(0, b.indexOf(marker)));
        assert.doesNotMatch(a, /itemfamily_clamp|Loose Conduit Clamp/);
        assert.match(a.slice(a.indexOf(marker)), /First scene\.[\s\S]*Ada/);
        assert.match(b.slice(b.indexOf(marker)), /Changed scene\.[\s\S]*Bo/);
    }
});

test('container and inventory roster render explicit unknown rarity requirements for every seed', () => {
    const { addXmlTextFilter } = require('../nunjucks_filters.js');
    const { describeItemBatchSeedRequirements } = require('../ItemBatchGenerationPlan.js');
    const renderEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false });
    addXmlTextFilter(renderEnv);
    renderEnv.addGlobal('itemFamilySimilarityV4', true);
    const seeds = [{ name: 'Purified Fiber-Optic Strand', count: 1 }, { name: 'Beta-Era Source Code Fragment', count: 1 }, { name: 'Intact Circuit Board', count: 1 },
        { name: 'Fixed Tier', count: 0, relativeLevel: 0, rarity: 'common' }];
    const requirements = describeItemBatchSeedRequirements(seeds);
    assert.deepEqual(requirements.map(row => row.needsRarity), [true, true, true, false]);
    for (const template of ['_includes/thing-generator-contents.njk', '_includes/inventory-generator.njk']) for (const tinybrain of [false, true]) {
        const output = renderEnv.render(template, { ...context('Fixture'), canonicalItemFamiliesV3: true, itemBatchPlanningOnly: true,
            itemBatchAllowAdditionalEntries: true, itemBatchSeedRequirements: requirements, itemBatchRarityKeys: ['junk','common','uncommon','rare'],
            container: { name: 'Conduit', containerContents: seeds }, equipmentSlots: [], tinybrain });
        assert.match(output, /<configuredRarityKeys>[\s\S]*<rarity>junk<\/rarity>[\s\S]*<rarity>rare<\/rarity>/);
        assert.match(output, /<position>1<\/position><knownName>Purified Fiber-Optic Strand<\/knownName><requiredFields><field>rarity<\/field>/);
        assert.match(output, /<position>3<\/position><knownName>Intact Circuit Board<\/knownName><requiredFields><field>rarity<\/field>/);
        assert.match(output, /<position>4<\/position><knownName>Fixed Tier<\/knownName><requiredFields><\/requiredFields>/);
        assert.match(output, /only an explicit rarity in that requested row/i);
    }
});

test('single-item roster tells the model which name and rarity choices remain unknown', () => {
    const { addXmlTextFilter } = require('../nunjucks_filters.js');
    const { describeItemBatchSeedRequirements } = require('../ItemBatchGenerationPlan.js');
    const renderEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false }); addXmlTextFilter(renderEnv);
    const render = seed => renderEnv.render('_includes/item-batch-plan-single-v4.njk', { ...context('Fixture'),
        itemBatchRequestXml: '<name>Known Name</name>', itemBatchSeedRequirements: describeItemBatchSeedRequirements([seed]) });
    assert.match(render({ name: 'Known Name', count: 0 }), /<requiredFields><field>rarity<\/field><\/requiredFields>/);
    assert.match(render({ name: 'Known Name', count: 0, rarity: 'common', relativeLevel: 0 }), /<requiredFields><\/requiredFields>/);
    assert.match(render({ count: 1 }), /<requiredFields><field>name<\/field><field>rarity<\/field><field>designIntent<\/field><\/requiredFields>/);
    assert.match(render({ name: 'Known Name' }), /Only a rarity explicitly supplied by this exact request fixes rarity/i);
});

test('family reference rows preserve catalogue order, optional IDs and XML-safe text', () => {
    const families = [
        { id: 'itemfamily_1', name: 'Clamp & <Bracket>', rarities: ['junk', 'common', 'uncommon'] },
        { name: 'New "Family"', rarities: ['rare'] },
        { id: 'itemfamily_2', name: 'Final <family>', rarities: [] }
    ];
    for (const template of ['_includes/item-family-reference.njk']) {
        const render = itemReuseFamilies => env.render(template, { ...context('Fixture'), itemReuseFamilies });
        const output = render(families);
        const rows = output.split(/\r?\n/).filter(line => line.startsWith('* '));
        assert.deepEqual(rows, [
            '* itemfamily_1: Clamp &amp; &lt;Bracket&gt; (junk, common, uncommon)',
            '* New "Family" (rare)',
            '* itemfamily_2: Final &lt;family&gt; ()'
        ]);
        assert.doesNotMatch(output, /<\/?(?:family|reusableFamilies|knownCanonicalFamilies)>/);
        assert.doesNotMatch(render([]), /^\* /m);
    }
});

test('single, container, inventory and location proposals omit catalogue rows and retain XML response instructions', () => {
    const fixture = { ...context('Fixture'), canonicalItemFamiliesV3: true,
        container: { name: 'Box', containerContents: [] }, equipmentSlots: [],
        itemBatchRequestXml: '<name>Known</name>', itemBatchSeedRequirements: [],
        location: { name: 'Room', description: 'A room.' }, region: { regionName: 'Town', regionDescription: 'A town.' },
        setting: {}, settingDescription: 'A world.', recentThings: [], lorebookEntries: [],
        rarityList: { items: {}, scenery: {} }, itemCount: 1, sceneryCount: 0 };
    for (const tinybrain of [false, true]) {
        for (const template of ['_includes/item-batch-plan-single-v4.njk', '_includes/thing-generator-contents.njk', '_includes/inventory-generator.njk']) {
            const output = env.render(template, { ...fixture, tinybrain, canonicalItemFamiliesV3: template === '_includes/item-batch-plan-single-v4.njk' });
            assert.equal(output.split(catalogueRow).length - 1, 0, `${template}, tinybrain=${tinybrain}`);
            assert.doesNotMatch(output, /<\/?(?:family|reusableFamilies|knownCanonicalFamilies)>/);
            assert.match(output, /itemsPlan/);
            assert.match(output, /XML/);
        }
        for (const template of ['_includes/location-generator-things.njk', '_includes/location-generator-things-v3.njk']) {
            const render = locationThingsExpansion => env.render(template, { ...fixture, tinybrain,
                locationThingsPlanningOnly: !locationThingsExpansion, locationThingsExpansion });
            const roster = render(false);
            assert.equal(roster.split(catalogueRow).length - 1, 0, `${template}, tinybrain=${tinybrain}`);
            assert.doesNotMatch(roster, /<\/?(?:family|reusableFamilies|canonicalFamilies)>/);
            assert.match(roster, /<thingsPlan>/);
            const expansion = render(true);
            assert.equal(expansion.split(catalogueRow).length - 1, 0);
            assert.match(expansion, /<things>/);
            assert.match(expansion, /XML only/i);
        }
    }
});
