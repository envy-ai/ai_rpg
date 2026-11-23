const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const Utils = require('../Utils.js');
const Globals = require('../Globals.js');
const PromptFailureReporter = require('../PromptFailureReporter.js');
const { resolveConfiguredPromptMaxAttempts, runPromptWithParseRetries } = require('../PromptRetryPolicy.js');
const {
    parseLocationThingsPlan,
    parseLocationThingsDocument,
    bindLocationThingsToPlan,
    formatLocationThingsPlanXml,
    normalizeLocationThingRarities,
    validateLocationThingsAgainstPlan
} = require('../LocationThingGenerationPlan.js');
const { validateGeneratedLocationThingBatch } = require('../LocationThingGenerationValidation.js');
const { combineItemBatchEntries, formatItemBatchPlanXml } = require('../ItemBatchGenerationPlan.js');

const rarityDefinitions = [
    { key: 'common', label: 'Common' },
    { key: 'uncommon', label: 'Uncommon' },
    { key: 'rare', label: 'Rare' }
];

function planXml(entries) {
    return `<thingsPlan>${entries.map(entry => (
        `<item><name>${entry.name}</name><itemOrScenery>${entry.kind}</itemOrScenery>`
        + `<rarity>${entry.rarity}</rarity>${entry.kind === 'scenery' ? `<description>${entry.name} in one sentence.</description>` : `<designIntent>A useful ${entry.name}.</designIntent>`}</item>`
    )).join('')}</thingsPlan>`;
}

function thingsXml(names) {
    return `<things>${names.map(name => `<item><name>${name}</name><description>Complete description of ${name}.</description></item>`).join('')}</things>`;
}

function item(name, kind, rarity, extra = {}) {
    return {
        name,
        description: `Complete description of ${name}.`,
        itemOrScenery: kind,
        rarity,
        count: 1,
        ...extra
    };
}

