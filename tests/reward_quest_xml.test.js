'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Events = require('../Events');
const xml = (extra = '', root = '<name>Outer</name><description>Outer description</description>', reward = '<xp>0</xp>') => `<quest><relativeLevel>0</relativeLevel>${root}<objectives><objective><description>Do it</description></objective></objectives><rewards>${reward}${extra}</rewards></quest>`;

test('nested reward objects cannot leak names, descriptions or items into quest fields', () => {
    const parsed = Events._parseQuestXml(xml('<future><name>Inner</name><description>Inner description</description><item><name>Hidden</name><description>Not a gift</description></item></future>'));
    assert.equal(parsed.name, 'Outer'); assert.equal(parsed.description, 'Outer description');
    assert.deepEqual(parsed.rewardItems, []); assert.equal(parsed.rewardXp, 0);
    const noRootFields = Events._parseQuestXml(xml('<future><name>Inner</name><description>Inner description</description></future>', ''));
    assert.equal(noRootFields.name, ''); assert.equal(noRootFields.description, '');
});

test('quest scalar fields reject duplicate and nested values', () => {
    assert.throws(() => Events._parseQuestXml(xml('', '<name>One</name><name>Two</name>')), /name.*at most one/i);
    assert.throws(() => Events._parseQuestXml(xml('', '<name><part>Nested</part></name>')), /name.*scalar/i);
    assert.throws(() => Events._parseQuestXml(xml('', '<name>Outer</name>', '<xp><amount>0</amount></xp>')), /xp.*scalar/i);
});

test('route reward scalar fields reject nested elements', () => {
    const route = '<benefits><knowledgeRoute><sourceLocationId><id>a</id></sourceLocationId><exitId>b</exitId><destinationLocationId>c</destinationLocationId><label>L</label></knowledgeRoute></benefits>';
    assert.throws(() => Events._parseQuestXml(xml(route)), /sourceLocationId.*scalar/i);
});
