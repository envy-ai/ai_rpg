const test = require('node:test');
const assert = require('node:assert/strict');
const { parseItemBatchPlan, validateItemBatchPlanAgainstSeeds, validateItemBatchExpansion, combineItemBatchEntries } = require('../ItemBatchGenerationPlan.js');
const rarities = [{ key: 'common', label: 'Common' }, { key: 'rare', label: 'Rare' }];

test('mixed batch preserves counts, rarity and approved order when combining reused and expanded entries', () => {
    const plan = parseItemBatchPlan('<itemsPlan><item><name>Key</name><rarity>Rare</rarity><count>2</count></item><item><name>Map</name><rarity>Common</rarity><count>1</count></item></itemsPlan>', { rarityDefinitions: rarities });
    validateItemBatchPlanAgainstSeeds(plan, [{ name: 'Key', count: 2, rarity: 'rare' }, { name: 'Map', count: 1 }], { rarityDefinitions: rarities });
    const known = { ...plan[0], description: 'Remembered key.' };
    const expanded = [{ ...plan[1], description: 'Detailed map.' }];
    validateItemBatchExpansion(expanded, [plan[1]]);
    assert.deepEqual(combineItemBatchEntries(plan, [known, null], expanded), [known, expanded[0]]);
    assert.throws(() => validateItemBatchExpansion([{ ...expanded[0], rarity: 'rare' }], [plan[1]]), /rarity/);
    assert.throws(() => validateItemBatchPlanAgainstSeeds(plan, [{ name: 'Key', count: 3 }, { name: 'Map', count: 1 }], { rarityDefinitions: rarities }), /count/);
});

test('frozen seed fields are omitted, blank or echoed identically while unknown values are authored', () => {
    const seeds = [{ name: 'Fixed', rarity: 'Common', count: 0, relativeLevel: 0 }, { name: 'Partial', count: 2 }];
    for (const first of ['<item/>', '<item><name/><rarity> </rarity><count></count><relativeLevel/></item>', '<item><name>Fixed</name><rarity>common</rarity><count>0</count><relativeLevel>0</relativeLevel></item>']) {
        const xml = `<itemsPlan>${first}<item><rarity>Rare</rarity><relativeLevel>1</relativeLevel></item></itemsPlan>`;
        assert.deepEqual(parseItemBatchPlan(xml, { rarityDefinitions: rarities, seeds }), [
            { name: 'Fixed', rarity: 'common', count: 0, relativeLevel: 0, itemOrScenery: 'item' },
            { name: 'Partial', rarity: 'rare', count: 2, relativeLevel: 1, itemOrScenery: 'item' }
        ]);
    }
});

test('seed conflict, missing unknown choice, extra fields, and row count fail with no partial plan', () => {
    const seeds = [{ name: 'Fixed', rarity: 'common', count: 0, relativeLevel: 0 }];
    for (const [body, pattern] of [['<count>1</count>', /count/], ['<relativeLevel>1</relativeLevel>', /relativeLevel/], ['<name>Other</name>', /name/], ['<rarity>rare</rarity>', /rarity/], ['<description>Invented</description>', /unknown|duplicate/]]) {
        assert.throws(() => parseItemBatchPlan(`<itemsPlan><item>${body}</item></itemsPlan>`, { rarityDefinitions: rarities, seeds }), pattern);
    }
    assert.throws(() => parseItemBatchPlan('<itemsPlan><item/></itemsPlan>', { rarityDefinitions: rarities, seeds: [{ name: 'Only name' }] }), /rarity/);
    assert.throws(() => parseItemBatchPlan('<itemsPlan><item/><item/></itemsPlan>', { rarityDefinitions: rarities, seeds }), /exactly 1/i);
});

test('container roster accepts seeded minimum and extra entries while default batches remain exact', () => {
    const seeds = [{ name: 'Key', rarity: 'common', count: 2 }];
    const options = { rarityDefinitions: rarities, seeds, allowAdditionalEntries: true, minimumSeedCounts: true };
    const xml = '<itemsPlan><item><count>3</count></item><item><name>Map</name><rarity>rare</rarity></item></itemsPlan>';
    const result = parseItemBatchPlan(xml, options);
    assert.deepEqual(result.map(row => [row.name, row.count, row.rarity]), [['Key', 3, 'common'], ['Map', 1, 'rare']]);
    assert.equal(parseItemBatchPlan('<itemsPlan><item/></itemsPlan>', options)[0].count, 2);
    assert.throws(() => parseItemBatchPlan('<itemsPlan><item><count>1</count></item></itemsPlan>', options), /count/i);
    assert.throws(() => parseItemBatchPlan(xml, { rarityDefinitions: rarities, seeds }), /count|exactly/i);
});

