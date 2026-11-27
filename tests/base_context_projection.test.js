const test = require('node:test');
const assert = require('node:assert/strict');
const { createBaseContextProjection } = require('../BaseContextProjection.js');
const TurnPromptContext = require('../TurnPromptContext.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

function fixture(projectionOptions = {}) {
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
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`), ...projectionOptions });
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

test('NPC personality traits edit omits unchanged goals and notes', () => {
    const { actor, projection } = fixture();
    actor.personality = { type: 'Calm', traits: 'Alert', goals: ['Find home'], notes: 'Private note', aiNotes: 'GM note' };
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    actor.personality.traits = 'Curious';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'traits', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'personality', value: {} }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Curious/);
    assert.doesNotMatch(update, /Find home|Private note|GM note/);
});

test('mod status entry edit emits changed fields without sibling or unchanged description', () => {
    const { actor, projection } = fixture();
    actor.modStatusSections = [{ key: 'spells', label: 'Spells', entries: [
        { name: 'Ward', cost: '1 mana', description: 'Protects.', effectSummary: 'Shield.' },
        { name: 'Dash', cost: '2 mana', description: 'Moves.', effectSummary: 'Speed.' }
    ] }];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    actor.modStatusSections[0].entries[0].cost = '3 mana';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'mod-status', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'modStatusSections', value: [] }] }] });
    let update = owner.compose().generationPrefix;
    assert.match(update, /Ward/); assert.match(update, /3 mana/);
    assert.doesNotMatch(update, /Dash|Protects\.|Shield\./);
    actor.modStatusSections = [];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'mod-status-clear', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'modStatusSections', value: [] }] }] });
    update = owner.compose().generationPrefix;
    assert.match(update, /remove/);
});

test('actor status journal ignores duration and emits only added and removed compact rows', () => {
    const { actor, projection } = fixture();
    actor.statusEffects = [{ name: 'Blessed', description: 'A durable blessing.', duration: 5 }, { name: 'Hidden', description: 'Other effect.', duration: 3 }];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    const change = operationId => owner.append({ runtimeGeneration: 'world_1', operationId, operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'statusEffects', value: [] }] }] });
    actor.statusEffects[0].duration = 4;
    assert.equal(change('status-duration').disposition, 'unchanged');
    actor.statusEffects = [actor.statusEffects[0], { name: 'Haste', description: 'Moves swiftly.', duration: 8 }];
    change('status-replace');
    const update = owner.compose().generationPrefix;
    assert.match(update, /Haste/);
    assert.match(update, /Moves swiftly\./);
    assert.match(update, /Hidden/);
    assert.match(update, /remove/i);
    assert.doesNotMatch(update, /Blessed|A durable blessing|Other effect|<duration>/);
});

test('quest objective flag edit emits only the changed native objective row', () => {
    const { context, projection, targets } = fixture();
    const quest = { id: 'quest_rows', name: 'Find keys', description: 'Search.', rewardXp: 0, giver: 'Mayor',
        objectives: [{ description: 'Find first key.', completed: false, optional: false }, { description: 'Find second key.', completed: false, optional: false }] };
    context.currentPlayer.currentQuests = [quest];
    targets.set(`quest:${quest.id}`, { id: quest.id, scope: 'player', dto: quest });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    quest.objectives[0].completed = true;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'objective', operationVersion: '1', changes: [{ type: 'entity', projection: 'quest', id: quest.id, set: [{ path: 'objectives', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /completed="true"/);
    assert.doesNotMatch(update, /Find second key/);
});

test('region secret list preserves duplicate counts and emits only added or removed rows', () => {
    const { context, projection, targets } = fixture();
    context.config.regions = { secrets_enabled: true };
    context.currentRegion = { name: 'Harbor', description: 'Coast.', secrets: ['A', 'A', 'B'], locations: [], connectedRegions: [] };
    context.contextRegion = context.currentRegion;
    context.regionContext = context.currentRegion;
    if (context.sharedLocationScope) context.sharedLocationScope.regionContext = context.currentRegion;
    targets.set('region:region_1', { id: 'region_1', scope: 'current', dto: context.currentRegion });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    context.currentRegion.secrets = ['A', 'B', 'C'];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'secret', operationVersion: '1', changes: [{ type: 'entity', projection: 'region', id: 'region_1', set: [{ path: 'secrets', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /C/);
    assert.match(update, /remove/);
    assert.doesNotMatch(update, /<secret>B<\/secret>/);
});

test('location exit replacement emits added and removed exits without unchanged siblings', () => {
    const { context, projection, targets } = fixture();
    const location = context.currentLocation;
    const exit = (id, name) => ({ id, name, direction: id, description: `${name} path.`, travelTimeMinutes: 1, isVehicle: false });
    location.exits = [exit('north', 'North'), exit('east', 'East')];
    targets.set('location:location_1', { id: 'location_1', scope: 'current', dto: location, npcs: [], itemsInScene: [], partyMemberIds: [] });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    location.exits = [exit('north', 'North'), exit('south', 'South')];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'exits', operationVersion: '1', changes: [{ type: 'entity', projection: 'location', id: 'location_1', set: [{ path: 'exits', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /south/);
    assert.match(update, /remove/);
    assert.doesNotMatch(update, /North path/);
});

test('actor compact skills emit only a changed skill row and scoped removal', () => {
    const { actor, projection } = fixture();
    actor.skills = [{ name: 'Stealth', value: 3 }, { name: 'Athletics', value: 3 }];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    actor.skills = [{ name: 'Stealth', value: 3 }, { name: 'Persuasion', value: 3 }];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'skills', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'skills', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Persuasion/);
    assert.match(update, /Athletics/);
    assert.match(update, /remove/);
    assert.doesNotMatch(update, /Stealth/);
});

test('actor compact ability change emits only the changed ability row', () => {
    const { actor, projection } = fixture();
    actor.abilities = [{ name: 'Ward', level: 1, shortDescription: 'Protects.', description: 'Protects allies.' },
        { name: 'Dash', level: 1, shortDescription: 'Moves.', description: 'Moves quickly.' }];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    const baseline = projection.captureBaseline();
    assert.ok(baseline.has('actor:local:npc_1:abilities'), JSON.stringify([...baseline.keys()]));
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: baseline });
    actor.abilities[0].level = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'ability', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'abilities', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Ward/);
    assert.match(update, /level 2/);
    assert.doesNotMatch(update, /Dash|Moves\./);
});

test('actor need sentence change emits its native row without unrelated needs', () => {
    const { actor, projection } = fixture();
    actor.needs = ['Ada is rested.', 'Ada is hungry.'];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    actor.needs = ['Ada is exhausted.\nShe needs sleep.', 'Ada is hungry.'];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'need', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'needs', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Ada is exhausted/);
    assert.match(update, /She needs sleep/);
    assert.doesNotMatch(update, /Ada is hungry/);
});

test('multiline compact ability text stays in its single native changed row', () => {
    const { actor, projection } = fixture();
    actor.abilities = [{ name: 'Ward', level: 1, shortDescription: 'Protects.', description: 'Protects allies.' },
        { name: 'Dash', level: 1, shortDescription: 'Moves.', description: 'Moves quickly.' }];
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    actor.abilities[0].description = 'Protects allies.\nAlso guards doors.';
    actor.abilities[0].shortDescription = 'Protects.\nGuards doors.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'multiline-ability', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'abilities', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Ward/);
    assert.match(update, /Guards doors/);
    assert.doesNotMatch(update, /Dash|Moves\./);
});

test('v3 compact inventory quantity change identifies only the changed member', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    const player = context.currentPlayer; player.id = 'player_1';
    const item = id => ({ id, name: 'Potion', count: 1, value: 3, rarity: 'Common', level: 1,
        description: 'Heals wounds.', shortDescription: 'Healing.', statusEffects: [] });
    const first = item('potion_1'), second = item('potion_2');
    player.inventory = [first, second];
    targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    first.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'inventory', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /potion_1/);
    assert.match(update, /2/);
    assert.doesNotMatch(update, /potion_2|Heals wounds|Healing\./);
});

test('compact inventory ignores hidden weight and summary churn but publishes changed canonical description', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    const player = context.currentPlayer; player.id = 'player_1';
    const item = { id: 'potion_edge', name: 'Potion', count: 1, value: 3, rarity: 'Common', level: 1,
        description: 'Heals wounds.', shortDescription: 'Healing.', weight: 1, statusEffects: [] };
    player.inventory = [item]; targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    const change = operationId => owner.append({ runtimeGeneration: 'world_1', operationId, operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    item.weight = 9; item.shortDescription = 'Refined healing.';
    assert.equal(change('representation-only').disposition, 'unchanged');
    item.description = 'Restores vitality.'; item.shortDescription = 'Restores vitality.';
    assert.equal(change('description-change').disposition, 'appended');
    assert.match(owner.compose().generationPrefix, /Restores vitality/);
    assert.doesNotMatch(owner.compose().generationPrefix, /Heals wounds|weight/);
});

test('compact container child count change omits unchanged sibling contents', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    const player = context.currentPlayer; player.id = 'player_1';
    const child = (id, name) => ({ id, name, count: 1, value: 1, rarity: 'Common', level: 1, description: `${name} detail.`, shortDescription: `${name} summary.`, statusEffects: [] });
    const first = child('child_1', 'Key'), second = child('child_2', 'Gem');
    const container = { ...child('chest_1', 'Chest'), isContainer: true, containerContents: [first, second] };
    player.inventory = [container]; targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    first.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'container-child', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /child_1|Key/);
    assert.doesNotMatch(update, /child_2|Gem/);
});

test('compact container child status update does not repeat sibling statuses', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    const player = context.currentPlayer; player.id = 'player_1';
    const child = (id, name, status) => ({ id, name, count: 1, value: 1, rarity: 'Common', level: 1,
        description: `${name} detail.`, shortDescription: `${name} summary.`, statusEffects: [{ name: status, description: `${status} description.`, duration: 4 }] });
    const first = child('child_1', 'Key', 'Glowing'), second = child('child_2', 'Gem', 'Cursed');
    const container = { ...child('chest_1', 'Chest', 'Locked'), isContainer: true, containerContents: [first, second] };
    player.inventory = [container]; targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    first.statusEffects = [{ name: 'Burning', description: 'Hot to touch.', duration: 3 }];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'container-status', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Burning/); assert.match(update, /Hot to touch/); assert.match(update, /Glowing/);
    assert.doesNotMatch(update, /Cursed|Locked|Gem/);
});

test('compact item module change emits only changed module identity', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true);
    const player = context.currentPlayer; player.id = 'player_1';
    const item = { id: 'device_1', name: 'Device', count: 1, value: 1, rarity: 'Common', level: 1,
        description: 'A device.', shortDescription: 'Device.', statusEffects: [], installedModuleIds: ['module_1'] };
    player.inventory = [item]; targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    item.installedModuleIds = ['module_1', 'module_2'];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'module-add', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /module_2/);
    assert.doesNotMatch(update, /module_1|Device\./);
});

test('v3 charge amount-only update omits unchanged capacity, unit and mode', () => {
    for (const saveVersion of [0, 1]) {
        const { context, env, projection, targets } = fixture();
        env.addGlobal('canonicalItemFamiliesV3', true); context.Globals.saveFileSaveVersion = saveVersion;
        const player = context.currentPlayer; player.id = 'player_1';
        const item = { id: 'charge_1', name: 'Lantern', count: 1, value: 1, rarity: 'Common', level: 1,
            description: 'A lantern.', shortDescription: 'Lantern.', statusEffects: [], chargePool: { amount: 3, capacity: 10, unit: 'energy', mode: 'continuous' } };
        player.inventory = [item]; targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
        const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
        owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
        item.chargePool.amount = 2;
        owner.append({ runtimeGeneration: 'world_1', operationId: 'charge', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
        const update = owner.compose().generationPrefix;
        assert.match(update, /2/);
        assert.doesNotMatch(update, /capacity|energy|continuous|<unit>|<mode>/);
    }
});

test('full item mod contribution changes one installed module without replaying its sibling', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true); context.Globals.saveFileSaveVersion = 0;
    const item = { id: 'modded_item', name: 'Device', count: 1, value: 1, rarity: 'Common', level: 1,
        description: 'A device.', shortDescription: 'Device.', statusEffects: [], installedModuleIds: ['mod_1', 'mod_2'],
        modPromptXml: '<installedModules><module><name>Lens</name><effect>Bright</effect></module><module><name>Coil</name><effect>Warm</effect></module></installedModules>' };
    context.currentPlayer.inventory.push(item);
    targets.set(`item:${item.id}`, { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    item.modPromptXml = '<installedModules><module><name>Lens</name><effect>Brighter</effect></module><module><name>Coil</name><effect>Warm</effect></module></installedModules>';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'module-edit', operationVersion: '1', changes: [{ type: 'entity', projection: 'item', id: item.id, set: [{ path: 'modPromptXml', value: item.modPromptXml }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Brighter/);
    assert.doesNotMatch(update, /Coil|Warm|A device/);
});

test('v3 full inventory quantity change identifies one member without replaying its sibling', () => {
    const { context, env, projection, targets } = fixture();
    env.addGlobal('canonicalItemFamiliesV3', true); context.Globals.saveFileSaveVersion = 0;
    const player = context.currentPlayer; player.id = 'player_1';
    const item = id => ({ id, name: 'Potion', count: 1, value: 3, rarity: 'Common', level: 1,
        description: 'Heals wounds.', shortDescription: 'Healing.', statusEffects: [] });
    const first = item('potion_1'), second = item('potion_2'); player.inventory = [first, second];
    targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    first.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'full-inventory', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /potion_1/);
    assert.match(update, /2/);
    assert.doesNotMatch(update, /potion_2|Heals wounds|Healing\./);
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

test('item summary refinement appears on the next native base without changing this turn', () => {
    const { context, env, projection, targets } = fixture();
    const item = { id: 'item_summary', name: 'Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Old compact description.', description: 'A detailed compass.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_summary', { id: item.id, scope: 'holder:player_1', dto: item });
    const original = env.render('base-context.xml.njk', context);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: original.split('[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]')[0] }, baselineCoverage: projection.captureBaseline() });
    const frozen = owner.compose();
    item.shortDescription = 'Refined compact description.';
    assert.equal(owner.compose().revision, frozen.revision);
    assert.equal(owner.compose().generationPrefix, frozen.generationPrefix);
    const next = env.render('base-context.xml.njk', context);
    assert.match(next, /Refined compact description/);
    assert.doesNotMatch(next, /Old compact description/);
    owner.installEpoch({ turnToken: 'turn_2', core: { systemPrompt: '', generationPrefix: next.split('[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]')[0] }, baselineCoverage: projection.captureBaseline() });
    assert.match(owner.compose().generationPrefix, /Refined compact description/);
});

test('item ready refresh ignores generated or refined summaries of an already covered description', () => {
    for (const initial of ['', 'Original compact summary.']) {
        const { context, projection, targets } = fixture();
        const item = { id: 'item_drift', name: 'Compass', count: 1, rarity: 'Common', level: 1, value: 3,
            shortDescription: initial, description: 'A detailed compass.', statusEffects: [] };
        context.currentPlayer.inventory.push(item);
        targets.set('item:item_drift', { id: item.id, scope: 'holder:player_1', dto: item });
        const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
        owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
        item.shortDescription = 'Generated compact summary.';
        const scope = { kind: 'holder', holderId: 'player_1' };
        const completion = owner.createCompletionHandle({ entityKind: 'thing', id: item.id, scope });
        owner.completeCompletionHandle(completion);
        const result = owner.append({ runtimeGeneration: 'world_1', operationId: 'ready-refresh', operationVersion: '1', changes: [{ type: 'entity-ready', entityKind: 'thing', id: item.id, scope, completion }] });
        assert.equal(result.disposition, 'unchanged', `initial summary ${JSON.stringify(initial)}`);
        assert.equal(owner.compose().revision, 0);
    }
});

test('source edit waits for genuinely changed compact summary and resets at a new baseline', () => {
    const { context, projection, targets } = fixture();
    const item = { id: 'item_deferred_summary', name: 'Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north in all weather.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:item_deferred_summary', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    context.Globals.getTurnPromptContext = () => owner;
    context.Globals.queueContextUpdate = input => owner.append(input);
    context.Globals.releaseSettledContextOperationReceipt = input => owner.releaseOperationReceipts([input.operationId]);
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    item.shortDescription = 'Points north, reliably.';
    assert.equal(projection.notifySummaryFinalized('item', item.id), false);
    const changes = [{ type: 'entity', projection: 'item', id: item.id, set: [{ path: 'description', value: 'Points south in all weather.' }] }];
    projection.captureBefore({ operationId: 'source-edit', operationVersion: '1', changes });
    item.description = 'Points south in all weather.';
    const result = owner.append({ runtimeGeneration: 'world_1', operationId: 'source-edit', operationVersion: '1', changes });
    assert.equal(result.disposition, 'unchanged');
    item.shortDescription = 'Points south.';
    assert.equal(projection.notifySummaryFinalized('item', item.id), true);
    assert.equal(owner.compose().revision, 1);
    assert.match(owner.compose().generationPrefix, /Points south/);
    assert.equal(projection.notifySummaryFinalized('item', item.id), false);
    owner.installEpoch({ turnToken: 'turn_2', core: { systemPrompt: '', generationPrefix: 'Next base.' }, baselineCoverage: projection.captureBaseline() });
    assert.equal(projection.notifySummaryFinalized('item', item.id), false);
});

test('failed multi-change projection discards its pending summary marker', () => {
    const { context, projection, targets } = fixture();
    const item = { id: 'item_marker', name: 'Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north in all weather.', statusEffects: [] };
    context.currentPlayer.inventory.push(item); targets.set(`item:${item.id}`, { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    context.Globals.getTurnPromptContext = () => owner; context.Globals.queueContextUpdate = input => owner.append(input);
    context.Globals.releaseSettledContextOperationReceipt = input => owner.releaseOperationReceipts([input.operationId]);
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    const sourceChange = { type: 'entity', projection: 'item', id: item.id, set: [{ path: 'description', value: 'Points south.' }] };
    projection.captureBefore({ operationId: 'bad-batch', operationVersion: '1', changes: [sourceChange] });
    item.description = 'Points south.';
    assert.throws(() => owner.append({ runtimeGeneration: 'world_1', operationId: 'bad-batch', operationVersion: '1', changes: [sourceChange,
        { type: 'entity', projection: 'actor', id: 'missing', set: [{ path: 'name', value: 'Missing' }] }] }), /unavailable/);
    assert.equal(owner.compose().revision, 0);
    item.shortDescription = 'Points south.';
    assert.equal(projection.notifySummaryFinalized('item', item.id), false);
    item.description = 'Points north in all weather.'; item.shortDescription = 'Points north.';
    projection.captureBefore({ operationId: 'corrected', operationVersion: '1', changes: [sourceChange] });
    item.description = 'Points south.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'corrected', operationVersion: '1', changes: [sourceChange] });
    item.shortDescription = 'Points south.';
    assert.equal(projection.notifySummaryFinalized('item', item.id), true);
    assert.equal(owner.compose().revision, 1);
});

test('player guidance updates use the native direct tag and omit NPC guidance', () => {
    const { actor, context, env, projection, targets } = fixture();
    const player = context.currentPlayer;
    player.id = 'player_1';
    player.playerGuidance = '';
    targets.set(`actor:${player.id}`, { id: player.id, scope: 'player', dto: player });
    assert.match(env.render('base-context.xml.njk', context), /<playerGuidance><\/playerGuidance>/);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    player.playerGuidance = 'Remember the oath.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'guidance', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: player.id, set: [{ path: 'playerGuidance', value: player.playerGuidance }] }] });
    assert.match(owner.compose().generationPrefix, /<playerGuidance>Remember the oath\.<\/playerGuidance>/);
    player.playerGuidance = '';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'clear', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: player.id, remove: ['playerGuidance'], set: [] }] });
    assert.match(owner.compose().generationPrefix, /<playerGuidance><\/playerGuidance>/);
    actor.playerGuidance = 'NPC private guidance';
    const result = owner.append({ runtimeGeneration: 'world_1', operationId: 'npc-guidance', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'playerGuidance', value: actor.playerGuidance }] }] });
    assert.equal(result.disposition, 'unchanged');
    assert.doesNotMatch(owner.compose().generationPrefix, /NPC private guidance/);
});

test('player currency and active quest count publish their changed native scalars only', () => {
    const { context, projection, targets } = fixture();
    const player = context.currentPlayer; player.id = 'player_1'; player.currency = 0; player.currentQuests = [];
    targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: player });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    player.currency = 5; player.currentQuests = [{ id: 'quest_new', name: 'A quest', description: 'Do it.', rewardXp: 0, giver: 'Ada', objectives: [] }];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'player-scalars', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'currency', value: 5 }, { path: 'activeQuestCount', value: 1 }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /<currency>5<\/currency>/);
    assert.match(update, /<activeQuestCount>1<\/activeQuestCount>/);
    assert.doesNotMatch(update, /softQuestLimit/);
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

test('vehicle birth, ETA countdown, route change, arrival and removal use native scoped deltas', () => {
    const { context, projection, targets } = fixture();
    let vehicle = null;
    const target = () => ({ id: 'world', scope: 'current', dto: context.worldTime, currentVehicle: vehicle });
    targets.set('world:world', target());
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    const update = operationId => { targets.set('world:world', target()); return owner.append({ runtimeGeneration: 'world_1', operationId, operationVersion: '1', changes: [{ type: 'entity', projection: 'world', id: 'world', set: [{ path: 'vehicle', value: {} }] }] }); };
    vehicle = { name: 'Ferry', description: 'A ferry.', isUnderway: true, hasArrived: false, isArriving: false,
        destination: 'Harbor', destinationResolved: true, minutesToDestination: 5, timeToDestination: '5 minutes', vehicleInfo: { ETA: 100 } };
    update('vehicle-birth');
    assert.match(owner.compose().generationPrefix, /<name>Ferry<\/name>/);
    const beforeTick = owner.compose().revision;
    vehicle.minutesToDestination = 4; vehicle.timeToDestination = '4 minutes';
    assert.equal(update('vehicle-tick').disposition, 'unchanged');
    assert.equal(owner.compose().revision, beforeTick);
    vehicle.destination = 'Island'; vehicle.vehicleInfo.ETA = 120;
    update('vehicle-route');
    const routeText = owner.compose().generationPrefix;
    assert.match(routeText, /Island/);
    vehicle.isUnderway = false; vehicle.hasArrived = true; vehicle.isArriving = true;
    update('vehicle-arrive');
    assert.match(owner.compose().generationPrefix, /<hasArrived>true<\/hasArrived>/);
    vehicle = null; update('vehicle-remove');
    assert.match(owner.compose().generationPrefix, /<vehicle><remove\/><\/vehicle>/);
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

test('frozen task refresh suppresses the live scene override but retains remote and historical scenes', () => {
    const { context, env } = fixture();
    const origin = context.currentLocation;
    const destination = { id: 'location_2', name: 'Market', description: 'Busy stalls.', statusEffects: [], exits: [], items: [] };
    const locations = new Map([[origin.id, origin], [destination.id, destination]]);
    context.sharedLocationScope = { regionContext: context.currentRegion, currentLocation: origin, npcs: context.npcs, itemsInScene: [] };
    context.frozenBaseContext = { systemPrompt: 'Frozen system.', generationPrefix:
        'Frozen shared.\n<contextUpdate><status>Lantern lit.</status></contextUpdate>\n[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]' };
    const projection = createBaseContextProjection({ promptEnv: env, context,
        resolveTarget: ({ projection: kind }) => ({ dto: kind === 'actor' ? context.currentPlayer : kind === 'world' ? context.worldTime : { properties: [] } }),
        resolveTaskScope: override => ({ regionContext: context.currentRegion,
            locationContext: locations.get((override || context.Globals.location).id), npcs: [], itemsInScene: [], techniqueSummaries: {} }) });
    const renderTask = override => env.render('base-context.xml.njk', projection.refreshTaskContext(context,
        override ? { locationOverride: override } : {}));
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const assertNoTaskLocation = output => {
        assert.match(output, /<contextUpdate><status>Lantern lit\.<\/status><\/contextUpdate>/);
        assert.doesNotMatch(output.slice(output.indexOf(marker)), /<taskLocation>/);
    };

    origin.statusEffects = [{ name: 'Illuminated', description: 'Lantern lit.' }];
    assertNoTaskLocation(renderTask());
    assertNoTaskLocation(renderTask({ id: origin.id }));
    assert.match(renderTask({ id: destination.id }).split(marker)[1], /<taskLocation>[\s\S]*Market[\s\S]*Busy stalls\./);

    context.Globals.location = { id: destination.id };
    assertNoTaskLocation(renderTask({ id: destination.id }));
    assert.match(renderTask({ id: origin.id }).split(marker)[1], /<taskLocation>[\s\S]*Docks[\s\S]*Lantern lit\./);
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

test('main quest role and duplicate hook edits publish only changed native rows', () => {
    const { context, projection, targets } = fixture();
    const current = { title: 'Signal', premise: 'Search.', currentStage: 'Find beacon', hiddenDirection: 'Hidden.', prominence: 'normal',
        hooks: ['Track a light', 'Track a light', 'Ask the mayor'], roles: [{ key: 'guide', name: 'Ada' }, { key: 'rival', name: 'Bea' }], lockedFacts: ['The beacon is old.'] };
    context.mainQuest = current;
    targets.set('continuity:main-quest', { sourceId: 'main-quest', dto: { mainQuest: current } });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    current.roles[0].name = 'Aria';
    current.hooks = ['Track a light', 'Ask the mayor'];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'main-quest-rows', operationVersion: '1', changes: [{ type: 'guidance', guidanceKind: 'main-quest', sourceId: 'main-quest', text: projection.renderMainQuest() }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Aria/);
    assert.match(update, /remove/);
    assert.doesNotMatch(update, /Ask the mayor|The beacon is old|Bea/);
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

test('remote actor summary refinement does not republish its unchanged canonical description', () => {
    const { actor, context, projection, targets } = fixture();
    context.npcs = [];
    const remote = { name: actor.name, description: 'Old summary.', sourceFactDescription: 'A scout.' };
    context.nativeRemoteActorIndex = new Map([[actor.id, remote]]);
    targets.set('actor:npc_1', { id: actor.id, scope: 'remote', dto: remote });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    remote.description = 'Refined summary.';
    const result = owner.append({ runtimeGeneration: 'world_1', operationId: 'actor-refresh', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'description', value: remote.description }] }] });
    assert.equal(result.disposition, 'unchanged');
    assert.equal(owner.compose().revision, 0);
});

test('faction ready refresh ignores summary refinement of an unchanged description', () => {
    for (const [description, summary] of [['Defend the harbor.', 'Harbor guards.'], ['', '']]) {
    const { context, projection, targets } = fixture();
    const faction = { id: 'faction_summary', name: 'Wardens', description, shortDescription: summary, tags: [], goals: [] };
    context.factions = [faction];
    targets.set(`faction:${faction.id}`, { id: faction.id, scope: 'global', dto: faction });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    faction.shortDescription = 'Guards of the harbor.';
    const scope = { kind: 'global' };
    const completion = owner.createCompletionHandle({ entityKind: 'faction', id: faction.id, scope });
    owner.completeCompletionHandle(completion);
    const result = owner.append({ runtimeGeneration: 'world_1', operationId: 'faction-refresh', operationVersion: '1', changes: [{ type: 'entity-ready', entityKind: 'faction', id: faction.id, scope, completion }] });
    assert.equal(result.disposition, 'unchanged');
    assert.equal(owner.compose().revision, 0);
    }
});

test('favor cooldown ticks are silent but availability transitions publish status only', () => {
    const { context, projection, targets } = fixture();
    const favor = { providerKind: 'individual', providerId: 'npc_1', favorId: 'favor_1', providerName: 'Ada', name: 'Healing', shortDescription: 'Heals.', status: 'ready in 5 minutes' };
    const rights = { properties: [], recipients: [], individualEntitlements: [], individualProviders: [], factionFavors: [favor] };
    context.rewardOwnershipContext = rights; context.factionFavors = rights.factionFavors;
    targets.set('rights:player_1', { id: 'player_1', scope: 'current', dto: rights });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    const update = operationId => owner.append({ runtimeGeneration: 'world_1', operationId, operationVersion: '1', changes: [{ type: 'entity', projection: 'rights', id: 'player_1', set: [{ path: 'repeatableFavors', value: [] }] }] });
    favor.status = 'ready in 4 minutes';
    assert.equal(update('cooldown-tick').disposition, 'unchanged');
    favor.status = 'available';
    assert.equal(update('available').disposition, 'appended');
    let text = owner.compose().generationPrefix;
    assert.match(text, /available/);
    assert.match(text, /<providerKind>individual<\/providerKind>/);
    assert.match(text, /<providerId>npc_1<\/providerId>/);
    assert.match(text, /<favorId>favor_1<\/favorId>/);
    assert.doesNotMatch(text, /Healing|Heals\./);
    favor.status = 'needs presence';
    assert.equal(update('presence').disposition, 'appended');
    text = owner.compose().generationPrefix;
    assert.match(text, /needs presence/);
    assert.doesNotMatch(text, /Healing|Heals\./);
});

test('native favor rights render numeric effect amount as scalar and update the affected row', () => {
    const { context, env, projection, targets } = fixture();
    const favor = { favorId: 'favor_money', providerCharacterId: 'npc_1', providerName: 'Ada', providerStatus: 'available',
        name: 'Grant', description: 'A grant.', presence: 'anywhere', cooldownMinutes: 0, requiresTarget: false,
        effect: { type: 'grant-currency', params: { amount: 0 } } };
    const rights = { properties: [], recipients: [], individualEntitlements: [favor], individualProviders: [], factionFavors: [] };
    context.rewardOwnershipContext = rights; context.factionFavors = [];
    targets.set('rights:player_1', { id: 'player_1', scope: 'current', dto: rights });
    const native = env.render('_includes/base-context-projection.njk', { ...context, targetKind: 'rights', target: rights });
    assert.match(native, /<amount>0<\/amount>/);
    assert.match(native, /<requiresTarget>false<\/requiresTarget>/);
    assert.doesNotMatch(native, /\[object Object\]/);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    favor.effect.params.amount = 5;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'favor-amount', operationVersion: '1', changes: [{ type: 'entity', projection: 'rights', id: 'player_1', set: [{ path: 'entitlements', value: [] }] }] });
    assert.match(owner.compose().generationPrefix, /<amount>5<\/amount>/);
    assert.doesNotMatch(owner.compose().generationPrefix, /\[object Object\]/);
});

test('removing the final faction tag emits its removal even when native empty tag is omitted', () => {
    const { context, projection, targets } = fixture();
    const faction = { id: 'faction_tag', name: 'Wardens', description: 'Guard.', shortDescription: 'Guard.', tags: ['watchful'], goals: [] };
    context.factions = [faction]; targets.set(`faction:${faction.id}`, { id: faction.id, scope: 'global', dto: faction });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    faction.tags = [];
    owner.append({ runtimeGeneration: 'world_1', operationId: 'remove-tag', operationVersion: '1', changes: [{ type: 'entity', projection: 'faction', id: faction.id, set: [{ path: 'tags', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /remove/);
    assert.match(update, /watchful/);
    assert.doesNotMatch(update, /Guard\./);
});

test('learned technique summary refinement does not republish unchanged canonical technique facts', () => {
    const { actor, context, projection, targets } = fixture();
    const technique = { techniqueId: 'technique_1', sourceId: 'technique_1', name: 'Ward', shortDescription: '', sourceDescription: 'Protects allies.' };
    context.techniqueSummaries = { [actor.id]: [technique] };
    targets.set(`actor:${actor.id}`, { id: actor.id, scope: 'local', dto: actor, techniqueSummaries: context.techniqueSummaries });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    technique.shortDescription = 'Protective ward.';
    const result = owner.append({ runtimeGeneration: 'world_1', operationId: 'technique-refresh', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'techniques', value: [] }] }] });
    assert.equal(result.disposition, 'unchanged');
    assert.equal(owner.compose().revision, 0);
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

test('extracted API prominence observer retries exact native changed components after publication failure', () => {
    const fs = require('node:fs'), vm = require('node:vm');
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const marker = 'prepareCompletedTurnContext: mainQuest => {';
    const start = source.indexOf(marker), end = source.indexOf('\n            assertCurrent:', start);
    assert.ok(start > 0 && end > start);
    const fn = source.slice(start, end).replace(/^prepareCompletedTurnContext:\s*/, '').replace(/,\s*$/, '');
    const { context, env, targets } = fixture();
    let current = { title: 'Signal', premise: 'Search.', currentStage: 'Find beacon', hiddenDirection: 'Hidden.', prominence: 'normal' };
    context.mainQuest = current;
    targets.set('continuity:main-quest', { sourceId: 'main_quest_1', dto: { mainQuest: current } });
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('unexpected'); },
        resolveTarget: ({ projection: kind, id }) => targets.get(`${kind}:${id}`) });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    const sent = []; let fail = true;
    const helperStart = source.indexOf('        const pendingMainQuestContextNotifications = new WeakMap();');
    const helperEnd = source.indexOf('        Globals.retryPendingMainQuestContextNotifications =', helperStart);
    assert.ok(helperStart >= 0 && helperEnd > helperStart);
    const helpers = source.slice(helperStart, helperEnd);
    const sandbox = { Globals: { contextPublicationReady: true,
        getTurnPromptContext: () => owner,
        releaseSettledContextOperationReceipt: () => {},
        captureContextBeforeChange: input => { projection.captureBefore(input); return input; },
        releaseContextBeforeChange: input => projection.releaseBefore(input),
        queueContextUpdate: input => { sent.push(input); if (fail) { fail = false; throw new Error('queue failed'); } return owner.append(structuredClone(input)); } },
        getContextRuntimeGeneration: () => 'world_1', IdGenerator: { nextSequential: () => 'prominence_1' },
        scope: { renderMainQuestContext: () => projection.renderMainQuest() }, Error };
    const prepare = vm.runInNewContext(`${helpers}
(${fn})`, sandbox);
    const publish = prepare({ id: 'main_quest_1' });
    current = { ...current, prominence: 'low' };
    targets.set('continuity:main-quest', { sourceId: 'main_quest_1', dto: { mainQuest: current } });
    assert.throws(() => publish(), /queue failed/);
    publish();
    assert.equal(sent[0], sent[1]);
    const update = owner.compose().generationPrefix;
    assert.match(update, /<mainQuest prominence="low"\/>/);
    assert.match(update, /<instructions>/);
    assert.doesNotMatch(update, /<title>|<premise>|<currentStage>/);
});

test('item update followed by parent inventory refresh does not repeat known quantity', () => {
    const { context, projection, targets } = fixture();
    const item = { id: 'overlap_item', name: 'Compass', count: 1, rarity: 'Common', level: 1, value: 3,
        shortDescription: 'Points north.', description: 'Points north.', statusEffects: [] };
    context.currentPlayer.inventory.push(item);
    targets.set('item:overlap_item', { id: item.id, scope: 'holder:player_1', dto: item });
    targets.set('actor:player_1', { id: 'player_1', scope: 'player', dto: context.currentPlayer });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    item.count = 2;
    owner.append({ runtimeGeneration: 'world_1', operationId: 'overlap-item', operationVersion: '1', changes: [{ type: 'entity', projection: 'item', id: item.id, set: [{ path: 'quantity', value: 2 }] }] });
    const before = owner.compose();
    projection.captureBefore({ operationId: 'overlap-parent', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'overlap-parent', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    assert.equal(owner.compose().revision, before.revision);
    assert.equal(owner.compose().generationPrefix, before.generationPrefix);
    projection.captureBefore({ operationId: 'overlap-equip', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    item.equippedSlot = 'hand';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'overlap-equip', operationVersion: '1', changes: [{ type: 'entity', projection: 'actor', id: 'player_1', set: [{ path: 'inventory', value: [] }] }] });
    const delta = owner.compose().generationPrefix.slice(before.generationPrefix.indexOf('<contextUpdate>'));
    assert.match(delta, /Equipped to hand/);
    assert.doesNotMatch(delta, /Points north/);
    assert.equal((delta.match(/quantity 2/g) || []).length, 1);
});

for (const saveVersion of [0, 1]) {
    test(`item active status journal uses concise changes and ignores duration in mode ${saveVersion}`, () => {
        const { context, env, projection, targets } = fixture();
        env.addGlobal('canonicalItemFamiliesV3', true);
        context.Globals.saveFileSaveVersion = saveVersion;
        const item = { id: 'status_item', name: 'Lamp', count: 1, value: 3, rarity: 'Common', level: 1,
            description: 'A lamp.', shortDescription: 'Lamp.', statusEffects: [
                { name: 'Lit', description: 'Glows warmly.', duration: 4 },
                { name: 'Wet', description: 'Damp.', duration: 2 }
            ] };
        context.currentPlayer.inventory.push(item);
        targets.set('item:status_item', { id: item.id, scope: 'holder:player_1', dto: item });
        const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
        owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
        const change = operationId => owner.append({ runtimeGeneration: 'world_1', operationId, operationVersion: '1', changes: [{
            type: 'entity', projection: 'item', id: item.id, set: [{ path: 'statusEffects', value: [] }]
        }] });
        item.statusEffects[0].duration = 3;
        assert.equal(change('item-status-duration').disposition, 'unchanged');
        item.statusEffects = [item.statusEffects[0], { name: 'Cursed', description: 'Hums ominously.', duration: 9 }];
        change('item-status-replace');
        const update = owner.compose().generationPrefix;
        assert.match(update, /Cursed/); assert.match(update, /Hums ominously\./);
        assert.match(update, /Wet/); assert.match(update, /remove/i);
        assert.doesNotMatch(update, /Lit|Glows warmly|Damp\.|<duration>/);
    });
}

test('frozen family summary publishes selected exact holder details once in journal', () => {
    const { context, env, projection } = fixture();
    context.itemFamilySummaryOnly = true;
    context.Globals.saveFileSaveVersion = 1;
    env.addGlobal('canonicalItemFamiliesV3', true);
    context.currentPlayer.inventory = [
        { id: 'lamp_1', name: 'Lamp', itemFamilyId: 'itemfamily_1', count: 2, rarity: 'common', level: 2, shortDescription: 'Light.', statusEffects: [] },
        { id: 'other_1', name: 'Key', itemFamilyId: 'itemfamily_2', count: 1, rarity: 'common', level: 1, shortDescription: 'Opens.', statusEffects: [] }
    ];
    const frozen = env.render('base-context.xml.njk', context);
    assert.match(frozen, /itemfamily_1/); assert.doesNotMatch(frozen, /lamp_1/);
    assert.deepEqual(projection.prepareActionItemSelection('Find a lamp').familyIds, ['itemfamily_1', 'itemfamily_2']);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    const change = { runtimeGeneration: 'world_1', operationId: 'item-lookup', operationVersion: '1', changes: [{ type: 'item-details', familyIds: ['itemfamily_1'] }] };
    assert.equal(owner.append(change).disposition, 'appended');
    const update = owner.compose().generationPrefix;
    assert.match(update, /lamp_1/); assert.match(update, /Tester&#39;s inventory|Tester&apos;s inventory|Tester.s inventory/);
    assert.doesNotMatch(update, /other_1|itemfamily_2/);
    assert.equal(owner.append(change).disposition, 'duplicate');
});


test('remote-only action family can be selected and expanded in the frozen journal', async () => {
    const remoteItem = { id: 'remote_key', name: 'Key', itemFamilyId: 'itemfamily_remote', count: 1, rarity: 'common', level: 1, shortDescription: 'A brass key.', statusEffects: [] };
    const { context, env, projection } = fixture({ findRemoteActionItemFamilies: () => [
        { locationId: 'house', locationName: "Bob's house", holder: 'Shelf', item: remoteItem }
    ] });
    context.itemFamilySummaryOnly = true; context.Globals.saveFileSaveVersion = 1;
    env.addGlobal('canonicalItemFamiliesV3', true);
    const result = await projection.prepareActionItemSelection('Find the brass key');
    assert.ok(result.familyIds.includes('itemfamily_remote'));
    assert.match(result.remoteLines, /itemfamily_remote/); assert.match(result.remoteLines, /Location: Bob/);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'remote-lookup', operationVersion: '1', changes: [{ type: 'item-details', familyIds: ['itemfamily_remote'] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /remote_key/); assert.match(update, /Location: Bob/); assert.match(update, /A brass key/);
});

test('placed generated Thing publishes without a turn epoch and leaves no pending retry', async () => {
    const ContextEntityReadiness = require('../ContextEntityReadiness.js');
    const { context, projection, targets } = fixture();
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    const dispositions = [];
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: (kind, id) => projection.resolveReadyScope(kind, id),
        append: input => { const result = owner.append(input); dispositions.push(result.disposition); return result; } });
    const thing = { id: 'new_crafted', name: 'Crafted Key', count: 1, rarity: 'Common', level: 1,
        shortDescription: 'A key.', description: 'A brass key.', statusEffects: [] };
    await readiness.run(async () => {
        context.currentPlayer.inventory.push(thing);
        targets.set('item:new_crafted', { id: thing.id, scope: 'holder:player_1', dto: thing });
        readiness.register('thing', thing);
    });
    assert.deepEqual(dispositions, ['included-in-next-base']);
    assert.equal(readiness.isPending('thing', thing.id), false);
    assert.doesNotThrow(() => readiness.retryPending());
    assert.deepEqual(dispositions, ['included-in-next-base']);
    assert.ok([...projection.captureBaseline().keys()].some(key => key.includes('new_crafted')));
});

test('without an epoch existing entity edits still require precommit capture', () => {
    const { actor, projection } = fixture();
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    const change = { runtimeGeneration: 'world_1', operationId: 'no-epoch-edit', operationVersion: '1', changes: [
        { type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'description', value: 'Changed.' }] }
    ] };
    actor.description = 'Changed.';
    assert.throws(() => owner.append(change), /precommit|before/i);
});

test('direct publication of an already installed Thing does not claim it is a new birth', () => {
    const ContextEntityReadiness = require('../ContextEntityReadiness.js');
    const { context, projection, targets } = fixture();
    const thing = { id: 'existing_thing', name: 'Existing Key', count: 1, rarity: 'Common', level: 1,
        shortDescription: 'A key.', description: 'A key.', statusEffects: [] };
    context.currentPlayer.inventory.push(thing);
    targets.set('item:existing_thing', { id: thing.id, scope: 'holder:player_1', dto: thing });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: (kind, id) => projection.resolveReadyScope(kind, id), append: input => owner.append(input) });
    assert.throws(() => readiness.publish('thing', thing, { operationId: 'existing-ready', operationVersion: '1' }), /before.capture|precommit/i);
});

test('generated Thing no-epoch cohort preserves related existing-actor before capture', async () => {
    const ContextEntityReadiness = require('../ContextEntityReadiness.js');
    const { actor, context, projection, targets } = fixture();
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    const dispositions = [];
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: (kind, id) => projection.resolveReadyScope(kind, id),
        append: input => { const result = owner.append(input); dispositions.push(result.disposition); return result; } });
    readiness.setRelatedCaptureHooks({ captureBefore: input => { projection.captureBefore(input); return input; },
        releaseBefore: input => projection.releaseBefore(input) });
    const thing = { id: 'crafted_related', name: 'Crafted Token', count: 1, rarity: 'Common', level: 1,
        shortDescription: 'A token.', description: 'A token.', statusEffects: [] };
    await readiness.run(async () => {
        const related = readiness.captureRelatedChanges('thing', thing.id, null, [
            { type: 'entity', projection: 'actor', id: actor.id, set: [{ path: 'description', value: 'A veteran scout.' }] }
        ]);
        actor.description = 'A veteran scout.';
        context.currentPlayer.inventory.push(thing);
        targets.set('item:crafted_related', { id: thing.id, scope: 'holder:player_1', dto: thing });
        readiness.register('thing', thing);
        readiness.publish('thing', thing, { relatedChanges: related });
    });
    assert.deepEqual(dispositions, ['included-in-next-base']);
    assert.doesNotThrow(() => readiness.retryPending());
});

test('existing entity registered in a cohort still needs before capture without an epoch', async () => {
    const ContextEntityReadiness = require('../ContextEntityReadiness.js');
    const { context, projection, targets } = fixture();
    const item = { id: 'preserved_thing', name: 'Preserved', count: 1, rarity: 'Common', level: 1, shortDescription: 'A token.', description: 'A token.', statusEffects: [] };
    context.currentPlayer.inventory.push(item); targets.set('item:preserved_thing', { id: item.id, scope: 'holder:player_1', dto: item });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: (kind, id) => projection.resolveReadyScope(kind, id), append: input => owner.append(input) });
    await assert.rejects(readiness.run(async () => readiness.register('thing', item, { existing: true })), /before.capture|precommit/i);
});

test('main quest child-only changes append native substage guidance while retaining the parent context', () => {
    const { context, projection, targets } = fixture();
    const current = {
        title: 'Signal', premise: 'Search.', usesSubstages: true, stageTitle: 'Find the beacon',
        currentStage: 'Find a clue', substageTitle: 'First clue', exitCondition: 'Beacon found.',
        substageExitCondition: 'Clue found.', hiddenDirection: 'Hidden.', prominence: 'normal'
    };
    context.mainQuest = current;
    targets.set('continuity:main-quest', { sourceId: 'main-quest', dto: { mainQuest: current } });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.\n' }, baselineCoverage: projection.captureBaseline() });
    current.substageTitle = 'Follow the trail';
    current.currentStage = 'Trace the clue';
    current.substageExitCondition = 'Trail found.';
    owner.append({ runtimeGeneration: 'world_1', operationId: 'next-child', operationVersion: '1', changes: [{
        type: 'guidance', guidanceKind: 'main-quest', sourceId: 'main-quest', text: projection.renderMainQuest()
    }] });
    const update = owner.compose().generationPrefix;
    assert.ok(update.startsWith('Frozen.\n'), 'the frozen native prefix is retained');
    assert.match(update, /<currentSubstage>Follow the trail<\/currentSubstage>/);
    assert.match(update, /<currentObjective>Trace the clue<\/currentObjective>/);
    assert.match(update, /<substageExitCondition>Trail found\.<\/substageExitCondition>/);
    assert.doesNotMatch(update, /<currentStage>|<stageExitCondition>|<title>|<premise>/);
});
