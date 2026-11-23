const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const ModExtensionRegistry = require('../ModExtensionRegistry.js');
const ModLoader = require('../ModLoader.js');
const { getChatToolDefinitions } = require('../chat_tool_calls.js');
const { shouldIncludeEntryInBaseContextHistory } = require('../base_context_history.js');

function createModulesScope(registry, options = {}) {
    const loader = new ModLoader(path.join(__dirname, '..'), { config: { mods: { modules: { enabled: true } } } });
    const scopeBase = {
        modExtensionRegistry: registry,
        things: options.things || new Map(),
        getCurrentPlayer: () => null,
        currentSetting: {
            modSettings: {
                modules: {
                    displayLabel: 'Modules',
                    itemLabel: 'Module',
                    slotTypes: [
                        { id: 'core', label: 'Core', description: 'Main module socket.' },
                        { id: 'edge', label: 'Edge', description: 'Secondary socket.' }
                    ]
                }
            }
        },
        findActorByName: () => null
    };
    return loader.createModScope(
        'modules',
        path.join(__dirname, '..', 'mods', 'modules'),
        scopeBase,
        { mod: {}, modConfig: {} }
    );
}

function item(overrides = {}) {
    return {
        id: overrides.id || `item_${Math.random().toString(36).slice(2)}`,
        name: overrides.name || 'Item',
        thingType: 'item',
        slot: null,
        count: 1,
        moduleSlots: [],
        installedModuleIds: [],
        moduleType: null,
        moduleInstalledOnItemId: null,
        metadata: {},
        ...overrides
    };
}

function actorWith(items) {
    return {
        id: 'actor_1',
        name: 'Tester',
        currentLocation: 'loc_1',
        inventory: items,
        getInventoryItems() {
            return this.inventory;
        },
        hasInventoryItem(id) {
            return this.inventory.some(entry => entry?.id === id);
        },
        addInventoryItem(thing) {
            if (!thing?.id || this.hasInventoryItem(thing.id)) {
                return false;
            }
            this.inventory.push(thing);
            thing.metadata = { ...(thing.metadata || {}), ownerId: this.id };
            delete thing.metadata.locationId;
            return true;
        },
        removeInventoryItem(idOrThing) {
            const id = typeof idOrThing === 'string' ? idOrThing : idOrThing?.id;
            const before = this.inventory.length;
            this.inventory = this.inventory.filter(entry => entry?.id !== id);
            return this.inventory.length !== before;
        },
        withHealthRatioPreserved(mutator) {
            mutator();
        }
    };
}

function moduleActionGlobals(entries = []) {
    return {
        appendChatEntry(entry, options = {}) {
            const stored = { id: `entry_${entries.length + 1}`, ...entry };
            entries.push({ entry: stored, options });
            return stored;
        }
    };
}

function locationWith(things, allThings = things) {
    return {
        id: 'loc_1',
        name: 'Workshop Floor',
        thingIds: things.map(thing => thing.id),
        get things() {
            return this.thingIds.map(id => allThings.find(thing => thing.id === id)).filter(Boolean);
        },
        addThingId(id) {
            if (!this.thingIds.includes(id)) {
                this.thingIds.push(id);
            }
            const thing = allThings.find(entry => entry.id === id);
            if (thing) {
                thing.metadata = { ...(thing.metadata || {}), locationId: this.id };
                delete thing.metadata.ownerId;
            }
            return true;
        },
        removeThingId(id) {
            const before = this.thingIds.length;
            this.thingIds = this.thingIds.filter(existing => existing !== id);
            const thing = allThings.find(entry => entry.id === id);
            if (thing?.metadata?.locationId === this.id) {
                delete thing.metadata.locationId;
            }
            return this.thingIds.length !== before;
        }
    };
}

