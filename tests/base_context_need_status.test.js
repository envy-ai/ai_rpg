'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
const { addItemContextFilter } = require('../nunjucks_filters.js');

const effect = (name) => ({ name, shortDescription: 'Brief & visible.', description: 'Long mechanics description.', duration: 19,
    attributes: [{ attribute: 'strength', modifier: 7 }], needBars: [{ name: 'Health', delta: -4 }] });
const actor = (name) => ({ id: name, name, description: 'A fixture actor.', class: 'Merchant', race: 'Human',
    personality: { type: 'Practical', traits: [], goals: [], notes: '' }, dispositionsTowardsPlayer: [], relationships: [],
    reciprocalRelationships: [], selectedImportantMemories: [], inventory: [], skills: [], abilities: [], statusEffects: [effect(`${name} effect`)], needs: [], modStatusSections: [] });

test('actor and Thing active statuses render concise escaped Markdown without mechanics or durations', () => {
    const item = { id: 'lamp', name: 'Lamp', thingType: 'item', rarity: 'common', level: 1, count: 1,
        description: 'Lamp.', shortDescription: 'Lamp.', statusEffects: [effect('Lamp effect')] };
    const context = buildBaseRenderContext({ currentPlayerInventory: [item], currentLocation: { name: 'Room', description: '', statusEffects: [], exits: [], items: [] } });
    context.currentPlayer.statusEffects = [effect('Player effect')];
    context.npcs = [actor('NPC')]; context.party = [actor('Party')];
    context.Globals.saveFileSaveVersion = 0;
    const env = createPromptEnv(); addItemContextFilter(env, { rarityDefinitions: [{ key: 'common' }] });
    const rendered = env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    for (const name of ['Player', 'Party', 'NPC', 'Lamp']) {
        assert.match(rendered, new RegExp(`\\* ${name} effect: Brief &amp; visible\\.`));
    }
    assert.doesNotMatch(rendered, /Long mechanics description|<duration>19<\/duration>|<modifier>7<\/modifier>|<delta>-4<\/delta>/);
});

test('actor sections have no placeholder blank lines and preserve description paragraph breaks', () => {
    const context = buildBaseRenderContext({ currentLocation: { name: 'Room', description: '', statusEffects: [], exits: [], items: [] } });
    context.currentPlayer.description = 'First paragraph.\n\nSecond paragraph.';
    context.npcs = [actor('NPC')]; context.party = [actor('Party')];
    const rendered = createPromptEnv().render('base-context.xml.njk', context);
    assert.match(rendered, /First paragraph\.\n\nSecond paragraph\./);
    for (const tag of ['player', 'member', 'npc']) {
        const section = rendered.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
        assert.ok(section, `${tag} section`);
        assert.doesNotMatch(section[1], /\n[ \t]*\n[ \t]*</, `${tag} has no structural blank line`);
    }
});
