const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Globals = require('../Globals.js');
const Utils = require('../Utils.js');
const { validateItemBatchExpansion, combineItemBatchEntries, formatItemBatchPlanXml } = require('../ItemBatchGenerationPlan.js');
const Thing = require('../Thing.js');
const ThingMutationService = require('../ThingMutationService.js');
const ModExtensionRegistry = require('../ModExtensionRegistry.js');
const ModLoader = require('../ModLoader.js');
const PromptFailureReporter = require('../PromptFailureReporter.js');
const { parseHiddenDiscoveryXmlPair } = require('../HiddenDiscovery.js');
const { resolveConfiguredPromptMaxAttempts, runPromptWithParseRetries } = require('../PromptRetryPolicy.js');

function createModulesRegistry() {
    const registry = new ModExtensionRegistry();
    const loader = new ModLoader(path.join(__dirname, '..'), { config: { mods: { modules: { enabled: true } } } });
    const scopeBase = {
        modExtensionRegistry: registry,
        things: new Map(),
        getCurrentPlayer: () => null,
        currentSetting: {
            modSettings: {
                modules: {
                    displayLabel: 'Modules',
                    itemLabel: 'Module',
                    slotTypes: [{ id: 'core', label: 'Core', description: 'Main module socket.' }]
                }
            }
        },
        findActorByName: () => null
    };
    const scope = loader.createModScope(
        'modules', path.join(__dirname, '..', 'mods', 'modules'), scopeBase,
        { mod: {}, modConfig: {} }
    );
    require('../mods/modules/mod.js').register(scope);
    registry.registerEntityField({
        modName: 'implants', entityType: 'thing', fieldName: 'implantSlot', type: 'string',
        exposeToXmlParser: true, clearThingSlotWhenPresent: true
    });
    return registry;
}

function loadRealThingParser() {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function parseThingsXml');
    const end = source.indexOf('\nasync function parseThingSeparateResponse', start);
    assert.ok(start >= 0 && end > start);
    const context = { Array, Boolean, Error, JSON, Number, Object, String, Utils, Globals,
        parseHiddenDiscoveryXmlPair, StatusEffect: require('../StatusEffect.js'),
        require: require('node:module').createRequire(require.resolve('../server.js')), console, getDefaultRarityLabel: () => 'Common' };
    vm.createContext(context);
    const normalizerStart = source.indexOf('function normalizeRegisteredThingFieldValue('), normalizerEnd = source.indexOf('\nfunction getThingExtensionFieldInputsFromSource(', normalizerStart);
    vm.runInContext(`${source.slice(normalizerStart, normalizerEnd)}\n${source.slice(start, end)}\nthis.parseThingsXml = parseThingsXml;`, context);
    return context.parseThingsXml;
}