test('bundled modules mod registers settings, Thing fields, badges, actions, tools, and contributors', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const tab = registry.getSettingTabs().find(entry => entry.id === 'modules');
    assert.ok(tab, 'modules settings tab should be registered');
    assert.deepEqual(
        tab.fields.map(field => field.key),
        ['applyPreset', 'displayLabel', 'itemLabel', 'slotTypes']
    );
    assert.equal(tab.fields.find(field => field.key === 'slotTypes')?.type, 'array');

    const fields = registry.getEntityFields('thing');
    assert.deepEqual(
        fields.map(field => field.fieldName).sort(),
        ['installedModuleIds', 'moduleInstalledOnItemId', 'moduleSlots', 'moduleType']
    );
    assert.ok(fields.every(field => field.exposeToCreateTool));
    assert.ok(fields.every(field => field.exposeToUpdateTool));
    assert.ok(fields.every(field => field.exposeToXmlParser));
    const installedModuleIdsField = fields.find(field => field.fieldName === 'installedModuleIds');
    assert.equal(typeof installedModuleIdsField?.validateValue, 'function');
    assert.throws(
        () => installedModuleIdsField.validateValue([1201], { entity: { name: 'Broken Visor' } }),
        /installedModuleIds\[0\].*non-empty string/i
    );
    assert.doesNotThrow(() => registry.validateEntity('thing', item({
        name: 'Configured Core Visor',
        slot: 'head',
        moduleSlots: [{ type: 'core' }]
    })));
    assert.throws(
        () => registry.validateEntity('thing', item({
            name: 'Unknown Slot Visor',
            slot: 'head',
            moduleSlots: [{ type: 'unknown' }]
        })),
        /unknown module slot type/i
    );

    assert.ok(registry.getThingImageBadges().some(badge => badge.fullId === 'modules:module-compatible'));
    assert.ok(registry.getThingImageBadges().some(badge => badge.fullId === 'modules:module-type'));
    const modularBadge = registry.getThingImageBadges().find(badge => badge.fullId === 'modules:module-compatible');
    const moduleBadge = registry.getThingImageBadges().find(badge => badge.fullId === 'modules:module-type');
    assert.equal(modularBadge?.position, 'top-left');
    assert.match(modularBadge?.iconUrl || modularBadge?.imageUrl || '', /\/mods\/modules\/assets\/modular\.svg$/);
    assert.equal(moduleBadge?.position, 'top-left');
    assert.match(moduleBadge?.iconUrl || moduleBadge?.imageUrl || '', /\/mods\/modules\/assets\/module\.svg$/);

    assert.deepEqual(
        registry.getThingContextActions().map(action => action.fullId).sort(),
        ['modules:install-module', 'modules:remove-module']
    );
    assert.ok(
        registry.getThingContextActions()
            .find(action => action.fullId === 'modules:install-module')
            ?.contexts.includes('location')
    );
    assert.equal(
        registry.getThingContextActions().find(action => action.fullId === 'modules:remove-module')?.fieldName,
        'installedModuleIds'
    );

    const toolNames = registry.getChatToolDefinitions().map(tool => tool.function.name);
    assert.ok(toolNames.includes('installModule'));
    assert.ok(toolNames.includes('removeModule'));
    assert.equal(registry.getXmlEventByTagName('moduleInstalled')?.eventKey, 'module_installed');
    assert.equal(registry.getXmlEventByTagName('moduleRemoved')?.eventKey, 'module_removed');
    assert.equal(registry.getAttributeModifierContributors().length, 1);
    assert.equal(registry.getStatusEffectContributors().length, 1);
    assert.equal(registry.getInventorySyncContributors().length, 1);
    assert.equal(registry.getActorStatusContributors().length, 1);
    assert.equal(registry.getBaseContextContributors().length, 1);
    assert.equal(registry.getThingTargetStatusEffectContributors().length, 1);
    assert.equal(registry.collectGenerationPromptInstructions('item', {}).length, 0);
});

