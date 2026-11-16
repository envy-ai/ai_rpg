const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');

const Globals = require('../Globals.js');
const ModExtensionRegistry = require('../ModExtensionRegistry.js');
const Player = require('../Player.js');
const Utils = require('../Utils.js');
const { parseGeneratedNpcTechniques } = require('../GeneratedNpcTechniques.js');
const {
    CHAT_TOOL_DEFINITIONS,
    createChatToolRuntime,
    getChatToolDefinitions
} = require('../chat_tool_calls.js');
const {
    withTempPlayerEnvironment: withTempPlayerEnvironmentBase
} = require('./helpers/needBarFixtures.js');
const {
    createPromptEnv,
    buildBaseRenderContext
} = require('./helpers/baseContextFixtures.js');

function withTempPlayerEnvironment(run) {
    return withTempPlayerEnvironmentBase({
        prefix: 'ai-rpg-player-fields-',
        manageModRegistry: true
    }, run);
}

function registerPlayerSexualTraitsField(registry) {
    registry.registerEntityField({
        modName: 'nsfw-boost',
        entityType: 'player',
        fieldName: 'sexualTraits',
        type: 'string',
        description: '2-5 traits, comma separated, from the sexualTraits list above. Traits from the same category are allowed as long as they do not conflict. Then, a sentence or two worth of note.',
        exposeToCreateTool: true,
        exposeToUpdateTool: true,
        exposeToGeneratorPrompt: true,
        exposeToXmlParser: true,
        xmlPrompt: {
            placeholder: '2-5 traits, comma separated, then a sentence or two worth of note.'
        }
    });
}

test('registered Player field persists, loads, and installs a direct accessor', () => {
    withTempPlayerEnvironment(() => {
        const registry = new ModExtensionRegistry();
        registerPlayerSexualTraitsField(registry);
        Globals.modExtensionRegistry = registry;

        const npc = new Player({
            id: 'sexual-traits-npc',
            name: 'Mira',
            isNPC: true,
            sexualTraits: 'switch, romantic, intense - Mira treats intimacy as trust under pressure.'
        });

        assert.equal(npc.sexualTraits, 'switch, romantic, intense - Mira treats intimacy as trust under pressure.');
        assert.equal(npc.getExtensionField('sexualTraits'), 'switch, romantic, intense - Mira treats intimacy as trust under pressure.');

        const status = npc.getStatus();
        assert.equal(status.sexualTraits, 'switch, romantic, intense - Mira treats intimacy as trust under pressure.');

        const saved = npc.toJSON();
        assert.equal(saved.sexualTraits, 'switch, romantic, intense - Mira treats intimacy as trust under pressure.');

        Player.clearRuntimeRegistries();
        Player.reloadDefinitionCaches({ refreshInstances: false });

        const loaded = Player.fromJSON(saved);
        assert.equal(loaded.sexualTraits, 'switch, romantic, intense - Mira treats intimacy as trust under pressure.');
        assert.equal(loaded.toJSON().sexualTraits, 'switch, romantic, intense - Mira treats intimacy as trust under pressure.');
    });
});

test('registered Player fields extend createNpc and character field update tools', () => {
    const registry = new ModExtensionRegistry();
    registerPlayerSexualTraitsField(registry);

    const tools = getChatToolDefinitions({ modExtensionRegistry: registry });
    const createNpc = tools.find(entry => entry?.function?.name === 'createNpc')?.function;
    const updateCharacterFields = tools.find(entry => entry?.function?.name === 'updateCharacterFields')?.function;
    const bulkUpdateCharacterFields = tools.find(entry => entry?.function?.name === 'bulkUpdateCharacterFields')?.function;
    const updateObjectFields = tools.find(entry => entry?.function?.name === 'updateObjectFields')?.function;

    assert.equal(createNpc.parameters.properties.sexualTraits.type, 'string');
    assert.match(updateCharacterFields.description, /sexualTraits/);
    assert.match(bulkUpdateCharacterFields.description, /sexualTraits/);
    assert.match(updateObjectFields.description, /Registered Player fields.*sexualTraits/);
});

