'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Persistence = require('../RewardStatePersistence');
const Individual = require('../IndividualFavor');
const Identity = require('../FavorIdentityRegistry');

test('legacy missing reward fields normalize empty without changing live state', () => {
    const before = Persistence.capture(); const identities = Identity.snapshot();
    const result = Persistence.validate({});
    assert.deepEqual(result.individualFavors, { version: 1, definitions: [] });
    assert.deepEqual(result.favorActivations, { version: 1, activations: [] });
    assert.deepEqual(result.favorGrants.receipts, []);
    assert.deepEqual(Persistence.capture(), before); assert.deepEqual(Identity.snapshot(), identities);
});

test('malformed sidefile reports path and cause without clearing current world', () => {
    const before = Persistence.capture(); const dir = fs.mkdtempSync(path.join(process.cwd(), 'tmp', 'reward-state-'));
    try {
        const target = path.join(dir, 'individual-favors.json'); fs.writeFileSync(target, '{invalid');
        assert.throws(() => Persistence.read(dir), error => error.message.includes(target) && error.cause instanceof SyntaxError);
        assert.deepEqual(Persistence.capture(), before);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('saved cross-provider favor collision fails preflight without replacing reservations', () => {
    const before = Identity.snapshot();
    const individual = Individual.normalize({ id: 'favor_collision_state', providerCharacterId: 'npc1', providerIdentity: { name: 'Healer' }, name: 'Aid', shortDescription: 'Aid.', description: 'Help.', cooldownMinutes: 10, presence: 'anywhere' });
    const serialized = { individualFavors: { version: 1, definitions: [individual] }, factions: { f1: { id: 'f1', name: 'Guild', reputationTiers: [{ threshold: 20 }], favors: [{ id: individual.id, name: 'Aid', shortDescription: 'Aid.', description: 'Help.', availability: { kind: 'reputation', minThreshold: 20 }, cooldownMinutes: 10, presence: 'anywhere' }] } } };
    assert.throws(() => Persistence.validate(serialized), /conflicts.*factions\.f1.*individualFavors/);
    assert.deepEqual(Identity.snapshot(), before);
});

test('native Utils save files and hydration retain individual favor catalogue', async () => {
    require('../LLMClient');
    const Globals = require('../Globals'); const Player = require('../Player'); const Thing = require('../Thing'); const Region = require('../Region'); const Location = require('../Location'); const Faction = require('../Faction'); const Utils = require('../Utils');
    const { createTempDefsDir, withStandardTestConfig } = require('./helpers/needBarFixtures');
    const { createHydrationContext, createSceneSummariesStub } = require('./helpers/locationFixtures');
    const Events = require('../Events'); const LLMClient = require('../LLMClient'); const TechniqueService = require('../TechniqueService'); const TechniqueRewards = require('../QuestTechniqueRewards');
    const old = { base: Globals.baseDir, config: Globals.config, scene: Globals.sceneSummaries, player: Globals.currentPlayer, deps: Events._deps, chatCompletion: LLMClient.chatCompletion, logPrompt: LLMClient.logPrompt, emit: Globals.emitToClient };
    const base = createTempDefsDir({ prefix: 'reward-persistence-defs-' }); const dir = fs.mkdtempSync(path.join(process.cwd(), 'tmp', 'reward-save-'));
    try {
        Globals.baseDir = base; Globals.config = withStandardTestConfig(old.config); Globals.sceneSummaries = createSceneSummariesStub(); Player.reloadDefinitionCaches({ refreshInstances: false });
        const actor = new Player({ id: 'save-reward-actor', name: 'Hero', description: 'A hero.' }); Globals.currentPlayer = actor;
        const favor = Individual.set({ id: 'favor_save_reward_test', providerCharacterId: actor.id, providerIdentity: { name: actor.name }, name: 'Aid', shortDescription: 'Aid.', description: 'A service.', cooldownMinutes: 10, presence: 'anywhere' });
        const Grants = require('../IndividualFavorGrants');
        const grantContext = { player: actor, providerKind: 'individual', operationId: 'save-grant-operation', source: { reason: 'Repeatable help.' }, findActorById: id => id === actor.id ? actor : null };
        const command = Grants.prepare({ providerId: actor.id, existingFavor: { favorId: favor.id } }, grantContext);
        const receipt = Grants.commit(command, grantContext);
        const provider = new Player({ id: 'save-reward-provider', name: 'Healer', description: 'A healer.', isNPC: true });
        const FavorService = require('../FavorService');
        const healFavor = Individual.set({ id: 'favor_save_heal_test', providerCharacterId: provider.id, providerIdentity: { name: provider.name }, name: 'Healing', shortDescription: 'Healing.', description: 'Restores health.', cooldownMinutes: 10, presence: 'anywhere', effect: { type: 'heal', params: { magnitude: 'all' } } });
        const refillFavor = Individual.set({ id: 'favor_save_refill_test', providerCharacterId: provider.id, providerIdentity: { name: provider.name }, name: 'Refill', shortDescription: 'Refill.', description: 'Refills a battery.', requiresTarget: true, targetPrompt: 'Select an item.', cooldownMinutes: 10, presence: 'anywhere', effect: { type: 'refill-item', params: { mode: 'amount', amount: 0.3 } } });
        for (const f of [healFavor, refillFavor]) { const c = Grants.prepare({ providerId: provider.id, existingFavor: { favorId: f.id } }, { ...grantContext, findActorById: id => id === actor.id ? actor : id === provider.id ? provider : null, operationId: `grant:${f.id}` }); Grants.commit(c, { ...grantContext, findActorById: id => id === actor.id ? actor : id === provider.id ? provider : null }); }
        const battery = new Thing({ id: 'thing_reward_save_battery', name: 'Battery', description: 'A battery.', thingType: 'item', chargePool: { mode: 'continuous', amount: 0.2, capacity: 1, unit: 'energy' } });
        actor.addInventoryItem(battery); actor.setHealth(Math.max(1, actor.maxHealth - 3));
        const activationDeps = { findActorById: id => id === actor.id ? actor : id === provider.id ? provider : null };
        const healOptions = { request: { providerKind: 'individual', providerId: provider.id, favorId: healFavor.id }, player: actor, worldMinute: 100, deps: activationDeps, operationId: 'activation-save-heal' };
        const refillOptions = { request: { providerKind: 'individual', providerId: provider.id, favorId: refillFavor.id, itemId: battery.id }, player: actor, worldMinute: 100, deps: activationDeps, operationId: 'activation-save-refill' };
        const healed = await FavorService.activate(healOptions); const refilled = await FavorService.activate(refillOptions);
        assert.equal(actor.health, actor.maxHealth); assert.equal(battery.chargePool.amount, 0.5);
        const HealEvents = require('../FavorReceiptEvents'); const healDetails = healed.metadata.healingReceipt; const { DOMParser: HealParser } = require('@xmldom/xmldom');
        const healNode = ({ actorId = actor.id, name = actor.name, amount = healDetails.actualDelta, referenced = true } = {}) => new HealParser().parseFromString(`<healRecover><characterName>${name}</characterName><magnitude>all</magnitude><reason>Healing service.</reason>${referenced ? `<favorReceipt><operationId>${healed.metadata.operationId}</operationId><mutationId>${healDetails.mutationId}</mutationId><actorId>${actorId}</actorId><amount>${amount}</amount></favorReceipt>` : ''}</healRecover>`, 'text/xml').documentElement;
        assert.equal(HealEvents.suppress(healNode()), true);
        assert.throws(() => HealEvents.suppress(healNode({ actorId: 'other' })), /receipt/);
        assert.throws(() => HealEvents.suppress(healNode({ amount: healDetails.actualDelta + 1 })), /receipt/);
        assert.throws(() => HealEvents.suppress(healNode({ name: 'Other' })), /characterName/);
        assert.equal(HealEvents.suppress(healNode({ referenced: false })), false);

        const chargeEvent = require('../ItemChargeEvents'); const { DOMParser } = require('@xmldom/xmldom');
        const chargeReceipt = refilled.metadata.chargeReceipt;
        const node = ({ actorId = actor.id, itemId = battery.id, amount = chargeReceipt.after, reference = true } = {}) => new DOMParser().parseFromString(`<chargeAdjust><actorId>${actorId}</actorId><itemId>${itemId}</itemId><amount>${amount}</amount><reason>Service refill.</reason>${reference ? `<chargeReceipt><operationId>${chargeReceipt.operationId}</operationId><mutationId>${chargeReceipt.mutationId}</mutationId></chargeReceipt>` : ''}</chargeAdjust>`, 'text/xml').documentElement;
        assert.equal(chargeEvent.suppressReferencedMutation(node(), 'chargeAdjust'), true);
        for (const bad of [{ actorId: 'other' }, { itemId: 'other' }, { amount: 0.4 }]) assert.throws(() => chargeEvent.suppressReferencedMutation(node(bad), 'chargeAdjust'), /differs/);
        assert.equal(chargeEvent.suppressReferencedMutation(node({ reference: false }), 'chargeAdjust'), false);

        const GrantEvents = require('../PropertyRewardEvents'); const Reprocessor = require('../EventReprocessor');
        const grantReceipt = Grants.getReceipt(command.operationId);
        const eventXml = `<events><individualFavor><providerCharacterId>${actor.id}</providerCharacterId><beneficiaryCharacterId>${actor.id}</beneficiaryCharacterId><existingFavor><favorId>${favor.id}</favorId></existingFavor><grantReceipt><operationId>${grantReceipt.operationId}</operationId><requestFingerprint>${grantReceipt.requestFingerprint}</requestFingerprint></grantReceipt></individualFavor><individualFavor><providerCharacterId>${provider.id}</providerCharacterId><beneficiaryCharacterId>${actor.id}</beneficiaryCharacterId><reason>The healer promised further aid.</reason><newFavor><name>Extra Aid</name><shortDescription>Help.</shortDescription><description>Repeatable help.</description><cooldown>1 day</cooldown><presence>anywhere</presence><effect><type>none</type></effect></newFavor></individualFavor></events>`;
        const parsedEvents = GrantEvents.parseRaw(eventXml, 'favor');
        const tinyGrant = Events.parseTinyBrainEventXmlStage(eventXml, { stageId: 'favors', allowedTags: ['individualFavor'] });
        const standardGrant = Events._parseXmlEventCheckResponse(eventXml).structured.parsed.individual_favor;
        assert.deepEqual(standardGrant, parsedEvents);
        assert.deepEqual(Events._parseXmlEventCheckResponse(`<events>${tinyGrant.value.xml}</events>`).structured.parsed.individual_favor, parsedEvents);
        assert.throws(() => Events.parseTinyBrainEventXmlStage(eventXml, { sectionKind: 'between', stageId: 'favors', allowedTags: ['individualFavor'] }), /not allowed|not permitted|section/i);
        const oldEmit = Globals.emitToClient; Globals.emitToClient = () => {};
        try {
            const pass = { sourceEntryId: 'grant-event-source', eventSectionKind: 'current' }; const eventContext = { player: actor };
            const changes = Reprocessor.runPass(pass, () => GrantEvents.applyIndividualFavors(parsedEvents, eventContext));
            assert.equal(changes.length, 1); assert.equal(changes[0].favorName, 'Extra Aid');
            const bad = structuredClone(parsedEvents[0]); bad.providerCharacterId = provider.id;
            assert.throws(() => Reprocessor.runPass({ sourceEntryId: 'grant-event-bad' }, () => GrantEvents.applyIndividualFavors([bad], { player: actor })), /exact committed provider/);
        } finally { Globals.emitToClient = oldEmit; }
        const Quest = require('../Quest'); const Large = require('../QuestLargeItemRewardService');
        const region = new Region({ id: 'reward-save-region', name: 'Region', description: 'A region.' });
        const location = new Location({ id: 'reward-save-location', name: 'Workshop', description: 'A workshop.', regionId: region.id }); region.addLocation(location.id);
        actor.setLocation(location);
        TechniqueService.reset(); TechniqueService.addDiscipline({ id: 'discipline_save_mixed', name: 'Way', description: 'A way.', publicAccess: true });
        TechniqueService.addDefinition({ id: 'technique_save_mixed', disciplineId: 'discipline_save_mixed', name: 'Mend', description: 'Mend.', semanticKey: 'save-mixed-mend', aliases: [], provenance: { kind: 'training', reason: 'Fixture.' }, revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'heal', kind: 'healing', amount: 2 }] }] }, { actor, origin: 'editor' });
        const benefit = TechniqueRewards.prepare({ id: 'quest_reward_benefit_save_mixed', type: 'technique-learn', targetId: 'technique_save_mixed' }, { player: actor });
        const reward = Large.normalizeRewardLargeItems([{ id: 'quest_large_item_reward_save_test', name: 'Bench', description: 'A bench.', prepared: { name: 'Bench', description: 'A bench.', thingType: 'scenery', rarity: 'common', level: 2 } }])[0];
        const faction = new Faction({ id: 'reward-save-faction', name: 'Guild', description: 'A guild.', favors: [{ id: 'favor_save_faction', name: 'Guild Service', shortDescription: 'Service.', description: 'A service.', availability: { kind: 'quest-grant' }, cooldownMinutes: 10, presence: 'anywhere' }] });
        const FavorFaction = require('../QuestFactionFavorRewards'); const FavorIndividual = require('../QuestIndividualFavorRewards'); const Property = require('../QuestPropertyRewards'); const Ownership = require('../CharacterOwnershipService');
        const findActor = id => id === actor.id ? actor : id === provider.id ? provider : null;
        const favorContext = { player: actor, findActorById: findActor, findFactionById: id => id === faction.id ? faction : null };
        const factionBenefit = FavorFaction.prepare({ id: 'benefit_save_faction', factionId: faction.id, existingFavor: { favorId: 'favor_save_faction' } }, favorContext);
        const generated = Events._resolveQuestRewardBenefits([{ id: 'benefit_generated_faction', type: 'faction-favor', factionId: faction.id, existingFavor: { favorId: 'favor_save_faction' } }], { player: actor });
        assert.equal(generated[0].targetId, 'favor_save_faction');
        assert.equal(FavorFaction.preview(factionBenefit).providerName, 'Guild');
        assert.throws(() => FavorIndividual.prepare({ providerCharacterId: provider.id, existingFavor: { favorId: healFavor.id } }, favorContext), /reason/);
        const individualBenefit = FavorIndividual.prepare({ id: 'benefit_save_individual', providerCharacterId: provider.id, existingFavor: { favorId: healFavor.id }, reason: 'The healer promised repeatable aid.' }, favorContext);
        assert.equal(FavorIndividual.preview(individualBenefit).providerName, 'Healer');
        const registry = require('../QuestRewardBenefitRegistry').questRewardBenefitRegistry;
        assert.throws(() => registry.normalizeAll([individualBenefit, { ...individualBenefit, id: 'benefit_duplicate_same_favor' }]), /duplicate.*provider\/favor\/beneficiary/);
        const ownership = new Ownership({ getLocation: id => id === location.id ? location : null, getCharacter: findActor });
        const routes = {}; const savedReconcile = Globals.reconcileLargeItemDeliveryChat, savedGuard = Globals.assertNoPendingLargeItemDelivery;
        const apiScope = { app: { get: () => {}, post: (route, handler) => { routes[route] = handler; } }, currentPlayer: actor, characterOwnershipService: { getCharacter: findActor }, questLargeItemRewardService: { getRuntimeGeneration: () => 0 }, factions: new Map([[faction.id, faction]]), players: new Map([[actor.id, actor], [provider.id, provider]]), chatHistory: [], assertRewardGameplayCurrent: () => {} };
        try {
            require('../QuestRewardApi').register(apiScope, { withMutation: handler => handler });
            let response; const res = { status(code) { this.code = code; return this; }, json(value) { response = value; return this; } };
            await routes['/api/quests/reward-benefits/prepare']({ body: { type: 'faction-favor', factionId: faction.id, existingFavor: { favorId: 'favor_save_faction' } } }, res);
            assert.equal(response.success, true); assert.equal(response.preview.providerName, 'Guild');
        } finally { Globals.reconcileLargeItemDeliveryChat = savedReconcile; Globals.assertNoPendingLargeItemDelivery = savedGuard; }
        const propertyBenefit = Property.prepareEntry({ id: 'benefit_save_property', type: 'property', subtype: 'location', targetId: location.id, recipientCharacterId: actor.id, label: 'Workshop' }, { player: actor, ownershipService: ownership, questId: 'reward-save-quest' });
        const quest = new Quest({ id: 'reward-save-quest', name: 'Workshop', originLocationLevel: 1, relativeLevel: 0, objectives: ['Done'], rewardCurrency: 10, rewardBenefits: [benefit, factionBenefit, propertyBenefit, individualBenefit], rewardLargeItems: [reward] });
        actor.addQuest(quest);
        const largeBefore = new Large({ getPlayer: id => id === actor.id ? actor : null, listQuests: () => [quest] });
        Events._deps = { ...(old.deps || {}), questLargeItemRewardService: largeBefore, findActorById: findActor, findFactionById: id => id === faction.id ? faction : null, characterOwnershipService: ownership, promptEnv: { render: () => '<prompt/>' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generation' }), prepareBasePromptContext: async () => ({}) };
        Globals.emitToClient = () => {};
        LLMClient.chatCompletion = async () => 'The rewards are available.'; LLMClient.logPrompt = () => {};
        actor.setFactionStanding(faction.id, -50); actor.recordFavorUse(factionBenefit.targetId, 9);
        Globals.config = { ...Globals.config, faction_favors: { ...(Globals.config?.faction_favors || {}), enabled: false } };
        const beforeCurrency = actor.getCurrency();
        const completion = { player: actor, followupQueue: [], followupResults: [] };
        const providerHealth = provider.health; provider.setHealth(0);
        await Events.processQuestObjectiveCompletionEntries([{ questIndex: 1, objectiveIndex: 1, statusReason: 'Done.' }], completion);
        assert.equal(quest.rewardClaimed, false); assert.ok(actor.getFactionFavorGrant(factionBenefit.targetId)); assert.equal(location.ownerCharacterId, actor.id);
        assert.equal(actor.getCurrency(), beforeCurrency); assert.ok(completion.questCompletionErrors.length);
        quest.appliedRewardBenefitIds = quest.appliedRewardBenefitIds.filter(id => id !== factionBenefit.id);
        delete quest.rewardBenefitResults[factionBenefit.id];
        provider.setHealth(providerHealth);
        await Events.processQuestObjectiveCompletionEntries([{ questIndex: 1, objectiveIndex: 1, statusReason: 'Done.' }], completion);
        assert.equal(quest.rewardClaimed, true); assert.equal(actor.getCurrency(), beforeCurrency + 10);
        assert.equal(actor.getFactionStanding(faction.id), -50); assert.equal(actor.getFavorUsage(factionBenefit.targetId).lastUsedWorldMinute, 9);
        assert.deepEqual(new Set(quest.appliedRewardBenefitIds), new Set([benefit.id, factionBenefit.id, propertyBenefit.id, individualBenefit.id])); assert.ok(quest.rewardBenefitResults[factionBenefit.id]); assert.equal(actor.techniques[0].techniqueId, benefit.targetId);
        const [pending] = largeBefore.listPending(actor); assert.ok(pending);
        await Events.processQuestObjectiveCompletionEntries([{ questIndex: 1, objectiveIndex: 1 }], completion);
        assert.equal(actor.getCurrency(), beforeCurrency + 10); assert.equal(largeBefore.listPending(actor).length, 1);

        const serialized = Utils.serializeGameState({ currentPlayer: actor, players: new Map([[actor.id, actor], [provider.id, provider]]), gameLocations: new Map([[location.id, location]]), regions: new Map([[region.id, region]]), things: new Map([[battery.id, battery]]), factions: new Map([[faction.id, faction]]), captureItemCatalogue: false });
        await Utils.writeSerializedGameState(dir, serialized);
        const loaded = Utils.loadSerializedGameState(dir); assert.deepEqual(loaded.individualFavors.definitions[0], favor);
        const context = createHydrationContext();
        const largeAfter = new Large({ getPlayer: id => context.players.get(id), listPlayers: () => [...context.players.values()], getLocation: id => context.gameLocations.get(id), listLocations: () => [...context.gameLocations.values()], getRegion: id => context.regions.get(id), listRegions: () => [...context.regions.values()] });
        Utils.hydrateGameState(loaded, { ...context, questLargeItemRewardService: largeAfter });
        assert.deepEqual(Individual.get(favor.id), favor); assert.ok(context.players.get(actor.id));
        assert.deepEqual(Grants.getReceipt(command.operationId).result, receipt);
        assert.ok(context.players.get(actor.id).getIndividualFavorGrant(favor.id));
        const restored = context.players.get(actor.id), restoredBattery = context.things.get(battery.id);
        assert.equal(restored.getFavorUsage(healFavor.id).lastUsedWorldMinute, 100); assert.equal(restored.getFavorUsage(refillFavor.id).lastUsedWorldMinute, 100);
        assert.equal(restoredBattery.chargePool.amount, 0.5);
        context.players.delete(provider.id);
        assert.equal(FavorIndividual.preview(individualBenefit).providerName, 'Healer');
        assert.equal(FavorFaction.preview(factionBenefit).providerName, 'Guild');
        Individual.remove(healFavor.id, { actors: [restored] }); Individual.remove(refillFavor.id, { actors: [restored] });
        restored.setHealth(Math.max(1, restored.health - 1)); restoredBattery.chargePool = { ...restoredBattery.chargePool, amount: 0.1 };
        const healthAfterRevocation = restored.health;
        assert.deepEqual(await FavorService.activate({ ...healOptions, player: restored, deps: { findActorById: () => null } }), healed);
        assert.equal(restored.health, healthAfterRevocation);
        assert.deepEqual(await FavorService.activate({ ...refillOptions, player: restored, deps: { findActorById: () => null } }), refilled);
        assert.equal(restoredBattery.chargePool.amount, 0.1);

        const savedQuest = context.players.get(actor.id).getQuestById(quest.id);
        assert.equal(savedQuest.rewardClaimed, true); assert.deepEqual(new Set(savedQuest.appliedRewardBenefitIds), new Set([benefit.id, factionBenefit.id, propertyBenefit.id, individualBenefit.id]));
        assert.equal(context.players.get(actor.id).getCurrency(), beforeCurrency + 10); assert.equal(context.players.get(actor.id).techniques[0].techniqueId, benefit.targetId);
        assert.equal(context.gameLocations.get(location.id).ownerCharacterId, actor.id);
        assert.ok(context.players.get(actor.id).getFactionFavorGrant(factionBenefit.targetId));
        assert.equal(largeAfter.listPending(context.players.get(actor.id))[0].id, pending.id);
        assert.equal(largeAfter.pendingGateDetails(context.players.get(actor.id)).code, 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED');
    } finally {
        Globals.emitToClient = old.emit; Events._deps = old.deps; LLMClient.chatCompletion = old.chatCompletion; LLMClient.logPrompt = old.logPrompt; TechniqueService.reset();
        Persistence.clear(); Player.clearRuntimeRegistries(); Thing.clear(); Location.clear(); Region.clear(); Faction.clear();
        Globals.baseDir = old.base; Globals.config = old.config; Globals.sceneSummaries = old.scene; Globals.currentPlayer = old.player; Player.reloadDefinitionCaches({ refreshInstances: false });
        fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('accepted favor activation anchor validates before live state changes', () => {
    const Favor = require('../FavorService'), Grants = require('../IndividualFavorGrants');
    const request = Favor.normalizeActivationRequest({ favorId: 'favor_anchor', providerKind: 'individual', providerId: 'provider' });
    const anchor = { requestId: 'request1', playerId: 'player1', operationId: 'activation1', request, requestFingerprint: Grants.fingerprint({ playerId: 'player1', request }) };
    const saved = { chatHistory: [{ id: 'entry1', metadata: { favorActivationOperation: anchor } }] };
    const before = Persistence.capture(), identities = Identity.snapshot();
    assert.doesNotThrow(() => Persistence.validate(saved));
    const invalid = structuredClone(saved); invalid.chatHistory[0].metadata.favorActivationOperation.request.favorId = 'forged';
    assert.throws(() => Persistence.validate(invalid), /requestFingerprint/);
    assert.deepEqual(Persistence.capture(), before); assert.deepEqual(Identity.snapshot(), identities);
});
