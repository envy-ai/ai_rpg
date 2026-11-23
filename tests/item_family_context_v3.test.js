'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Utils = require('../Utils.js');
const ItemContextProjection = require('../ItemContextProjection.js');
const { addItemContextFilter } = require('../nunjucks_filters.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
const rarityDefinitions = [{ key: 'common' }, { key: 'rare' }];
const item = (id, rarity = 'common', level = 2, extra = {}) => ({ id, name: 'Lamp & Lens', thingType: 'item', rarity, level, count: 1, description: 'Full <lamp>', shortDescription: 'Short & bright', value: 3, statusEffects: [], ...extra });

test('projects one holder into escaped groups with exact IDs, distinct variant state, contents and hidden separation', () => {
    const records = [item('one', 'common', 2, { count: 2, chargePool: { amount: 0, capacity: 4 }, containerContents: [item('child', 'rare', 3)] }),
        item('two', 'rare', 4, { value: 9, shortDescription: 'Rare lamp', equippedSlot: 'hand' }),
        item('hidden', 'common', 2, { hiddenFromPlayer: true }),
        item('installed', 'common', 2, { moduleInstalledOnItemId: 'one' })];
    const before = structuredClone(records);
    const xml = `<root>${ItemContextProjection.render(records, { rarityDefinitions, useShortDescriptions: false })}</root>`;
    const doc = Utils.parseXmlDocumentStrict(xml);
    assert.deepEqual(records, before);
    const groups = Array.from(doc.documentElement.childNodes).filter(node => node.nodeType === 1 && node.tagName === 'itemGroup');
    assert.equal(groups.length, 1);
    assert.match(xml, /Lamp &amp; Lens/);
    assert.doesNotMatch(xml, /<summary>/);
    assert.match(xml, /<id>one<\/id><count>2<\/count>/);
    assert.match(xml, /<id>one<\/id><count>2<\/count>/);
    assert.match(xml, /<amount>0<\/amount>/);
    assert.match(xml, /<id>two<\/id>/);
    assert.match(xml, /<equippedSlot>hand<\/equippedSlot>/);
    assert.match(xml, /<containerContents><itemGroup>.*<id>child<\/id>/);
    assert.match(xml, /<hiddenThing>.*<id>hidden<\/id>/);
    assert.doesNotMatch(xml, /<id>installed<\/id>/);
    assert.doesNotMatch(groups[0].toString(), /<id>hidden<\/id>/);
    assert.doesNotMatch(xml, /\{\s*"/);
});

test('native base-context renders v3 holder groups with registered filter and the old branch without it', () => {
    const context = buildBaseRenderContext({ currentPlayerInventory: [item('player_a'), item('player_b', 'rare', 4)], currentLocation: {
        name: 'Room', description: '', shortDescription: '', statusEffects: [], exits: [], npcs: [], items: [item('ground')]
    }});
    const env = createPromptEnv();
    const old = env.render('base-context.xml.njk', context);
    assert.match(old, /Lamp & Lens: quantity 1/);
    addItemContextFilter(env, { rarityDefinitions });
    context.Globals.saveFileSaveVersion = 0;
    const rendered = env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    assert.match(rendered, /<itemGroup>/);
    for (const id of ['player_a', 'player_b', 'ground']) assert.match(rendered, new RegExp(`<id>${id}</id>`));
    assert.match(rendered, /Lamp &amp; Lens/);
    assert.doesNotMatch(rendered, /<summary>/);
});

test('native base-context preserves unranked legacy items without inventing rarity or level', () => {
    const legacy = item('legacy_unknown', null, null, { name: 'Old & Lantern' });
    const context = buildBaseRenderContext({ currentPlayerInventory: [legacy] });
    const env = createPromptEnv(); addItemContextFilter(env, { rarityDefinitions });
    context.Globals.saveFileSaveVersion = 0;
    const xml = env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    assert.match(xml, /<id>legacy_unknown<\/id>/);
    assert.match(xml, /Old &amp; Lantern/);
    const node = Utils.parseXmlDocumentStrict(`<root>${ItemContextProjection.render([legacy], { rarityDefinitions, useShortDescriptions: false })}</root>`).getElementsByTagName('item')[0];
    assert.ok(node);
    assert.equal(node.getElementsByTagName('rarity').length, 0);
    assert.equal(node.getElementsByTagName('level').length, 0);
});

test('native base-context keeps player, NPC, party, scene and nested container holder IDs separate', () => {
    const actor = (id, name, inventory) => ({ id, name, description: 'A fixture actor.', class: 'Merchant', race: 'Human',
        personality: { type: 'Practical', traits: [], goals: [], notes: '' }, dispositionsTowardsPlayer: [], relationships: [],
        reciprocalRelationships: [], selectedImportantMemories: [], inventory, skills: [], abilities: [], statusEffects: [], needs: [], modStatusSections: [] });
    const context = buildBaseRenderContext({ currentPlayerInventory: [item('player_item', 'common', 2, { isContainer: true, containerContents: [item('nested_item')] })],
        currentLocation: { name: 'Room', description: '', shortDescription: '', statusEffects: [], exits: [], npcs: [], items: [item('ground_item')] } });
    context.npcs = [actor('npc_actor', 'Shopkeeper', [item('npc_item')])];
    context.party = [actor('party_actor', 'Companion', [item('party_item')])];
    context.itemsInScene = [item('scene_item')];
    context.Globals.saveFileSaveVersion = 0;
    const env = createPromptEnv(); addItemContextFilter(env, { rarityDefinitions });
    const rendered = env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    for (const id of ['player_item', 'nested_item', 'ground_item', 'npc_item', 'party_item', 'scene_item']) {
        assert.equal((rendered.match(new RegExp(`<id>${id}</id>`, 'g')) || []).length, 1, `${id} should appear only in its own holder`);
    }
    assert.match(rendered, /<containerContents><itemGroup>.*<id>nested_item<\/id>/);
});

test('compact empty XML preserves the complete item infoset including nested containers and mod fragments', () => {
    const records = [item('compact_parent', 'common', 2, { count: 0, isContainer: true, hiddenFromPlayer: false,
        statusEffects: [], attributeBonuses: [], chargePool: { amount: 0, enabled: false, details: {} }, properties: '',
        containerContents: [item('compact_child', 'rare', 3, { isContainer: true, statusEffects: [], containerContents: [],
            modPromptXml: '<modState><empty></empty><value>0</value></modState>' })] })];
    const before = structuredClone(records);
    const compact = `<root>${ItemContextProjection.render(records, { rarityDefinitions, useShortDescriptions: false })}</root>`;
    const expanded = compact.replace(/<([A-Za-z_][A-Za-z0-9_.-]*)\/>/g, '<$1></$1>');
    const infoset = node => ({ name: node.tagName, attributes: Array.from(node.attributes || []).map(value => [value.name, value.value]),
        children: Array.from(node.childNodes || []).filter(value => value.nodeType === 1 || (value.nodeType === 3 && value.nodeValue.length))
            .map(value => value.nodeType === 1 ? infoset(value) : value.nodeValue) });
    assert.deepEqual(infoset(Utils.parseXmlDocumentStrict(compact).documentElement), infoset(Utils.parseXmlDocumentStrict(expanded).documentElement));
    assert.doesNotMatch(compact, /<statusEffects/); assert.match(compact, /<attributeBonuses\/>/); assert.match(compact, /<details\/>/);
    assert.match(compact, /<containerContents\/>/); assert.match(compact, /<amount>0<\/amount>/); assert.match(compact, /<enabled>false<\/enabled>/);
    assert.match(compact, /<hiddenFromPlayer>false<\/hiddenFromPlayer>/); assert.match(compact, /<modState><empty><\/empty><value>0<\/value><\/modState>/);
    assert.deepEqual(records, before);
});

test('short mode emits grouped Markdown with exact variant identities and compact holder details', () => {
    const records = [item('short_a', 'common', 2, { count: 2, equippedSlot: 'hand', isContainer: true, requiresCheckToOpen: true, containerContents: [item('short_child', 'rare', 3)] }),
        item('short_b', 'rare', 4, { count: 3, value: 9, shortDescription: 'Rare lamp', chargePool: { amount: 0, capacity: 4 } }),
        item('short_hidden', 'common', 2, { hiddenFromPlayer: true, count: 3 }),
        item('short_scenery', 'common', 2, { name: 'Stone Plinth', isScenery: true }),
        item('short_installed', 'common', 2, { moduleInstalledOnItemId: 'short_a' }),
        item('short_legacy', null, null, { name: 'Old Device' })];
    const before = structuredClone(records);
    const output = ItemContextProjection.render(records, { rarityDefinitions, useShortDescriptions: true });
    assert.match(output, /\* Lamp &amp; Lens(?:\s|$)/);
    assert.doesNotMatch(output, /\* Lamp &amp; Lens[^\n]*common/);
    assert.match(output, /common L\.2 x2:.*short_a x2/);
    assert.match(output, /rare L\.4 x3:.*short_b x3/);
    for (const id of ['short_a', 'short_b', 'short_child', 'short_hidden', 'short_scenery', 'short_legacy']) assert.ok(output.includes(id), id);
    assert.ok(!output.includes('short_installed'));
    assert.match(output, /Short &amp; bright/); assert.match(output, /Rare lamp/); assert.match(output, /hand/i);
    assert.match(output, /requires.*check/i);
    const hidden = Utils.parseXmlDocumentStrict(`<root>${output}</root>`).getElementsByTagName('hiddenThing')[0];
    assert.equal(hidden.getElementsByTagName('count')[0].textContent, '3');
    assert.match(output, /Old Device/); assert.match(output, /unrecorded/i);
    assert.doesNotMatch(output, /<itemGroup>|<attributeBonuses>|<statusEffects>/);
    assert.deepEqual(records, before);
});

test('native base context uses compact inventory for short mode and full mechanics for full mode', () => {
    const sample = item('context_selected', 'rare', 4, { count: 2, equippedSlot: 'hand', attributeBonuses: [{attribute:'strength',bonus:3}] });
    const context = buildBaseRenderContext({ currentPlayerInventory: [sample] });
    const env = createPromptEnv(); addItemContextFilter(env, { rarityDefinitions });
    context.Globals.saveFileSaveVersion = 1;
    const short = env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    context.Globals.saveFileSaveVersion = 0;
    const full = env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    assert.match(short, /\* Lamp &amp; Lens/); assert.match(short, /context_selected/);
    assert.doesNotMatch(short, /<itemGroup>/);
    assert.match(full, /<itemGroup>/); assert.match(full, /<id>context_selected<\/id>/);
    assert.match(full, /<attribute>strength<\/attribute><bonus>3<\/bonus>/);
});

test('compact item value distinguishes unrecorded amounts from explicit zero', () => {
    const missing = item('no_value', 'common', 1, { name: 'Unknown Value', value: null });
    const zero = item('zero_value', 'common', 1, { name: 'Free Item', value: 0 });
    const output = ItemContextProjection.render([missing, zero], { rarityDefinitions, useShortDescriptions: true });
    const missingLine = output.split('\n').find(line => line.includes('* Unknown Value'));
    const zeroLine = output.split('\n').find(line => line.includes('* Free Item'));
    assert.doesNotMatch(missingLine, /0 coins?/i); assert.match(zeroLine, /0 coins?/i);
});

test('hidden compact container retains hidden count and nested child identity', () => {
    const hidden = item('hidden_parent', 'common', 1, { hiddenFromPlayer: true, count: 3, isContainer: true,
        containerContents: [item('hidden_child', 'rare', 2, { count: 2 })],
        statusEffects: [{ name: 'Enchanted', shortDescription: 'Faint glow.', duration: 4 }] });
    const output = ItemContextProjection.render([hidden], { rarityDefinitions, useShortDescriptions: true });
    assert.match(output, /<hiddenThing>[\s\S]*<count>3<\/count>/);
    assert.match(output, /hidden_child/); assert.match(output, /x2/);
    assert.match(output, /<hiddenThing>[\s\S]*\* Enchanted: Faint glow\./);
    assert.doesNotMatch(output, /<duration>4<\/duration>/);
});

test('native short base context keeps every holder item list compact and preserves exact selection details', () => {
    const actor = (id, name, inventory) => ({ id, name, description: 'A fixture actor.', class: 'Merchant', race: 'Human',
        personality: { type: 'Practical', traits: [], goals: [], notes: '' }, dispositionsTowardsPlayer: [], relationships: [],
        reciprocalRelationships: [], selectedImportantMemories: [], inventory, skills: [], abilities: [], statusEffects: [], needs: [], modStatusSections: [] });
    const make = (id, name, rarity, level, count, extra = {}) => item(id, rarity, level, { name, count, shortDescription: `${name} summary`,
        attributeBonuses: [{ attribute: 'strength', bonus: 7 }], ...extra });
    const context = buildBaseRenderContext({ currentPlayerInventory: [make('player_markdown', 'Player Satchel', 'common', 2, 2, {
        isContainer: true, containerContents: [make('nested_markdown', 'Nested Token', 'rare', 5, 3)] })],
        currentLocation: { name: 'Room', description: '', shortDescription: '', statusEffects: [], exits: [], npcs: [],
            items: [make('ground_markdown', 'Ground Bundle', 'rare', 4, 4)] } });
    context.npcs = [actor('npc_holder', 'Shopkeeper', [make('npc_markdown', 'NPC Satchel', 'common', 3, 5)])];
    context.party = [actor('party_holder', 'Companion', [make('party_markdown', 'Party Satchel', 'rare', 6, 6)])];
    context.itemsInScene = [make('scene_markdown', 'Scene Bundle', 'common', 7, 7)];
    context.Globals.saveFileSaveVersion = 1;
    const env = createPromptEnv(); addItemContextFilter(env, { rarityDefinitions });
    const render = () => env.render('base-context.xml.njk', { ...context, canonicalItemFamiliesV3: true });
    function assertCompact(rendered) {
        const sections = [...rendered.matchAll(/<(inventory|items|itemsInScene)>([\s\S]*?)<\/\1>/g)].map(match => match[2]);
        const expected = [
            ['player_markdown', 'Player Satchel', 'common', 2, 2], ['npc_markdown', 'NPC Satchel', 'common', 3, 5],
            ['party_markdown', 'Party Satchel', 'rare', 6, 6], ['ground_markdown', 'Ground Bundle', 'rare', 4, 4],
            ['scene_markdown', 'Scene Bundle', 'common', 7, 7]
        ];
        for (const [id, name, rarity, level, count] of expected) {
            const matching = sections.filter(section => section.includes(id));
            assert.equal(matching.length, 1, `${id} must appear only in its own holder section`);
            const section = matching[0];
            assert.ok(section.includes(`* ${name}`));
            assert.match(section, new RegExp(`${rarity} L\\.${level} x${count}:`));
            assert.ok(section.includes(`${id} x${count}`)); assert.ok(section.includes(`${name} summary`));
            assert.doesNotMatch(section, /<\/?(?:itemGroup|variants|variant|item|attributeBonuses|statusEffects)(?:\s|>|\/)/);
        }
        const player = sections.find(section => section.includes('player_markdown'));
        assert.match(player, /\* Nested Token/);
        assert.match(player, /rare L\.5 x3:/);
        assert.match(player, /nested_markdown x3/); assert.match(player, /Nested Token summary/);
    }
    assertCompact(render());
    const nunjucks = require('nunjucks');
    env.addFilter('itemContextXml', items => new nunjucks.runtime.SafeString(ItemContextProjection.render(items, { rarityDefinitions, useShortDescriptions: false })));
    assert.throws(() => assertCompact(render()), /must appear only|false == true|itemGroup|The expression evaluated/i,
        'the regression check must fail when the actual filter is forced to verbose XML');
});

test('full item context keeps use and equip effect mechanics distinct from concise applied statuses', () => {
    const record = item('active_item', 'common', 1, {
        statusEffects: [{ name: 'Active', shortDescription: 'Already active.', duration: 7, attributes: [{ attribute: 'strength', modifier: 3 }] }],
        causeStatusEffectsOnTarget: [{ name: 'On use', duration: 12 }],
        causeStatusEffectsOnEquipper: [{ name: 'On equip', duration: 20 }]
    });
    const full = ItemContextProjection.render([record], { rarityDefinitions, useShortDescriptions: false });
    assert.match(full, /<statusEffects>\n\* Active: Already active\.\n<\/statusEffects>/);
    assert.doesNotMatch(full, /<duration>7<\/duration>|<modifier>3<\/modifier>/);
    assert.match(full, /<causeStatusEffectsOnTarget>[\s\S]*<name>On use<\/name>[\s\S]*<duration>12<\/duration>/);
    assert.match(full, /<causeStatusEffectsOnEquipper>[\s\S]*<name>On equip<\/name>[\s\S]*<duration>20<\/duration>/);
});

test('family summary groups exact bound families by holder and tiers, while keeping unbound and hidden identities', () => {
    const records = [
        item('bound_a', 'common', 2, { itemFamilyId: 'itemfamily_1', count: 2 }),
        item('bound_b', 'common', 2, { itemFamilyId: 'itemfamily_1', count: 3 }),
        item('bound_c', 'rare', 5, { itemFamilyId: 'itemfamily_1', count: 4 }),
        item('other_family', 'common', 2, { itemFamilyId: 'itemfamily_2', count: 1 }),
        item('unbound', 'common', 2, { count: 6 }),
        item('legacy_unranked', null, null, { itemFamilyId: 'itemfamily_3' }),
        item('hidden_bound', 'common', 2, { itemFamilyId: 'itemfamily_1', hiddenFromPlayer: true })
    ];
    const output = ItemContextProjection.render(records, { rarityDefinitions, useShortDescriptions: true, itemFamilySummaryOnly: true });
    assert.match(output, /\* Lamp &amp; Lens \[itemfamily_1\] \(common L\.2 x5, rare L\.5 x4\)/);
    assert.match(output, /\* Lamp &amp; Lens \[itemfamily_2\] \(common L\.2 x1\)/);
    assert.doesNotMatch(output, /bound_a|bound_b|bound_c|other_family/);
    assert.match(output, /unbound/); assert.match(output, /legacy_unranked/);
    assert.match(output, /<hiddenThing>[\s\S]*hidden_bound/);
    const exact = ItemContextProjection.render(records, { rarityDefinitions, useShortDescriptions: true });
    for (const id of ['bound_a', 'bound_b', 'bound_c', 'other_family']) assert.match(exact, new RegExp(id));
});