test('modules mod adds item generation guidance when module items lag modular items', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');
    const things = new Map([
        ['sword_1', item({ id: 'sword_1', name: 'Socketed Sword', moduleSlots: [{ type: 'core' }] })],
        ['armor_1', item({ id: 'armor_1', name: 'Socketed Armor', moduleSlots: [{ type: 'edge' }] })],
        ['core_1', item({ id: 'core_1', name: 'Core Crystal', moduleType: 'core' })],
        ['edge_1', item({ id: 'edge_1', name: 'Edge Crystal', moduleType: 'edge' })],
        ['edge_2', item({ id: 'edge_2', name: 'Second Edge Crystal', moduleType: 'edge' })]
    ]);

    modulesMod.register(createModulesScope(registry, { things }));

    const [instruction] = registry.collectGenerationPromptInstructions('item', {});
    assert.equal(
        instruction.text,
        'There are currently 2 modular items and only 3 modules. There should be at least 4 modules. If generating items, make at least one of them a module to help close that gap.'
    );

    assert.deepEqual(registry.collectGenerationPromptInstructions('item', { requestedName: 'Copper Key' }), [],
        'a fixed named item or family must not be redirected into a module');
    assert.equal(registry.collectGenerationPromptInstructions('item', { requestedName: '  ' }).length, 1,
        'an open roster still receives the balance guidance');

    things.set('core_2', item({ id: 'core_2', name: 'Second Core Crystal', moduleType: 'core' }));
    assert.deepEqual(registry.collectGenerationPromptInstructions('item', {}), []);
});

test('modules createThing schema describes module slot object shape', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const createThing = getChatToolDefinitions({
        modExtensionRegistry: registry,
        getActiveSettingSnapshot: () => ({
            modSettings: {
                modules: {
                    slotTypes: [{ id: 'module', label: 'Module', description: 'General-purpose module slot.' }]
                }
            }
        })
    }).find(entry => entry?.function?.name === 'createThing')?.function || null;

    const moduleSlotsSchema = createThing?.parameters?.properties?.moduleSlots;
    assert.equal(moduleSlotsSchema?.type, 'array');
    assert.equal(moduleSlotsSchema?.items?.type, 'object');
    assert.deepEqual(moduleSlotsSchema?.items?.required, []);
    assert.equal(moduleSlotsSchema?.items?.additionalProperties, false);
    assert.equal(moduleSlotsSchema?.items?.properties?.type?.type, 'string');
    assert.equal(moduleSlotsSchema?.items?.properties?.label, undefined);
});

test('module presets include comfortable terminology options', () => {
    const modulesMod = require('../mods/modules/mod.js');
    const presets = modulesMod.loadPresetDefinitions();
    const presetLabels = presets.map(preset => preset.itemLabel);

    assert.deepEqual(presetLabels, ['Module', 'Crystal', 'Mod', 'Materia']);
    assert.ok(presets.every(preset => Array.isArray(preset.slotTypes) && preset.slotTypes.length > 0));
});

