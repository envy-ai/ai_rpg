const test = require('node:test');
const assert = require('node:assert/strict');
const { createBaseContextProjection } = require('../BaseContextProjection.js');
const TurnPromptContext = require('../TurnPromptContext.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

function fixture() {
    const actor = { id: 'npc_1', name: 'Ada', description: 'A scout.', class: 'Ranger', race: 'Human',
        personality: { type: 'Calm', traits: 'Alert', goals: [], notes: '' }, isDead: false, inventory: [],
        statusEffects: [], skills: [], abilities: [], needs: [], relationships: [], selectedImportantMemories: [] };
    const context = buildBaseRenderContext({ currentLocation: { id: 'location_1', name: 'Docks', description: 'Harbor.', statusEffects: [], exits: [], items: [] }, overrides: { npcs: [actor], Globals: {
        saveFileSaveVersion: 1, currentPlayer: { id: 'player_1' }, location: { id: 'location_1' }, region: { id: 'region_1' }
    } } });
    const targets = new Map([['actor:npc_1', { id: 'npc_1', scope: 'local', dto: actor }]]);
    const env = createPromptEnv();
    require('../nunjucks_filters.js').addItemContextFilter(env);
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('Unexpected task-scope resolution'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    return { actor, context, env, projection, targets };
}

test('partially covered local NPC publishes only its changed native component', () => {
    const { actor, context, env, projection } = fixture();
    const coverage = projection.captureBaseline();
    const native = env.render('base-context.xml.njk', context);
    assert.match(native, /<npc>[\s\S]*<name>Ada<\/name>/);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: coverage });
    actor.description = 'A veteran scout.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'edit', operationVersion: '1', changes: [{
        type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'description', value: actor.description }]
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<description>A veteran scout\.<\/description>/);
    assert.doesNotMatch(update, /<name>Ada<\/name>/);
    assert.doesNotMatch(update, /<class>Ranger<\/class>/);
});

test('uncovered ready NPC uses the ordinary native actor representation', () => {
    const { actor, env, context, projection } = fixture();
    const native = env.render('base-context.xml.njk', context).match(/<npc>[\s\S]*?<\/npc>/)[0];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: new Map() });
    const scope = { kind: 'local' };
    const completion = owner.createCompletionHandle({ entityKind: 'npc', id: actor.id, scope });
    owner.completeCompletionHandle(completion);
    owner.append({ runtimeGeneration: 'world_1', operationId: 'ready', operationVersion: '1', changes: [{ type: 'entity-ready', entityKind: 'npc', id: actor.id, scope, completion }] });
    assert.ok(owner.compose().generationPrefix.includes(native));
});

test('item quantity update retains the native compact holder format', () => {
    const { context, env, projection, targets } = fixture();
    const item = { id: 'item_1', name: 'Brass Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_1', { id: item.id, scope: 'holder:player_1', dto: item });
    const native = env.render('base-context.xml.njk', context);
    assert.match(native, /Brass Compass: quantity 1; Common level 1 \(3 gold\) - Points north\./);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    item.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'count', operationVersion: '1', changes: [{ type: 'entity', projection: 'item', id: item.id, set: [{ path: 'quantity', value: 2 }] }] });
    assert.match(owner.compose().generationPrefix, /Brass Compass: quantity 2;/);
});

test('current location changes publish the native changed description without the unchanged name', () => {
    const { context, projection, targets } = fixture();
    const location = context.currentLocation;
    targets.set('location:location_1', { id: 'location_1', scope: 'current', dto: location });
    const baseline = projection.captureBaseline();
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: baseline });
    location.description = 'A crowded harbor.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'location', operationVersion: '1', changes: [{
        type: 'entity', projection: 'location', id: 'location_1', set: [{ path: 'description', value: location.description }]
    }] });
    const result = owner.compose().generationPrefix;
    assert.match(result, /<description>A crowded harbor\.<\/description>/);
    assert.doesNotMatch(result, /<name>Docks<\/name>/);
});