function loadInventoryGenerator({ responses, retryAttempts = 1, mode = 'inventory', requestedItems = [], parseInventoryItems = null, planOverride = null, reuseSession = null, ownerLevel = 1, nativeScaling = false, configureContext = null } = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const validatorStart = source.indexOf('function prepareParsedThingCandidateBatch(');
    const validatorEnd = source.indexOf('\nfunction itemReuseSeedXml', validatorStart);
    const generatorStart = source.indexOf('async function generateInventoryForCharacter(');
    const generatorEnd = source.indexOf('\nfunction restoreCharacterHealthToMaximum', generatorStart);
    assert.ok(validatorStart >= 0 && validatorEnd > validatorStart, 'Unable to locate the production Thing batch validator.');
    assert.ok(generatorStart >= 0 && generatorEnd > generatorStart, 'Unable to locate the production inventory generator.');

    const priorGlobals = {
        modExtensionRegistry: Globals.modExtensionRegistry,
        realtimeHub: Globals.realtimeHub
    };
    const registry = createModulesRegistry();
    Globals.modExtensionRegistry = registry;
    Thing.clear();
    if (typeof reuseSession === 'function') reuseSession = reuseSession();
    const mutationService = new ThingMutationService({ getModExtensionRegistry: () => registry });
    const prepareCalls = [];
    const batchValidationCalls = [];
    const commitCalls = [];
    const thingMutationService = {
        prepareCreate(data, options) {
            prepareCalls.push(data);
            return mutationService.prepareCreate(data, options);
        },
        prepareCreateBatch(entries, options) {
            batchValidationCalls.push(entries);
            return mutationService.prepareCreateBatch(entries, options);
        },
        commitCreateBatch(entries, options) {
            commitCalls.push(entries);
            return mutationService.commitCreateBatch(entries, options);
        }
    };
    const completionCalls = [];
    const parsedCalls = [];
    const promptLogs = [];
    const promptFailures = [];
    const worldStateAtCompletions = [];
    const responseQueue = [...responses];
    let responseIndex = 0;
    const runtimeThings = new Map();
    const character = {
        id: 'inventory-retry-owner',
        name: 'Mara',
        description: 'A new mage.',
        level: ownerLevel,
        currentLocation: null,
        isNPC: false,
        inventory: [],
        addInventoryItem(thing) {
            this.inventory.push(thing);
            thing.metadata = { ...(thing.metadata || {}), ownerId: this.id };
            return true;
        }
    };

    const context = {
        Array, Boolean, Date, Error, JSON, Map, Math, Number, Object, Promise, Set, String, TypeError,
        Utils, runtimeGenerationId: 1, Player: { getById: () => null }, ItemCatalogue: require('../ItemCatalogue.js'),
        describeItemBatchSeedRequirements: require('../ItemBatchGenerationPlan.js').describeItemBatchSeedRequirements,
        assertCanonicalItemNamesAllowed() {}, bindCommittedItemFamilyReferences() {},
        Thing: { getAllRarityDefinitions: () => [{ key: 'common', label: 'Common' }], getById: id => Thing.getById(id) },
        normalizeLocationThingRarities: entries => entries.map(item => ({ ...item, rarity: 'common' })),
        markItemReuseProvenance: () => {},
        createItemReuseSession: () => reuseSession || ({ getPromptFamilies: () => [], assertCurrent() {}, commit() {} }),
        runItemBatchPlanningPrompt: async () => {
            if (planOverride) return planOverride;
            const lastXml = [...responses].reverse().find(response => typeof response === 'string') || '';
            const names = [...lastXml.matchAll(/<name>([^<]+)<\/name>/g)].map(match => match[1]);
            return (names.length ? names : ['Placeholder']).map(name => ({ name, description: `${name} description.`, rarity: 'common', count: 1, relativeLevel: 0, itemOrScenery: 'item' }));
        },
        resolveItemBatchRoster: async (session, plan) => {
            const resolvedEntries = reuseSession ? await Promise.all(plan.map(item => session.resolve(item))) : plan.map(() => null);
            return { resolvedEntries, unresolvedPlan: plan.filter((_, index) => !resolvedEntries[index]) };
        },
        validateItemBatchExpansion, combineItemBatchEntries, formatItemBatchPlanXml,
        config: { omit_item_generation: false, ai: { retryAttempts } },
        gameLocations: new Map(),
        currentPlayer: { level: 1 },
        startingPlayerLevel: 1,
        things: runtimeThings,
        character,
        resolveConfiguredPromptMaxAttempts,
        runPromptWithParseRetries,
        PromptFailureReporter,
        getThingGenerationSchemaExtensions: () => [],
        LLMClient: {
            withPromptQueueReservation: async callback => callback({}),
            withPromptQueueReservationNested: async (_reservation, callback) => callback(),
            resolveEffectiveAiConfiguration: (_metadataLabel, config) => ({ aiConfig: config.ai }),
            logPrompt(entry) { promptLogs.push(entry); return entry.filePath || '/test/logs/inventory-generation.log'; }
        },
        getActiveSettingSnapshot: () => ({ name: 'Test World' }),
        describeSettingForPrompt: () => 'A grounded test setting.',
        getLorebookManager: () => null,
        findRegionByLocationId: () => null,
        renderInventoryPrompt: async () => '<template><systemPrompt>system</systemPrompt><generationPrompt>Generate inventory.</generationPrompt></template>',
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'Generate inventory.' }),
        normalizeInventoryGenerationContext: value => ({
            ...value,
            mode,
            requestedItems,
            expectedItemCount: requestedItems.length
        }),
        runGenerationPromptCompletion: async ({ requestOptions }) => {
            completionCalls.push(requestOptions);
            worldStateAtCompletions.push({ inventory: character.inventory.length, things: runtimeThings.size, committed: commitCalls.length });
            assert.equal(requestOptions.validateXML, false);
            assert.equal(requestOptions.throwOnError, true);
            assert.equal(requestOptions.expectedXmlRootTag, undefined);
            const response = responseQueue[responseIndex++];
            assert.notEqual(response, undefined, 'Unexpected additional inventory completion.');
            if (response instanceof Error) throw response;
            return response;
        },
        parseThingsXml: async (xml, options) => {
            parsedCalls.push({ xml, options });
            assert.equal(options.strictXml, true);
            assert.equal(options.expectedThingType, 'item');
            if (parseInventoryItems) return (await parseInventoryItems(xml)).map(item => ({ ...item, rarity: item.rarity || 'Common', relativeLevel: item.relativeLevel ?? 0 }));
            const names = [...xml.matchAll(/<name>([^<]+)<\/name>/g)].map(match => match[1]);
            return names.map(name => ({ name, description: `${name} description.`, itemOrScenery: 'item', rarity: 'Common', count: 1, moduleSlots: [] }));
        },
        getThingXmlParserFields: () => registry.getEntityFields('thing').filter(field => field.exposeToXmlParser),
        getThingExtensionFieldInputsFromSource(sourceValue, fields) {
            return Object.fromEntries(fields
                .filter(field => Object.hasOwn(sourceValue, field.fieldName))
                .map(field => [field.fieldName, sourceValue[field.fieldName]]));
        },
        getThingGeneratorPromptFields: () => [],
        getThingExtensionFieldInputs: () => ({}),
        getModGenerationPromptInstructions: () => '',
        extractThingBooleanFlags: () => ({}),
        sanitizeMetadataObject: value => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null && entry !== undefined && !(typeof entry === 'string' && !entry.trim()))),
        normalizeAttributeBonusesForItem: value => value,
        scaleAttributeBonusesForItem: value => value,
        clampLevel: value => value,
        thingMutationService,
        promptEnv: {},
        prepareBasePromptContext: async () => ({}),
        attributeDefinitionsForPrompt: {},
        getGearSlotTypes: () => [],
        getGearSlotNames: () => [],
        getThingGeneratorPromptFields: () => [],
        shouldGenerateThingImage: () => false,
        hasExistingImage: () => false,
        ensureThingNamesAllowed: async () => {},
        ensureUniqueThingNames: async () => {},
        equipBestGearForCharacter: async () => {},
        normalizeThingGenerationSeed: seed => seed,
        console: { log() {}, warn() {}, error() {} }
    };
    Globals.realtimeHub = { emit: (...args) => { if (args[1] === 'prompt_failed') promptFailures.push(args[2]); } };
    vm.createContext(context);
    if (nativeScaling) {
        context.ItemCatalogue = require('../ItemCatalogue.js');
        context.createHash = require('node:crypto').createHash;
        const markerStart = source.indexOf('function markItemReuseProvenance(');
        const markerEnd = source.indexOf('\nfunction createItemReuseSession(', markerStart);
        vm.runInContext(source.slice(markerStart, markerEnd), context);
        context.Thing = Thing;
        const scaleStart = source.indexOf('function roundAwayFromZero(');
        const scaleEnd = source.indexOf('\nfunction sanitizeMetadataObject', scaleStart);
        vm.runInContext(`${source.slice(scaleStart, scaleEnd)}\nthis.normalizeAttributeBonusesForItem = normalizeAttributeBonusesForItem; this.scaleAttributeBonusesForItem = scaleAttributeBonusesForItem;`, context);
    }
    const extracted = `${source.slice(validatorStart, validatorEnd)}\n${source.slice(generatorStart, generatorEnd)}\nthis.generateInventoryForCharacter = generateInventoryForCharacter;`;
    vm.runInContext(extracted, context);
    if (configureContext) configureContext(context, source);

    return {
        character,
        runtimeThings,
        completionCalls,
        parsedCalls,
        promptLogs,
        promptFailures,
        worldStateAtCompletions,
        prepareCalls,
        batchValidationCalls,
        commitCalls,
        responseQueue,
        generate: options => context.generateInventoryForCharacter({ character, autoEquip: false, ...options }),
        cleanup() {
            Thing.clear();
            Globals.modExtensionRegistry = priorGlobals.modExtensionRegistry;
            Globals.realtimeHub = priorGlobals.realtimeHub;
        }
    };
}

