const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('node:vm');
const {
    validateGeneratedContainerContentsAgainstSeeds
} = require('../ContainerContentsGeneration.js');
const Utils = require('../Utils.js');
const { validateItemBatchExpansion, combineItemBatchEntries, formatItemBatchPlanXml } = require('../ItemBatchGenerationPlan.js');
const { runPromptWithParseRetries } = require('../PromptRetryPolicy.js');

const serverSource = fs.readFileSync(require.resolve('../server.js'), 'utf8');

function extractAsyncFunction(name) {
    const start = serverSource.indexOf(`async function ${name}(`);
    assert.notEqual(start, -1, `Could not locate ${name}`);
    const paramsStart = serverSource.indexOf('(', start);
    let depth = 0;
    let paramsEnd = -1;
    for (let index = paramsStart; index < serverSource.length; index += 1) {
        if (serverSource[index] === '(') depth += 1;
        if (serverSource[index] === ')' && --depth === 0) {
            paramsEnd = index;
            break;
        }
    }
    const bodyStart = serverSource.indexOf('{', paramsEnd);
    depth = 0;
    for (let index = bodyStart; index < serverSource.length; index += 1) {
        if (serverSource[index] === '{') depth += 1;
        if (serverSource[index] === '}' && --depth === 0) return serverSource.slice(start, index + 1);
    }
    throw new Error(`Could not find end of ${name}`);
}

function createGeneratorHarness({ generatedItems, pendingSeeds, attachmentError = null, reusable = {}, planXml = null }) {
    const committed = [];
    const initialInventory = [{ id: 'preexisting', name: 'Old Coin' }];
    const container = {
        id: 'container-1', name: 'Canvas Satchel', isContainer: true,
        containerContents: pendingSeeds.map(seed => ({ ...seed })),
        inventory: initialInventory.slice(),
        addInventoryItem(thing) { this.inventory.push(thing); },
        clearContainerContents() { this.containerContents = []; },
        toJSON() { return { id: this.id, name: this.name }; }
    };
    const things = new Map([[container.id, container]]);
    const requestOptions = [];
    let commitCalls = 0;
    const llmClient = {
        resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 1 } }),
        logPrompt: () => null,
        withPromptQueueReservation: callback => callback({}), withPromptQueueReservationNested: (_reservation, callback) => callback()
    };
    const thingMutationService = {
        prepareCreate(input) { return { ...input }; },
        commitCreateBatch(entries) {
            commitCalls += 1;
            const created = entries.map(input => {
                const thing = {
                    ...input,
                    delete() {
                        container.inventory = container.inventory.filter(item => item !== thing);
                        things.delete(thing.id);
                    },
                    toJSON() { return { name: this.name }; }
                };
                thing.id = `generated-${committed.length + 1}`;
                committed.push(thing);
                things.set(thing.id, thing);
                return { thing };
            });
            return created;
        }
    };
    const functionSource = extractAsyncFunction('generateContainerContentsForThing');
    const context = {
        console: { warn() {}, log() {} },
        Utils, runtimeGenerationId: 1, ItemCatalogue: require('../ItemCatalogue.js'),
        describeItemBatchSeedRequirements: require('../ItemBatchGenerationPlan.js').describeItemBatchSeedRequirements,
        assertCanonicalItemNamesAllowed() {}, bindCommittedItemFamilyReferences() {},
        Thing: { getById: id => things.get(id), getAllRarityDefinitions: () => [{ key: 'common', label: 'Common' }] },
        normalizeLocationThingRarities: entries => entries.map(item => ({ ...item, rarity: 'common' })),
        markItemReuseProvenance: () => {},
        createItemReuseSession: () => ({ getPromptFamilies: () => [], assertCurrent() {}, commit() { if (attachmentError) throw attachmentError; return []; } }),
        runItemBatchPlanningPrompt: async ({ validatePlan, seeds, allowAdditionalEntries, minimumSeedCounts }) => validatePlan(planXml
            ? require('../ItemBatchGenerationPlan.js').parseItemBatchPlan(planXml, { rarityDefinitions: [{ key: 'common', label: 'Common' }], seeds, allowAdditionalEntries, minimumSeedCounts })
            : generatedItems.map(item => ({ ...item, rarity: item.rarity || 'common', relativeLevel: item.relativeLevel ?? 0, itemOrScenery: 'item' }))),
        resolveItemBatchRoster: async (_session, plan) => ({
            resolvedEntries: plan.map(item => ({ ...item, ...(reusable[item.name] || generatedItems.find(value => value.name === item.name)), rarity: item.rarity, relativeLevel: item.relativeLevel, itemOrScenery: 'item' })),
            unresolvedPlan: []
        }),
        validateItemBatchExpansion, combineItemBatchEntries, formatItemBatchPlanXml, canonicalItemBatchPlan: require('../ItemBatchGenerationPlan.js').canonicalItemBatchPlan,
        Globals: { location: null, region: null },
        currentPlayer: { level: 1 },
        config: { ai: { retryAttempts: 1 } },
        things,
        thingMutationService,
        containerContentsGenerationPromises: new WeakMap(),
        attributeDefinitionsForPrompt: {},
        hasConfiguredAiBackend: () => true,
        findRegionByLocationId: () => null,
        prepareBasePromptContext: async () => ({}),
        getGearSlotTypes: () => [],
        getGearSlotNames: () => [],
        getThingGeneratorPromptFields: () => [],
        getModGenerationPromptInstructions: () => '',
        getThingGenerationSchemaExtensions: () => [],
        promptEnv: { render: () => '<prompts />' },
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generate' }),
        PromptFailureReporter: { run: (_options, callback) => callback() },
        runPromptWithParseRetries,
        resolveConfiguredPromptMaxAttempts: () => 2,
        LLMClient: llmClient,
        runGenerationPromptCompletion: async ({ requestOptions: current }) => {
            requestOptions.push(current);
            return '<items><item><name>Generated</name></item></items>';
        },
        parseThingsXml: async () => generatedItems.filter(item => !reusable[item.name]).map(item => ({ ...item, rarity: item.rarity || 'common', relativeLevel: item.relativeLevel ?? 0 })),
        validateGeneratedContainerContentsAgainstSeeds,
        validateParsedThingCandidateBatch: () => {},
        normalizeAttributeBonusesForItem: () => [],
        scaleAttributeBonusesForItem: () => [],
        extractThingBooleanFlags: () => ({}),
        getThingExtensionFieldInputsFromSource: () => ({}),
        getThingXmlParserFields: () => [],
        sanitizeMetadataObject: value => value,
        clampLevel: value => value,
        ensureThingNamesAllowed: async () => {},
        ensureUniqueThingNames: async () => { if (attachmentError) throw attachmentError; },
        formatDurationLine: value => String(value),
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generate' })
    };
    vm.createContext(context);
    vm.runInContext(`${functionSource}\nthis.generateContainerContentsForThing = generateContainerContentsForThing;`, context);
    return { context, container, things, committed, initialInventory, requestOptions, get commitCalls() { return commitCalls; } };
}