test('module action can install a loose location module into an inventory base item', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const sword = item({
        id: 'sword_1',
        name: 'Socketed Sword',
        slot: 'weapon',
        moduleSlots: [{ type: 'core' }]
    });
    const crystal = item({
        id: 'crystal_1',
        name: 'Loose Core Crystal',
        moduleType: 'core',
        metadata: { locationId: 'loc_1' }
    });
    const actor = actorWith([sword]);
    const location = locationWith([crystal]);
    const things = new Map([
        [sword.id, sword],
        [crystal.id, crystal]
    ]);
    const action = registry.getThingContextActionRecord('modules:install-module');
    const chatEntries = [];

    const result = action.handler({
        thing: sword,
        actor,
        currentPlayer: actor,
        requestBody: {
            context: 'player-inventory',
            baseItemId: sword.id,
            baseItemSource: 'inventory',
            moduleItemId: crystal.id,
            moduleItemSource: 'location',
            locationId: location.id,
            slotType: 'core'
        },
        things,
        locations: new Map([[location.id, location]]),
        Globals: moduleActionGlobals(chatEntries)
    });

    assert.deepEqual(sword.installedModuleIds, [crystal.id]);
    assert.equal(crystal.moduleInstalledOnItemId, sword.id);
    assert.ok(actor.hasInventoryItem(crystal.id));
    assert.equal(location.thingIds.includes(crystal.id), false);
    assert.equal(result.actor, actor);
    assert.equal(result.location, location);
    assert.equal(chatEntries.length, 1);
    assert.equal(result.chatEntry, chatEntries[0].entry);
    assert.equal(result.chatEntry.role, 'assistant');
    assert.equal(result.chatEntry.type, 'module-install');
    assert.equal(result.chatEntry.content, 'Tester installs Loose Core Crystal into Socketed Sword.');
    assert.equal(result.chatEntry.summary, result.chatEntry.content);
    assert.equal(result.chatEntry.locationId, location.id);
    assert.equal(result.chatEntry.metadata.actionId, 'modules:install-module');
    assert.equal(result.chatEntry.metadata.source, 'thing-context-action');
    assert.equal(result.chatEntry.metadata.actorId, actor.id);
    assert.equal(result.chatEntry.metadata.baseItemId, sword.id);
    assert.equal(result.chatEntry.metadata.moduleItemId, crystal.id);
    assert.equal(result.chatEntry.metadata.excludeFromBaseContextHistory, undefined);
    assert.equal(shouldIncludeEntryInBaseContextHistory(result.chatEntry, {
        hasRenderableContent: true
    }), true);
});

test('module action validates history storage before mutating an install', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');
    modulesMod.register(createModulesScope(registry));

    const sword = item({
        id: 'sword_preflight',
        name: 'Socketed Sword',
        slot: 'weapon',
        moduleSlots: [{ type: 'core' }]
    });
    const crystal = item({
        id: 'crystal_preflight',
        name: 'Core Crystal',
        moduleType: 'core'
    });
    const actor = actorWith([sword, crystal]);
    const things = new Map([
        [sword.id, sword],
        [crystal.id, crystal]
    ]);
    const action = registry.getThingContextActionRecord('modules:install-module');

    assert.throws(() => action.handler({
        thing: sword,
        actor,
        currentPlayer: actor,
        requestBody: {
            context: 'player-inventory',
            baseItemId: sword.id,
            baseItemSource: 'inventory',
            moduleItemId: crystal.id,
            moduleItemSource: 'inventory',
            slotType: 'core'
        },
        things,
        locations: new Map(),
        Globals: {}
    }), /requires the chat-entry appender/);

    assert.deepEqual(sword.installedModuleIds, []);
    assert.equal(crystal.moduleInstalledOnItemId, null);
    assert.deepEqual(actor.inventory, [sword, crystal]);
});

test('module action installs one item from a loose location module stack', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const sword = item({
        id: 'sword_1',
        name: 'Socketed Sword',
        slot: 'weapon',
        moduleSlots: [{ type: 'core' }]
    });
    const crystalStack = item({
        id: 'crystal_stack_1',
        name: 'Loose Core Crystal',
        moduleType: 'core',
        count: 3,
        metadata: { locationId: 'loc_1' }
    });
    const actor = actorWith([sword]);
    const allThings = [sword, crystalStack];
    const location = locationWith([crystalStack], allThings);
    const things = new Map([
        [sword.id, sword],
        [crystalStack.id, crystalStack]
    ]);
    const action = registry.getThingContextActionRecord('modules:install-module');

    const result = action.handler({
        thing: sword,
        actor,
        currentPlayer: actor,
        requestBody: {
            context: 'player-inventory',
            baseItemId: sword.id,
            baseItemSource: 'inventory',
            moduleItemId: crystalStack.id,
            moduleItemSource: 'location',
            locationId: location.id,
            slotType: 'core'
        },
        things,
        locations: new Map([[location.id, location]]),
        Globals: moduleActionGlobals()
    });

    const installedModuleId = sword.installedModuleIds[0];
    const installedModule = things.get(installedModuleId);
    assert.equal(crystalStack.count, 2);
    assert.notEqual(installedModule.id, crystalStack.id);
    assert.deepEqual(sword.installedModuleIds, [installedModule.id]);
    assert.equal(installedModule.moduleInstalledOnItemId, sword.id);
    assert.equal(installedModule.count, 1);
    assert.ok(actor.hasInventoryItem(installedModule.id));
    assert.ok(location.thingIds.includes(crystalStack.id));
    assert.equal(location.thingIds.includes(installedModule.id), false);
    assert.equal(things.get(installedModule.id), installedModule);
    assert.equal(result.metadata.moduleItemId, installedModule.id);
});