test('party actor first publication preserves its actual native member format', () => {
    const { actor, context, env, projection, targets } = fixture();
    context.npcs = [];
    context.party = [actor];
    targets.set('actor:npc_1', { id: actor.id, scope: 'party', dto: actor });
    const native = env.render('base-context.xml.njk', context).match(/<member>[\s\S]*?<\/member>/)[0];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: new Map() });
    const scope = { kind: 'party' };
    const completion = owner.createCompletionHandle({ entityKind: 'npc', id: actor.id, scope });
    owner.completeCompletionHandle(completion);
    owner.append({ runtimeGeneration: 'world_1', operationId: 'ready', operationVersion: '1', changes: [{ type: 'entity-ready', entityKind: 'npc', id: actor.id, scope, completion }] });
    assert.ok(owner.compose().generationPrefix.includes(native));
});

test('world time delta uses native time components without repeating unchanged season', () => {
    const { context, env, projection, targets } = fixture();
    const world = context.worldTime;
    targets.set('world:world', { id: 'world', scope: 'current', dto: world });
    const original = env.render('base-context.xml.njk', context);
    assert.match(original, /<currentTime>12:00 PM<\/currentTime>/);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    world.timeMinutes = 780;
    world.timeLabel = '1:00 PM';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'time', operationVersion: '1', changes: [{
        type: 'entity', projection: 'world', id: 'world', set: [{ path: 'time', value: '1:00 PM' }]
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<timeMinutes>780<\/timeMinutes>/);
    assert.match(update, /<currentTime>1:00 PM<\/currentTime>/);
    assert.doesNotMatch(update, /<season>Spring<\/season>/);
});

test('sheltered weather update retains native outside-weather framing', () => {
    const { context, projection, targets } = fixture();
    const world = context.worldTime;
    Object.assign(world, { hasLocalWeather: true, weatherScope: 'sheltered', weatherName: 'Rain', weatherDescription: 'Steady rain.' });
    targets.set('world:world', { id: 'world', scope: 'current', dto: world });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    world.weatherName = 'Snow';
    world.weatherDescription = 'Light snow.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'weather', operationVersion: '1', changes: [{
        type: 'entity', projection: 'world', id: 'world', set: [{ path: 'weather', value: 'Snow' }]
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<weatherOutside>[\s\S]*<name>Snow<\/name>[\s\S]*Light snow\.[\s\S]*<\/weatherOutside>/);
    assert.doesNotMatch(update, /<currentTime>/);
});