test('inventory rejects an unresolved portable family before committing or attaching any item', { concurrency: false }, async () => {
    const harness = loadInventoryGenerator({ responses: [], planOverride: [{ name: 'Modular Kit', rarity: 'common', count: 1, relativeLevel: 0, itemOrScenery: 'item' }] });
    try {
        await assert.rejects(harness.generate({ throwOnError: true }), /no canonical family resolution/i);
        assert.equal(harness.commitCalls.length, 0);
        assert.equal(harness.character.inventory.length, 0);
        assert.equal(harness.runtimeThings.size, 0);
        assert.equal(harness.completionCalls.length, 0);
    } finally { harness.cleanup(); }
});

test('known inventory item uses native scaling once at the new owner level without a full-item completion', { concurrency: false }, async () => {
    const ItemReuseService = require('../ItemReuseService.js');
    const previousConfig = Globals.config;
    Globals.config = { ...previousConfig, formulas: { ...previousConfig?.formulas, items: { value: 'base_price' } } };
    let authorCalls = 0;
    const plan = [{ name: 'Iron Sword', description: 'A sword.', rarity: 'common', count: 1, relativeLevel: 0, itemOrScenery: 'item' }];
    const harness = loadInventoryGenerator({
        responses: [], planOverride: plan, ownerLevel: 8, nativeScaling: true,
        reuseSession: () => {
            const service = new ItemReuseService({
                authorFamily: async () => { authorCalls++; return null; },
                matchFamilies: async ({ requests }) => requests.map(({ candidates }) => ({ familyReference: candidates[0].reference }))
            });
            require('../ItemCatalogue.js').commitFamilies([{
                name: 'Iron Sword', minimumRarity: 'common', maximumRarity: 'common', rarities: ['common'],
                variants: [{ ...plan[0], attributeBonuses: [{ attribute: 'strength', bonus: 2 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }], value: 12, weight: 3, properties: 'Iron' }]
            }]);
            return service.createSession();
        }
    });
    try {
        const created = await harness.generate({ throwOnError: true });
        assert.equal(created.length, 1);
        assert.equal(authorCalls, 0);
        assert.equal(harness.completionCalls.length, 0);
        assert.equal(created[0].level, 8);
        assert.deepEqual(JSON.parse(JSON.stringify(harness.prepareCalls[0].unscaledAttributeBonuses)), [{ attribute: 'strength', bonus: 2 }]);
        assert.deepEqual(created[0].unscaledAttributeBonuses, [{ attribute: 'strength', bonus: 2 }], JSON.stringify({ prepared: harness.prepareCalls[0], saved: created[0].toJSON() }));
        const expected = Math.ceil(Thing.getMaxAttributeBonus('common', 8) * 2 / 4);
        assert.equal(created[0].attributeBonuses[0].bonus, expected);
        assert.equal(created[0].metadata.value, 12);
        assert.equal(created[0].metadata.weight, 3);
        assert.equal(created[0].metadata.properties, 'Iron');
        assert.equal(created[0].metadata.itemReuseFamilyName, 'Iron Sword');
        assert.ok(created[0].metadata.itemReuseFingerprint);
    } finally { harness.cleanup(); Globals.config = previousConfig; }
});

