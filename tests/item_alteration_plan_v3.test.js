'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseItemAlterationPlan, parseItemModification } = require('../ItemAlterationPlan.js');
const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const Utils = require('../Utils.js');
const rarityDefinitions = [{ key: 'common', label: 'Common' }, { key: 'rare', label: 'Rare' }];
const planSchema = loadXmlGenerationSchema('item-alteration-plan-v3.schema.xml');
const familySchema = loadXmlGenerationSchema('item-family-v3.schema.xml', { extensions: { thingFields: [] } });
const modificationSchema = loadXmlGenerationSchema('item-modification-v3.schema.xml', { extensions: { thingFields: [] } });
const fixed = { level: 4, rarity: 'rare', additionalChanges: false };

test('alteration plan injects fixed omitted/empty scalars, preserving explicit false', () => {
    for (const xml of ['<itemAlterationPlan/>', '<itemAlterationPlan><level/><rarity> </rarity><additionalChanges></additionalChanges></itemAlterationPlan>', '<itemAlterationPlan><level>4</level><rarity>Rare</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>']) {
        assert.deepEqual(parseItemAlterationPlan(xml, { rarityDefinitions, fixed, schema: planSchema }), fixed);
    }
    assert.deepEqual(parseItemAlterationPlan('<itemAlterationPlan><level>3</level><rarity>Common</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>', { rarityDefinitions, schema: planSchema }), { level: 3, rarity: 'common', additionalChanges: false });
});

test('alteration plan rejects missing decisions, fixed conflicts and malformed XML fields', () => {
    assert.throws(() => parseItemAlterationPlan('<itemAlterationPlan><rarity>common</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>', { rarityDefinitions, schema: planSchema }), /level|required|incomplete/i);
    for (const [xml, expected] of [
        ['<itemAlterationPlan><level>0</level><rarity>common</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>', /level.*positive/i],
        ['<itemAlterationPlan><level>5</level></itemAlterationPlan>', /level.*fixed/i],
        ['<itemAlterationPlan><additionalChanges>true</additionalChanges></itemAlterationPlan>', /additionalChanges.*fixed/i],
        ['<itemAlterationPlan><rarity>mythic</rarity></itemAlterationPlan>', /rarity.*choose/i],
        ['<itemAlterationPlan><unknown>bad</unknown></itemAlterationPlan>', /unknown|schema/i],
        ['<itemAlterationPlan><level><nested/></level></itemAlterationPlan>', /level|schema/i],
        ['<itemAlterationPlan foo="x"/>', /attribute|schema/i]
    ]) assert.throws(() => parseItemAlterationPlan(xml, { rarityDefinitions, fixed, schema: planSchema }), expected);
});

test('permanent modification requires a distinct name and binds its fixed target into a single variant', async () => {
    let seen;
    const parseItems = async xml => { seen = Utils.parseXmlDocumentStrict(xml); return [{ name: 'Bright Lamp', rarity: 'rare', description: 'Bright design.' }]; };
    const options = { originalName: 'Old Lamp', fixedName: 'Bright Lamp', targetRarity: 'rare', rarityDefinitions, parseItems, schema: modificationSchema, familySchema };
    const result = await parseItemModification('<itemModification><name/><item><description>Bright design.</description></item></itemModification>', options);
    assert.equal(result.name, 'Bright Lamp'); assert.equal(result.minimumRarity, 'rare'); assert.equal(result.maximumRarity, 'rare');
    const item = seen.documentElement.getElementsByTagName('item')[0];
    assert.equal(item.getElementsByTagName('name')[0].textContent, 'Bright Lamp');
    assert.equal(item.getElementsByTagName('rarity')[0].textContent, 'rare');
    await assert.rejects(parseItemModification('<itemModification><name>Old Lamp</name><item><description>Design.</description></item></itemModification>', { ...options, fixedName: undefined }), /name.*different|name.*distinct/i);
    await assert.rejects(parseItemModification('<itemModification><name>Wrong</name><item><description>Design.</description></item></itemModification>', options), /name.*fixes/i);
    const error = new Error('native item validation detail');
    await assert.rejects(parseItemModification('<itemModification><item><description>Design.</description></item></itemModification>', { ...options, parseItems: async () => { throw error; } }), value => value === error);
});
