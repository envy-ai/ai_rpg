'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals');
const Player = require('../Player');
const Quest = require('../Quest');
const Service = require('../TechniqueService');
const Rewards = require('../QuestTechniqueRewards');
const { createTempDefsDir, withStandardTestConfig } = require('./helpers/needBarFixtures');
const fs = require('node:fs');

test('quest learning bypasses acquisition gates, adds private access, and replays committed receipt without regranting', () => {
    const old = { player: Globals.currentPlayer, base: Globals.baseDir, config: Globals.config };
    const dir = createTempDefsDir({ prefix: 'quest-technique-' });
    try {
        Globals.baseDir = dir; Globals.config = withStandardTestConfig(old.config); Player.reloadDefinitionCaches({ refreshInstances: false });
        Service.reset(); Player.clearRuntimeRegistries();
        const actor = new Player({ id: 'quest-tech-actor', name: 'Hero', description: 'A hero.' }); Globals.currentPlayer = actor;
        Service.addDiscipline({ id: 'discipline-quest-test', name: 'Secret Way', description: 'A secret.', publicAccess: false });
        Service.addDefinition({ id: 'technique-quest-test', disciplineId: 'discipline-quest-test', name: 'Secret Mend', description: 'A healing technique.', semanticKey: 'secret-mend', aliases: [], provenance: { kind: 'training', reason: 'Fixture.' }, revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'heal', kind: 'healing', amount: 3 }], acquisitionRequirements: [{ kind: 'level', minimum: actor.level + 10 }] }] }, { actor, origin: 'editor' });
        assert.throws(() => Service.learn({ operationId: 'ordinary-gated', actor, techniqueId: 'technique-quest-test', provenance: { kind: 'training', reason: 'Fixture.' } }), /access|level/i);
        const entry = Rewards.prepare({ id: 'quest_reward_benefit_quest_test', type: 'technique-learn', targetId: 'technique-quest-test' }, { player: actor });
        const preview = Rewards.preview(entry); assert.equal(preview.techniqueName, 'Secret Mend'); assert.equal('prepared' in preview, false);
        const quest = new Quest({ id: 'quest-tech-test', originLocationLevel: 1, relativeLevel: 0, name: 'Learn', objectives: ['Finish'], rewardBenefits: [entry] });
        const Confirmation = require('../QuestConfirmationManager');
        const manager = new Confirmation();
        const offer = manager.requestConfirmation({ playerId: actor.id, quest: quest.toJSON(), preview: { ...quest.toJSON(), rewardBenefits: [{ id: entry.id, type: 'technique-learn', targetId: 'forged', label: 'Forged' }] } });
        assert.equal(offer.quest.rewardBenefits[0].targetId, entry.targetId);
        assert.equal(offer.quest.rewardBenefits[0].techniqueName, 'Secret Mend');
        assert.equal('prepared' in offer.quest.rewardBenefits[0], false);
        assert.ok(manager.serializePending().some(row => row.quest.rewardBenefits[0].prepared));
        const express = require('express');
        const scope = { app: express(), currentPlayer: actor, characterOwnershipService: {}, questLargeItemRewardService: { getRuntimeGeneration: () => 0 }, players: new Map(), factions: new Map(), chatHistory: [] };
        const previousReconcile = Globals.reconcileLargeItemDeliveryChat, previousGuard = Globals.assertNoPendingLargeItemDelivery;
        try {
            require('../QuestRewardApi').register(scope, { withMutation: handler => handler });
            const publicBenefit = offer.quest.rewardBenefits[0];
            const [merged] = scope.resolveQuestRewardBenefitsInput([{ ...publicBenefit, label: 'Edited label' }], quest);
            assert.equal(merged.label, 'Edited label'); assert.deepEqual(merged.prepared, entry.prepared);
            assert.throws(() => scope.resolveQuestRewardBenefitsInput([{ ...publicBenefit, targetId: 'forged' }], quest), /prepared promise/);
        } finally { Globals.reconcileLargeItemDeliveryChat = previousReconcile; Globals.assertNoPendingLargeItemDelivery = previousGuard; }

        actor.addQuest(quest);
        assert.throws(() => Service.applyQuestReward({ actor, quest, entry }), /completed quest/);
        quest.objectives[0].completed = true;
        const impostor = new Player({ id: 'quest-tech-impostor', name: 'Other', description: 'Other.' });
        assert.throws(() => Service.applyQuestReward({ actor: impostor, quest, entry }), /canonical current player/);
        const receipt = Service.applyQuestReward({ actor, quest, entry });
        assert.deepEqual(quest.appliedRewardBenefitIds, []);
        assert.throws(() => Rewards.assertEditable([entry], [{ ...entry, targetId: 'changed' }], { player: actor, quest, techniqueService: Service }), /mechanically committed/);
        const learned = structuredClone(actor.techniques);
        assert.equal(actor.techniques.length, 1); assert.equal(actor.disciplineAccess.length, 1);
        actor.setDisciplineAccess([]); actor.setTechniques([]);
        assert.deepEqual(Service.applyQuestReward({ actor, quest, entry }), receipt);
        assert.equal(actor.techniques.length, 0); assert.equal(actor.disciplineAccess.length, 0);
        const context = { player: actor, quest, techniqueService: Service };
        assert.deepEqual(Rewards.apply(entry, context), receipt); assert.equal(quest.rewardBenefitResults[entry.id].operation.operationId, receipt.operationId);
        actor.setTechniques(learned);
        const second = Rewards.prepare({ id: 'quest_reward_benefit_quest_test_2', type: 'technique-learn', targetId: 'technique-quest-test' }, { player: actor });
        const secondQuest = new Quest({ id: 'quest-tech-test-2', originLocationLevel: 1, relativeLevel: 0, name: 'Learn again', objectives: ['Finish'], rewardBenefits: [second] });
        actor.addQuest(secondQuest); secondQuest.objectives[0].completed = true;
        const before = structuredClone(actor.techniques);
        const originalSetAccess = actor.setDisciplineAccess;
        let injectFailure = true;
        actor.setDisciplineAccess = function (value) {
            originalSetAccess.call(this, value);
            if (injectFailure) { injectFailure = false; throw new Error('injected access write failure'); }
        };
        try {
            assert.throws(() => Service.applyQuestReward({ actor, quest: secondQuest, entry: second }), /injected access write failure/);
            assert.deepEqual(actor.techniques, before); assert.deepEqual(actor.disciplineAccess, []);
            assert.equal(Service.getReceipt(Rewards.operationId(secondQuest, second, actor)), null);
        } finally { actor.setDisciplineAccess = originalSetAccess; }
        const secondReceipt = Service.applyQuestReward({ actor, quest: secondQuest, entry: second });
        assert.deepEqual(actor.techniques, before); assert.equal(actor.disciplineAccess.length, 1);
        assert.equal(secondReceipt.questRewardResult.display.technique.alreadyLearned, true);
        const upgrade = Rewards.prepare({ id: 'quest_reward_benefit_upgrade_test', type: 'technique-upgrade', targetId: 'technique-quest-test', customChange: { kind: 'effect-magnitude', effectId: 'heal', amount: 4 } }, { player: actor });
        assert.throws(() => Rewards.prepare({ type: 'technique-upgrade', targetId: 'technique-quest-test', customChange: { kind: 'effect-magnitude', effectId: 'heal', amount: 3 } }, { player: actor }), /strictly increase/);
        const staleUpgrade = Rewards.prepare({ id: 'quest_reward_benefit_stale_test', type: 'technique-upgrade', targetId: 'technique-quest-test', customChange: { kind: 'effect-magnitude', effectId: 'heal', amount: 5 } }, { player: actor });
        const upgradeQuest = new Quest({ id: 'quest-tech-upgrade', originLocationLevel: 1, relativeLevel: 0, name: 'Improve', objectives: ['Finish'], rewardBenefits: [upgrade] });
        actor.addQuest(upgradeQuest); upgradeQuest.objectives[0].completed = true;
        const upgraded = Service.applyQuestReward({ actor, quest: upgradeQuest, entry: upgrade });
        assert.equal(actor.techniques[0].mechanics.effects[0].amount, 4);
        assert.throws(() => Rewards.resolveUpgrade(actor, staleUpgrade), /baseFingerprint.*stale/);
        assert.equal(upgraded.questRewardResult.display.technique.before.effects[0].amount, 3);
        assert.equal(upgraded.questRewardResult.display.technique.after.effects[0].amount, 4);
        assert.deepEqual(Service.applyQuestReward({ actor, quest: upgradeQuest, entry: upgrade }), upgraded);
        Service.addDiscipline({ id: 'discipline-quest-secondary', name: 'Second Secret Way', description: 'Another tradition.', publicAccess: false });
        const shared = Rewards.prepare({ id: 'quest_reward_shared', type: 'technique-learn', targetId: 'technique-quest-test', disciplineId: 'discipline-quest-secondary' }, { player: actor });
        const savedShared = JSON.parse(JSON.stringify(shared));
        const sharedQuest = new Quest({ id: 'quest-tech-shared', originLocationLevel: 1, relativeLevel: 0, name: 'Share', objectives: ['Finish'], rewardBenefits: [savedShared] });
        actor.addQuest(sharedQuest); sharedQuest.objectives[0].completed = true;
        const upgradedBeforeShare = structuredClone(actor.techniques);
        const sharedReceipt = Service.applyQuestReward({ actor, quest: sharedQuest, entry: savedShared });
        assert.deepEqual(actor.techniques, upgradedBeforeShare);
        assert.deepEqual(Service.getDefinition('technique-quest-test').disciplineIds, ['discipline-quest-test', 'discipline-quest-secondary']);
        assert.ok(actor.disciplineAccess.some(access => access.disciplineId === 'discipline-quest-secondary'));
        assert.deepEqual(Service.applyQuestReward({ actor, quest: sharedQuest, entry: savedShared }), sharedReceipt);
        assert.deepEqual(actor.techniques, upgradedBeforeShare);
        const candidate = { id: 'technique-detached-quest-test', disciplineId: 'discipline-detached-quest-test', name: 'Detached Ward', description: 'A temporary ward.', semanticKey: 'detached-quest-ward', aliases: [], provenance: { kind: 'discovery', reason: 'Quest discovery.' }, revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'ward', kind: 'buff', status: { name: 'Ward', description: 'A ward.', duration: 1, attributes: [{ attribute: 'strength', modifier: 1 }] } }] }] };
        const candidateDiscipline = { id: 'discipline-detached-quest-test', name: 'Detached Quest Ward', description: 'A warding practice.', publicAccess: false };
        const detached = Rewards.prepare({ id: 'quest_reward_benefit_detached_test', type: 'technique-learn', candidate, candidateDiscipline }, { player: actor });
        assert.deepEqual(detached.prepared.candidate.provenance, candidate.provenance);
        assert.equal(Service.getDefinition(candidate.id), null); assert.equal(Service.getDiscipline(candidateDiscipline.id), null);
        assert.equal(Rewards.preview(detached).detached, true); assert.equal('candidate' in Rewards.preview(detached), false);
        const detachedQuest = new Quest({ id: 'quest-tech-detached', originLocationLevel: 1, relativeLevel: 0, name: 'Discover', objectives: ['Finish'], rewardBenefits: [detached] });
        actor.addQuest(detachedQuest); detachedQuest.objectives[0].completed = true;
        Service.applyQuestReward({ actor, quest: detachedQuest, entry: detached });
        assert.ok(Service.getDefinition(candidate.id)); assert.ok(Service.getDiscipline(candidateDiscipline.id));


    } finally {
        Service.reset(); Player.clearRuntimeRegistries(); Globals.currentPlayer = old.player; Globals.baseDir = old.base; Globals.config = old.config; Player.reloadDefinitionCaches({ refreshInstances: false }); fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('quest generation prepares a novel technique parsed from XML with server-owned provenance', async () => {
    const Events = require('../Events.js');
    const { withTechniqueWorld } = require('./helpers/techniqueIntegrationFixtures');
    await withTechniqueWorld(({ player }) => {
        const xml = `<quest>
            <name>Learn a ward</name>
            <description>Study the hidden ward.</description>
            <relativeLevel>0</relativeLevel>
            <objectives><objective><description>Find the ward.</description></objective></objectives>
            <rewards><xp>0</xp><benefits><techniqueLearn>
                <discipline><disciplineId>discipline-integration</disciplineId><techniques><technique>
                    <candidate>
                        <name>Hidden Ward</name>
                        <description>A short ward.</description>
                        <semanticKey>hidden-ward</semanticKey>
                        <revisions><revision>
                            <target><kind>self</kind></target>
                            <check><kind>automatic</kind></check>
                            <costs/>
                            <effects><effect><id>ward</id><kind>buff</kind><status>
                                <name>Ward</name><description>A ward.</description><duration>1</duration>
                                <attributes><attribute><attribute>strength</attribute><modifier>1</modifier></attribute></attributes>
                            </status></effect></effects>
                        </revision></revisions>
                    </candidate>
                </technique></techniques></discipline>
            </techniqueLearn></benefits></rewards>
        </quest>`;

        const { rewardBenefits } = Events._parseQuestXml(xml);
        assert.equal(Object.hasOwn(rewardBenefits[0].candidate, 'provenance'), false);
        const [prepared] = Events._resolveQuestRewardBenefits(rewardBenefits, { player });
        assert.deepEqual(prepared.prepared.candidate.provenance, {
            kind: 'generation', reason: 'Authored for a quest technique reward.'
        });
        assert.equal(prepared.prepared.candidate.id, prepared.targetId);
        assert.equal(prepared.prepared.disciplineId, 'discipline-integration');
        assert.equal(Service.getDefinition(prepared.targetId), null);
        assert.deepEqual(player.techniques, []);
        assert.throws(
            () => Events._parseQuestXml(xml.replace('<candidate>', '<candidate><provenance><kind>story</kind></provenance>')),
            /candidate\.provenance.*Omit <provenance> from <candidate>/
        );
    });
});

test('managed reward targets one additional selected component after compatible prior improvement', () => {
    const Balance = require('../TechniqueBalancePolicy');
    const actor = { id: 'managed-actor', name: 'Mage', level: 3, getSkills: () => new Map([['Spellcasting', 3]]), getSkillValue: () => 3, getAttributeNames: () => ['Strength'], getAttributeModifier: () => 2, getNeedBars: () => [{ id: 'mana', min: 0, max: 1000, value: 1000, paymentDirection: 'decrease' }] };
    const common = { skillName: 'Spellcasting', resourceProfileId: 'mana', statusStatKind: 'attribute', statusStatName: 'Strength', statusName: 'Focus', statusDescription: 'Changes strength.' };
    const mechanics = Balance.compileComponentsRecipe({ proposal: { components: [{ ...common, kind: 'buff', effectId: 'buff', statusModifierKind: 'fixed' }, { ...common, kind: 'debuff', effectId: 'debuff', statusModifierKind: 'percent' }] }, actor, revision: { target: { kind: 'area' }, check: { kind: 'skill', skill: 'Spellcasting', difficulty: 'Easy' } } });
    const learned = { techniqueId: 'technique_managed_reward', definitionRevision: 1, personalRevision: 1, mechanics };
    actor.techniques = [learned];
    const service = { getDefinition: () => ({ id: learned.techniqueId, disciplineId: 'discipline_managed_reward', name: 'Focus', description: 'A focus.' }), getDiscipline: () => ({ id: 'discipline_managed_reward', name: 'Focus' }), validateQuestReward: () => {} };
    assert.throws(() => Rewards.prepare({ type: 'technique-upgrade', targetId: learned.techniqueId, improvement: { stepId: 'statusPower' } }, { player: actor, techniqueService: service }), /effectId/);
    const entry = Rewards.prepare({ id: 'quest_reward_benefit_managed_test', type: 'technique-upgrade', targetId: learned.techniqueId, improvement: { stepId: 'statusPower', effectId: 'debuff' } }, { player: actor, techniqueService: service });
    const prior = Balance.compilePersonalImprovement({ learned, actor, proposal: { stepId: 'statusPower', effectId: 'debuff' } });
    learned.mechanics = prior; learned.personalRevision = prior.revision;
    const additional = Rewards.resolveUpgrade(actor, entry).revision;
    assert.deepEqual(additional.effects[0], require('../Technique').normalizeRevision(prior).effects[0]);
    assert.deepEqual(prior.effects[1].status.attributes, [{ attribute: 'Strength', percentModifier: -10 }]);
    assert.deepEqual(additional.effects[1].status.attributes, [{ attribute: 'Strength', percentModifier: -15 }]);
    assert.deepEqual(additional.costs, prior.costs);
});

test('native managed quest upgrades commit selected effect twice and validate saved receipts', async () => {
    const { withTechniqueWorld, definition, provenance } = require('./helpers/techniqueIntegrationFixtures');
    await withTechniqueWorld(async ({ player }) => {
        const common = { skillName: 'Spellcasting', resourceProfileId: 'mana', statusStatKind: 'attribute', statusStatName: 'strength', statusName: 'Focus', statusDescription: 'Changes strength.' };
        const id = 'technique_managed_quest_native';
        Service.addDefinition(definition(id, { revision: 1, target: { kind: 'area' }, check: { kind: 'skill', skill: 'Spellcasting', difficulty: 'Easy' }, recipe: { recipeId: 'standard-components', components: [{ ...common, kind: 'buff', effectId: 'buff', statusModifierKind: 'fixed' }, { ...common, kind: 'debuff', effectId: 'debuff', statusModifierKind: 'percent' }] } }), { actor: player, origin: 'automatic' });
        Service.learn({ operationId: 'native-managed-learn', actor: player, techniqueId: id, provenance });
        const routes = {}; const oldReconcile = Globals.reconcileLargeItemDeliveryChat, oldGuard = Globals.assertNoPendingLargeItemDelivery;
        const scope = { app: { get: (route, handler) => { routes[route] = handler; }, post: () => {} }, currentPlayer: player, characterOwnershipService: { listLocations: () => [], listRegions: () => [] }, questLargeItemRewardService: { getRuntimeGeneration: () => 0 }, players: new Map([[player.id, player]]), factions: new Map(), chatHistory: [] };
        try {
            require('../QuestRewardApi').register(scope, { withMutation: handler => handler });
            let payload; await routes['/api/quests/reward-benefit-options']({}, { json: value => { payload = value; } });
            assert.ok(payload.techniques.find(row => row.id === id).upgrade.steps.some(step => step.id === 'statusPower'));
        } finally { Globals.reconcileLargeItemDeliveryChat = oldReconcile; Globals.assertNoPendingLargeItemDelivery = oldGuard; }

        const proposal = benefitId => Rewards.prepare({ id: benefitId, type: 'technique-upgrade', targetId: id, improvement: { stepId: 'statusPower', effectId: 'debuff' } }, { player });
        const first = proposal('quest_reward_benefit_managed_native_1'), second = proposal('quest_reward_benefit_managed_native_2');
        const makeQuest = (qid, benefit) => { const quest = new Quest({ id: qid, name: qid, originLocationLevel: 1, relativeLevel: 0, objectives: ['Done'], rewardBenefits: [benefit] }); quest.objectives[0].completed = true; player.addQuest(quest); return quest; };
        const q1 = makeQuest('managed-quest-1', first), q2 = makeQuest('managed-quest-2', second);
        const before = structuredClone(player.techniques[0].mechanics);
        const r1 = Service.applyQuestReward({ actor: player, quest: q1, entry: first });
        const r2 = Service.applyQuestReward({ actor: player, quest: q2, entry: second });
        const learned = player.techniques[0];
        assert.equal(learned.revisionHistory.length, 2); assert.deepEqual(learned.mechanics.effects[0], before.effects[0]);
        assert.equal(learned.mechanics.effects[1].status.attributes[0].percentModifier, -15);
        assert.equal(r1.questRewardResult.display.technique.improvement.effectId, 'debuff');
        assert.equal(r2.questRewardResult.display.technique.before.effects[1].status.attributes[0].percentModifier, -10);
        assert.equal(r2.questRewardResult.display.technique.after.effects[1].status.attributes[0].percentModifier, -15);
        const saved = Service.toJSON(); Service.validateState(saved, { actors: [player.toJSON()], things: [] });
        Service.reset(); Service.hydrate(saved); assert.deepEqual(Service.getReceipt(r2.operationId), r2);
        assert.deepEqual(Service.applyQuestReward({ actor: player, quest: q2, entry: second }), r2);
        assert.equal(player.techniques[0].revisionHistory.length, 2);
    }, { includeMana: true });
});
