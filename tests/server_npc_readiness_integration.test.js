const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ContextEntityReadiness = require('../ContextEntityReadiness.js');
const TurnPromptContext = require('../TurnPromptContext.js');
const { createBaseContextProjection } = require('../BaseContextProjection.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
function fixture({ failInventory = false } = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateNpcFromEvent('), end = source.indexOf('\nasync function renderInventoryPrompt(', start);
    const wrapStart = source.indexOf('function withGeneratedContextReadiness('), wrapEnd = source.indexOf('\ngenerateNpcFromEvent =', wrapStart);
    assert.ok(start > 0 && end > start && wrapStart > 0 && wrapEnd > wrapStart);
    const inventory = deferred(), ability = deferred(), attachments = deferred(), techniques = deferred();
    const milestones = { created: deferred(), attachment: deferred(), technique: deferred() };
    const env = createPromptEnv(); require('../nunjucks_filters.js').addItemContextFilter(env);
    const dto = buildBaseRenderContext({ currentLocation: { id: 'loc_1', name: 'Docks', description: '', items: [], exits: [], statusEffects: [] },
        overrides: { Globals: { saveFileSaveVersion: 1, currentPlayer: { id: 'player_1' }, location: { id: 'loc_1' }, region: { id: 'region_1' } } } });
    const players = new Map();
    const projection = createBaseContextProjection({ promptEnv: env, context: dto, resolveTaskScope: () => { throw new Error('Unexpected task-scope resolution'); }, resolveTarget: ({ id }) => {
        const npc = players.get(id); return npc ? { id, scope: 'local', dto: npc } : null;
    } });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: projection.captureBaseline() });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: () => ({ kind: 'local' }), append: input => owner.append(input) });
    class Player {
        constructor(input) { Object.assign(this, input, { id: 'npc_1', personality: { type: 'Calm', traits: 'Alert', goals: [], notes: '' },
            skills: [], abilities: [], inventory: [], statusEffects: [], needs: [], relationships: [], selectedImportantMemories: [], isDead: false }); }
        setLevel() {}
    }
    const location = { id: 'loc_1', name: 'Docks', npcIds: [], baseLevel: 1, addNpcId(id) { this.npcIds.push(id); } };
    const globals = { registerContextGeneratedEntity: (kind, value) => { readiness.register(kind, value); milestones.created.resolve(); },
        markContextGenerationFailure: error => readiness.fail(error) };
    const sandbox = { runtimeGenerationId: 'world_1', createAbortError: message => Object.assign(new Error(message), { name: 'AbortError' }), console: { log() {}, warn() {} }, Object, String, Array, Map, Number, Boolean, Promise, Error,
        Globals: globals, Player, players, gameLocations: new Map(), currentPlayer: { level: 1 }, npcGenerationPromises: new Map(),
        normalizeActorNameForDuplicateCheck: x => String(x || '').toLowerCase(), findSameLocationNpcByName: () => null,
        findActorByName: () => null, findActorByLooseName: () => null, findRegionByLocationId: () => null, getActiveSettingSnapshot: () => ({}), describeSettingForPrompt: () => '',
        normalizeNpcPromptSeed: x => x, renderSingleNpcPrompt: async () => 'fixture', parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'prompt' }),
        runNpcGenerationPromptWithParseRetries: async () => ({ response: '<npc/>', value: { npcs: [{ name: 'Ada', description: 'A scout.', shortDescription: 'Scout.' }], memories: new Map() } }),
        requestNpcSkillAssignments: async () => ({ assignments: new Map() }), requestNpcAbilityAssignments: async () => { await ability.promise; return { assignments: new Map() }; },
        requestNpcAliasAssignments: async () => ({ assignments: new Map() }), applyNpcNameTemplate: x => x, buildReservedActorNameSet: () => new Set(), hasNameCollisionWithReservedSet: () => false,
        resolveFactionNameToId: () => ({ id: null }), attributeDefinitionsForPrompt: {}, getPlayerExtensionFieldInputsFromSource: () => ({}), getRegisteredPlayerEntityFields: () => [],
        resolveGeneratedNpcStartingNeedBars: () => [], clampLevel: n => n, applyGeneratedNpcStartingHealth: () => ({}),
        resolveAssignmentEntry: () => null, requestAndApplyNpcInitialSkillPointAssignments: async () => {}, buildNpcGenerationSeedXml: () => '',
        generateInventoryForCharacter: async ({ character }) => { await inventory.promise; if (failInventory) throw new Error('inventory failed'); character.description = 'Equipped scout.'; },
        expandGeneratedNpcQuantityGroup: ({ npc }) => [npc], initializeGeneratedNpcAbilityAttachments: async () => { milestones.attachment.resolve(); await attachments.promise; },
        initializeGeneratedNpcTechniquesForGameplay: async () => { milestones.technique.resolve(); await techniques.promise; },
        shouldGenerateNpcImage: () => false, queueNpcAssetsForLocation: () => {}, isGeneratedNpcTechniqueError: () => false,
        isGeneratedNpcAbilityAttachmentError: () => false, config: {}, getContextEntityReadiness: () => readiness };
    vm.createContext(sandbox);
    vm.runInContext(`${source.slice(start, end)}\n${source.slice(wrapStart, wrapEnd)}\nglobalThis.generate = withGeneratedContextReadiness(generateNpcFromEvent);`, sandbox);
    return { sandbox, owner, location, inventory, ability, attachments, techniques, milestones };
}

test('native NPC generation waits for inventory, abilities, attachments and techniques before ready publication', async () => {
    const f = fixture();
    const result = f.sandbox.generate({ name: 'Ada', location: f.location });
    await f.milestones.created.promise;
    assert.equal(f.owner.compose().revision, 0);
    f.inventory.resolve(); f.ability.resolve();
    await f.milestones.attachment.promise;
    assert.equal(f.owner.compose().revision, 0);
    f.attachments.resolve(); await f.milestones.technique.promise;
    assert.equal(f.owner.compose().revision, 0);
    f.techniques.resolve();
    assert.equal((await result).name, 'Ada');
    assert.equal(f.owner.compose().revision, 1);
    assert.match(f.owner.compose().generationPrefix, /Equipped scout\./);
});

test('native NPC generation required inventory failure never publishes a ready NPC', async () => {
    const f = fixture({ failInventory: true });
    const result = f.sandbox.generate({ name: 'Ada', location: f.location });
    await f.milestones.created.promise;
    f.inventory.resolve(); f.ability.resolve();
    await f.milestones.attachment.promise; f.attachments.resolve();
    await f.milestones.technique.promise; f.techniques.resolve();
    await assert.rejects(result, /inventory failed/);
    assert.equal(f.owner.compose().revision, 0);
});

test('native NPC completion from a replaced runtime cannot install an actor', async () => {
    const f = fixture();
    const pending = deferred();
    f.sandbox.runNpcGenerationPromptWithParseRetries = () => pending.promise;
    const result = f.sandbox.generate({ name: 'Ada', location: f.location });
    f.sandbox.runtimeGenerationId = 'world_2';
    pending.resolve({ response: '<npc/>', value: { npcs: [{ name: 'Ada', description: 'A scout.' }], memories: new Map() } });
    await assert.rejects(result, /runtime changed/);
    assert.equal(f.sandbox.players.size, 0);
    assert.equal(f.owner.compose().revision, 0);
});