test('logged conduit roster identifies unknown seed rarities and accepts a corrected response', () => {
    const definitions = [{ key: 'junk', label: 'Junk' }, { key: 'common', label: 'Common' }, { key: 'uncommon', label: 'Uncommon' }, { key: 'rare', label: 'Rare' }];
    const seeds = [{ name: 'Purified Fiber-Optic Strand', count: 1 }, { name: 'Beta-Era Source Code Fragment', count: 1 }, { name: 'Intact Circuit Board', count: 1 }];
    const rejected = `<itemsPlan>
  <item><count>1</count></item>
  <item><name>Beta-Era Source Code Fragment</name><rarity>rare</rarity></item>
  <item><count>1</count></item>
  <item><name>Copper Wire Coil</name><count>4</count><rarity>junk</rarity><relativeLevel>1</relativeLevel></item>
  <item><name>Data Cube: Server Diagnostics</name><rarity>uncommon</rarity><relativeLevel>3</relativeLevel></item>
</itemsPlan>`;
    const options = { rarityDefinitions: definitions, seeds, allowAdditionalEntries: true, minimumSeedCounts: true };
    assert.throws(() => parseItemBatchPlan(rejected, options), error => /(?:entry|item).*1/i.test(error.message) && /rarity/i.test(error.message)
        && /item\[1\]\.rarity/i.test(error.message) && /item\[3\]\.rarity/i.test(error.message)
        && definitions.every(value => error.message.toLowerCase().includes(value.key)));
    const corrected = rejected.replace('<item><count>1</count></item>', '<item><rarity>common</rarity></item>')
        .replace('<item><count>1</count></item>', '<item><rarity>uncommon</rarity></item>');
    const plan = parseItemBatchPlan(corrected, options);
    assert.deepEqual(plan.slice(0, 3).map(row => [row.name, row.rarity, row.count]), [
        ['Purified Fiber-Optic Strand', 'common', 1], ['Beta-Era Source Code Fragment', 'rare', 1], ['Intact Circuit Board', 'uncommon', 1]
    ]);
    assert.equal(plan.length, 5);
});

test('unknown design requires compact intent, while supplied guidance binds without another question', () => {
    const options = { rarityDefinitions: rarities, requireDesignIntent: true };
    const row = intent => `<itemsPlan><item><name>Repair Foam</name><rarity>${rarities[0].key}</rarity>${intent}</item></itemsPlan>`;
    for (const omitted of ['', '<designIntent/>', '<designIntent></designIntent>', '<designIntent>  </designIntent>']) {
        assert.throws(() => parseItemBatchPlan(row(omitted), options), /item\[1\]\.designIntent/i);
    }
    assert.equal(parseItemBatchPlan(row('<designIntent>Seals pressure leaks</designIntent>'), options)[0].designIntent, 'Seals pressure leaks');
    const known = `<itemsPlan><item><rarity>${rarities[0].key}</rarity></item></itemsPlan>`;
    const result = parseItemBatchPlan(known, { ...options, seeds: [{ name: 'Repair Foam', description: 'A pressure-sealing foam' }] });
    assert.equal(result[0].name, 'Repair Foam');
    assert.equal(parseItemBatchPlan(known, { ...options, seeds: [{ name: 'Repair Foam' }] })[0].name, 'Repair Foam');
    const guided = parseItemBatchPlan(row(''), { ...options, seeds: [{ description: 'A pressure-sealing foam' }] });
    assert.equal(guided[0].name, 'Repair Foam');
});

test('a free dagger proposal requires intent even when character background describes daggers', () => {
    const options = { rarityDefinitions: rarities, requireDesignIntent: true };
    const response = intent => `<itemsPlan><item><name>Void Dagger</name><rarity>common</rarity>${intent}</item></itemsPlan>`;
    for (const blank of ['', '<designIntent/>', '<designIntent></designIntent>', '<designIntent> \n </designIntent>']) {
        assert.throws(() => parseItemBatchPlan(response(blank), options), error =>
            /item\[1\]\.designIntent/i.test(error.message) && /Void Dagger/i.test(error.message)
            && /(?:form|use|purpose|feature)/i.test(error.message));
    }
    const plan = parseItemBatchPlan(response('<designIntent>Curved ritual blade for opening void portals</designIntent>'), options);
    assert.equal(plan[0].designIntent, 'Curved ritual blade for opening void portals');
});

test('proposal prompts omit supplied catalogue references and preserve independent intent guidance', () => {
    const { createPromptEnv } = require('./helpers/baseContextFixtures.js');
    const env = createPromptEnv();
    const fixture = { itemReuseFamilies: [{id: 'itemfamily_987', name: 'CATALOGUE_SENTINEL', rarities: ['common']}],
        itemBatchRarityKeys: ['common'], itemBatchSeedRequirements: [], itemBatchAllowAdditionalEntries: false };
    for (const template of ['_includes/item-batch-plan-v4.njk', '_includes/item-batch-plan-single-v4.njk']) {
        const rendered = env.render(template, fixture);
        assert.doesNotMatch(rendered, /CATALOGUE_SENTINEL|itemfamily_987/);
        assert.match(rendered, /designIntent/i);
        assert.match(rendered, /(?:character descriptions|world prose)[\s\S]*?context do not fix/i);
        assert.match(rendered, /restate[\s\S]*?designIntent/i);
        assert.match(rendered, /(?:exact requested row)[\s\S]*?(?:fixed name)[\s\S]*?(?:design guidance)/i);
    }
});
