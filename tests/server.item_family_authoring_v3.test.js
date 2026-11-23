'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Globals = require('../Globals.js');
const Utils = require('../Utils.js');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ItemReuseService = require('../ItemReuseService.js');
const { parseItemFamilyV3 } = require('../ItemFamilyGeneration.js');
const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const { parseHiddenDiscoveryXmlPair } = require('../HiddenDiscovery.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('../PromptRetryPolicy.js');
function loadAuthor(responses) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const parserStart = source.indexOf('async function parseThingsXml'), parserEnd = source.indexOf('\nasync function parseThingSeparateResponse', parserStart);
    const start = source.indexOf('function itemFamilyPromptInputError('), end = source.indexOf('\nfunction markItemReuseProvenance(', start);
    assert.ok(parserStart >= 0 && parserEnd > parserStart && start >= 0 && end > start);
    const calls = [], logs = [], queue = [...responses];
    const context = { Array, Boolean, Error, JSON, Number, Object, Promise, String, TypeError, Utils, Globals, Thing,
        require: require('node:module').createRequire(require.resolve('../server.js')), parseHiddenDiscoveryXmlPair,
        StatusEffect: require('../StatusEffect.js'), getDefaultRarityLabel: () => 'Common',
        sharedItemReuseService: new ItemReuseService({ authorFamily: async () => null }),
        itemReuseSeedXml: () => '<seed/>', itemFamilyXmlValue: require('../TechniqueSelectionContext.js').xmlValue,
        prepareBasePromptContext: async () => ({}), getLorebookManager: () => null,
        promptEnv: { render: () => 'fixture' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'task' }),
        attributeDefinitionsForPrompt: {}, getGearSlotTypes: () => [], getThingGeneratorPromptFields: () => [], getModGenerationPromptInstructions: () => [],
        getThingGenerationSchemaExtensions: () => require('../ThingGenerationSchema.js').getThingGenerationSchemaExtensions(), config: { ai: { retryAttempts: 1 } },
        LLMClient: { resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 1 } }), logPrompt: entry => logs.push(entry) },
        runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts, parseItemFamilyV3, loadXmlGenerationSchema,
        runGenerationPromptCompletion: async ({ requestOptions }) => { calls.push(requestOptions); return queue.shift(); },
        formatGenerationPromptMessageForLog: message => `${message.role}: ${message.content}`, console
    };
    vm.createContext(context);
    const normalizerStart = source.indexOf('function normalizeRegisteredThingFieldValue('), normalizerEnd = source.indexOf('\nfunction getThingExtensionFieldInputsFromSource(', normalizerStart);
    vm.runInContext(`${source.slice(normalizerStart, normalizerEnd)}\n${source.slice(parserStart, parserEnd)}\n${source.slice(start, end)}\nthis.author = authorStandardItemFamily;`, context);
    return { author: context.author, calls, logs };
}

test('family authoring corrects nested schema error through one native retry without creating Things', async () => {
    Thing.clear(); ItemCatalogue.clear();
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    const wrap = contents => `<itemFamily><minimumRarity>${rarity}</minimumRarity><maximumRarity>${rarity}</maximumRarity><variants><item>${contents}</item></variants></itemFamily>`;
    const invalid = wrap('<description>A lamp.</description><shortDescription>A lamp.</shortDescription><unknownField>bad</unknownField>');
    const valid = wrap('<description>A lamp.</description><shortDescription>A lamp.</shortDescription>');
    const h = loadAuthor([invalid, valid]);
    try {
        const result = await h.author({ name: 'Retry Lamp', rarity, seed: {}, context: {} });
        assert.equal(result.variants[0].name, 'Retry Lamp'); assert.equal(result.variants[0].rarity, rarity);
        assert.equal(h.calls.length, 2); assert.equal(h.calls[0].xmlSchema, 'item-family-v3.schema.xml');
        assert.equal(h.calls[1].messages.at(-2).content, invalid);
        assert.match(h.calls[1].messages.at(-1).content, /unknownField|schema/i);
        assert.equal(h.logs.length, 2); assert.equal(Thing.getAll().length, 0); assert.equal(ItemCatalogue.getFamilies().length, 0);
    } finally { Thing.clear(); ItemCatalogue.clear(); }
});


test('family authoring retries a real registered module-slot violation and accepts corrected variant', async () => {
    const path = require('node:path'), ModExtensionRegistry = require('../ModExtensionRegistry.js'), ModLoader = require('../ModLoader.js');
    const previous = Globals.modExtensionRegistry;
    const registry = new ModExtensionRegistry();
    const loader = new ModLoader(path.join(__dirname, '..'), { config: { mods: { modules: { enabled: true } } } });
    const scope = loader.createModScope('modules', path.join(__dirname, '..', 'mods', 'modules'), {
        modExtensionRegistry: registry, things: new Map(), getCurrentPlayer: () => null, findActorByName: () => null,
        currentSetting: { modSettings: { modules: { displayLabel: 'Modules', itemLabel: 'Module', slotTypes: [{ id: 'core', label: 'Core', description: 'Core socket.' }] } } }
    }, { mod: {}, modConfig: {} });
    require('../mods/modules/mod.js').register(scope); Globals.modExtensionRegistry = registry;
    Thing.clear(); ItemCatalogue.clear();
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    const wrap = slot => `<itemFamily><minimumRarity>${rarity}</minimumRarity><maximumRarity>${rarity}</maximumRarity><variants><item><description>A device.</description><shortDescription>A device.</shortDescription>${slot}<moduleSlots><moduleSlot><type>core</type></moduleSlot></moduleSlots></item></variants></itemFamily>`;
    const invalid = wrap(''), valid = wrap('<slot>head</slot>');
    const h = loadAuthor([invalid, valid]);
    try {
        const result = await h.author({ name: 'Modular Device', rarity, seed: {}, context: {} });
        assert.equal(result.variants[0].slot, 'head');
        assert.equal(h.calls.length, 2); assert.equal(h.calls[1].messages.at(-2).content, invalid);
        assert.match(h.calls[1].messages.at(-1).content, /slot|equippable/i);
        assert.equal(Thing.getAll().length, 0); assert.equal(ItemCatalogue.getFamilies().length, 0);
    } finally { Globals.modExtensionRegistry = previous; Thing.clear(); ItemCatalogue.clear(); }
});

test('family authoring retries a missing short description and preserves the corrected text', async () => {
    Thing.clear(); ItemCatalogue.clear();
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    const wrap = text => `<itemFamily><minimumRarity>${rarity}</minimumRarity><maximumRarity>${rarity}</maximumRarity><variants><item><description>An articulated lamp.</description>${text}</item></variants></itemFamily>`;
    const invalid = wrap('<shortDescription> </shortDescription>'), valid = wrap('<shortDescription>Articulated task lamp.</shortDescription>');
    const h = loadAuthor([invalid, valid]);
    try {
        const result = await h.author({ name: 'Task Lamp', rarity, seed: {}, context: {} });
        assert.equal(result.variants[0].shortDescription, 'Articulated task lamp.');
        assert.equal(h.calls.length, 2);
        assert.equal(h.calls[1].messages.at(-2).content, invalid);
        assert.match(h.calls[1].messages.at(-1).content, /shortDescription/i);
        assert.equal(h.logs.length, 2);
        assert.equal(Thing.getAll().length, 0);
    } finally { Thing.clear(); ItemCatalogue.clear(); }
});
