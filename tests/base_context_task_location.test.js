const test = require('node:test');
const assert = require('node:assert/strict');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

const location = (id, name) => ({ id, name, description: `${name} description.`, statusEffects: [], exits: [], items: [] });
const region = name => ({ name, description: `${name} region.`, locations: [], connectedRegions: [] });

function render(extra) {
    const context = buildBaseRenderContext({ promptUsesCaching: true });
    return createPromptEnv().render('base-context.xml.njk', { ...context, ...extra });
}

const gameState = text => text.slice(0, text.indexOf('[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]'));
const task = text => text.slice(text.indexOf('[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]'));

test('a different task location keeps the shared game state on the player location and adds a task block', () => {
    const shared = { regionContext: region('Harbor'), currentLocation: location('loc_docks', 'Docks'), npcs: [], itemsInScene: [] };
    const output = render({
        sharedLocationScope: shared,
        currentRegion: region('Retro Ward'),
        currentLocation: location('loc_museum', 'Pixel Museum'),
        npcs: [], itemsInScene: []
    });
    assert.match(gameState(output), /<name>Docks<\/name>/);
    assert.doesNotMatch(gameState(output), /Pixel Museum/);
    assert.match(task(output), /<taskLocation>[\s\S]*<name>Pixel Museum<\/name>[\s\S]*<\/taskLocation>/);
    assert.match(task(output), /each region or location section below replaces only its matching section/);
});

test('the game state is byte-identical whatever task location is requested', () => {
    const shared = { regionContext: region('Harbor'), currentLocation: location('loc_docks', 'Docks'), npcs: [], itemsInScene: [] };
    const a = gameState(render({ sharedLocationScope: shared, currentRegion: region('Retro Ward'), currentLocation: location('loc_a', 'Arcade Alley'), npcs: [], itemsInScene: [] }));
    const b = gameState(render({ sharedLocationScope: shared, currentRegion: region('Retro Ward'), currentLocation: location('loc_b', 'Server Graveyard'), npcs: [], itemsInScene: [] }));
    const c = gameState(render({ sharedLocationScope: shared, currentRegion: region('Retro Ward'), currentLocation: null, npcs: [], itemsInScene: [] }));
    assert.equal(a, b);
    assert.equal(a, c);
});

test('no task block when the task location is the player location, and older callers without a shared scope are unchanged', () => {
    const docks = location('loc_docks', 'Docks');
    const same = render({ sharedLocationScope: { regionContext: region('Harbor'), currentLocation: docks, npcs: [], itemsInScene: [] }, currentRegion: region('Harbor'), currentLocation: docks, npcs: [], itemsInScene: [] });
    assert.doesNotMatch(same, /<taskLocation>/);
    const legacy = render({ currentRegion: region('Harbor'), currentLocation: docks, npcs: [], itemsInScene: [] });
    assert.match(gameState(legacy), /<name>Docks<\/name>/);
    assert.doesNotMatch(legacy, /<taskLocation>/);
});