test('one rejected item response reports independent charge, duration and module errors without creating items', { concurrency: false }, async () => {
    const previousRegistry = Globals.modExtensionRegistry;
    const previousConfig = Globals.config;
    Globals.modExtensionRegistry = createModulesRegistry();
    Globals.config = { ...(previousConfig || {}), strictXMLParsing: false };
    const parse = loadRealThingParser();
    const initialIds = Thing.getAll().map(item => item.id);
    const IdGenerator = require('../IdGenerator.js');
    const initialCounters = IdGenerator.snapshotNamedCounters();
    const initialSequentialCounters = IdGenerator.snapshotCounters();
    const xml = `<items><item><name>Broken Device</name><description>A faulty device.</description><itemOrScenery>item</itemOrScenery>
        <chargePool><mode>continuous</mode><amount>N/A</amount><capacity>10</capacity><unit>energy</unit><ammoType>round</ammoType></chargePool>
        <causeStatusEffectOnTarget><name>Burn</name><description>Burns.</description><duration>until next season</duration></causeStatusEffectOnTarget>
        <moduleSlots><moduleSlot><type>core</type></moduleSlot></moduleSlots></item></items>`;
    try {
        await assert.rejects(parse(xml, { strictXml: true, expectedThingType: 'item' }), error => {
            const lines = error.message.split('\n');
            for (const pattern of [/chargePool\.amount/i, /chargePool\.ammoType/i, /duration/i, /moduleSlots|module slots/i]) {
                const line = lines.find(entry => pattern.test(entry));
                assert.ok(line, `missing ${pattern} in ${error.message}`);
                assert.match(line, /omit|supply|use|remove|add/i, `missing correction for ${pattern}`);
            }
            assert.match(error.message, /Broken Device/);
            return true;
        });
        const ItemCatalogue = require('../ItemCatalogue.js');
        const ItemReuseService = require('../ItemReuseService.js');
        const catalogueBefore = ItemCatalogue.toJSON();
        const session = new ItemReuseService({ rarityDefinitions: [{ key: 'common', label: 'Common' }],
            authorFamily: async () => {
                const variants = await parse(xml, { strictXml: true, expectedThingType: 'item' });
                return { name: 'Broken Device', minimumRarity: 'common', maximumRarity: 'common', variants };
            } }).createSession();
        await assert.rejects(session.resolve({ name: 'Broken Device', rarity: 'common' }), /chargePool|duration|module/i);
        assert.deepEqual(ItemCatalogue.toJSON(), catalogueBefore);
        assert.deepEqual(Thing.getAll().map(item => item.id), initialIds);
        assert.deepEqual(IdGenerator.snapshotNamedCounters(), initialCounters);
        assert.deepEqual(IdGenerator.snapshotCounters(), initialSequentialCounters);
    } finally {
        Globals.modExtensionRegistry = previousRegistry;
        Globals.config = previousConfig;
    }
});

