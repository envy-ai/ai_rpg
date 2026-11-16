'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict');
const FavorService = require('../FavorService');

test('individual provider presence handles null-location party and independent recipient cooldowns', async () => {
    const { withTechniqueWorld } = require('./helpers/techniqueIntegrationFixtures');
    await withTechniqueWorld(async ({ player, npc: provider, target: other, actors }) => {
        player.setLocation(null); provider.setLocation(null); player.addPartyMember(provider.id);
        const favor = { id: 'favor_residual_status', name: 'Aid', providerCharacterId: provider.id, presence: 'provider-presence', cooldownMinutes: 20 };
        for (const actor of [player, other]) actor.grantIndividualFavor(favor.id, { providerCharacterId: provider.id });
        const get = (actor, selected = favor) => FavorService.getIndividualFavorStatus({ player: actor, favor: selected, location: null, worldMinute: 15, config: {}, deps: { findActorById: id => actors.get(id) } });
        assert.equal(get(player).status, 'available'); player.recordFavorUse(favor.id, 10); assert.equal(get(player).status, 'cooldown'); assert.equal(get(other, { ...favor, presence: 'anywhere' }).status, 'available');
        provider.addStatusEffect({ description: 'Incapacitated', duration: null }); assert.equal(provider.isDisabled, true); assert.equal(get(other, { ...favor, presence: 'anywhere' }).status, 'unavailable');
        provider.removeStatusEffect('Incapacitated'); provider.isDead = true; assert.equal(get(other, { ...favor, presence: 'anywhere' }).status, 'unavailable');
    });
});

test('refill accepts only exactly linked native installed module and rejects fractional discrete amounts', () => {
    const Thing = require('../Thing'), Globals = require('../Globals'), Registry = require('../ModExtensionRegistry'), ModuleSystem = require('../mods/modules/ItemModuleSystem'); const Charge = require('../ItemChargeService'), effects = require('../FactionFavorEffectRegistry');
    const previous = Globals.modExtensionRegistry, registry = new Registry();
    for (const [fieldName, type, defaultValue] of [['moduleSlots', 'array', []], ['installedModuleIds', 'array', []], ['moduleType', 'string', null], ['moduleInstalledOnItemId', 'string', null]]) registry.registerEntityField({ modName: 'modules', entityType: 'thing', fieldName, type, defaultValue });
    Globals.modExtensionRegistry = registry;
    try {
        const parent = new Thing({ id: 'module-parent-test', name: 'Device', description: 'A device.', thingType: 'item', slot: 'weapon', moduleSlots: [{ type: 'core' }] });
        const module = new Thing({ id: 'module-charge-test', name: 'Module', description: 'A module.', thingType: 'item', moduleType: 'core', chargePool: { mode: 'discrete', amount: 1, capacity: 5, unit: 'rounds', ammoType: 'round' } });
        let inventory = [parent, module]; const actor = { id: 'module-actor', getInventoryItems: () => inventory, hasInventoryItem: id => inventory.some(row => row.id === id), withHealthRatioPreserved: fn => fn() };
        const system = new ModuleSystem({ namespace: 'modules', displayLabel: 'Modules' }); const slotTypes = system.normalizeSlotTypes([{ id: 'core', label: 'Core' }]);
        system.install({ actor, baseItem: parent, moduleItem: module, slotTypes }); inventory = [parent];
        assert.equal(module.moduleInstalledOnItemId, parent.id); assert.deepEqual(parent.installedModuleIds, [module.id]);
        const handler = effects.get('refill-item'), context = { player: actor, itemId: module.id, operationId: 'module-refill' };
        const fractional = effects.normalize({ type: 'refill-item', params: { mode: 'amount', amount: 0.5 } });
        assert.throws(() => handler.prepare(fractional, context), /integer|discrete/i); assert.equal(module.chargePool.amount, 1);
        const full = effects.normalize({ type: 'refill-item', params: { mode: 'full' } }); const result = handler.apply(full, handler.prepare(full, context), context);
        assert.equal(module.chargePool.amount, 5); assert.equal(result.details.itemId, module.id);
        parent.installedModuleIds = []; assert.throws(() => handler.prepare(full, context), /not owned|parent links/);
    } finally { Thing.clear(); Charge.clear(); Globals.modExtensionRegistry = previous; }
});