test('module action registers split base and module instances when both inventory inputs are stacked', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const coatStack = item({
        id: 'coat_stack_1',
        name: 'Heat-Shedding Underwrap',
        slot: 'body',
        count: 3,
        moduleSlots: [{ type: 'core' }]
    });
    const moduleStack = item({
        id: 'module_stack_1',
        name: 'Adaptive-Weave Patch',
        moduleType: 'core',
        count: 2
    });
    const actor = actorWith([coatStack, moduleStack]);
    const things = new Map([
        [coatStack.id, coatStack],
        [moduleStack.id, moduleStack]
    ]);
    const action = registry.getThingContextActionRecord('modules:install-module');

    const result = action.handler({
        thing: coatStack,
        actor,
        currentPlayer: actor,
        requestBody: {
            context: 'player-inventory',
            baseItemId: coatStack.id,
            baseItemSource: 'inventory',
            moduleItemId: moduleStack.id,
            moduleItemSource: 'inventory',
            slotType: 'core'
        },
        things,
        locations: new Map(),
        Globals: moduleActionGlobals()
    });

    const installedBase = things.get(result.metadata.baseItemId);
    const installedModule = things.get(result.metadata.moduleItemId);
    assert.equal(coatStack.count, 2);
    assert.equal(moduleStack.count, 1);
    assert.ok(installedBase);
    assert.ok(installedModule);
    assert.notEqual(installedBase.id, coatStack.id);
    assert.notEqual(installedModule.id, moduleStack.id);
    assert.equal(installedBase.count, 1);
    assert.equal(installedModule.count, 1);
    assert.deepEqual(installedBase.installedModuleIds, [installedModule.id]);
    assert.equal(installedModule.moduleInstalledOnItemId, installedBase.id);
    assert.ok(actor.hasInventoryItem(installedBase.id));
    assert.ok(actor.hasInventoryItem(installedModule.id));
});

test('module action can install an inventory module into a loose location base item', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const sword = item({
        id: 'sword_1',
        name: 'Socketed Sword',
        slot: 'weapon',
        moduleSlots: [{ type: 'core' }],
        metadata: { locationId: 'loc_1' }
    });
    const crystal = item({
        id: 'crystal_1',
        name: 'Inventory Core Crystal',
        moduleType: 'core'
    });
    const actor = actorWith([crystal]);
    const location = locationWith([sword], [sword, crystal]);
    const things = new Map([
        [sword.id, sword],
        [crystal.id, crystal]
    ]);
    const action = registry.getThingContextActionRecord('modules:install-module');

    const result = action.handler({
        thing: sword,
        actor,
        currentPlayer: actor,
        requestBody: {
            context: 'location',
            baseItemId: sword.id,
            baseItemSource: 'location',
            moduleItemId: crystal.id,
            moduleItemSource: 'inventory',
            locationId: location.id,
            slotType: 'core'
        },
        things,
        locations: new Map([[location.id, location]]),
        Globals: moduleActionGlobals()
    });

    assert.deepEqual(sword.installedModuleIds, [crystal.id]);
    assert.equal(crystal.moduleInstalledOnItemId, sword.id);
    assert.equal(actor.hasInventoryItem(crystal.id), false);
    assert.ok(location.thingIds.includes(crystal.id));
    assert.equal(result.actor, actor);
    assert.equal(result.location, location);
});

