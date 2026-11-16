'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Identity = require('../FavorIdentityRegistry');
const Large = require('../QuestLargeItemRewardService');

test('favor identity reservations detect cross-provider collisions and preserve retired IDs', () => {
    const snapshot = Identity.snapshot();
    try {
        Identity.clear();
        Identity.reserve({ providerKind: 'faction', providerId: 'f1', favorId: 'favor_test_collision', name: 'Healing', path: 'factions.f1' });
        assert.throws(() => Identity.reserve({ providerKind: 'individual', providerId: 'p1', favorId: 'favor_test_collision', name: 'Healing', path: 'individual.p1' }), /factions\.f1.*individual\.p1/);
        Identity.retire('favor_test_collision');
        assert.throws(() => Identity.reserve({ providerKind: 'faction', providerId: 'f2', favorId: 'favor_test_collision', name: 'Healing' }), /conflicts/);
        assert.equal(Identity.get('favor_test_collision').providerId, 'f1');
    } finally { Identity.restore(snapshot); }
});

test('large reward entitlement persists, gates play, requires an explicit decision and replays history', () => {
    const mutation = { prepareCreate(data) { const value = structuredClone(data); return { candidate: { ...value, toJSON() { return structuredClone(value); } } }; } };
    const player = { id: 'p1' };
    const region = { id: 'r1', name: 'Region', locationIds: ['l1', 'stub'] };
    const location = { id: 'l1', name: 'Room', regionId: 'r1' };
    const stub = { id: 'stub', name: 'Stub', regionId: 'r1', isStub: true };
    const locations = [location, stub];
    const quest = { id: 'q1', rewardLargeItems: [], largeItemDeliveries: {} };
    const service = new Large({ getPlayer: id => id === player.id ? player : null, listQuests: () => [quest], listRegions: () => [region], getRegion: id => id === region.id ? region : null, listLocations: () => locations, getLocation: id => locations.find(x => x.id === id), thingMutationService: mutation, now: () => '2026-01-01T00:00:00.000Z' });
    quest.rewardLargeItems = Large.normalizeRewardLargeItems([{ id: 'quest_large_item_reward_98761', name: 'Bench', description: 'A workbench.', prepared: { name: 'Bench', description: 'A workbench.', thingType: 'scenery', level: 3, rarity: 'common', isCraftingStation: true } }], { thingMutationService: mutation });
    const [pending] = service.upsertEntitlements({ player, quest });
    assert.equal(pending.status, 'pending'); assert.equal('prepared' in pending.reward, false); assert.deepEqual(pending.reward.capabilities, ['isCraftingStation']);
    assert.equal(service.pendingGateDetails(player).code, 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED');
    const initialRevision = service.chatRevision;
    service.attachChatEntry(pending.id, { player, chatEntryId: 'row-1', parentId: 'parent-1' });
    assert.equal(service.chatRevision, initialRevision + 1);
    assert.throws(() => service.detachTerminalChatEntries(['parent-1'], { player }), { code: 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' });
    assert.equal(service.get(pending.id, player).chatEntryId, 'row-1');
    assert.equal(service.upsertEntitlements({ player, quest })[0].id, pending.id);
    assert.deepEqual(service.getLocationOptions(pending.id, player, 'r1').locations.map(row => row.id), ['l1']);
    assert.throws(() => service.decide({ deliveryId: pending.id, player, decision: 'delivered', revision: 0, runtimeGeneration: 0, regionId: 'r1', locationId: 'l1' }), { code: 'QUEST_LARGE_ITEM_DELIVERY_STALE_SELECTION' });
    const resolved = service.decide({ deliveryId: pending.id, player, decision: 'declined', revision: 0, runtimeGeneration: 0 });
    assert.equal(resolved.status, 'declined'); assert.equal(service.pendingGateDetails(player), null);
    const [detached] = service.detachTerminalChatEntries(['row-1', 'parent-1'], { player });
    assert.equal(detached.chatEntryId, null); assert.equal(detached.parentId, null); assert.deepEqual(detached.result, resolved.result);
    const detachedRevision = service.chatRevision; service.detachTerminalChatEntries(['row-1'], { player }); assert.equal(service.chatRevision, detachedRevision);
    assert.deepEqual(service.decide({ deliveryId: pending.id, player, decision: 'declined', revision: 0, runtimeGeneration: 0 }).result, resolved.result);
    assert.throws(() => service.decide({ deliveryId: pending.id, player, decision: 'delivered', regionId: 'r1', locationId: 'l1' }), { code: 'QUEST_LARGE_ITEM_DELIVERY_ALREADY_RESOLVED' });
    const saved = structuredClone(quest.largeItemDeliveries); service.rebuildIndex([player]); assert.deepEqual(quest.largeItemDeliveries, saved);
});

test('property ownership commit rolls back result failure and replays after a later transfer', () => {
    const Ownership = require('../CharacterOwnershipService');
    const target = { id: 'loc1', name: 'House' };
    const actors = { p1: { id: 'p1', name: 'Hero', health: 10 }, n1: { id: 'n1', name: 'Ally', isNPC: true, health: 10 } };
    const service = new Ownership({ getLocation: id => id === target.id ? target : null, getCharacter: id => actors[id], now: () => '2026-01-01T00:00:00.000Z' });
    const gain = service.prepareGain({ targetKind: 'location', targetId: 'loc1', recipientCharacterId: 'p1', operationId: 'property-op-1', source: { source: 'quest', reason: 'Quest award' } });
    assert.throws(() => service.commit(gain, { writeResult: () => { throw new Error('projection failed'); } }), /projection failed/);
    assert.equal(service.read(target).ownerCharacterId, null);
    const first = service.commit(gain); assert.equal(service.read(target).ownerCharacterId, 'p1');
    const transfer = service.prepareTransfer({ targetKind: 'location', targetId: 'loc1', recipientCharacterId: 'n1', operationId: 'property-op-2', source: { source: 'admin', reason: 'Transfer', authority: 'administrative' } });
    service.commit(transfer); assert.equal(service.read(target).ownerCharacterId, 'n1');
    assert.deepEqual(service.commit(gain), first); assert.equal(service.read(target).ownerCharacterId, 'n1');
    assert.throws(() => service.commit({ ...gain, recipientCharacterId: 'n1' }), /fingerprint/);
});

test('healing favor uses native health mutation and rejects stale and dead recipients', () => {
    const effects = require('../FactionFavorEffectRegistry');
    const heal = effects.get('heal');
    const player = { id: 'p1', name: 'Hero', health: 20, maxHealth: 100, modifyHealth(amount) { const oldHealth = this.health; this.health = Math.min(this.maxHealth, this.health + amount); return { oldHealth, newHealth: this.health, change: this.health - oldHealth }; } };
    const effect = effects.normalize({ type: 'heal', params: { magnitude: 'all' } });
    const context = { player, favor: { id: 'favor_heal' }, operationId: 'activation-1' };
    const plan = heal.prepare(effect, context); player.health = 21;
    assert.throws(() => heal.apply(effect, plan, context), /changed after preparation/);
    const result = heal.apply(effect, heal.prepare(effect, context), context);
    assert.equal(player.health, 100); assert.equal(result.details.actualDelta, 79);
    assert.equal(result.grantGuard.healing.mutationId, 'activation-1:heal:p1');
    player.isDead = true; assert.throws(() => heal.prepare(effect, context), /living/);
    assert.throws(() => effects.normalize({ type: 'refill-item', params: { mode: 'full', amount: 1 } }), /amount.*forbidden/);
    assert.throws(() => effects.normalize({ type: 'refill-item', params: { mode: 'amount', amount: 0 } }), /positive/);
});

test('individual favor icons address exact provider and reject stale runtime targets', () => {
    const Individual = require('../IndividualFavor');
    const TechniqueService = require('../TechniqueService');
    const { resolveActionIconTarget } = require('../ActionIconTarget');
    const snapshot = Identity.snapshot();
    try {
        Individual.set({ id: 'favor_icon_test', providerCharacterId: 'provider_icon', providerIdentity: { name: 'Healer' }, name: 'Aid', shortDescription: 'Help.', description: 'Healing help.', cooldownMinutes: 10, presence: 'anywhere', effect: { type: 'heal', params: { magnitude: 'small' } } });
        const icon = resolveActionIconTarget('favor', 'individual:provider_icon:favor_icon_test');
        assert.equal(icon.toJSON().providerName, 'Healer'); icon.imageId = 'image_icon_test';
        assert.equal(Individual.get('favor_icon_test').imageId, 'image_icon_test');
        assert.throws(() => resolveActionIconTarget('favor', 'individual:wrong:favor_icon_test'), /not found on provider/);
        TechniqueService.reset(); assert.throws(() => icon.toJSON(), /reloaded/);
    } finally { Individual.clear(); Identity.restore(snapshot); }
});

test('refill favor uses native charge receipt, rejects overfill and stale pool', () => {
    const Thing = require('../Thing'); const charge = require('../ItemChargeService'); const effects = require('../FactionFavorEffectRegistry');
    try {
        const item = new Thing({ name: 'Battery', description: 'Power cell.', thingType: 'item', chargePool: { mode: 'continuous', amount: 0.2, capacity: 1, unit: 'energy' } });
        const player = { id: 'refill-actor', hasInventoryItem: id => id === item.id && Thing.getById(id) === item };
        const handler = effects.get('refill-item'); const context = { player, itemId: item.id, operationId: 'refill-activation-test' };
        const effect = effects.normalize({ type: 'refill-item', params: { mode: 'amount', amount: 0.3 } });
        const stale = handler.prepare(effect, context); item.chargePool = { ...item.chargePool, amount: 0.4 };
        assert.throws(() => handler.apply(effect, stale, context), /changed/);
        const result = handler.apply(effect, handler.prepare(effect, context), context);
        assert.equal(item.chargePool.amount, 0.7); assert.equal(result.details.chargeReceipt.after, 0.7);
        assert.ok(charge.getOperationRecord(`refill-activation-test:charge:${item.id}`));
        const overfill = effects.normalize({ type: 'refill-item', params: { mode: 'amount', amount: 0.4 } });
        assert.throws(() => handler.prepare(overfill, context), /capacity|amount/i);
        assert.equal(item.chargePool.amount, 0.7);
    } finally { Thing.clear(); charge.clear(); }
});

test('individual favor grant commits atomically and replay does not recreate deleted access', () => {
    const Grants = require('../IndividualFavorGrants'); const Individual = require('../IndividualFavor');
    const snapshot = Identity.snapshot(); const grants = new Map();
    const recipient = { id: 'grant-recipient', name: 'Hero', health: 10, getIndividualFavorGrant: id => grants.get(id) || null, grantIndividualFavor: (id, value) => grants.set(id, value), removeIndividualFavorGrant: id => grants.delete(id), removeFavorUsage: () => {},
        captureIndividualFavorAccessRollback() { const snapshot = new Map(grants); return () => { grants.clear(); for (const [id, value] of snapshot) grants.set(id, value); }; } };
    const provider = { id: 'grant-provider', name: 'Healer', health: 10 };
    const context = { player: recipient, providerKind: 'individual', operationId: 'individual-grant-test', source: { reason: 'Promised repeatable aid.' }, findActorById: id => id === recipient.id ? recipient : id === provider.id ? provider : null };
    try {
        const command = Grants.prepare({ providerId: provider.id, newFavor: { name: 'Aid', shortDescription: 'Aid.', description: 'Repeatable help.', cooldownMinutes: 10, presence: 'anywhere', effect: { type: 'heal', params: { magnitude: 'small' } } } }, context);
        assert.equal(Individual.get(command.favorId), null);
        assert.throws(() => Grants.commit(command, { ...context, writeResult: () => { throw new Error('projection failure'); }, restoreResult: () => {} }), /projection failure/);
        assert.equal(Individual.get(command.favorId), null); assert.equal(grants.size, 0); assert.equal(Grants.getReceipt(command.operationId), null);
        const result = Grants.commit(command, context); assert.equal(result.outcome, 'granted'); assert.ok(Individual.get(command.favorId)); assert.equal(grants.size, 1);
        const Persistence = require('../RewardStatePersistence');
        const saved = Persistence.capture(); const validated = Persistence.validate(saved);
        Persistence.clear(); Persistence.installReservations(validated); Persistence.hydrate(validated, { factions: new Map(), players: new Map() });
        assert.deepEqual(Grants.getReceipt(command.operationId).result, result); assert.ok(Individual.get(command.favorId));
        Individual.remove(command.favorId, { actors: [recipient] }); assert.equal(grants.size, 0);
        assert.deepEqual(Grants.commit(command, { findActorById: () => null }), result);
        assert.equal(Individual.get(command.favorId), null); assert.equal(grants.size, 0);
    } finally { Grants.clear(); Individual.clear(); Identity.restore(snapshot); }
});

test('large item delivery uses native Thing placement and replays after removal', () => {
    const Thing = require('../Thing'); const Location = require('../Location'); const Region = require('../Region');
    const player = { id: 'delivery-native-player' };
    try {
        const region = new Region({ id: 'delivery-native-region', name: 'Region', description: 'Region.' });
        const location = new Location({ id: 'delivery-native-location', name: 'Workshop', description: 'A workshop.', regionId: region.id });
        region.addLocation(location.id);
        const quest = { id: 'delivery-native-quest', rewardLargeItems: [], largeItemDeliveries: {} };
        const service = new Large({ getPlayer: id => id === player.id ? player : null, listQuests: () => [quest], now: () => '2026-01-01T00:00:00.000Z' });
        quest.rewardLargeItems = Large.normalizeRewardLargeItems([{ id: 'quest_large_item_reward_native_test', name: 'Bench', description: 'A workbench.', prepared: { name: 'Bench', description: 'A workbench.', thingType: 'scenery', level: 3, rarity: 'common', isCraftingStation: true } }]);
        const [pending] = service.upsertEntitlements({ player, quest });
        const options = service.getLocationOptions(pending.id, player, region.id);
        const command = { deliveryId: pending.id, player, decision: 'delivered', revision: 0, runtimeGeneration: 0, regionId: region.id, locationId: location.id, optionsToken: options.optionsToken };
        const originalAdd = location.addThingId.bind(location);
        location.addThingId = (...args) => { originalAdd(...args); throw new Error('injected placement failure'); };
        assert.throws(() => service.decide(command), /injected placement failure/);
        assert.deepEqual(location.thingIds, []); assert.equal(service.get(pending.id, player).status, 'pending');
        location.addThingId = originalAdd;
        const result = service.decide(command);
        const thing = Thing.getById(result.result.thingId); assert.ok(thing); assert.ok(location.thingIds.includes(thing.id));
        assert.equal(thing.isCraftingStation, true); assert.equal(thing.metadata.questLargeItemDeliveryId, pending.id);
        location.removeThingId(thing.id); thing.delete({ remember: false });
        assert.deepEqual(service.decide(command), result); assert.equal(Thing.getById(thing.id), null);
    } finally { Thing.clear(); Location.clear(); Region.clear(); }
});

test('location and region public ownership projections omit saved operation journals and source evidence', () => {
    const Ownership = require('../CharacterOwnershipService'); const Presentation = require('../CharacterOwnershipPresentation');
    const Location = require('../Location'); const Region = require('../Region');
    try {
        const region = new Region({ id: 'public-owner-region', name: 'Region', description: 'A region.' });
        const location = new Location({ id: 'public-owner-location', name: 'House', description: 'A house.', regionId: region.id });
        const owner = { id: 'public-owner-player', name: 'Hero', health: 10 };
        const service = new Ownership({ getLocation: id => id === location.id ? location : null, getRegion: id => id === region.id ? region : null, getCharacter: id => id === owner.id ? owner : null });
        for (const [kind, targetId] of [['location', location.id], ['region', region.id]]) {
            service.commit(service.prepareGain({ targetKind: kind, targetId, recipientCharacterId: owner.id, operationId: `private-${kind}`, source: { source: 'quest', reason: 'Private evidence', passage: 'Secret passage' } }));
        }
        const opts = { findCharacter: id => id === owner.id ? owner : null };
        const publicLocation = Presentation.location({ region: {}, stubMetadata: { characterOwnership: region.characterOwnership } }, location, { region, ...opts });
        const publicRegion = Presentation.region({}, region, opts);
        for (const projection of [publicLocation.characterOwnership, publicLocation.regionCharacterOwnership, publicLocation.region.characterOwnership, publicLocation.stubMetadata.characterOwnership, publicRegion.characterOwnership]) {
            assert.equal(projection.ownerCharacterId, owner.id); assert.equal(projection.ownerDisplay.name, 'Hero');
            assert.equal('operations' in projection, false); assert.equal('lastChange' in projection, false); assert.doesNotMatch(JSON.stringify(projection), /Private evidence|Secret passage/);
        }
        assert.equal(location.toJSON().characterOwnership.operations['private-location'].source.passage, 'Secret passage');
        assert.equal(region.toJSON().characterOwnership.operations['private-region'].source.reason, 'Private evidence');
    } finally { Location.clear(); Region.clear(); }
});

test('deleting terminal awarding quest preserves strict historical row without recreating entitlement', () => {
    const mutation = { prepareCreate(data) { const value = structuredClone(data); return { candidate: { ...value, toJSON() { return structuredClone(value); } } }; } };
    const player = { id: 'delete-player' }, quest = { id: 'delete-quest', rewardLargeItems: [], largeItemDeliveries: {} }; let quests = [quest];
    const service = new Large({ getPlayer: id => id === player.id ? player : null, listQuests: () => quests, thingMutationService: mutation, now: () => '2026-01-01T00:00:00.000Z' });
    quest.rewardLargeItems = Large.normalizeRewardLargeItems([{ id: 'quest_large_item_reward_delete_test', name: 'Bench', description: 'A bench.', prepared: { name: 'Bench', description: 'A bench.', thingType: 'scenery', level: 1, rarity: 'common' } }], { thingMutationService: mutation });
    const [pending] = service.upsertEntitlements({ player, quest, parentId: 'parent', locationId: 'source' });
    service.attachChatEntry(pending.id, { player, chatEntryId: 'row', parentId: 'parent', locationId: 'source' });
    assert.throws(() => service.forgetQuest(quest, { player }), { code: 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' });
    assert.equal(service.index.size, 1);
    const terminal = service.decide({ deliveryId: pending.id, player, decision: 'declined', revision: 0, runtimeGeneration: 0 });
    const row = { id: 'row', type: 'quest-large-item-delivery', deliveryId: pending.id, parentId: 'parent', locationId: 'source', metadata: { deliveryId: pending.id, delivery: terminal } };
    service.forgetQuest(quest, { player });
    assert.throws(() => service.reconcileChat({ player, entries: [row] }), /live awarding quest/);
    quests = [];
    assert.deepEqual(service.reconcileChat({ player, entries: [row] }), [terminal]);
    assert.equal(service.index.size, 0); assert.deepEqual(service.listPending(player), []);
    assert.throws(() => service.get(pending.id, player), /not an entitlement/);
    assert.throws(() => service.decide({ deliveryId: pending.id, player, decision: 'declined' }), /not an entitlement/);
    const orphanPending = structuredClone(row); orphanPending.metadata.delivery.status = 'pending';
    assert.throws(() => service.reconcileChat({ player, entries: [orphanPending] }), /orphan pending/);
    const badResult = structuredClone(row); badResult.metadata.delivery.result.playerId = 'other';
    assert.throws(() => service.reconcileChat({ player, entries: [badResult] }), /playerId/);
});

test('full discrete favor refill preserves capacity and does not consume owned ammunition', () => {
    const Thing = require('../Thing'); const Charge = require('../ItemChargeService'); const effects = require('../FactionFavorEffectRegistry');
    try {
        const weapon = new Thing({ name: 'Rifle', description: 'A rifle.', thingType: 'item', chargePool: { mode: 'discrete', amount: 1, capacity: 5, unit: 'rounds', ammoType: 'round' } });
        const ammo = new Thing({ name: 'Rounds', description: 'Spare ammunition.', thingType: 'item', ammoType: 'round', count: 3 });
        const player = { id: 'discrete-refill-player', hasInventoryItem: id => [weapon.id, ammo.id].includes(id) && !!Thing.getById(id) };
        const handler = effects.get('refill-item'), effect = effects.normalize({ type: 'refill-item', params: { mode: 'full' } });
        const context = { player, itemId: weapon.id, operationId: 'full-discrete-refill' };
        const result = handler.apply(effect, handler.prepare(effect, context), context);
        assert.equal(weapon.chargePool.amount, 5); assert.equal(weapon.chargePool.capacity, 5); assert.equal(ammo.count, 3);
        assert.equal(result.details.chargeReceipt.after, 5);
        assert.equal(result.details.chargeReceipt.mutationId, `${result.details.chargeReceipt.operationId}:charge:${weapon.id}`);
    } finally { Thing.clear(); Charge.clear(); }
});
