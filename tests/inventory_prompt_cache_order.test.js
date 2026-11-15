const test = require('node:test');
const assert = require('node:assert/strict');
const nunjucks = require('nunjucks');

const env = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false });
const context = name => ({
    itemBatchPlanningOnly: true,
    attributeDefinitions: { strength: { description: 'Power.' } },
    gearSlots: ['head'],
    character: { name, role: 'Merchant', description: `${name} sells things.` },
    rarityDefinitions: [{ key: 'common', label: 'Common', description: 'Common.' }],
    itemReuseFamilies: [{ id: 'itemfamily_clamp', name: 'Loose Conduit Clamp', rarities: ['common'] }]
});

test('inventory roster renders the shared family catalogue once, before the character, so NPCs share a cached prefix', () => {
    const a = env.render('_includes/inventory-generator.njk', context('Ada'));
    const b = env.render('_includes/inventory-generator.njk', context('Bo'));
    assert.equal(a.split('<reusableFamilies>').length - 1, 1);
    assert.equal(a.split('Configured rarities:').length - 1, 1);
    assert.ok(a.indexOf('</reusableFamilies>') < a.indexOf('<character>'));
    let shared = 0;
    while (a[shared] === b[shared]) shared += 1;
    assert.ok(shared > a.indexOf('</reusableFamilies>'), 'the prompts diverge only after the catalogue');
});

test('container contents planning still renders the catalogue', () => {
    const output = env.render('_includes/thing-generator-contents.njk', context('Box'));
    assert.equal(output.split('<reusableFamilies>').length - 1, 1);
});

test('roster shared task reference precedes mutable location and owner in full base wrapper', () => {
    const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
    const env = createPromptEnv();
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const sharedLocation = { id: 'origin', name: 'Origin', description: 'Origin.', exits: [], items: [], statusEffects: [] };
    const sharedRegion = { name: 'Region', description: 'Region.', locations: [], connectedRegions: [] };
    const make = (owner, scene) => ({ ...buildBaseRenderContext({ promptUsesCaching: true }), ...context(owner),
        promptType: 'inventory-generator', gearSlots: ['head'], character: { name: owner, role: 'Merchant', description: `${owner} sells.`, class: 'Trader', level: 1, race: 'Human' },
        currentLocation: { ...sharedLocation, id: 'target', name: 'Target', description: scene }, regionContext: sharedRegion, npcs: [], itemsInScene: [],
        sharedLocationScope: { currentLocation: sharedLocation, regionContext: sharedRegion, npcs: [], itemsInScene: [] } });
    const a = env.render('base-context.xml.njk', make('Ada', 'First scene.'));
    const b = env.render('base-context.xml.njk', make('Bo', 'Changed scene.'));
    const refStart = a.indexOf('<reusableFamilies>'), refEnd = a.indexOf('</reusableFamilies>') + '</reusableFamilies>'.length;
    assert.ok(refStart > a.indexOf(marker));
    assert.ok(refEnd < a.indexOf('<taskLocation>'));
    assert.equal((a.match(/<reusableFamilies>/g) || []).length, 1);
    assert.equal(a.slice(0, refEnd), b.slice(0, b.indexOf('</reusableFamilies>') + '</reusableFamilies>'.length));
    assert.match(a.slice(refEnd), /First scene\.[\s\S]*Ada/);
    assert.match(b.slice(refEnd), /Changed scene\.[\s\S]*Bo/);
});

test('container and inventory roster render explicit unknown rarity requirements for every seed', () => {
    const { addXmlTextFilter } = require('../nunjucks_filters.js');
    const { describeItemBatchSeedRequirements } = require('../ItemBatchGenerationPlan.js');
    const renderEnv = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false });
    addXmlTextFilter(renderEnv);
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
    const render = seed => renderEnv.render('_includes/item-batch-plan-single-v3.njk', { ...context('Fixture'),
        itemBatchRequestXml: '<name>Known Name</name>', itemBatchSeedRequirements: describeItemBatchSeedRequirements([seed]) });
    assert.match(render({ name: 'Known Name', count: 0 }), /<requiredFields><field>rarity<\/field><\/requiredFields>/);
    assert.match(render({ name: 'Known Name', count: 0, rarity: 'common', relativeLevel: 0 }), /<requiredFields><\/requiredFields>/);
    assert.match(render({ count: 1 }), /<requiredFields><field>name<\/field><field>rarity<\/field><\/requiredFields>/);
    assert.match(render({ name: 'Known Name' }), /Only a rarity explicitly supplied by this exact request fixes rarity/i);
});