test('module action can remove the only installed module from a loose location base item', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');

    modulesMod.register(createModulesScope(registry));

    const sword = item({
        id: 'sword_1',
        name: 'Socketed Sword',
        slot: 'weapon',
        moduleSlots: [{ type: 'core' }],
        installedModuleIds: ['crystal_1'],
        metadata: { locationId: 'loc_1' }
    });
    const crystal = item({
        id: 'crystal_1',
        name: 'Installed Core Crystal',
        moduleType: 'core',
        moduleInstalledOnItemId: sword.id,
        metadata: { locationId: 'loc_1' }
    });
    const actor = actorWith([]);
    const location = locationWith([sword, crystal]);
    const things = new Map([
        [sword.id, sword],
        [crystal.id, crystal]
    ]);
    const action = registry.getThingContextActionRecord('modules:remove-module');

    const result = action.handler({
        thing: sword,
        actor,
        currentPlayer: actor,
        requestBody: {
            context: 'location',
            baseItemId: sword.id,
            baseItemSource: 'location',
            locationId: location.id
        },
        things,
        locations: new Map([[location.id, location]])
    });

    assert.deepEqual(sword.installedModuleIds, []);
    assert.equal(crystal.moduleInstalledOnItemId, null);
    assert.equal(actor.hasInventoryItem(crystal.id), false);
    assert.ok(location.thingIds.includes(crystal.id));
    assert.equal(result.actor, actor);
    assert.equal(result.location, location);
});

test('modules mod contributes installed-module XML for full base-context item output', () => {
    const registry = new ModExtensionRegistry();
    const modulesMod = require('../mods/modules/mod.js');
    modulesMod.register(createModulesScope(registry));

    const moduleItem = item({
        id: 'mod_core_1',
        name: 'Overclock Chip',
        moduleType: 'core',
        shortDescription: 'Boosts processing speed.'
    });
    const baseItem = item({ id: 'base_1', name: 'Cyberdeck', installedModuleIds: ['mod_core_1'] });
    const resolveThing = (id) => (id === 'mod_core_1' ? moduleItem : null);

    const fragments = registry.collectThingPromptContributions(baseItem, { resolveThing });
    assert.equal(fragments.length, 1, 'a base item with an installed module should contribute one fragment');
    const xml = fragments[0];
    assert.match(xml, /<installedModules>/);
    assert.match(xml, /<name>Overclock Chip<\/name>/);
    assert.match(xml, /<slot>core<\/slot>/);
    assert.match(xml, /<description>Boosts processing speed\.<\/description>/);

    // Items without installed modules contribute nothing.
    assert.deepEqual(
        registry.collectThingPromptContributions(item({ id: 'plain_1', name: 'Rock' }), { resolveThing }),
        []
    );

    // Installed ids that cannot be resolved are skipped, not crashed on.
    assert.deepEqual(
        registry.collectThingPromptContributions(
            item({ id: 'base_2', name: 'Cyberdeck 2', installedModuleIds: ['missing'] }),
            { resolveThing }
        ),
        []
    );

    // Dynamic module text is XML-escaped.
    const spicyModule = item({ id: 'mod_x', name: 'A & B <chip>', moduleType: 'edge', shortDescription: '' });
    const spicyBase = item({ id: 'base_3', name: 'Deck 3', installedModuleIds: ['mod_x'] });
    const spicyXml = registry.collectThingPromptContributions(spicyBase, {
        resolveThing: (id) => (id === 'mod_x' ? spicyModule : null)
    })[0];
    assert.match(spicyXml, /<name>A &amp; B &lt;chip&gt;<\/name>/);
});

