'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const { parseLocationThingsPlan, bindLocationThingsToPlan } = require('../LocationThingGenerationPlan.js');
const Utils = require('../Utils.js');
const rarities = [{ key: 'common', label: 'Common' }, { key: 'rare', label: 'Rare' }];
const planSchema = loadXmlGenerationSchema('things-plan-v3.schema.xml');
const rowSchema = loadXmlGenerationSchema('location-things-v3.schema.xml', { extensions: { thingFields: [] } });
const requirements = { itemCount: 2, sceneryCount: 0, rarityList: { items: { common: 1, rare: 1 }, scenery: {} }, rarityDefinitions: rarities, schema: planSchema };
const row = (rarity, extra = '') => `<item><name>Lamp</name><itemOrScenery>item</itemOrScenery><rarity>${rarity}</rarity>${extra}</item>`;

test('v3 location roster accepts repeated portable family with different variants and freezes counts and offsets', () => {
    const plan = parseLocationThingsPlan(`<thingsPlan>${row('common', '<count>2</count><relativeLevel>0</relativeLevel>')}${row('Rare', '<relativeLevel>2</relativeLevel>')}</thingsPlan>`, requirements);
    assert.deepEqual(plan, [
        { name: 'Lamp', itemOrScenery: 'item', rarity: 'common', count: 2, relativeLevel: 0 },
        { name: 'Lamp', itemOrScenery: 'item', rarity: 'rare', count: 1, relativeLevel: 2 }
    ]);
    assert.throws(() => parseLocationThingsPlan(`<thingsPlan>${row('common', '<count>0</count>')}${row('rare')}</thingsPlan>`, requirements), /count.*positive/i);
    assert.throws(() => parseLocationThingsPlan(`<thingsPlan>${row('common', '<name>Other</name>')}${row('rare')}</thingsPlan>`, requirements), /name|schema|duplicate/i);
});

test('v3 scenery binder injects known fields and rejects conflicting echoes, unknown or duplicate nested fields', () => {
    const plan = [{ name: 'Old Bench', itemOrScenery: 'scenery', rarity: 'common', count: 1, relativeLevel: 0 }];
    const options = { rarityDefinitions: rarities, schema: rowSchema };
    for (const echoes of ['', '<name/><itemOrScenery> </itemOrScenery><rarity/><count></count><relativeLevel/>']) {
        const xml = bindLocationThingsToPlan(`<things><item><description>A weathered bench.</description>${echoes}</item></things>`, plan, options);
        const item = Utils.parseXmlDocumentStrict(xml).documentElement.getElementsByTagName('item')[0];
        for (const [field, value] of Object.entries(plan[0])) assert.equal(item.getElementsByTagName(field)[0].textContent, String(value));
    }
    assert.throws(() => bindLocationThingsToPlan('<things><item><description>Bench.</description><name>Other</name></item></things>', plan, options), /name.*remain/i);
    assert.throws(() => bindLocationThingsToPlan('<things><item><description>Bench.</description><count>0</count></item></things>', plan, options), /count.*remain/i);
    assert.throws(() => bindLocationThingsToPlan('<things><item><description>Bench.</description><unexpected>bad</unexpected></item></things>', plan, options), /unexpected|schema/i);
    assert.throws(() => bindLocationThingsToPlan('<things><item><description>One</description><description>Two</description></item></things>', plan, options), /description|schema/i);
});

test('portable roster descriptions are omitted while scenery may carry an optional hint', () => {
    const plain = { itemCount: 1, sceneryCount: 1, rarityList: { items: { common: 1 }, scenery: { rare: 1 } }, rarityDefinitions: rarities, schema: planSchema };
    const scenery = '<item><name>Bench</name><itemOrScenery>scenery</itemOrScenery><rarity>rare</rarity><description>Weathered wood.</description></item>';
    for (const field of ['', '<description/>', '<description> </description>']) {
        const plan = parseLocationThingsPlan(`<thingsPlan>${row('common', field)}${scenery}</thingsPlan>`, plain);
        assert.equal(plan[0].description, undefined);
        assert.equal(plan[1].description, 'Weathered wood.');
    }
    assert.throws(() => parseLocationThingsPlan(`<thingsPlan>${row('common', '<description>Detailed lamp</description>')}${scenery}</thingsPlan>`, plain), /description.*(omit|family)/i);
});
