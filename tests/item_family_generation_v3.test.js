'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseItemFamilyV3 } = require('../ItemFamilyGeneration.js');
const Utils = require('../Utils.js');
const rarities = [{ key: 'common', label: 'Common' }, { key: 'uncommon', label: 'Uncommon' }, { key: 'rare', label: 'Rare' }];
const opts = (extra = {}, parseItems = async xml => {
    const doc = Utils.parseXmlDocumentStrict(xml);
    return Array.from(doc.getElementsByTagName('item')).map(item => ({
        name: item.getElementsByTagName('name')[0].textContent,
        rarity: item.getElementsByTagName('rarity')[0].textContent,
        count: Number(item.getElementsByTagName('count')[0].textContent),
        kind: item.getElementsByTagName('itemOrScenery')[0].textContent,
        amount: item.getElementsByTagName('chargePool')[0]?.getElementsByTagName('amount')[0]?.textContent
    }));
}) => ({ request: { name: 'Arc Lamp', requestedRarity: 'common', ...extra }, rarityDefinitions: rarities, parseItems });

test('binds omitted and empty known fields and preserves a fresh charge amount of zero', async () => {
    const xml = '<itemFamily><minimumRarity>common</minimumRarity><maximumRarity>common</maximumRarity><variants><item><shortDescription>A compact lamp.</shortDescription><name> </name><rarity/><count></count><itemOrScenery> </itemOrScenery><chargePool><initialAmount>0</initialAmount><amount/></chargePool></item></variants></itemFamily>';
    const result = await parseItemFamilyV3(xml, opts());
    assert.deepEqual(result.variants, [{ name: 'Arc Lamp', rarity: 'common', count: 1, kind: 'item', amount: '0' }]);
});

test('rejects conflicting fixed echoes and invalid outer fields with actionable paths', async () => {
    const wrap = body => `<itemFamily><minimumRarity>common</minimumRarity><maximumRarity>common</maximumRarity><variants><item><shortDescription>A lamp.</shortDescription>${body}</item></variants></itemFamily>`;
    for (const [body, field] of [['<name>Other</name>', 'name'], ['<rarity>rare</rarity>', 'rarity'], ['<count>0</count>', 'count'], ['<itemOrScenery>scenery</itemOrScenery>', 'itemOrScenery']]) {
        await assert.rejects(parseItemFamilyV3(wrap(body), opts()), new RegExp(`itemFamily\\.variants\\.item\\[1\\]\\.${field}.*(omit|echo)`, 'i'));
    }
    await assert.rejects(parseItemFamilyV3(wrap('').replace('<variants>', '<reusable>false</reusable><variants>'), opts()), /itemFamily\.reusable.*not supported/i);
    await assert.rejects(parseItemFamilyV3(wrap('').replace('<variants>', '<minimumRarity>common</minimumRarity><variants>'), opts()), /itemFamily\.minimumRarity.*duplicate/i);
});

test('extension requires each missing intermediate tier, leaves existing tiers out and preserves native parser error', async () => {
    const request = { requestedRarity: 'rare', existingFamily: { minimumRarity: 'common', maximumRarity: 'common', rarities: ['common'] } };
    await assert.rejects(parseItemFamilyV3('<itemFamily><variants><item/></variants></itemFamily>', opts(request)), /exactly 2.*uncommon.*rare/i);
    const xml = '<itemFamily><minimumRarity/><maximumRarity> </maximumRarity><variants><item><shortDescription>Uncommon lamp.</shortDescription></item><item><shortDescription>Rare lamp.</shortDescription></item></variants></itemFamily>';
    const result = await parseItemFamilyV3(xml, opts(request));
    assert.deepEqual(result.variants.map(item => item.rarity), ['uncommon', 'rare']);
    const original = new Error('native parser rejects item.target.path');
    await assert.rejects(parseItemFamilyV3(xml, opts(request, async () => { throw original; })), error => error === original);
});