test('module field descriptions read live world settings without snapshots and honor explicit context', () => {
    const registry = new ModExtensionRegistry();
    const scope = createModulesScope(registry);
    let settings = { displayLabel: 'Gems', itemLabel: 'Gem', slotTypes: [{ id: 'ruby', label: 'Ruby' }] };
    const makeSetting = () => ({ getModSetting(namespace, key) {
        assert.equal(namespace, 'modules');
        return settings[key];
    } });
    scope.currentSetting = makeSetting();
    scope.getActiveSettingSnapshot = () => { throw new Error('unexpected whole-setting snapshot'); };
    require('../mods/modules/mod.js').register(scope);
    const description = () => registry.getEntityField('thing', 'moduleType').description;
    assert.match(description(), /ruby/i);
    settings.slotTypes = [{ id: 'sapphire', label: 'Sapphire' }];
    assert.match(description(), /sapphire/i);
    settings = { displayLabel: 'Runes', itemLabel: 'Rune', slotTypes: [{ id: 'onyx', label: 'Onyx' }] };
    scope.currentSetting = makeSetting();
    assert.match(description(), /onyx/i);
    const explicit = registry.getEntityField('thing', 'moduleType', {
        descriptionContext: { setting: { modSettings: { modules: { slotTypes: [{ id: 'jade', label: 'Jade' }] } } } }
    });
    assert.match(explicit.description, /jade/i);
    assert.doesNotMatch(explicit.description, /onyx/i);
});

test('family prompt renders configured registered module fields and base contributor as XML', () => {
    const nunjucks = require('nunjucks');
    const fs = require('node:fs'), vm = require('node:vm');
    const { addXmlTextFilter } = require('../nunjucks_filters.js');
    const registry = new ModExtensionRegistry(), scope = createModulesScope(registry);
    require('../mods/modules/mod.js').register(scope);
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), { autoescape: false });
    addXmlTextFilter(env);
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function getRegisteredThingEntityFields('), end = source.indexOf('\nfunction getRegisteredPlayerEntityFields(', start);
    assert.ok(start >= 0 && end > start);
    const context = { Globals: { modExtensionRegistry: registry }, getActiveSettingSnapshot: () => scope.currentSetting };
    vm.createContext(context); vm.runInContext(`${source.slice(start, end)}\nthis.fields = getThingGeneratorPromptFields;`, context);
    const render = () => env.render('_includes/item-family-v3.njk', { itemFamilyRequest: { name: 'Socketed Carbine', requestedRarity: 'common' },
        attributeDefinitions: {}, equipmentSlots: ['hand'], rarityDefinitions: [{ key: 'common', description: 'Common' }],
        thingGeneratorPromptFields: context.fields() });
    const multiple = render();
    assert.match(multiple, /<moduleSlots>[\s\S]*<moduleSlot>[\s\S]*<type>/);
    assert.match(multiple, /core/i); assert.match(multiple, /edge/i);
    assert.match(multiple, /moduleType/);
    assert.doesNotMatch(multiple, /\[object Object\]/);
    const contribution = registry.collectBaseContextContributions({ setting: scope.currentSetting }).find(entry => entry.modName === 'modules').value;
    assert.equal(typeof contribution, 'string');
    assert.match(contribution, /<moduleSystem>/);
    assert.match(contribution, /<id>core<\/id>/);
    assert.match(contribution, /<id>edge<\/id>/);
    assert.doesNotMatch(contribution, /\[object Object\]/);
    scope.currentSetting.modSettings.modules.slotTypes = [{ id: 'core', label: 'Core' }];
    const single = render();
    assert.match(single, /core/i);
    assert.match(single, /(?:sole|only|single|one)[\s\S]{0,160}(?:omit|default|infer)|(?:omit|default|infer)[\s\S]{0,160}(?:sole|only|single|one)/i);
    const slotExample = single.match(/<moduleSlots>[\s\S]*?<\/moduleSlots>/)?.[0];
    assert.ok(slotExample);
    assert.doesNotMatch(slotExample, /<type>/);
    const parserField = registry.getEntityFields('thing', { exposeToXmlParser: true }).find(field => field.fieldName === 'moduleSlots');
    assert.ok(parserField.xmlPrompt.collection.fields.some(field => field.fieldName === 'type'));
});