test('createNpc forwards registered Player field seed data to NPC generation', async () => {
    const registry = new ModExtensionRegistry();
    registerPlayerSexualTraitsField(registry);
    Globals.modExtensionRegistry = registry;
    let capturedArgs = null;

    const location = { id: 'loc-1', name: 'Study', baseLevel: 4 };
    const region = { id: 'region-1', name: 'Manor' };
    let completionCalls = 0;
    const LLMClient = {
        withProtectedStrataWorkflow: callback => callback(),
        ...require('./helpers/llmClientRuntimeFixture.js'),
        async chatCompletion(options) {
            completionCalls += 1;
            if (completionCalls === 1) {
                options.onResponse?.({
                    data: {
                        choices: [{
                            message: {
                                content: '',
                                tool_calls: [{
                                    id: 'call-create-npc',
                                    type: 'function',
                                    function: {
                                        name: 'createNpc',
                                        arguments: JSON.stringify({
                                            name: 'Mira Vale',
                                            sexualTraits: 'switch, romantic, intense - Mira likes mutual challenge.'
                                        })
                                    }
                                }]
                            }
                        }]
                    }
                });
                return '';
            }
            options.onResponse?.({
                data: {
                    choices: [{
                        message: { content: 'Created the NPC.', tool_calls: [] }
                    }]
                }
            });
            return 'Created the NPC.';
        },
        getTinyBrainToolChoice: () => null,
        getTinyBrainToolExecutionState: () => null,
        assertTinyBrainAllowedToolNames() {},
        logPrompt() {},
        formatMessagesForErrorLog(messages) {
            return JSON.stringify(messages);
        }
    };

    const runtime = createChatToolRuntime({
        getConfig: () => ({ ai: { max_tool_rounds: 3 } }),
        getChatHistory: () => [],
        isAssistantProseLikeEntry: () => true,
        serializeNpcForClient: value => value,
        buildLocationResponse: value => value,
        getCurrentPlayer: () => ({ id: 'player-1', name: 'Player', currentLocation: location.id }),
        createLocationFromEvent: async () => location,
        createRegionStubFromEvent: async () => region,
        generateItemsByNames: async () => [],
        generateNpcFromEvent: async (args) => {
            capturedArgs = args;
            return {
                id: 'npc-1',
                name: 'Mira Vale',
                isNPC: true,
                currentLocation: args.location.id
            };
        },
        ensureExitConnection: async () => ({}),
        findRegionByLocationId: () => region,
        LLMClient,
        Player: { getAll: () => [] },
        Thing: { getAll: () => [] },
        Location: { get: id => (id === location.id ? location : null), getAll: () => [location] },
        Region: { getAll: () => [region] },
        getGameLocations: () => new Map([[location.id, location]]),
        getFactions: () => new Map(),
        getRegionsMap: () => new Map([[region.id, region]]),
        getPendingRegionStubs: () => new Map(),
        getModExtensionRegistry: () => registry
    });

    await runtime.runChatCompletionWithToolLoop({
        requestOptions: {
            messages: [{ role: 'user', content: '@Create Mira.' }]
        },
        metadataLabel: 'test_create_npc_player_field'
    });

    assert.equal(capturedArgs.npc.sexualTraits, 'switch, romantic, intense - Mira likes mutual challenge.');
});