test('item holder move removes old coverage and publishes the new native representation once', () => {
    const { context, projection, targets } = fixture();
    const item = { id: 'item_1', name: 'Brass Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_1', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [{ type: 'entity', projection: 'item', id: item.id, set: [{ path: 'holderId', value: 'location_1' }] }];
    projection.captureBefore({ operationId: 'move', operationVersion: '1', changes });
    targets.set('item:item_1', { id: item.id, scope: 'holder:location_1', dto: item });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'move', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.equal((update.match(/left its former holder/g) || []).length, 1);
    assert.equal((update.match(/Brass Compass/g) || []).length, 1);
    assert.match(update, /quantity 1/);
});

test('remote location readiness contains its index label without private description or secrets', () => {
    const { projection, targets } = fixture();
    targets.set('location:remote_1', { id: 'remote_1', scope: 'remote', dto: { label: 'Far Harbor', name: 'Far Harbor',
        description: 'Private description.', secrets: ['Hidden vault.'] } });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: new Map() });
    const scope = { kind: 'remote' }, completion = owner.createCompletionHandle({ entityKind: 'location', id: 'remote_1', scope });
    owner.completeCompletionHandle(completion);
    owner.append({ runtimeGeneration: 'world_1', operationId: 'ready_remote', operationVersion: '1', changes: [{
        type: 'entity-ready', entityKind: 'location', id: 'remote_1', scope, completion
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Far Harbor/);
    assert.doesNotMatch(update, /Private description|Hidden vault/);
});

test('fresh task-location scope leaves frozen player scene untouched without rebuilding the base', () => {
    const { context, env } = fixture();
    const shared = { regionContext: context.currentRegion, currentLocation: context.currentLocation, npcs: context.npcs, itemsInScene: [] };
    context.sharedLocationScope = shared;
    let scopeCalls = 0;
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTarget: ({ projection: kind }) => ({ dto: kind === 'actor' ? context.currentPlayer : kind === 'world' ? context.worldTime : {} }),
        resolveTaskScope: location => { scopeCalls++; return { regionContext: { name: 'Museum Ward', description: 'A ward.', locations: [], connectedRegions: [] },
            locationContext: { id: location.id, name: 'Pixel Museum', description: 'Fresh exhibits.', statusEffects: [], exits: [], items: [] },
            npcs: [], itemsInScene: [], techniqueSummaries: {} }; } });
    const task = projection.refreshTaskContext(context, { locationOverride: { id: 'museum_1' } });
    assert.equal(scopeCalls, 1);
    assert.equal(task.sharedLocationScope, shared);
    assert.equal(task.sharedLocationScope.currentLocation.name, 'Docks');
    assert.equal(task.currentLocation.name, 'Pixel Museum');
    const rendered = env.render('base-context.xml.njk', task);
    const marker = rendered.indexOf('[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]');
    assert.match(rendered.slice(0, marker), /<name>Docks<\/name>/);
    assert.doesNotMatch(rendered.slice(0, marker), /Pixel Museum/);
    assert.match(rendered.slice(marker), /Pixel Museum[\s\S]*Fresh exhibits\./);
});

test('an item entering visible scope publishes its native first representation', () => {
    const { projection, targets } = fixture();
    const item = { id: 'item_remote', name: 'Brass Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north.', statusEffects: [] };
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: new Map() });
    const changes = [{ type: 'entity', projection: 'item', id: item.id, set: [{ path: 'holderId', value: 'location_1' }] }];
    projection.captureBefore({ operationId: 'arrive', operationVersion: '1', changes });
    targets.set('item:item_remote', { id: item.id, scope: 'holder:location_1', dto: item });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'arrive', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.equal((update.match(/Brass Compass/g) || []).length, 1);
    assert.match(update, /quantity 1/);
    assert.doesNotMatch(update, /left its former holder/);
});

test('default task refresh acquires current native player and conditions while retaining frozen scene and history', () => {
    const { context, env } = fixture();
    const shared = { regionContext: context.currentRegion, currentLocation: context.currentLocation, npcs: context.npcs, itemsInScene: [] };
    context.sharedLocationScope = shared;
    const history = { cutoff: 'original' };
    Object.defineProperty(context, 'nativeHistoryProjection', { value: history });
    const refreshedPlayer = { ...context.currentPlayer, name: 'Updated Player' };
    const refreshedWorld = { ...context.worldTime, timeLabel: '1:00 PM' };
    const projection = createBaseContextProjection({ promptEnv: env, context,
        resolveTarget: ({ projection: kind }) => ({ dto: kind === 'actor' ? refreshedPlayer : kind === 'world' ? refreshedWorld : { properties: [] } }),
        resolveTaskScope: () => ({ regionContext: context.currentRegion, locationContext: { ...context.currentLocation, description: 'Fresh scene.' },
            npcs: [], itemsInScene: [], techniqueSummaries: {} }) });
    const refreshed = projection.refreshTaskContext(context);
    assert.equal(refreshed.currentPlayer.name, 'Updated Player');
    assert.equal(refreshed.worldTime.timeLabel, '1:00 PM');
    assert.equal(refreshed.currentLocation.description, 'Fresh scene.');
    assert.equal(refreshed.sharedLocationScope, shared);
    assert.equal(refreshed.nativeHistoryProjection, history);
    assert.equal(context.currentPlayer.name, 'Tester');
});