test('a null task location (generated region/location XML) adds no task block unless the region differs', () => {
    const shared = { regionContext: region('Harbor'), currentLocation: location('loc_docks', 'Docks'), npcs: [], itemsInScene: [] };
    const sameRegion = render({ sharedLocationScope: shared, currentRegion: region('Harbor'), regionContext: region('Harbor'), currentLocation: null, npcs: [], itemsInScene: [] });
    assert.doesNotMatch(sameRegion, /<taskLocation>/);
    const otherRegion = render({ sharedLocationScope: shared, currentRegion: region('Retro Ward'), regionContext: region('Retro Ward'), currentLocation: null, npcs: [], itemsInScene: [] });
    assert.match(task(otherRegion), /<taskLocation>[\s\S]*Retro Ward[\s\S]*<\/taskLocation>/);
    assert.match(task(otherRegion), /No current location is supplied[\s\S]*Do not treat the player's shared location/);
});

test('current character needs list the player scene, not the task location', () => {
    const withNeeds = (id, name) => ({ id, name, description: `${name}.`, needs: [`${name} is rested.`] });
    const shared = { regionContext: region('Harbor'), currentLocation: location('loc_docks', 'Docks'), npcs: [withNeeds('npc_a', 'Ada')], itemsInScene: [] };
    const output = render({ sharedLocationScope: shared, currentRegion: region('Retro Ward'), regionContext: region('Retro Ward'),
        currentLocation: location('loc_museum', 'Pixel Museum'), npcs: [withNeeds('npc_b', 'Bo')], itemsInScene: [] });
    const needs = gameState(output).match(/<currentCharacterNeeds>[\s\S]*<\/currentCharacterNeeds>/)[0];
    assert.match(needs, /Ada is rested/);
    assert.doesNotMatch(needs, /Bo is rested/);
});

test('same origin omits duplicate scene but retains changed connected-region facts', () => {
    const docks = location('loc_docks', 'Docks');
    const sharedRegion = region('Harbor');
    const changedRegion = { ...region('Harbor'), connectedRegions: [{ name: 'New Reach', description: 'A connected area.' }] };
    const text = render({ sharedLocationScope: { regionContext: sharedRegion, currentLocation: docks, npcs: [], itemsInScene: [] }, regionContext: changedRegion, currentRegion: changedRegion, currentLocation: docks, npcs: [], itemsInScene: [] });
    const tail = task(text);
    assert.match(tail, /<taskLocation>[\s\S]*New Reach/);
    assert.doesNotMatch(tail, /<currentLocation>/);
});

test('changed target scene remains authoritative even if its ID matches the shared origin', () => {
    const docks = location('loc_docks', 'Docks');
    const changed = { ...docks, description: 'Updated target details.' };
    const harbor = region('Harbor');
    const text = render({ sharedLocationScope: { regionContext: harbor, currentLocation: docks, npcs: [], itemsInScene: [] }, regionContext: harbor, currentRegion: harbor, currentLocation: changed, npcs: [], itemsInScene: [] });
    assert.match(task(text), /<taskLocation>[\s\S]*Updated target details/);
    assert.doesNotMatch(task(text), /<currentRegion>/);
});

test('frozen native scene and compact inventory survive a different task location', () => {
    const env = createPromptEnv();
    const harbor = region('Harbor');
    const docks = location('loc_docks', 'Docks');
    const shared = { regionContext: harbor, currentLocation: docks, npcs: [], itemsInScene: [] };
    const context = buildBaseRenderContext({ promptUsesCaching: true, currentPlayerInventory: [{
        name: 'Brass Compass', rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north.', statusEffects: []
    }], overrides: { sharedLocationScope: shared, currentRegion: harbor, currentLocation: docks, npcs: [], itemsInScene: [] } });
    const native = env.render('base-context.xml.njk', context);
    const system = native.match(/<systemPrompt><!\[CDATA\[([\s\S]*?)]]><\/systemPrompt>/)[1];
    const generation = native.match(/<generationPrompt><!\[CDATA\[([\s\S]*?)]]><\/generationPrompt>/)[1];
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const prefix = generation.slice(0, generation.indexOf(marker));
    const journal = '<contextUpdate>\n<event>Lantern lit.</event>\n</contextUpdate>\n';
    const rendered = env.render('base-context.xml.njk', { ...context,
        currentRegion: region('Retro Ward'), currentLocation: location('loc_museum', 'Pixel Museum'), taskLocationOverrideActive: true,
        frozenBaseContext: { systemPrompt: system, generationPrefix: `${prefix}${journal}${marker}` }
    });
    const sharedOutput = gameState(rendered);
    assert.match(sharedOutput, /<name>Docks<\/name>/);
    assert.match(sharedOutput, /Brass Compass: quantity 1; Common level 1 \(3 gold\) - Points north\./);
    assert.doesNotMatch(sharedOutput, /Pixel Museum/);
    assert.equal((rendered.match(/<contextUpdate>/g) || []).length, 1);
    assert.match(task(rendered), /<taskLocation>[\s\S]*<name>Pixel Museum<\/name>[\s\S]*<\/taskLocation>/);
});

test('frozen default refresh does not repeat the changed player scene as a task override', () => {
    const docks = location('loc_docks', 'Docks');
    const shared = { regionContext: region('Harbor'), currentLocation: docks, npcs: [], itemsInScene: [] };
    const output = render({ sharedLocationScope: shared, currentRegion: region('Harbor'),
        currentLocation: { ...docks, description: 'Updated scene.' }, npcs: [], itemsInScene: [],
        taskLocationOverrideActive: false,
        frozenBaseContext: { systemPrompt: 'Frozen system.', generationPrefix: 'Frozen shared.\n<contextUpdate>\n</contextUpdate>\n[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]' } });
    assert.doesNotMatch(task(output), /<taskLocation>/);
});
