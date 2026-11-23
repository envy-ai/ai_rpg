'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const rarity = Thing.getAllRarityDefinitions()[0].key;
function harness({ resolve, commitFamily = () => [], repair = async () => {}, createSession, nativeAdapter = false } = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateItemsByNames({');
    const end = source.indexOf('\nasync function generateContainerContentsForThing', start);
    assert.ok(start >= 0 && end > start);
    const things = new Map(), committed = [], prepared = [], repairCalls = []; let baseRenders = 0;
    const context = { Array, Boolean, Date, Error, AggregateError, JSON, Map, Math, Number, Object, Promise, Set, String, TypeError,
        Thing, ItemCatalogue, PromptFailureReporter: require('../PromptFailureReporter.js'), things, runtimeGenerationId: 1, players: new Map(), config: { ai: {} }, currentPlayer: { level: 1 },
        sanitizeMetadataObject: value => ({ ...value }), normalizeThingGenerationSeed: value => ({ ...value }),
        describeItemBatchSeedRequirements: require('../ItemBatchGenerationPlan.js').describeItemBatchSeedRequirements,
        createItemReuseSession: createSession || (() => ({ getPromptFamilies: () => [], resolve, resolveBatch: async entries => Promise.all(entries.map(resolve)), assertCurrent() {}, commit: commitFamily })),
        runItemBatchPlanningPrompt: async ({seeds: requested}) => requested.map(seed => ({ name: seed.name, rarity, count: 1, relativeLevel: 0, itemOrScenery: 'item' })),
        prepareBasePromptContext: async () => { baseRenders++; return { attributes: [], equipmentSlots: [], gearSlots: [] }; },
        attributeDefinitionsForPrompt: {}, getGearSlotTypes: () => [], getGearSlotNames: () => [], getLorebookManager: () => null,
        getThingGeneratorPromptFields: () => [], getModGenerationPromptInstructions: () => [], itemReuseSeedXml: () => '<seed/>',
        promptEnv: { render: () => 'fixture' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'task' }),
        getSlopWordList: () => ['iridescent'], findThingByName: () => null, clampLevel: value => value,
        normalizeAttributeBonusesForItem: value => value, scaleAttributeBonusesForItem: value => value,
        extractThingBooleanFlags: () => ({}), getThingExtensionFieldInputsFromSource: () => ({}), getThingXmlParserFields: () => [],
        thingMutationService: {
            prepareCreate(data) { prepared.push(data); return data; },
            commitCreateBatch(entries) { return entries.map(data => { const thing = new Thing(data); committed.push(thing); things.set(thing.id, thing); return { thing }; }); }
        },
        markItemReuseProvenance() {}, bindCommittedItemFamilyReferences() {}, shouldGenerateThingImage: () => false,
        ensureUniqueThingNames: async () => {}, ensureThingNamesAllowed: async options => { repairCalls.push(options); await repair(options); },
        LLMClient: { logPrompt() {}, withPromptQueueReservation: callback => callback({}), withPromptQueueReservationNested: (_reservation, callback) => callback() }, formatDurationLine: String, console: { log() {}, warn() {}, error() {} }
    };
    const helperStart = source.indexOf('function getSlopWordsFromName('), helperEnd = source.indexOf('\nasync function ensureLocationNameAllowed(', helperStart);
    assert.ok(helperStart >= 0 && helperEnd > helperStart);
    vm.createContext(context); vm.runInContext(`${source.slice(helperStart, helperEnd)}\n${source.slice(start, end)}\nthis.generate = generateItemsByNames;`, context);
    if (nativeAdapter) {
        const adapterStart = source.indexOf('function createItemReuseSession(');
        const adapterEnd = source.indexOf('\nfunction carryPendingRegionOwnership(', adapterStart);
        assert.ok(adapterStart >= 0 && adapterEnd > adapterStart);
        context.sharedItemReuseService = { createSession: () => ({
            getPromptFamilies: () => [], assertCurrent() {}, commit: commitFamily,
            resolveBatch: async requests => Promise.all(requests.map(async request => {
                const item = await resolve(request);
                return { ...item, itemReuseResolution: { proposedName: request.name, canonicalName: item.name, familyId: null } };
            }))
        }) };
        vm.runInContext(`${source.slice(adapterStart, adapterEnd)}\nthis.createItemReuseSession = createItemReuseSession;`, context);
    }
    Thing.registerRuntimeRegistry(things);
    return { generate: context.generate, things, prepared, committed, repairCalls, get baseRenders() { return baseRenders; }, cleanup() { Thing.unregisterRuntimeRegistry(things); Thing.clear(); ItemCatalogue.clear(); } };
}
const design = entry => ({ ...entry, description: `A ${entry.name}.`, shortDescription: `A ${entry.name}.`, itemOrScenery: 'item', attributeBonuses: [] });
const seeds = names => names.map(name => ({ name, rarity, count: 1, relativeLevel: 0 }));

test('all named sibling candidates validate before any Thing ID or placement is allocated', async () => {
    let release; const gate = new Promise(resolve => { release = resolve; });
    let waiting; const reached = new Promise(resolve => { waiting = resolve; });
    const h = harness({ resolve: async entry => { if (entry.name === 'Second') { waiting(); await gate; } return design(entry); } });
    const owner = new Thing({ id: 'named_owner', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true, level: 1 });
    try {
        const pending = h.generate({ itemNames: ['First', 'Second'], seeds: seeds(['First', 'Second']), owner });
        await reached;
        assert.equal(h.committed.length, 0); assert.equal(h.things.size, 0); assert.equal(owner.getInventoryItems().length, 0);
        release(); const result = await pending;
        assert.deepEqual(Array.from(result, value => value.name), ['First', 'Second']);
        assert.equal(h.committed.length, 2); assert.equal(owner.getInventoryItems().length, 2);
    } finally { release(); h.cleanup(); }
});

test('a failed sibling leaves no created IDs or holder mutation', async () => {
    const h = harness({ resolve: async entry => { if (entry.name === 'Second') throw new Error('invalid family variant'); return design(entry); } });
    const owner = new Thing({ id: 'named_failure_owner', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true, level: 1 });
    try {
        await assert.rejects(h.generate({ itemNames: ['First', 'Second'], seeds: seeds(['First', 'Second']), owner }), /invalid family variant/i);
        assert.equal(h.committed.length, 0); assert.equal(h.things.size, 0); assert.deepEqual(owner.getInventoryItems(), []);
    } finally { h.cleanup(); }
});

test('owner level changed while a sibling awaits aborts before any commit', async () => {
    let release, reached; const gate = new Promise(resolve => { release = resolve; });
    const blocked = new Promise(resolve => { reached = resolve; });
    const h = harness({ resolve: async entry => { if (entry.name === 'Second') { reached(); await gate; } return design(entry); } });
    const owner = new Thing({ id: 'named_stale_owner', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true, level: 1 });
    try {
        const pending = h.generate({ itemNames: ['First', 'Second'], seeds: seeds(['First', 'Second']), owner });
        await blocked; await new Promise(setImmediate);
        assert.equal(h.prepared.length, 0);
        owner.level = 2; release();
        await assert.rejects(pending, error => /level.*changed/i.test(`${error.message} ${error.cause?.message || ''}`));
        assert.equal(h.committed.length, 0); assert.equal(h.things.size, 0); assert.deepEqual(owner.getInventoryItems(), []);
    } finally { release(); h.cleanup(); }
});

test('a late family commit failure rolls back merged count and retains keeper image', async () => {
    let failCommit = false;
    const h = harness({ resolve: async entry => design(entry), commitFamily: () => { if (failCommit) throw new Error('family commit failed'); return []; } });
    const owner = new Thing({ id: 'named_merge_owner', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true, level: 1 });
    try {
        const [keeper] = await h.generate({ itemNames: ['First'], seeds: seeds(['First']), owner });
        keeper.imageId = 'keeper-art';
        failCommit = true;
        await assert.rejects(h.generate({ itemNames: ['First'], seeds: seeds(['First']), owner }), /family commit failed/i);
        assert.equal(keeper.count, 1); assert.equal(keeper.imageId, 'keeper-art');
        assert.deepEqual(owner.getInventoryItems().map(item => item.id), [keeper.id]);
        assert.equal(h.things.size, 1); assert.equal(h.things.get(keeper.id), keeper);
    } finally { h.cleanup(); }
});


test('a user cancellation from one named family propagates its original identity', async () => {
    const cancellation = Object.assign(new Error('User cancelled'), { code: 'PROMPT_CANCELLED' });
    const h = harness({ resolve: async entry => { if (entry.name === 'Second') throw cancellation; return design(entry); } });
    const owner = new Thing({ id: 'named_cancel_owner', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true, level: 1 });
    try {
        await assert.rejects(h.generate({ itemNames: ['First', 'Second'], seeds: seeds(['First', 'Second']), owner }), error => error === cancellation);
        assert.equal(h.committed.length, 0); assert.equal(h.things.size, 0);
    } finally { h.cleanup(); }
});

test('named generation repairs a banned proposal before canonical family resolution', async () => {
    const resolutions = [];
    const h = harness({ nativeAdapter: true, repair: async ({ things, baseContext }) => {
        assert.equal(things[0].id, 'item_name_request_1'); assert.equal(h.things.size, 0);
        things[0].name = 'Violet Gel-like Residue';
    }, resolve: async entry => { resolutions.push(entry.name); return design(entry); } });
    const original = 'Iridescent Violet Gel-like Residue';
    const requestedSeeds = seeds([original]);
    try {
        const result = await h.generate({ itemNames: [original], seeds: requestedSeeds });
        assert.equal(h.repairCalls.length, 1);
        assert.deepEqual(resolutions, ['Violet Gel-like Residue']);
        assert.equal(requestedSeeds[0].name, original);
        assert.equal(requestedSeeds[0].rarity, rarity);
        assert.equal(result.length, 1); assert.equal(result[0].name, 'Violet Gel-like Residue');
        assert.equal(h.committed.length, 1); assert.equal(h.things.size, 1);
        assert.ok(![...h.things.values()].some(item => item.name === original));
    } finally { h.cleanup(); }
});

test('late repair errors and still-banned corrections cannot create a partial item batch', async () => {
    const failure = new Error('name repair transport failed');
    for (const repair of [async () => { throw failure; }, async ({things}) => { things[0].name = 'Iridescent Remnant'; }]) {
        const h = harness({ nativeAdapter: true, repair, resolve: async entry => design(entry) });
        try {
            await assert.rejects(h.generate({ itemNames: ['Iridescent Violet Gel-like Residue'], seeds: seeds(['Iridescent Violet Gel-like Residue']) }),
                error => error === failure || error.code === 'ITEM_CANONICAL_NAME_BANNED');
            assert.equal(h.committed.length, 0); assert.equal(h.things.size, 0);
        } finally { h.cleanup(); }
    }
});

test('quest reward uses canonical family for narrative wording and receipt prevents duplicate grant on retry', async () => {
    const ItemReuseService = require('../ItemReuseService.js');
    const Player = require('../Player.js');
    const Quest = require('../Quest.js');
    const Events = require('../Events.js');
    const Globals = require('../Globals.js');
    const LLMClient = require('../LLMClient.js');
    const { buildManualQuestCompletionEntries } = require('../api.js');
    const rarities = Thing.getAllRarityDefinitions();
    const stored = { name: 'Sealant Foam', minimumRarity: rarity, maximumRarity: rarity,
        variants: [{ name: 'Sealant Foam', rarity, itemOrScenery: 'item', description: 'A standard can of sealing foam.',
            attributeBonuses: [], value: 0, weight: 1 }] };
    const previous = { deps: Events._deps, config: Globals.config, chat: LLMClient.chatCompletion, log: LLMClient.logPrompt };
    Player.clearRuntimeRegistries();
    let judgments = 0;
    const service = new ItemReuseService({ rarityDefinitions: rarities,
        authorFamily: async () => stored,
        matchFamilies: async ({requests}) => { judgments++; return requests.map(({candidates}) => ({ familyReference: candidates[0].reference })); }
    });
    const setup = service.createSession();
    await setup.resolve({ name: stored.name, rarity, count: 1 });
    setup.commit();
    const h = harness({ createSession: () => service.createSession() });
    try {
        Globals.config = { ...(previous.config || {}), baseHealthPerLevel: 10, formulas: { items: { value: 'base_price * (5 + level) / (5 + base_level)' } }, ai: { tinybrain: false }, slop_buster: false };
        LLMClient.chatCompletion = async () => 'The reward is received.';
        LLMClient.logPrompt = () => {};
        Events._deps = { ...(previous.deps || {}), generateItemsByNames: h.generate, promptEnv: { render: () => '<prompt/>' },
            parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generation' }), prepareBasePromptContext: async () => ({}) };
        const player = new Player({ id: 'similarity-quest-player', name: 'Recipient', level: 1 });
        const quest = new Quest({ name: 'Repair reward', originLocationLevel: 1, relativeLevel: 0, objectives: ['Finish'], rewardXp: 0,
            rewardItems: [{ name: 'Foam Sealant', description: 'A can used to seal gaps.' }] });
        player.addQuest(quest);
        const context = { player, completedQuestObjectives: [], questCompletionRewards: [], questCompletionErrors: [],
            questRewardBenefitResults: [], experienceAwards: [], currencyChanges: [], factionStandingChanges: [],
            dispositionChanges: [], followupQueue: [], followupResults: [] };
        const entries = buildManualQuestCompletionEntries(quest, 0);
        await Events.processQuestObjectiveCompletionEntries(entries, context);
        assert.deepEqual(context.questCompletionErrors, []);
        const [item] = player.getInventoryItems();
        assert.ok(item);
        assert.equal(item.name, 'Sealant Foam');
        assert.equal(item.metadata.questRewardQuestId, quest.id);
        assert.equal(Number(item.metadata.questRewardIndex), 0);
        assert.equal(judgments, 1);
        // Simulate interruption after the item was granted but before the reward receipt settled.
        quest.rewardClaimed = false;
        await Events.processQuestObjectiveCompletionEntries(entries, context);
        assert.equal(player.getInventoryItems().length, 1);
        assert.equal(player.getInventoryItems()[0].id, item.id);
        assert.equal(judgments, 1);
        assert.equal(quest.rewardClaimed, true);
    } finally {
        Events._deps = previous.deps; Globals.config = previous.config;
        LLMClient.chatCompletion = previous.chat; LLMClient.logPrompt = previous.log;
        Player.clearRuntimeRegistries(); Quest.clear(); h.cleanup();
    }
});