test('container inventory routes generate pending container contents before serializing payloads', () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');

    assert.match(source, /async function ensureContainerContentsGenerated\(container, \{ location = null \} = \{\}\)/);
    assert.match(source, /await ensureContainerContentsGenerated\(container, \{ location \}\)/);
    assert.match(source, /app\.get\('\/api\/things\/:id\/container', async \(req, res\) =>/);
    assert.match(source, /app\.get\('\/api\/player', async \(req, res\) =>/);
    assert.match(source, /await ensurePendingContainerContentsForThings\(currentPlayer\.getInventoryItems\(\)\)/);
    assert.match(source, /const containerContentsGenerationPromises = new WeakMap\(\)/);
    assert.match(source, /containerContentsGenerationPromises\.get\(container\)/);
    assert.match(source, /containerContentsGenerationPromises\.set\(container, generationPromise\)/);
    assert.match(source, /containerContentsGenerationPromises\.delete\(container\)/);
});

test('container contents generator uses the dedicated contents prompt and clears pending seeds after success', () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateContainerContentsForThing');
    const end = source.indexOf('\nfunction buildThingPromptItem', start);
    assert.notEqual(start, -1, 'Could not locate generateContainerContentsForThing');
    assert.notEqual(end, -1, 'Could not locate function after generateContainerContentsForThing');

    const functionSource = source.slice(start, end);
    assert.match(functionSource, /promptType:\s*'thing-generator-contents'/);
    assert.match(functionSource, /runGenerationPromptCompletion/);
    assert.match(functionSource, /parseThingsXml/);
    assert.match(functionSource, /xmlSchema:\s*'items\.schema\.xml'/);
    assert.match(functionSource, /strictXml:\s*true/);
    assert.match(functionSource, /isInventory:\s*true/);
    assert.match(functionSource, /runPromptWithParseRetries\(\{/);
    assert.match(functionSource, /validateGeneratedContainerContentsAgainstSeeds\(parsed\.map\(/);
    assert.match(functionSource, /resolveConfiguredPromptMaxAttempts\(LLMClient\.resolveEffectiveAiConfiguration\(contentsMetadataLabel, config\)\.aiConfig\)/);
    assert.match(functionSource, /kind: 'parse_retry'/);
    assert.match(functionSource, /commitCreateBatch\(preparedThingEntries/);
    assert.match(functionSource, /container\.addInventoryItem\(thing, \{ mergeStacks: false \}\)/);
    assert.match(functionSource, /container\.clearContainerContents\(\)/);
    assert.match(functionSource, /LLMClient\.logPrompt/);
});

test('container contents validation preserves requested minimums while allowing generated extras', () => {
    const result = validateGeneratedContainerContentsAgainstSeeds([
        { name: 'Copper Key', count: 2 },
        { name: 'Travel Biscuit', count: 3 },
        { name: 'Travel Biscuit', count: 2 },
        { name: 'Pocket Map', count: 1 }
    ], [
        { name: 'Travel Biscuit', count: 3 },
        { name: 'Copper Key', count: 1 }
    ], { containerName: 'Canvas Satchel' });

    assert.deepEqual(result, [
        { name: 'Copper Key', count: 2 },
        { name: 'Travel Biscuit', count: 3 },
        { name: 'Travel Biscuit', count: 2 },
        { name: 'Pocket Map', count: 1 }
    ]);
});

test('container contents validation rejects missing or underfilled requested names', () => {
    assert.throws(
        () => validateGeneratedContainerContentsAgainstSeeds(
            [{ name: 'Travel Biscuit', count: 1 }],
            [{ name: 'Copper Key', count: 1 }],
            { containerName: 'Canvas Satchel' }
        ),
        /insufficient <count> for <name> "Copper Key".*at least 1.*received 0/i
    );
    assert.throws(
        () => validateGeneratedContainerContentsAgainstSeeds(
            [{ name: 'Travel Biscuit', count: 1 }],
            [{ name: 'Travel Biscuit', count: 2 }],
            { containerName: 'Canvas Satchel' }
        ),
        /insufficient <count> for <name> "Travel Biscuit".*at least 2.*received 1/i
    );
});

test('container contents validation rejects invalid generated names and counts', () => {
    assert.throws(
        () => validateGeneratedContainerContentsAgainstSeeds(
            [{ name: 'Copper Key', count: 0 }],
            [{ name: 'Copper Key', count: 1 }],
            { containerName: 'Canvas Satchel' }
        ),
        /Generated container item "Copper Key" <count> must be a positive integer.*Supply one or more items/
    );
    assert.throws(
        () => validateGeneratedContainerContentsAgainstSeeds(
            [{ name: '   ', count: 1 }],
            [{ name: 'Copper Key', count: 1 }],
            { containerName: 'Canvas Satchel' }
        ),
        /Generated container item 1 must have a non-empty name/
    );
});

test('container generation attaches requested minimums plus valid generated extras and clears seeds on success', async () => {
    const harness = createGeneratorHarness({
        pendingSeeds: [{ name: 'Copper Key', count: 1 }],
        generatedItems: [
            { name: 'Copper Key', count: 1, description: 'A small brass key.' },
            { name: 'Pocket Map', count: 1, description: 'A folded map.' },
            { name: 'Travel Biscuit', count: 2, description: 'A dry biscuit.' }
        ]
    });

    const created = await harness.context.generateContainerContentsForThing({ container: harness.container });

    assert.equal(created.length, 3);
    assert.deepEqual(harness.container.inventory.map(item => item.name), ['Old Coin', 'Copper Key', 'Pocket Map', 'Travel Biscuit']);
    assert.deepEqual(harness.container.containerContents, []);
    assert.equal(harness.commitCalls, 1);
    assert.equal(harness.things.size, 4);
});

test('native container orchestration accepts a higher seeded count and extra row, and rejects below minimum before commit', async () => {
    const generatedItems = [{ name: 'Copper Key', count: 3, description: 'A key.' }, { name: 'Map', count: 1, description: 'A map.' }];
    const seed = [{ name: 'Copper Key', count: 2 }];
    const valid = createGeneratorHarness({ pendingSeeds: seed, generatedItems, planXml: '<itemsPlan><item><rarity>Common</rarity><count>3</count></item><item><name>Map</name><designIntent>A useful map</designIntent><rarity>Common</rarity></item></itemsPlan>' });
    const result = await valid.context.generateContainerContentsForThing({ container: valid.container });
    assert.deepEqual(Array.from(result, item => [item.name, item.count]), [['Copper Key', 3], ['Map', 1]]);
    const invalid = createGeneratorHarness({ pendingSeeds: seed, generatedItems, planXml: '<itemsPlan><item><rarity>Common</rarity><count>1</count></item></itemsPlan>' });
    await assert.rejects(invalid.context.generateContainerContentsForThing({ container: invalid.container }), /count/i);
    assert.equal(invalid.commitCalls, 0);
    assert.deepEqual(invalid.container.containerContents, seed);
});

test('invalid generated container extras do not commit and preserve pending seeds and prior inventory', async () => {
    const harness = createGeneratorHarness({
        pendingSeeds: [{ name: 'Copper Key', count: 1 }],
        generatedItems: [
            { name: 'Copper Key', count: 1, description: 'A small brass key.' },
            { name: 'Broken Extra', count: 0, description: 'Invalid count.' }
        ]
    });

    await assert.rejects(
        harness.context.generateContainerContentsForThing({ container: harness.container }),
        /positive integer/
    );

    assert.equal(harness.commitCalls, 0);
    assert.deepEqual(harness.container.containerContents, [{ name: 'Copper Key', count: 1 }]);
    assert.deepEqual(harness.container.inventory, harness.initialInventory);
    assert.equal(harness.things.size, 1);
});

test('container family commit failure rolls back every created Thing and preserves pending seeds and prior inventory', async () => {
    const failure = new Error('canonical naming rejected generated item');
    const harness = createGeneratorHarness({
        pendingSeeds: [{ name: 'Copper Key', count: 1 }],
        generatedItems: [
            { name: 'Copper Key', count: 1, description: 'A small brass key.' },
            { name: 'Pocket Map', count: 1, description: 'A folded map.' }
        ],
        attachmentError: failure
    });

    await assert.rejects(
        harness.context.generateContainerContentsForThing({ container: harness.container }),
        error => error === failure
    );

    assert.equal(harness.commitCalls, 1);
    assert.deepEqual(harness.container.containerContents, [{ name: 'Copper Key', count: 1 }]);
    assert.deepEqual(harness.container.inventory, harness.initialInventory);
    assert.equal(harness.things.size, 1);
    assert.equal(harness.committed.length, 2);
});

test('mixed container roster resolves both canonical entries and commits together', async () => {
    const known = { name: 'Copper Key', description: 'A remembered key.', count: 2, rarity: 'common', relativeLevel: 0, itemOrScenery: 'item' };
    const harness = createGeneratorHarness({
        pendingSeeds: [{ name: 'Copper Key', count: 2 }, { name: 'Pocket Map', count: 1 }],
        generatedItems: [known, { name: 'Pocket Map', description: 'A folded map.', count: 1 }],
        reusable: { 'Copper Key': known }
    });
    const created = await harness.context.generateContainerContentsForThing({ container: harness.container });
    assert.deepEqual(Array.from(created, item => item.name), ['Copper Key', 'Pocket Map']);
    assert.equal(harness.commitCalls, 1);
    assert.equal(harness.requestOptions.length, 0, 'resolved canonical variants require no full-item completion');
});

test('target-sourced favor delivers a container hydrated by the native contents generator', async () => {
    const Registry = require('../FactionFavorEffectRegistry.js');
    const harness = createGeneratorHarness({
        pendingSeeds: [],
        generatedItems: [{ name: 'Copper Key', count: 1, description: 'A small key.' }]
    });
    harness.container.inventory = [];
    harness.container.getInventoryItems = () => harness.container.inventory;
    const handler = Registry.get('grant-item');
    const effect = Registry.normalize({ type: 'grant-item', params: { name: 'Parcel', description: 'A sealed parcel.', contentsSource: 'target' } });
    const context = {
        favor: { id: 'favor_1', name: 'Delivery' }, faction: { id: 'faction_1', name: 'Guild' },
        player: { id: 'player' }, location: { id: 'location_1' }, target: 'Copper Key',
        deps: {
            generateItemsByNames: async request => {
                const seed = request.seeds[0];
                assert.equal(seed.isContainer, true);
                assert.deepEqual(seed.containerContents, [{ name: 'Copper Key', count: 1 }]);
                harness.container.containerContents = seed.containerContents;
                return [harness.container];
            },
            generateContainerContentsForThing: options => harness.context.generateContainerContentsForThing(options)
        }
    };
    harness.context.Location = { get: () => context.location };
    const result = await handler.apply(effect, handler.prepare(effect, context), context);
    assert.deepEqual(harness.container.containerContents, []);
    assert.deepEqual(harness.container.inventory.map(item => item.name), ['Copper Key']);
    assert.ok(result.grantGuard.itemNames.includes('Copper Key'));
    assert.ok(result.grantGuard.itemNames.includes('Parcel'));
});

test('native contents generator rolls back committed batch if ownership callback throws', async () => {
    const harness = createGeneratorHarness({
        pendingSeeds: [{ name: 'Copper Key', count: 1 }],
        generatedItems: [{ name: 'Copper Key', count: 1, description: 'A small key.' }]
    });
    await assert.rejects(harness.context.generateContainerContentsForThing({
        container: harness.container,
        onCreated: () => { throw new Error('ownership callback failed'); }
    }), /ownership callback failed/);
    assert.equal(harness.things.size, 1);
    assert.deepEqual(harness.container.inventory, harness.initialInventory);
    assert.deepEqual(harness.container.containerContents, [{ name: 'Copper Key', count: 1 }]);
});

test('container pending seed changes during family resolution reject before any item commit', async () => {
    const harness = createGeneratorHarness({ pendingSeeds: [{ name: 'Copper Key', count: 1 }], generatedItems: [{ name: 'Copper Key', count: 1, description: 'A key.' }] });
    const originalResolve = harness.context.resolveItemBatchRoster;
    harness.context.resolveItemBatchRoster = async (...args) => {
        const result = await originalResolve(...args);
        harness.container.containerContents = [{ name: 'Different Key', count: 1 }];
        return result;
    };
    await assert.rejects(harness.context.generateContainerContentsForThing({ container: harness.container }), /changed|restart/i);
    assert.equal(harness.commitCalls, 0);
    assert.deepEqual(harness.container.inventory, harness.initialInventory);
});

test('container location level changes during family resolution reject before any item commit', async () => {
    const harness = createGeneratorHarness({ pendingSeeds: [{ name: 'Copper Key', count: 1 }], generatedItems: [{ name: 'Copper Key', count: 1, description: 'A key.' }] });
    const location = { id: 'contents_location', baseLevel: 2 };
    harness.context.Location = { get: () => location };
    const originalResolve = harness.context.resolveItemBatchRoster;
    harness.context.resolveItemBatchRoster = async (...args) => {
        const result = await originalResolve(...args); location.baseLevel = 3; return result;
    };
    await assert.rejects(harness.context.generateContainerContentsForThing({ container: harness.container, location }), /level.*changed|restart/i);
    assert.equal(harness.commitCalls, 0);
    assert.deepEqual(harness.container.inventory, harness.initialInventory);
});

test('container maps an approved proposal to a canonical family while preserving its requested minimum', async () => {
    const harness = createGeneratorHarness({ pendingSeeds: [{name: 'Foam Sealant', count: 2}],
        generatedItems: [{name: 'Foam Sealant', count: 2, description: 'Seals gaps.'}],
        reusable: {'Foam Sealant': {name: 'Sealant Foam', description: 'Canonical sealant.', itemReuseProposalName: 'Foam Sealant', itemReuseResolution: {proposedName: 'Foam Sealant', canonicalName: 'Sealant Foam'}}} });
    const result = await harness.context.generateContainerContentsForThing({container: harness.container});
    assert.equal(result.length, 1);
    assert.equal(result[0].name, 'Sealant Foam');
    assert.equal(result[0].count, 2);
    assert.deepEqual(harness.container.containerContents, []);
    assert.equal(harness.commitCalls, 1);
});