test('updateCharacterFields accepts registered Player fields', async () => {
    const registry = new ModExtensionRegistry();
    registerPlayerSexualTraitsField(registry);
    Globals.modExtensionRegistry = registry;
    const npc = {
        id: 'npc-1',
        name: 'Mira Vale',
        isNPC: true,
        sexualTraits: '',
        getAliases: () => [],
        setExtensionField(fieldName, value) {
            this[fieldName] = value;
        },
        toJSON() {
            return { id: this.id, name: this.name, sexualTraits: this.sexualTraits };
        }
    };
    let completionCalls = 0;
    const LLMClient = {
        withProtectedStrataWorkflow: callback => callback(),
        ...require('./helpers/llmClientRuntimeFixture.js'),
        async chatCompletion(options) {
            completionCalls += 1;
            if (completionCalls === 1) {
                options.onResponse?.({
                    data: {
                        choices: [{
                            message: {
                                content: '',
                                tool_calls: [{
                                    id: 'call-update-character',
                                    type: 'function',
                                    function: {
                                        name: 'updateCharacterFields',
                                        arguments: JSON.stringify({
                                            character: 'Mira Vale',
                                            fields: {
                                                sexualTraits: 'dominant, teasing - Mira likes to control the tempo.'
                                            }
                                        })
                                    }
                                }]
                            }
                        }]
                    }
                });
                return '';
            }
            options.onResponse?.({
                data: {
                    choices: [{
                        message: { content: 'Updated the NPC.', tool_calls: [] }
                    }]
                }
            });
            return 'Updated the NPC.';
        },
        getTinyBrainToolChoice: () => null,
        getTinyBrainToolExecutionState: () => null,
        assertTinyBrainAllowedToolNames() {},
        logPrompt() {},
        formatMessagesForErrorLog(messages) {
            return JSON.stringify(messages);
        }
    };
    const runtime = createChatToolRuntime({
        getConfig: () => ({ ai: { max_tool_rounds: 3 } }),
        getChatHistory: () => [],
        isAssistantProseLikeEntry: () => true,
        serializeNpcForClient: value => value,
        buildLocationResponse: value => value,
        getCurrentPlayer: () => ({ id: 'player-1', name: 'Player' }),
        createLocationFromEvent: async () => null,
        createRegionStubFromEvent: async () => null,
        generateItemsByNames: async () => [],
        generateNpcFromEvent: async () => null,
        ensureExitConnection: async () => ({}),
        findRegionByLocationId: () => null,
        LLMClient,
        Player: { getAll: () => [npc] },
        Thing: { getAll: () => [] },
        Location: { getAll: () => [] },
        Region: { getAll: () => [] },
        getGameLocations: () => new Map(),
        getFactions: () => new Map(),
        getRegionsMap: () => new Map(),
        getPendingRegionStubs: () => new Map(),
        getModExtensionRegistry: () => registry
    });

    await runtime.runChatCompletionWithToolLoop({
        requestOptions: {
            messages: [{ role: 'user', content: '@Update Mira.' }]
        },
        metadataLabel: 'test_update_character_player_field'
    });

    assert.equal(npc.sexualTraits, 'dominant, teasing - Mira likes to control the tempo.');
});

function buildBaseContextForRender(overrides = {}) {
    return buildBaseRenderContext({
        config: { soft_quest_limit: 10 },
        trackers: true,
        currentLocation: {
            name: 'Test Location',
            description: '',
            shortDescription: '',
            statusEffects: [],
            exits: [],
            items: [],
            npcs: []
        },
        overrides
    });
}

test('base context renders registered Player field values when registered', () => {
    const registry = new ModExtensionRegistry();
    registerPlayerSexualTraitsField(registry);
    const promptEnv = createPromptEnv();
    const baseContext = buildBaseContextForRender({
        playerEntityPromptFields: registry.getEntityFields('player'),
        npcs: [{
            name: 'Mira',
            description: 'A test NPC.',
            personality: { type: '', traits: '', goals: [], notes: '', aiNotes: '' },
            aiNotes: '',
            inventory: [],
            gear: {},
            skills: [],
            sexualTraits: 'dominant, teasing - Mira likes to control the tempo.'
        }]
    });

    const rendered = promptEnv.render('base-context.xml.njk', baseContext);

    assert.match(rendered, /<sexualTraits>dominant, teasing - Mira likes to control the tempo\.<\/sexualTraits>/);
});