test('full v3 item count delta retains its native XML component without replaying unrelated description', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    context.Globals.saveFileSaveVersion = 0;
    const item = { id: 'item_full', name: 'Chest', count: 1, value: 3, rarity: 'Common', level: 1,
        description: 'A wooden chest.', shortDescription: 'Chest.', isContainer: true, containerContents: [], statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_full', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    item.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'count_full', operationVersion: '1', changes: [{
        type: 'entity', projection: 'item', id: item.id, set: [{ path: 'quantity', value: 2 }]
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<count>2<\/count>/);
    assert.doesNotMatch(update, /A wooden chest/);
});

test('hidden compact item delta remains explicitly hidden', () => {
    const { context, projection, targets } = fixture();
    const item = { id: 'item_hidden', name: 'Key', count: 1, rarity: 'Common', level: 1, value: 1,
        shortDescription: 'A key.', description: 'A key.', hiddenFromPlayer: true, statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_hidden', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    item.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'hidden_count', operationVersion: '1', changes: [{
        type: 'entity', projection: 'item', id: item.id, set: [{ path: 'quantity', value: 2 }]
    }] });
    assert.match(owner.compose().generationPrefix, /<hiddenThing id="item_hidden">[\s\S]*Key: quantity 2;[\s\S]*<\/hiddenThing>/);
});

test('full item value and contents updates use native XML without repeating sibling item fields', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    context.Globals.saveFileSaveVersion = 0;
    const item = { id: 'item_full_2', name: 'Chest', count: 1, value: 3, rarity: 'Common', level: 1,
        description: 'Wooden chest.', shortDescription: 'Chest.', isContainer: true, containerContents: [], statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_full_2', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    item.value = 5;
    item.containerContents = [{ id: 'key_1', name: 'Key', count: 1, description: 'A key.', shortDescription: 'A key.', statusEffects: [] }];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'full_fields', operationVersion: '1', changes: [{
        type: 'entity', projection: 'item', id: item.id, set: [{ path: 'value', value: 5 }, { path: 'containerContents', value: [] }]
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<value>5<\/value>/);
    assert.match(update, /<containerContents>[\s\S]*Key[\s\S]*<\/containerContents>/);
    assert.doesNotMatch(update, /Wooden chest/);
});

test('main quest removal clears only the prior guidance without replaying its block', () => {
    const { context, projection } = fixture();
    context.mainQuest = { title: 'The Signal', premise: 'Find the beacon.', currentStage: 'Search', hiddenDirection: 'Secret', prominence: 'normal' };
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [{ type: 'entity', projection: 'continuity', id: 'main_quest', set: [], remove: ['mainQuest'] }];
    projection.captureBefore({ operationId: 'finish_main', operationVersion: '1', changes });
    context.mainQuest = null;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'finish_main', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<remove>mainQuest<\/remove>/);
    assert.doesNotMatch(update, /The Signal|Find the beacon/);
});