test('cancellation from parsed item validation propagates without a partial batch', { concurrency: false }, async () => {
    const previousRegistry = Globals.modExtensionRegistry;
    const previousConfig = Globals.config;
    const registry = new ModExtensionRegistry();
    const cancelled = Object.assign(new Error('cancel item validation'), { code: 'PROMPT_CANCELLED' });
    registry.registerEntityValidator({ modName: 'fixture', entityType: 'thing', name: 'cancel', validator() {},
        validateParsedFields() { throw cancelled; } });
    Globals.modExtensionRegistry = registry;
    Globals.config = { ...(previousConfig || {}), strictXMLParsing: false };
    const ids = Thing.getAll().map(item => item.id);
    try {
        await assert.rejects(loadRealThingParser()('<items><item><name>Cell</name><description>A cell.</description><itemOrScenery>item</itemOrScenery><chargePool><mode>continuous</mode><amount>N/A</amount><capacity>2</capacity><unit>energy</unit></chargePool></item></items>', { strictXml: true }), error => {
            let cause = error;
            while (cause && cause !== cancelled) cause = cause.cause;
            assert.equal(cause, cancelled);
            return true;
        });
        assert.deepEqual(Thing.getAll().map(item => item.id), ids);
    } finally { Globals.modExtensionRegistry = previousRegistry; Globals.config = previousConfig; }
});

test('malformed module fields do not trigger dependent equippable-slot errors', { concurrency: false }, async () => {
    const previousRegistry = Globals.modExtensionRegistry;
    const previousConfig = Globals.config;
    Globals.modExtensionRegistry = createModulesRegistry();
    Globals.config = { ...(previousConfig || {}), strictXMLParsing: false };
    try {
        await assert.rejects(loadRealThingParser()('<items><item><name>Cell</name><description>A cell.</description><itemOrScenery>item</itemOrScenery><moduleSlots><unexpected/></moduleSlots></item></items>', { strictXml: true }), error => {
            assert.match(error.message, /moduleSlots/);
            assert.doesNotMatch(error.message, /only equippable|no equipment slot/i);
            return true;
        });
    } finally { Globals.modExtensionRegistry = previousRegistry; Globals.config = previousConfig; }
});

test('independent status and item kind errors both survive a later direct validation failure', { concurrency: false }, async () => {
    const previousRegistry = Globals.modExtensionRegistry;
    const previousConfig = Globals.config;
    Globals.modExtensionRegistry = new ModExtensionRegistry();
    Globals.config = { ...(previousConfig || {}), strictXMLParsing: false };
    try {
        const xml = `<items><item><name>Broken Device</name><description>A device.</description>
            <itemOrScenery>portable</itemOrScenery><causeStatusEffectOnTarget><name>Burn</name><description>Burns.</description><duration>conditional</duration></causeStatusEffectOnTarget></item></items>`;
        await assert.rejects(loadRealThingParser()(xml, { strictXml: true }), error => {
            assert.match(error.message, /duration/i);
            assert.match(error.message, /itemOrScenery/i);
            return true;
        });
    } finally { Globals.modExtensionRegistry = previousRegistry; Globals.config = previousConfig; }
});