function loadParseLocationNpcs(registry) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function parseGeneratedNpcDisposition');
    const end = source.indexOf('\nfunction parseRegionNpcs', start);
    assert.notEqual(start, -1, 'Could not locate parseLocationNpcs');
    assert.notEqual(end, -1, 'Could not locate parseRegionNpcs');
    const context = {
        Array,
        Boolean,
        Error,
        Map,
        Number,
        Object,
        String,
        console,
        Player,
        Utils,
        parseGeneratedNpcTechniques,
        Globals: {
            modExtensionRegistry: registry,
            config: { strictXMLParsing: false }
        },
        modExtensionRegistry: registry,
        parseGeneratedNpcBoolean: value => /^\s*(true|1|yes|hidden)\s*$/i.test(String(value || '')),
        parseGeneratedNpcQuantityFromNode: () => 1,
        parseNpcStartingNeeds: () => ({ needBars: [], needBarApplicability: {} }),
        parseNpcStartingHealth: () => null,
        parseIntegerFromText: value => {
            const parsed = Number.parseInt(String(value || ''), 10);
            return Number.isFinite(parsed) ? parsed : null;
        },
        getPlayerXmlParserFields: () => registry.getEntityFields('player', { exposeToXmlParser: true })
            .filter(field => field && field.xmlPrompt && typeof field.xmlPrompt.tagName === 'string'),
        normalizeRegisteredPlayerFieldValue: value => {
            if (value === undefined || value === null) {
                return undefined;
            }
            const trimmed = String(value).trim();
            return trimmed && trimmed.toLowerCase() !== 'n/a' ? trimmed : undefined;
        },
        getPlayerExtensionFieldInputsFromXmlNode: (node, fields, sourceLabel) => {
            const inputs = {};
            for (const field of fields || []) {
                const tagName = field?.xmlPrompt?.tagName || field?.fieldName;
                const valueNode = node.getElementsByTagName(tagName)[0] || null;
                const value = context.normalizeRegisteredPlayerFieldValue(
                    valueNode?.textContent,
                    field,
                    sourceLabel
                );
                if (value !== undefined) {
                    inputs[field.fieldName] = value;
                }
            }
            return inputs;
        }
    };
    vm.createContext(context);
    vm.runInContext(
        `${source.slice(start, end)}
this.parseLocationNpcs = parseLocationNpcs;`,
        context
    );
    return context.parseLocationNpcs;
}

test('NPC XML parser maps registered Player XML fields onto parsed NPC data', () => {
    const registry = new ModExtensionRegistry();
    registerPlayerSexualTraitsField(registry);
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), strictXMLParsing: false };
    const parseLocationNpcs = loadParseLocationNpcs(registry);

    try {
        const parsed = parseLocationNpcs(`
<npcInfo>
  <npcs>
    <npc>
      <name>Mira</name>
      <description>A test NPC.</description>
      <shortDescription>Test NPC</shortDescription>
      <disposition>N/A</disposition>
      <sexualTraits>switch, romantic, intense - Mira likes mutual challenge.</sexualTraits>
    </npc>
  </npcs>
</npcInfo>`);

        assert.equal(parsed.npcs.length, 1);
        assert.equal(parsed.npcs[0].sexualTraits, 'switch, romantic, intense - Mira likes mutual challenge.');
    } finally {
        Globals.config = previousConfig;
    }
});

test('Player extension hydration, access and serialization skip text providers but retain validation', () => {
    withTempPlayerEnvironment(() => {
        const registry = new ModExtensionRegistry();
        let calls = 0;
        registry.registerEntityField({
            modName: 'test', entityType: 'player', fieldName: 'testOptions', type: 'array', exposeToGeneratorPrompt: true, defaultValue: ['default'],
            descriptionProvider: () => { calls++; throw new Error('unexpected description'); },
            xmlPrompt: { placeholder: 'static' },
            xmlPromptPlaceholderProvider: () => { calls++; throw new Error('unexpected placeholder'); },
            validateValue(value) { if (value.includes('invalid')) throw new Error('invalid option'); }
        });
        Globals.modExtensionRegistry = registry;
        const player = new Player({ id: 'cheap-player', name: 'Test', isNPC: true });
        assert.deepEqual(player.testOptions, ['default']);
        player.testOptions = ['valid'];
        assert.throws(() => { player.testOptions = ['invalid']; }, /invalid option/);
        const saved = player.toJSON();
        assert.deepEqual(saved.testOptions, ['valid']);
        saved.testOptions.push('external');
        assert.deepEqual(player.testOptions, ['valid']);
        assert.deepEqual(Player.fromJSON(player.toJSON()).testOptions, ['valid']);
        assert.equal(calls, 0);
    });
});
