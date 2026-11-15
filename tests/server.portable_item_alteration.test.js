'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const CanonicalItemFamilyService = require('../CanonicalItemFamilyService.js');
const ThingMutationService = require('../ThingMutationService.js');
const { parseItemAlterationPlan, parseItemModification } = require('../ItemAlterationPlan.js');
const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('../PromptRetryPolicy.js');
const { xmlValue } = require('../TechniqueSelectionContext.js');
const tiers = Thing.getAllRarityDefinitions().slice(0, 2).map(entry => entry.key);
const scaler = values => values;
function harness(responses = [], { extensionPool = null } = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function preparePortableAlterationByPrompt('), end = source.indexOf('\nasync function alterThingByPrompt(', start);
    assert.ok(start >= 0 && end > start);
    const calls = [], contexts = [], queue = [...responses], extensionCalls = [], things = new Map();
    const context = { things, sharedItemReuseService: new (require('../ItemReuseService.js'))({ authorFamily: async () => null }), Thing, Player: require('../Player.js'), Location: require('../Location.js'), ItemCatalogue, CanonicalItemFamilyService, runtimeGenerationId: 1, createHash, config: { ai: {} },
        hasConfiguredAiBackend: () => true, Globals: { location: null, region: null }, prepareBasePromptContext: async () => ({}),
        itemFamilyXmlValue: xmlValue, promptEnv: { render(_template, values) { contexts.push(values); return 'fixture'; } },
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'task' }),
        runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts,
        LLMClient: { resolveEffectiveAiConfiguration: () => ({ aiConfig: {} }), logPrompt() {} },
        runGenerationPromptCompletion: async ({ requestOptions }) => { calls.push(requestOptions); return queue.shift(); },
        getThingGenerationSchemaExtensions: () => ({ thingFields: [] }), parseItemAlterationPlan, parseItemModification, loadXmlGenerationSchema,
        scaleAttributeBonusesForItem: scaler, thingMutationService: new ThingMutationService(),
        authorStandardItemFamily: async request => { extensionCalls.push(request); const family = request.existingFamily; return { ...family,
            maximumRarity: tiers[1], rarities: tiers, variants: [...family.variants, { ...family.variants[0], rarity: tiers[1], description: 'Rare design.', ...(extensionPool ? { chargePool: extensionPool } : {}) }], expectedFingerprint: ItemCatalogue.familyFingerprint(family) }; },
        parseThingsXml: async xml => { const node = require('../Utils.js').parseXmlDocumentStrict(xml).documentElement.getElementsByTagName('item')[0]; return [{ name: node.getElementsByTagName('name')[0].textContent, rarity: node.getElementsByTagName('rarity')[0].textContent, description: node.getElementsByTagName('description')[0].textContent, itemOrScenery: 'item', attributeBonuses: [] }]; }
    };
    vm.createContext(context); vm.runInContext(`${source.slice(start, end)}\nthis.prepare = preparePortableAlterationByPrompt;`, context);
    return { prepare: context.prepare, calls, contexts, extensionCalls, things };
}
function fixture() {
    Thing.clear(); ItemCatalogue.clear();
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Arc Lamp', minimumRarity: tiers[0], maximumRarity: tiers[0], rarities: [tiers[0]], variants: [{ name: 'Arc Lamp', rarity: tiers[0], description: 'Original design.', itemOrScenery: 'item', unscaledAttributeBonuses: [] }] }]);
    const data = CanonicalItemFamilyService.materialize({ family, rarity: tiers[0], absoluteLevel: 1, instance: { id: 'alter_source', count: 1, metadata: {} }, scaleBonuses: scaler });
    const thing = Thing.fromJSON(data);
    const holder = new Thing({ id: 'alter_holder', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    holder.addInventoryItem(thing);
    return { family, thing, holder };
}
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

test('unreviewed portable source fails before any model completion', async () => {
    Thing.clear(); ItemCatalogue.clear(); const thing = new Thing({ id: 'alter_legacy', name: 'Legacy', description: 'An item.', thingType: 'item', rarity: tiers[0], level: 1 });
    const holder = new Thing({ id: 'legacy_holder', name: 'Chest', description: 'A chest.', thingType: 'item', isContainer: true });
    holder.addInventoryItem(thing);
    const h = harness([]);
    await assert.rejects(h.prepare({ thing }), /no reviewed canonical family/i);
    assert.equal(h.calls.length, 0);
});

test('level-only plan prepares without mutation and commits canonical base under same ID', async () => {
    const { thing } = fixture(); const before = thing.toJSON();
    const h = harness([`<itemAlterationPlan><level>3</level><rarity>${tiers[0]}</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>`]);
    const plan = await h.prepare({ thing, changeDescription: 'Raise level.' });
    assert.deepEqual(thing.toJSON(), before); assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].xmlSchema, 'item-alteration-plan-v3.schema.xml');
    const result = plan.commitTo();
    assert.equal(result.thing, thing); assert.equal(thing.id, before.id); assert.equal(thing.level, 3); assert.equal(thing.description, 'Original design.');
});

test('missing tier is resolved before changed-design stage and used as its baseline', async () => {
    const { thing } = fixture();
    const h = harness([`<itemAlterationPlan><level>2</level><rarity>${tiers[1]}</rarity><additionalChanges>true</additionalChanges></itemAlterationPlan>`, '<itemModification><item><description>Modified design.</description></item></itemModification>']);
    const plan = await h.prepare({ thing, newName: 'Bright Lamp', changeDescription: 'Upgrade and change its design.' });
    assert.equal(h.extensionCalls.length, 1); assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].xmlSchema, 'item-modification-v3.schema.xml');
    assert.match(h.contexts[1].itemAlterationContextXml, /Rare design\./);
    plan.commitTo(); assert.equal(thing.name, 'Bright Lamp'); assert.equal(thing.rarity, tiers[1]); assert.equal(thing.description, 'Modified design.');
});