test('v3 family fields bind into the real native item XML parser without allocating Things', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const Thing = require('../Thing.js');
    const Globals = require('../Globals.js');
    const { parseHiddenDiscoveryXmlPair } = require('../HiddenDiscovery.js');
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function parseThingsXml');
    const end = source.indexOf('\nasync function parseThingSeparateResponse', start);
    assert.ok(start >= 0 && end > start);
    const context = { Array, Boolean, Error, JSON, Number, Object, String, Utils, Globals, parseHiddenDiscoveryXmlPair,
        StatusEffect: require('../StatusEffect.js'), require: require('node:module').createRequire(require.resolve('../server.js')),
        console, getDefaultRarityLabel: () => 'Common' };
    vm.createContext(context);
    const normalizerStart = source.indexOf('function normalizeRegisteredThingFieldValue('), normalizerEnd = source.indexOf('\nfunction getThingExtensionFieldInputsFromSource(', normalizerStart);
    vm.runInContext(`${source.slice(normalizerStart, normalizerEnd)}\n${source.slice(start, end)}\nthis.parseThingsXml = parseThingsXml;`, context);
    Thing.clear();
    try {
        const xml = '<itemFamily><minimumRarity>common</minimumRarity><maximumRarity>common</maximumRarity><variants><item><description>A real lamp.</description><shortDescription>A lamp.</shortDescription></item></variants></itemFamily>';
        const result = await parseItemFamilyV3(xml, opts({}, text => context.parseThingsXml(text, { strictXml: true })));
        assert.equal(result.variants[0].name, 'Arc Lamp');
        assert.equal(result.variants[0].rarity.toLowerCase(), 'common');
        assert.equal(result.variants[0].count, 1);
        assert.equal(result.variants[0].description, 'A real lamp.');
        assert.equal(Thing.getAll().length, 0);
    } finally { Thing.clear(); }
});

test('named family schema checks complete mocked responses even without streaming guards', async () => {
    const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
    const schema = loadXmlGenerationSchema('item-family-v3.schema.xml', { extensions: { thingFields: [] } });
    const wrap = body => `<itemFamily><minimumRarity>common</minimumRarity><maximumRarity>common</maximumRarity><variants><item>${body}</item></variants></itemFamily>`;
    let parsed = 0;
    const settings = { ...opts({}, async () => { parsed++; return [{ name: 'Arc Lamp' }]; }), schema };
    await assert.rejects(parseItemFamilyV3(wrap('<description>Light.</description><shortDescription>Light.</shortDescription><unknownThing>value</unknownThing>'), settings), /unknownThing|schema/i);
    await assert.rejects(parseItemFamilyV3(wrap('<description>One.</description><description>Two.</description><shortDescription>Light.</shortDescription>'), settings), /description|schema/i);
    await assert.rejects(parseItemFamilyV3(wrap('<type>tool</type><shortDescription>Light.</shortDescription>'), settings), /description|schema|required|complete/i);
    assert.equal(parsed, 0);
    await parseItemFamilyV3(wrap('<description>Light.</description><shortDescription>Small light.</shortDescription>'), settings);
    assert.equal(parsed, 1);
});

test('each newly authored variant requires a nonblank short description even without a schema', async () => {
    const item = text => `<item><description>A lamp.</description>${text}</item>`;
    const wrap = variants => `<itemFamily><minimumRarity>common</minimumRarity><maximumRarity>uncommon</maximumRarity><variants>${variants}</variants></itemFamily>`;
    const valid = item('<shortDescription>A compact arc lamp.</shortDescription>');
    const parser = async xml => Array.from(Utils.parseXmlDocumentStrict(xml).getElementsByTagName('item')).map(row => ({
        rarity: row.getElementsByTagName('rarity')[0].textContent, shortDescription: row.getElementsByTagName('shortDescription')[0].textContent
    }));
    for (const blank of ['', '<shortDescription/>', '<shortDescription></shortDescription>', '<shortDescription> \n </shortDescription>']) {
        await assert.rejects(parseItemFamilyV3(wrap(valid + item(blank)), opts({}, parser)), /(?:item|variants).*\[2\].*shortDescription/i);
    }
    const result = await parseItemFamilyV3(wrap(valid + item('<shortDescription>A stronger arc lamp.</shortDescription>')), opts({}, parser));
    assert.deepEqual(result.variants.map(row => row.shortDescription), ['A compact arc lamp.', 'A stronger arc lamp.']);
    for (const request of [{ renamedDesign: true }, { requestedRarity: 'rare', existingFamily: { minimumRarity: 'common', maximumRarity: 'uncommon', rarities: ['common', 'uncommon'] } }]) {
        await assert.rejects(parseItemFamilyV3(`<itemFamily><variants>${item('')}</variants></itemFamily>`, opts(request, parser)), /shortDescription/i);
    }
});