for (const mode of ['standard', 'tinybrain']) test(`${mode} NPC inventory repairs a banned roster proposal before native family authoring and preserves its mechanics`, { concurrency: false, timeout: 10000 }, async () => {
    const LLMClient = require('../LLMClient.js');
    const ItemCatalogue = require('../ItemCatalogue.js');
    const ItemReuseService = require('../ItemReuseService.js');
    const axios = require('axios');
    const prior = { config: Globals.config, post: axios.post, log: LLMClient.logPrompt };
    const authorRequests = [], completions = [];
    const proposal = { name: 'Scavenged Server Plating Fragment', designIntent: 'A useful metal fragment.', rarity: 'common', count: 3, relativeLevel: 2, itemOrScenery: 'item' };
    Globals.config = { max_concurrent_requests_all_models: 1, strictXMLParsing: true, formulas: { items: { value: 'base_price' } }, ai: { backend: 'openai_compatible', endpoint: 'https://example.invalid/v1/chat/completions', apiKey: 'test', model: 'inventory-repair-test', stream: false, retryAttempts: 0, max_concurrent_requests: 1, tinybrain: mode === 'tinybrain' } };
    axios.post = async (_url, payload) => {
        completions.push(payload);
        return { status: 200, data: { model: payload.model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '<items><item><id>item_name_request_1</id><name>Server Plating Fragment</name></item></items>' } }] } };
    };
    LLMClient.logPrompt = () => {};
    const h = loadInventoryGenerator({ responses: [], planOverride: [proposal], ownerLevel: 5, nativeScaling: true,
        configureContext(context, source) {
            Object.assign(context, { Globals, LLMClient, canonicalItemBatchPlan: require('../ItemBatchGenerationPlan.js').canonicalItemBatchPlan, sharedItemReuseService: new ItemReuseService({
                rarityDefinitions: [{ key: 'common', label: 'Common', prevalence: 1 }],
                authorFamily: async request => {
                    authorRequests.push(request);
                    return { name: request.name, minimumRarity: 'common', maximumRarity: 'common', variants: [{ name: request.name, rarity: 'common', itemOrScenery: 'item', description: 'A useful metal fragment.', shortDescription: 'A useful metal fragment.', attributeBonuses: [], value: 2, weight: 1 }] };
                }
            }), getSlopWordList: () => ['scavenged'], findThingByName: () => null,
                hasConfiguredAiBackend: () => true, itemReuseSeedXml: () => '<seed/>', promptEnv: { render: () => 'fixture' },
                parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'rename' }),
                formatGenerationPromptMessageForLog: message => message.content });
            vm.runInContext('sharedItemReuseService = this.testReuseService;', Object.assign(context, { testReuseService: context.sharedItemReuseService }));
            const fragment = (start, end) => {
                const first = source.indexOf(start), last = source.indexOf(end, first);
                assert.ok(first >= 0 && last > first, `missing ${start}`);
                return source.slice(first, last);
            };
            vm.runInContext([
                fragment('function getSlopWordsFromName(', '\nasync function ensureLocationNameAllowed('),
                fragment('function parseThingNameRegenResponse(', '\nfunction parseLocationNameRegenResponse('),
                fragment('async function ensureThingNamesAllowed(', '\nGlobals.ensureThingNamesAllowed'),
                fragment('function createItemReuseSession(', '\nfunction carryPendingRegionOwnership('),
                fragment('async function resolveItemBatchRoster(', '\nasync function generateInventoryForCharacter(')
            ].join('\n'), context);
        }
    });
    try {
        h.character.isNPC = true;
        const items = await h.generate({ throwOnError: true });
        assert.equal(completions.length, 1);
        assert.equal(authorRequests.length, 1);
        assert.equal(authorRequests[0].name, 'Server Plating Fragment');
        assert.equal(authorRequests[0].designIntent, proposal.designIntent);
        assert.equal(authorRequests[0].count, 3);
        assert.equal(authorRequests[0].relativeLevel, 2);
        assert.equal(proposal.name, 'Scavenged Server Plating Fragment');
        assert.equal(items.length, 1);
        assert.equal(items[0].name, 'Server Plating Fragment');
        assert.equal(items[0].count, 3);
        assert.equal(items[0].level, 7);
        assert.equal(items[0].rarity, 'common');
        assert.equal(items[0].metadata.itemReuseFamilyName, 'Server Plating Fragment');
        assert.equal(h.character.inventory[0], items[0]);
    } finally {
        h.cleanup(); ItemCatalogue.clear(); Globals.config = prior.config; axios.post = prior.post; LLMClient.logPrompt = prior.log;
    }
});