function loadGeneratorHarness({ tinyBrain = false, responses = [], parsedResponses = [], retryAttempts = 1, cached = {}, generationHints = { numItems: 1, numScenery: 1 }, onParse = null } = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateLocationThingsForLocation({ location } = {}) {');
    const end = source.indexOf('\nfunction renderSkillsPrompt(', start);
    assert.notEqual(start, -1, 'Unable to locate location Things generation function.');
    assert.ok(end > start, 'Unable to locate location Things generation function end.');

    const completionRequests = [];
    const providerRequests = [];
    const promptLogs = [];
    const progress = [];
    const mutationsAtProviderCalls = [];
    const prepared = [];
    const registered = [];
    const defaultRoster = planXml([
        { name: 'Copper Seal', kind: 'item', rarity: 'common' },
        { name: parsedResponses.flat().find(entry => entry?.itemOrScenery === 'scenery')?.name || 'Bench', kind: 'scenery', rarity: 'common' }
    ]);
    const responseQueue = !tinyBrain && !responses[0]?.startsWith('<thingsPlan>')
        ? [defaultRoster, ...responses] : [...responses];
    const parsedQueue = [...parsedResponses];
    let activeTinyBrainStage = null;
    const location = {
        id: 'location-staged-test',
        name: 'Test Arcade',
        description: 'A sheltered arcade.',
        baseLevel: 1,
        generationHints,
        addThingId(id) { this.addedIds.push(id); return true; },
        addedIds: []
    };
    const runtimeThings = new Map();

    const context = {
        Array, Boolean, Date, Error, JSON, Map, Math, Number, Object, Promise, Set, String, TypeError,
        Utils,
        runtimeGenerationId: 1, Location: { get: id => id === location.id ? location : null },
        ItemCatalogue: require('../ItemCatalogue.js'),
        loadXmlGenerationSchema: require('../XmlGenerationSchema.js').loadXmlGenerationSchema,
        bindLocationThingsToPlan, formatLocationThingsPlanXml,
        assertCanonicalItemNamesAllowed() {}, bindCommittedItemFamilyReferences() {},
        config: { ai: { retryAttempts }, omit_item_generation: false },
        hasConfiguredAiBackend: () => true,
        PromptFailureReporter,
        currentPlayer: { level: 1 },
        Thing: {
            generateRandomRarityDefinition: () => ({ key: 'common', label: 'Common' }),
            getDefaultRarityKey: () => 'common',
            getAllRarityDefinitions: () => rarityDefinitions,
            getAll: () => [], getById: id => runtimeThings.get(id)
        },
        getActiveSettingSnapshot: () => null,
        findRegionByLocationId: () => ({ name: 'Test Region', description: 'Region details.' }),
        describeSettingForPrompt: () => 'Test setting.',
        getLorebookManager: () => null,
        renderLocationThingsPrompt: async ({ useTinyBrain: useTinyBrainArg, itemCount, sceneryCount }) => ({
            systemPrompt: 'system prompt',
            generationPrompt: 'generate location things',
            temperature: 0,
            renderedTemplate: 'tiny-brain initial prompt',
            templateContext: { itemCount, sceneryCount },
            tinyBrain: useTinyBrainArg ? { family: 'location_things_generation' } : null
        }),
        isTinyBrainPromptEnabled: () => tinyBrain,
        parseThingsXml: async xml => {
            if (onParse) onParse(location);
            if (parsedQueue.length) { const parsed = parsedQueue.shift(); if (parsed instanceof Error) throw parsed; return parsed; }
            const document = Utils.parseXmlDocumentStrict(xml);
            return Array.from(document.getElementsByTagName('item')).map(node => {
                const value = field => node.getElementsByTagName(field)[0]?.textContent;
                return { name: value('name'), description: value('description'), itemOrScenery: value('itemOrScenery'), rarity: value('rarity'), count: Number(value('count')), relativeLevel: Number(value('relativeLevel')) };
            });
        },
        createItemReuseSession: () => ({
            getPromptFamilies: () => [],
            resolve: async entry => entry.itemOrScenery === 'scenery' ? null : ({ ...entry, description: `Family design for ${entry.name}.`, ...(cached[entry.name] || {}) }),
            assertCurrent() {},
            commit() { return []; }
        }),
        resolveItemBatchRoster: async (session, plan) => {
            const resolvedEntries = await Promise.all(plan.map(entry => session.resolve(entry)));
            return { resolvedEntries, canonicalPlan: plan.map((entry, index) => resolvedEntries[index] ? {...entry, name: resolvedEntries[index].name} : entry), unresolvedPlan: plan.filter((entry, index) => !resolvedEntries[index]) };
        },
        combineItemBatchEntries, canonicalItemBatchPlan: require('../ItemBatchGenerationPlan.js').canonicalItemBatchPlan,
        formatItemBatchPlanXml,
        markItemReuseProvenance() {},
        formatGenerationPromptMessageForLog: message => `${message.role}: ${message.content}`,
        validateGeneratedLocationThingBatch,
        validateParsedThingCandidateBatch(candidates) {
            for (const candidate of candidates) {
                if (!candidate.name || !candidate.description || candidate.invalidCandidate) throw new Error('missing identity prose');
            }
        },
        validateLocationThingsAgainstPlan,
        parseLocationThingsDocument,
        parseLocationThingsPlan,
        normalizeLocationThingRarities,
        runTinyBrainPromptProgram: async options => {
            const runnerOptions = options.runnerOptions;
            const parser = runnerOptions.parsers.location_things_plan;
            const planMessages = [{ role: 'system', content: 'system prompt' }, { role: 'user', content: 'roster request' }];
            let approved = false;
            for (let attempt = 0; attempt <= runnerOptions.retryAttempts; attempt += 1) {
                activeTinyBrainStage = 'roster';
                const completion = await runnerOptions.complete({ messages: planMessages, queueReservation: 'mock-reservation', isFinal: false });
                completionRequests.push(completion);
                const response = completion.aiResponse;
                try {
                    const parsed = await parser(response);
                    if (parsed.value.length === 0) {
                        runnerOptions.resultBuilders.location_things_catalogue_result();
                        return { aiResponse: '', conversationMessages: planMessages };
                    }
                    approved = true;
                    break;
                } catch (error) {
                    if (attempt >= runnerOptions.retryAttempts) throw error;
                    planMessages.push({ role: 'assistant', content: response }, { role: 'user', content: error.message });
                }
            }
            assert.ok(approved, 'roster checkpoint must validate before expansion');

            const finalMessages = [
                ...planMessages,
                { role: 'assistant', content: 'Roster accepted.' },
                { role: 'user', content: 'Expand exact roster.' }
            ];
            for (let attempt = 0; attempt <= runnerOptions.retryAttempts; attempt += 1) {
                activeTinyBrainStage = 'expansion';
                const completion = await runnerOptions.complete({ messages: finalMessages, queueReservation: 'mock-reservation', isFinal: true });
                completionRequests.push(completion);
                try {
                    await runnerOptions.finalParser(completion.aiResponse);
                    return { aiResponse: completion.aiResponse, conversationMessages: completion.conversationMessages };
                } catch (error) {
                    if (attempt >= runnerOptions.retryAttempts) throw error;
                    finalMessages.push(
                        { role: 'assistant', content: completion.aiResponse },
                        { role: 'user', content: error.message }
                    );
                }
            }
            throw new Error('Mock TinyBrain runner exhausted without a validated batch.');
        },
        runGenerationPromptCompletion: async ({ requestOptions }) => {
            completionRequests.push(requestOptions);
            mutationsAtProviderCalls.push(registered.length);
            const response = responseQueue.shift();
            assert.notEqual(response, undefined, 'Unexpected standard completion.');
            return response;
        },
        LLMClient: {
            withPromptQueueReservation: callback => callback({ fixture: true }),
            withPromptQueueReservationNested: (_reservation, callback) => callback(),
            logPrompt: entry => { promptLogs.push(entry); return '/tmp/location-things-test.log'; },
            chatCompletion: async options => {
                providerRequests.push({ stage: activeTinyBrainStage, ...options });
                progress.push({ stage: activeTinyBrainStage, messages: options.messages });
                mutationsAtProviderCalls.push(registered.length);
                const response = responseQueue.shift();
                assert.notEqual(response, undefined, 'Unexpected TinyBrain provider completion.');
                return response;
            }
        },
        resolveConfiguredPromptMaxAttempts,
        runPromptWithParseRetries,
        validateGeneratedLocationThingBatch,
        validateLocationThingsAgainstPlan,
        parseLocationThingsDocument,
        promptEnv: { render: () => 'expansion template' },
        parseXMLTemplate: () => ({ systemPrompt: 'system prompt', generationPrompt: 'expansion prompt' }),
        prepareBasePromptContext: async () => ({}),
        getThingXmlParserFields: () => ['modTag'],
        getThingGenerationSchemaExtensions: () => ({ thingFields: [] }),
        getThingExtensionFieldInputsFromSource: sourceValue => sourceValue.modTag ? { modTag: sourceValue.modTag } : {},
        extractThingBooleanFlags: sourceValue => sourceValue.isContainer === undefined ? {} : { isContainer: Boolean(sourceValue.isContainer) },
        clampLevel: value => value,
        normalizeAttributeBonusesForItem: value => value,
        scaleAttributeBonusesForItem: value => value,
        sanitizeMetadataObject: value => value,
        thingMutationService: {
            prepareCreate(data) { prepared.push(data); return { ...data }; },
            commitCreateBatch(entries) {
                for (const entry of entries) {
                    const thing = { ...entry, id: `thing-${registered.length + 1}`, delete() { runtimeThings.delete(this.id); } };
                    registered.push(thing);
                    runtimeThings.set(thing.id, thing);
                }
                return entries.map((entry, index) => ({ thing: registered[registered.length - entries.length + index] }));
            }
        },
        things: runtimeThings,
        shouldGenerateThingImage: () => false,
        hasExistingImage: () => false,
        ensureUniqueThingNames: async () => {},
        ensureThingNamesAllowed: async () => {},
        console: { log() {}, warn() {}, error() {} }
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.generateLocationThingsForLocation = generateLocationThingsForLocation;`, context);

    return {
        generate: () => context.generateLocationThingsForLocation({ location }),
        completionRequests,
        providerRequests,
        promptLogs,
        progress,
        mutationsAtProviderCalls,
        prepared,
        registered,
        responseQueue,
        location
    };
}

for (const tinyBrain of [false, true]) {
    const mode = tinyBrain ? 'TinyBrain' : 'standard';
    test(`${mode} location plan resolves portable family before scenery correction and commits only accepted batch`, async () => {
        const roster = planXml([{ name: 'Copper Seal', kind: 'item', rarity: 'common' }, { name: 'Bench', kind: 'scenery', rarity: 'common' }]);
        const invalid = '<things><item><description>A bench.</description><unknown>bad</unknown></item></things>';
        const valid = '<things><item><description>A bench.</description></item></things>';
        const harness = loadGeneratorHarness({ tinyBrain, responses: [roster, invalid, valid], retryAttempts: 1 });
        const result = await harness.generate();
        assert.deepEqual(Array.from(result, item => item.name), ['Copper Seal', 'Bench']);
        assert.deepEqual(harness.mutationsAtProviderCalls, [0, 0, 0]);
        const calls = tinyBrain ? harness.providerRequests : harness.completionRequests;
        assert.deepEqual(calls.map(call => call.xmlSchema), ['things-plan-v4.schema.xml', 'location-things-v3.schema.xml', 'location-things-v3.schema.xml']);
        assert.equal(calls[2].messages.at(-2).content, invalid);
        assert.match(calls[2].messages.at(-1).content, /unknown|schema/i);
        assert.equal(harness.registered.length, 2);
        assert.equal(harness.location.addedIds.length, 2);
    });

    test(`${mode} fully resolved portable roster needs no scenery expansion or extra completion`, async () => {
        const roster = planXml([{ name: 'Copper Seal', kind: 'item', rarity: 'common' }]);
        const harness = loadGeneratorHarness({ tinyBrain, responses: [roster], generationHints: { numItems: 1, numScenery: 0 } });
        const result = await harness.generate();
        assert.equal(result.length, 1); assert.equal(result[0].name, 'Copper Seal');
        assert.equal(tinyBrain ? harness.providerRequests.length : harness.completionRequests.length, 1);
        assert.deepEqual(harness.mutationsAtProviderCalls, [0]);
    });
}

test('location final invalid scenery exhausts correction without registering or placing any Thing', async () => {
    const roster = planXml([{ name: 'Copper Seal', kind: 'item', rarity: 'common' }, { name: 'Bench', kind: 'scenery', rarity: 'common' }]);
    const invalid = '<things><item><description>A bench.</description><unknown>bad</unknown></item></things>';
    const harness = loadGeneratorHarness({ responses: [roster, invalid], retryAttempts: 0 });
    await assert.rejects(harness.generate(), /unknown|schema/i);
    assert.equal(harness.registered.length, 0); assert.equal(harness.location.addedIds.length, 0);
});


test('changed location level after roster approval fails before IDs or placement', async () => {
    const roster = planXml([{ name: 'Copper Seal', kind: 'item', rarity: 'common' }, { name: 'Bench', kind: 'scenery', rarity: 'common' }]);
    const valid = '<things><item><description>A bench.</description></item></things>';
    const harness = loadGeneratorHarness({ responses: [roster, valid], retryAttempts: 0, onParse: location => { location.baseLevel = 9; } });
    await assert.rejects(harness.generate(), /base level changed|after the approved item roster/i);
    assert.equal(harness.registered.length, 0); assert.equal(harness.location.addedIds.length, 0);
});