test('faction plan update publishes one exact native plan without repeating the other faction', () => {
    const { context, env, targets } = fixture();
    const plans = [{ factionRef: 'faction_1', role: 'ally', plan: 'Guard bridge', awarenessConstraints: 'private', nextSteps: ['scout'] },
        { factionRef: 'faction_2', role: 'rival', plan: 'Watch road', awarenessConstraints: 'quiet', nextSteps: ['wait'] }];
    context.factionHousekeepingPlans = plans;
    context.Globals.getFactionHousekeepingState = () => ({ factionPlans: plans });
    targets.set('faction:faction_1', { id: 'faction_1', scope: 'global', dto: { id: 'faction_1', name: 'Wardens', tags: [], goals: [] } });
    targets.set('faction:faction_2', { id: 'faction_2', scope: 'global', dto: { id: 'faction_2', name: 'Rivals', tags: [], goals: [] } });
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('unexpected task refresh'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    plans[0].plan = 'Guard harbor';
    const native = env.render('_includes/faction-housekeeping-plans.njk', { ...context, factionHousekeepingPlans: [plans[0]], factions: [targets.get('faction:faction_1').dto] });
    const exact = native.slice(native.indexOf('### ')).trim();
    owner.append({ runtimeGeneration: 'world_1', operationId: 'plan', operationVersion: '1', changes: [{ type: 'guidance', guidanceKind: 'faction-plan', sourceId: 'faction_1', text: exact }] });
    const update = owner.compose().generationPrefix;
    assert.ok(update.includes(exact));
    assert.doesNotMatch(update, /Watch road|Rivals/);
});

test('main quest update emits the exact native live block once', () => {
    const { context, env, targets } = fixture();
    let current = { title: 'Signal', premise: 'Search.', currentStage: 'Find beacon', hiddenDirection: 'Hidden.', prominence: 'normal' };
    context.mainQuest = current;
    targets.set('continuity:main-quest', { sourceId: 'main-quest', dto: { mainQuest: current } });
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('unexpected task refresh'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: new Map() });
    current = { ...current, currentStage: 'Enter tower' };
    targets.set('continuity:main-quest', { sourceId: 'main-quest', dto: { mainQuest: current } });
    const native = projection.renderMainQuest();
    owner.append({ runtimeGeneration: 'world_1', operationId: 'main_stage', operationVersion: '1', changes: [{
        type: 'guidance', guidanceKind: 'main-quest', sourceId: 'main-quest', text: native
    }] });
    const update = owner.compose().generationPrefix;
    assert.ok(update.includes(native));
    assert.equal((update.match(/<mainQuest\b/g) || []).length, 1);
    assert.doesNotMatch(update, /&lt;mainQuest/);
});