test('owned location promotion and pending region merge preserve complete history and reject conflicts', () => {
    const Location = require('../Location'), Region = require('../Region'), Ownership = require('../CharacterOwnershipService'), Utils = require('../Utils'), State = require('../CharacterOwnershipState');
    const owner = { id: 'promotion-owner', name: 'Owner', health: 10 }; const pending = { id: 'promotion-pending', name: 'Wilds' };
    try {
        const region = new Region({ id: 'promotion-region', name: 'Region', description: 'A region.' });
        const stub = new Location({ id: 'promotion-location', name: 'Stub', description: 'Stub.', regionId: region.id, isStub: true });
        const service = new Ownership({ getLocation: id => id === stub.id ? stub : null, getRegion: () => null, getPendingRegion: id => id === pending.id ? pending : null, getCharacter: id => id === owner.id ? owner : null });
        for (const [kind, id] of [['location', stub.id], ['region', pending.id]]) service.commit(service.prepareGain({ targetKind: kind, targetId: id, recipientCharacterId: owner.id, operationId: `promotion-${kind}`, source: { source: 'seed', reason: 'Established deed.' } }));
        const locationState = stub.characterOwnership, pendingState = structuredClone(pending.characterOwnership);
        stub.promoteFromStub({ name: 'House', description: 'A house.', baseLevel: 1 });
        assert.deepEqual(stub.characterOwnership, locationState); assert.deepEqual(stub.toJSON().characterOwnership, locationState);
        const savedPending = JSON.parse(JSON.stringify(pending));
        const validated = require('../RewardStatePersistence').validate({ pendingRegionStubs: { [pending.id]: savedPending }, gameWorld: { regions: { [pending.id]: { id: pending.id, name: pending.name } } } });
        assert.deepEqual(validated.regionOwnership[pending.id], pendingState);
        const promoted = new Region({ id: pending.id, name: pending.name, description: 'Expanded.', characterOwnership: validated.regionOwnership[pending.id] });
        const pendingMap = new Map([[pending.id, savedPending]]); Utils.rebuildPendingRegionStubs({ pendingRegionStubs: pendingMap, regions: new Map([[pending.id, promoted]]), gameLocations: new Map(), gameLocationExits: new Map() });
        assert.equal(pendingMap.size, 0); assert.deepEqual(promoted.characterOwnership, pendingState);
        const conflicting = State.normalize(); const sameName = new Map([['a', { id: 'a', name: 'Duplicate', entranceStubId: 'entry-a', characterOwnership: pendingState }], ['b', { id: 'b', name: 'Duplicate', entranceStubId: 'entry-b', characterOwnership: conflicting }]]);
        assert.throws(() => Utils.mergeDuplicatePendingRegionStubs({ pendingRegionStubs: sameName, regions: new Map(), gameLocations: new Map([['entry-a', { id: 'entry-a', name: 'Duplicate', isStub: true, stubMetadata: { isRegionEntryStub: true, targetRegionId: 'a' } }], ['entry-b', { id: 'entry-b', name: 'Duplicate', isStub: true, stubMetadata: { isRegionEntryStub: true, targetRegionId: 'b' } }]]), gameLocationExits: new Map() }), /conflicts/);
    } finally { Location.clear(); Region.clear(); }
});

test('delivered functional scenery preserves processing, harvest, container seeds and registered mod fields', () => {
    const Thing = require('../Thing'), Location = require('../Location'), Region = require('../Region'), Globals = require('../Globals'), Registry = require('../ModExtensionRegistry'), Large = require('../QuestLargeItemRewardService');
    const previous = Globals.modExtensionRegistry, registry = new Registry();
    registry.registerEntityField({ modName: 'fixture', entityType: 'thing', fieldName: 'fixtureMaterial', type: 'string', defaultValue: '' }); Globals.modExtensionRegistry = registry;
    const player = { id: 'functional-player' };
    try {
        const region = new Region({ id: 'functional-region', name: 'Region', description: 'Region.' });
        const location = new Location({ id: 'functional-location', name: 'Workshop', description: 'A workshop.', regionId: region.id }); region.addLocation(location.id);
        const quest = { id: 'functional-quest', rewardLargeItems: [], largeItemDeliveries: {} };
        const service = new Large({ getPlayer: id => id === player.id ? player : null, listQuests: () => [quest], now: () => '2026-01-01T00:00:00.000Z' });
        const prepared = { name: 'Living Mill', description: 'A mill with a harvest bin.', thingType: 'scenery', level: 3, rarity: 'common', isProcessingStation: true, isHarvestable: true, isContainer: true, containerContents: [{ name: 'Grain', count: 2 }], fixtureMaterial: 'moonwood' };
        quest.rewardLargeItems = Large.normalizeRewardLargeItems([{ id: 'quest_large_item_reward_functional', name: prepared.name, description: prepared.description, prepared }]);
        const [pending] = service.upsertEntitlements({ player, quest }); const choices = service.getLocationOptions(pending.id, player, region.id);
        const result = service.decide({ deliveryId: pending.id, player, decision: 'delivered', revision: 0, runtimeGeneration: 0, regionId: region.id, locationId: location.id, optionsToken: choices.optionsToken });
        const item = Thing.getById(result.result.thingId), saved = item.toJSON();
        assert.equal(item.isProcessingStation, true); assert.equal(item.isHarvestable, true); assert.equal(item.isContainer, true);
        assert.deepEqual(saved.containerContents, [{ name: 'Grain', count: 2 }]); assert.equal(saved.fixtureMaterial, 'moonwood');
        assert.equal(Thing.fromJSON(saved).fixtureMaterial, 'moonwood');
    } finally { Thing.clear(); Location.clear(); Region.clear(); Globals.modExtensionRegistry = previous; }
});