test('same-name existing matching family is reused at modification commit', async () => {
    const { thing } = fixture();
    const service = new (require('../ItemReuseService.js'))({ authorFamily: async () => null });
    const proposed = service.validateFamily({ name: 'Bright Lamp', minimumRarity: tiers[0], maximumRarity: tiers[0], variants: [{ name: 'Bright Lamp', rarity: tiers[0], description: 'Modified design.', itemOrScenery: 'item', attributeBonuses: [] }] }, 'Bright Lamp', { requestedRarity: tiers[0], renamedDesign: true });
    const [existing] = ItemCatalogue.commitFamilies([proposed]);
    const h = harness([`<itemAlterationPlan><level>2</level><rarity>${tiers[0]}</rarity><additionalChanges>true</additionalChanges></itemAlterationPlan>`, '<itemModification><item><description>Modified design.</description></item></itemModification>']);
    const plan = await h.prepare({ thing, newName: 'Bright Lamp', changeDescription: 'Change design.' });
    plan.commitTo();
    assert.equal(thing.metadata.itemFamilyId, existing.id);
    assert.equal(ItemCatalogue.getFamiliesByName('Bright Lamp').length, 1);
});

test('a selected source count changed before full-record commit invalidates the prepared plan', async () => {
    const { thing } = fixture();
    const h = harness([`<itemAlterationPlan><level>3</level><rarity>${tiers[0]}</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>`]);
    const plan = await h.prepare({ thing, changeDescription: 'Raise level.' });
    thing.count = 2;
    const before = thing.toJSON();
    assert.throws(() => plan.commitTo(), /changed|count/i);
    assert.deepEqual(thing.toJSON(), before);
});

test('adding a fresh pool to a full uncharged stack preserves source ID and creates one unit per charge pool', async () => {
    const { thing, holder } = fixture(); thing.count = 3;
    const pool = { mode: 'continuous', unit: 'energy', capacity: 10, initialAmount: 4 };
    const h = harness([`<itemAlterationPlan><level>2</level><rarity>${tiers[1]}</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>`], { extensionPool: pool });
    h.things.set(thing.id, thing);
    const plan = await h.prepare({ thing, changeDescription: 'Add stored energy.' });
    const result = plan.commitTo();
    assert.equal(result.things.length, 3);
    assert.equal(result.things[0], thing);
    assert.deepEqual(Array.from(result.things, item => [item.count, item.chargePool.amount]), [[1, 4], [1, 4], [1, 4]]);
    assert.deepEqual(holder.getInventoryItems().map(item => item.id).sort(), Array.from(result.things, item => item.id).sort());
    assert.equal(new Set(result.things.map(item => item.id)).size, 3);
});

test('event partial quantity adds fresh charge as separate units while original stack keeps its ID and remainder', async () => {
    const Events = require('../Events.js');
    const { thing, holder } = fixture(); thing.count = 3;
    const pool = { mode: 'continuous', unit: 'energy', capacity: 10, initialAmount: 4 };
    const h = harness([`<itemAlterationPlan><level>2</level><rarity>${tiers[1]}</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>`], { extensionPool: pool });
    h.things.set(thing.id, thing);
    Events.initialize({ things: h.things, findThingByName: () => thing, alterThingByPrompt: async () => { throw new Error('unexpected scenery'); }, preparePortableAlterationByPrompt: h.prepare });
    try {
        await Events._handlers.alter_item.call(Events, [{ originalName: 'Arc Lamp', quantity: 2, newName: 'Arc Lamp', changeDescription: 'Add energy.' }], {});
        const members = holder.getInventoryItems();
        assert.equal(Thing.getById(thing.id), thing); assert.equal(thing.count, 1); assert.equal(thing.chargePool, undefined);
        const charged = members.filter(item => item.id !== thing.id);
        assert.equal(charged.length, 2); assert.deepEqual(charged.map(item => [item.count, item.chargePool.amount]), [[1, 4], [1, 4]]);
    } finally { Events.initialize({}); }
});

test('charged multi-unit placement failure rolls back source, extra IDs, holder and family catalogue', async () => {
    const { thing, holder } = fixture(); thing.count = 3;
    const original = thing.toJSON(), catalogue = ItemCatalogue.toJSON();
    const pool = { mode: 'continuous', unit: 'energy', capacity: 10, initialAmount: 4 };
    const h = harness([`<itemAlterationPlan><level>2</level><rarity>${tiers[1]}</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>`], { extensionPool: pool });
    h.things.set(thing.id, thing);
    const plan = await h.prepare({ thing, changeDescription: 'Add energy.' });
    const add = holder.addInventoryItem.bind(holder); let attempted = false;
    holder.addInventoryItem = (item, options) => { if (item.id !== thing.id) { attempted = true; throw new Error('cannot place charged copy'); } return add(item, options); };
    assert.throws(() => plan.commitTo(), /cannot place charged copy/i);
    assert.equal(attempted, true); assert.deepEqual(thing.toJSON(), original);
    assert.deepEqual(holder.getInventoryItems().map(item => item.id), [thing.id]);
    assert.deepEqual([...h.things.keys()], [thing.id]);
    assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
});