test('legacy full player inventory count remains omitted from shared projection', () => {
    const { context, projection, targets } = fixture();
    context.Globals.saveFileSaveVersion = 0;
    const item = { id: 'legacy_item', name: 'Chest', count: 1, value: 3, description: 'Chest.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:legacy_item', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    item.count = 2;
    assert.deepEqual(owner.append({ runtimeGeneration: 'world_1', operationId: 'legacy_count', operationVersion: '1', changes: [{
        type: 'entity', projection: 'item', id: item.id, set: [{ path: 'quantity', value: 2 }]
    }] }), { disposition: 'unchanged', revision: null });
});

test('faction plan removal clears only its own covered source', () => {
    const { context, env, targets } = fixture();
    const plans = [{ factionRef: 'faction_1', role: 'ally', plan: 'Guard bridge', awarenessConstraints: 'private', nextSteps: ['scout'] },
        { factionRef: 'faction_2', role: 'rival', plan: 'Watch road', awarenessConstraints: 'quiet', nextSteps: ['wait'] }];
    context.factionHousekeepingPlans = plans;
    context.Globals.getFactionHousekeepingState = () => ({ factionPlans: plans });
    for (const [id, name] of [['faction_1', 'Wardens'], ['faction_2', 'Rivals']]) targets.set(`faction:${id}`, { id, scope: 'global', dto: { id, name, tags: [], goals: [] } });
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('unexpected task refresh'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [{ type: 'entity', projection: 'continuity', id: 'faction_1', set: [], remove: ['factionPlan'] }];
    projection.captureBefore({ operationId: 'remove_plan', operationVersion: '1', changes });
    plans.shift();
    owner.append({ runtimeGeneration: 'world_1', operationId: 'remove_plan', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.match(update, /faction_1/);
    assert.match(update, /<factionPlan id="faction_1"><remove\/><\/factionPlan>/);
    assert.doesNotMatch(update, /Rivals|Watch road/);
    const unchanged = projection.renderFactionPlan('faction_2');
    assert.deepEqual(owner.append({ runtimeGeneration: 'world_1', operationId: 'other_plan', operationVersion: '1', changes: [{
        type: 'guidance', guidanceKind: 'faction-plan', sourceId: 'faction_2', text: unchanged
    }] }), { disposition: 'unchanged', revision: null });
});

test('main quest prominence change emits only changed native components', () => {
    const { context, env, targets } = fixture();
    let current = { title: 'Signal', premise: 'Search.', currentStage: 'Find beacon', hiddenDirection: 'Hidden.', prominence: 'normal' };
    context.mainQuest = current;
    targets.set('continuity:main-quest', { sourceId: 'main-quest', dto: { mainQuest: current } });
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('unexpected task refresh'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    current = { ...current, prominence: 'low' };
    targets.set('continuity:main-quest', { sourceId: 'main-quest', dto: { mainQuest: current } });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'prominence', operationVersion: '1', changes: [{
        type: 'guidance', guidanceKind: 'main-quest', sourceId: 'main-quest', text: projection.renderMainQuest()
    }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<mainQuest prominence="low"\/>/);
    assert.match(update, /<instructions>/);
    assert.doesNotMatch(update, /<title>|<premise>|<currentStage>/);
});

test('location scope transition publishes the new native scene and retires the old current coverage', () => {
    const { context, projection, targets } = fixture();
    const oldLocation = context.currentLocation;
    const destination = { id: 'loc_new', name: 'Museum', description: 'Fresh exhibits.', statusEffects: [], exits: [], items: [] };
    context.nativeWorldIndex = { regions: [], locations: [['loc_new', { name: 'Museum', label: 'Museum', description: '' }]] };
    targets.set('location:location_1', { id: 'location_1', scope: 'current', dto: oldLocation });
    targets.set('location:loc_new', { id: 'loc_new', scope: 'remote', dto: { name: 'Museum', label: 'Museum', description: '' } });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [
        { type: 'entity', projection: 'location', id: 'location_1', set: [{ path: 'name', value: 'Docks' }] },
        { type: 'entity', projection: 'location', id: 'loc_new', set: [{ path: 'name', value: 'Museum' }] }
    ];
    projection.captureBefore({ operationId: 'move_scene', operationVersion: '1', changes });
    targets.set('location:location_1', { id: 'location_1', scope: 'remote', dto: { name: 'Docks', label: 'Docks', description: '' } });
    targets.set('location:loc_new', { id: 'loc_new', scope: 'current', dto: destination });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'move_scene', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<currentLocation>[\s\S]*<name>Museum<\/name>[\s\S]*Fresh exhibits\.[\s\S]*<\/currentLocation>/);
    assert.equal((update.match(/Fresh exhibits\./g) || []).length, 1);
});

test('Thing readiness resolves actual holder or explicitly unprojected scope', () => {
    const { projection, targets } = fixture();
    targets.set('item:visible', { id: 'visible', scope: 'holder:player_1', dto: { id: 'visible', name: 'Key' } });
    targets.set('item:detached', { id: 'detached', outOfScope: true });
    assert.deepEqual(projection.resolveReadyScope('thing', 'visible'), { kind: 'holder', holderId: 'player_1' });
    const scope = projection.resolveReadyScope('thing', 'detached');
    assert.deepEqual(scope, { kind: 'unprojected' });
    assert.throws(() => projection.resolveReadyScope('thing', 'unknown'), /unavailable/);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: new Map() });
    const completion = owner.createCompletionHandle({ entityKind: 'thing', id: 'detached', scope });
    owner.completeCompletionHandle(completion);
    assert.deepEqual(owner.append({ runtimeGeneration: 'world_1', operationId: 'detached', operationVersion: '1', changes: [{
        type: 'entity-ready', entityKind: 'thing', id: 'detached', scope, completion
    }] }), { disposition: 'unchanged', revision: null });
    assert.doesNotMatch(owner.compose().generationPrefix, /detached|holder/);
});

test('known remote actor entering local scene adds only uncovered native components', () => {
    const { actor, context, projection, targets } = fixture();
    context.npcs = [];
    context.nativeRemoteActorIndex = new Map([[actor.id, { name: actor.name, description: actor.description }]]);
    targets.set('actor:npc_1', { id: actor.id, scope: 'remote', dto: { name: actor.name, description: actor.description } });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'name', value: actor.name }, { path: 'description', value: actor.description }] }];
    projection.captureBefore({ operationId: 'arrive_actor', operationVersion: '1', changes });
    targets.set('actor:npc_1', { id: actor.id, scope: 'local', dto: actor });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'arrive_actor', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.doesNotMatch(update, /<name>Ada<\/name>|<description>A scout\.<\/description>/);
    assert.match(update, /<class>Ranger<\/class>/);
});

test('local actor departure emits one short transition without repeating local profile', () => {
    const { actor, projection, targets } = fixture();
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'name', value: actor.name }, { path: 'description', value: actor.description }] }];
    projection.captureBefore({ operationId: 'depart_actor', operationVersion: '1', changes });
    targets.set('actor:npc_1', { id: actor.id, scope: 'remote', dto: { name: actor.name, description: actor.description } });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'depart_actor', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.equal((update.match(/left the current scene/g) || []).length, 1);
    assert.doesNotMatch(update, /<class>Ranger<\/class>/);
});

test('removing a covered item emits one concise native-scope marker', () => {
    const { context, projection, targets } = fixture();
    const item = { id: 'item_remove', name: 'Key', count: 1, value: 1, rarity: 'Common', level: 1,
        description: 'A key.', shortDescription: 'A key.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_remove', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const changes = [{ type: 'remove', projection: 'item', id: item.id }];
    projection.captureBefore({ operationId: 'remove_item', operationVersion: '1', changes });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'remove_item', operationVersion: '1', changes });
    const update = owner.compose().generationPrefix;
    assert.equal((update.match(/<remove\/>/g) || []).length, 1);
    assert.match(update, /<item id="item_remove"><remove\/><\/item>/);
});

test('registered Player field projections follow native macro visibility and typed schemas', () => {
    const { actor, context, env, targets } = fixture();
    const Registry = require('../ModExtensionRegistry.js');
    const { schemasForPlayerPromptFields } = require('../BaseContextProjection.js');
    const registry = new Registry();
    for (const [fieldName, type, defaultValue] of [['modText', 'string', ''], ['modNumber', 'number', 0], ['modFlag', 'boolean', false], ['modList', 'array', []]]) {
        registry.registerEntityField({ modName: 'fixture', entityType: 'player', fieldName, type, defaultValue });
        actor[fieldName] = defaultValue;
    }
    const fields = registry.getEntityFields('player');
    context.playerEntityPromptFields = fields;
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('unexpected task refresh'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange, schemas: schemasForPlayerPromptFields(fields) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const zero = ['modNumber', 0], flag = ['modFlag', false], empty = ['modList', []];
    for (const [index, [path, value]] of [zero, flag, empty].entries()) {
        assert.deepEqual(owner.append({ runtimeGeneration: 'world_1', operationId: `omit_${index}`, operationVersion: '1', changes: [{
            type: 'entity', projection: 'actor', id: actor.id, set: [{ path, value }]
        }] }), { disposition: 'unchanged', revision: null });
    }
    actor.modText = 'Visible'; actor.modNumber = 2; actor.modFlag = true; actor.modList = ['one'];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'extensions', operationVersion: '1', changes: [{
        type: 'entity', projection: 'actor', id: actor.id, set: [
            { path: 'modText', value: 'Visible' }, { path: 'modNumber', value: 2 },
            { path: 'modFlag', value: true }, { path: 'modList', value: ['one'] }
        ]
    }] });
    const update = owner.compose().generationPrefix;
    for (const field of ['modText', 'modNumber', 'modFlag', 'modList']) assert.match(update, new RegExp(`<${field}>`));
});
