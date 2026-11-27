'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Thing = require('../Thing.js');
const Technique = require('../Technique.js');
const TechniqueFormulaVariables = require('../public/js/technique-formula-variables.js');
const TechniqueService = require('../TechniqueService.js');
const { registerTechniqueApiRoutes } = require('../TechniqueApi.js');
const { parseGeneratedNpcTechniques, applyGeneratedNpcTechniques } = require('../GeneratedNpcTechniques.js');
const TechniquePrompt = require('../TechniquePrompt.js');
const TechniqueEvents = require('../TechniqueEvents.js');
const ThingMutationService = require('../ThingMutationService.js');
const Utils = require('../Utils.js');
const { getTechniqueRuntimeFingerprint } = require('../TechniqueRuntimeState.js');
const { resolveActionIconTarget } = require('../ActionIconTarget.js');
const Location = require('../Location.js');
const Region = require('../Region.js');
const {
    createTempDefsDir,
    withStandardTestConfig
} = require('./helpers/needBarFixtures.js');
const { needDefinitionsWithoutLevelEffects } = require('./helpers/techniqueIntegrationFixtures.js');

const provenance = { kind: 'training', reason: 'Focused technique service fixture.' };
const neutralEffectiveness = async ({ assessments }) => assessments.map(() => 3);

function mechanics({ target = 'self', costs = [], failureCosts, effects, check = { kind: 'automatic' } }) {
    return {
        revision: 1,
        target: { kind: target },
        check,
        costs,
        ...(failureCosts ? { failureCosts } : {}),
        effects
    };
}

function definition(id, effectMechanics) {
    return {
        id,
        disciplineId: 'discipline-test',
        name: `Technique ${id}`,
        description: 'A test technique.',
        semanticKey: id,
        aliases: [],
        provenance,
        revisions: [effectMechanics]
    };
}

function setupWorld() {
    TechniqueService.reset();
    const region = new Region({ id: 'technique-test-region', name: 'Test Region', description: 'A test region.' });
    const location = new Location({ id: 'technique-test-location', name: 'Test Room', description: 'A test room.', regionId: region.id });
    const actor = new Player({ id: 'technique-test-actor', name: 'Test Actor', description: 'An actor.' });
    const target1 = new Player({ id: 'technique-test-target1', name: 'Target One', description: 'A target.', isNPC: true });
    const target2 = new Player({ id: 'technique-test-target2', name: 'Target Two', description: 'A target.', isNPC: true });
    for (const character of [actor, target1, target2]) character.setLocation(location);
    Globals.currentPlayer = actor;
    TechniqueService.addDiscipline({ id: 'discipline-test', name: 'Test Discipline', description: 'Test only.', publicAccess: true });
    return { region, location, actor, target1, target2 };
}

function learn(actor, id, effectMechanics) {
    if (!TechniqueService.getDefinition(id)) TechniqueService.addDefinition(definition(id, effectMechanics), { actor, origin: 'editor' });
    return TechniqueService.learn({ operationId: `learn:${id}:${actor.id}`, actor, techniqueId: id, provenance });
}

function withWorld(run, { gearSlotsYaml, includeMana = false } = {}) {
    const previousPlayer = Globals.currentPlayer;
    const previousBaseDir = Globals.baseDir;
    const previousConfig = Globals.config;
    const tempBaseDir = createTempDefsDir({
        prefix: 'ai-rpg-technique-service-',
        ...(includeMana ? {
            attributes: [
                { id: 'strength', label: 'Strength', default: 5 },
                { id: 'intelligence', label: 'Intelligence', default: 10 },
                { id: 'constitution', label: 'Constitution', default: 10 },
                { id: 'dexterity', label: 'Dexterity', default: 10 },
                { id: 'wisdom', label: 'Wisdom', default: 10 },
                { id: 'charisma', label: 'Charisma', default: 10 }
            ],
            needBarsYaml: needDefinitionsWithoutLevelEffects()
        } : {})
    });
    if (gearSlotsYaml) fs.writeFileSync(path.join(tempBaseDir, 'defs/gear_slots.yaml'), gearSlotsYaml);
    Player.clearRuntimeRegistries();
    Globals.baseDir = tempBaseDir;
    Globals.config = withStandardTestConfig(previousConfig);
    Player.reloadDefinitionCaches({ refreshInstances: false });
    const cleanup = () => {
            TechniqueService.reset();
            Player.clearRuntimeRegistries();
            Thing.clear();
            Location.clear();
            Region.clear();
            Globals.currentPlayer = previousPlayer;
            Globals.baseDir = previousBaseDir;
            Globals.config = previousConfig;
            Player.reloadDefinitionCaches({ refreshInstances: false });
            fs.rmSync(tempBaseDir, { recursive: true, force: true });
    };
    try {
        return Promise.resolve(run(setupWorld())).finally(cleanup);
    } catch (error) {
        cleanup();
        throw error;
    }
}

test('technique definitions reject undeclared formulas, unsupported fields, and automatic harmful effects', () => {
    assert.throws(() => Technique.normalizeAmount({ formula: 'level + bonus', bindings: { level: { kind: 'level' } } }), /unknown formula variable bonus/);
    assert.throws(() => Technique.normalizeAmount({ formula: 'clamp(level, 0, 10)', bindings: { level: { kind: 'level' } } }), /unsupported function clamp/);
    assert.throws(() => Technique.normalizeRevision(mechanics({ effects: [{ id: 'hurt', kind: 'damage', amount: 3, damageMode: 'technique' }] })), /Harmful effects require/);
    assert.throws(() => Technique.normalizeRevision({ ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] }), unreviewed: true }), /unsupported/);
});

test('formula amounts bind authoritative actor facts and retain fixed decimal values', async () => {
    await withWorld(({ actor }) => {
        const scaled = Technique.evaluateAmount({ formula: 'level * 2', bindings: { level: { kind: 'level' } } }, actor, 'test amount');
        assert.equal(scaled.amount, actor.level * 2);
        const fixed = Technique.evaluateAmount(2.75, actor, 'fixed amount');
        assert.equal(fixed.amount, 2.75);
    });
});

test('automatic technique formula variables use actor level, skill ranks, and attribute modifiers', async () => {
    await withWorld(({ actor }) => {
        actor.setLevel(5);
        assert.equal(actor.setSkillValue('Spellcasting', 4), true);
        actor.setAttribute('strength', 14);

        const catalog = TechniqueFormulaVariables.catalog(actor);
        assert.deepEqual(catalog.find(row => row.key === 'level'), { key: 'level', label: 'Level', kind: 'level', value: actor.level });
        assert.deepEqual(catalog.find(row => row.key === 'skill_spellcasting'), { key: 'skill_spellcasting', label: 'Spellcasting rank', kind: 'skill', name: 'Spellcasting', value: 4 });
        assert.deepEqual(catalog.find(row => row.key === 'attribute_strength_modifier'), { key: 'attribute_strength_modifier', label: 'strength modifier', kind: 'attribute', name: 'strength', value: actor.getAttributeModifier('strength') });

        const automatic = Technique.evaluateAmount({ formula: 'level + skill_spellcasting + attribute_strength_modifier' }, actor, 'test amount');
        assert.equal(automatic.amount, 11);
        assert.deepEqual(automatic.inputs, { level: 5, skill_spellcasting: 4, attribute_strength_modifier: 2 });

        const legacy = { formula: 'level + power', bindings: { level: { kind: 'skill', name: 'Spellcasting' }, power: { kind: 'attribute', name: 'strength' } } };
        assert.deepEqual(Technique.normalizeAmount(legacy), legacy, 'saved explicit bindings retain their original meaning and shape');
        assert.equal(Technique.evaluateAmount(legacy, actor, 'legacy amount').amount, 6);
        const legacyDefinition = definition('technique-legacy-formula', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: legacy }] }));
        const restoredDefinition = Technique.fromJSON(JSON.parse(JSON.stringify(legacyDefinition))).toJSON();
        assert.deepEqual(restoredDefinition.revisions[0].effects[0].amount, legacy, 'JSON save hydration preserves legacy binding aliases');
        assert.equal(TechniqueFormulaVariables.canonicalize('max(level, power)', legacy.bindings), 'max(skill_spellcasting, attribute_strength_modifier)');
    });
});

test('automatic technique formulas reject unknown actor variables and ambiguous canonical names', async () => {
    await withWorld(({ actor }) => {
        assert.throws(() => Technique.evaluateAmount({ formula: 'skill_not_available + 1' }, actor, 'test amount'), /unknown formula variable skill_not_available/);
        const ambiguousActor = {
            level: 1,
            getSkills: () => new Map([['Field Craft', 2], ['Field-Craft', 3]]),
            getSkillValue: name => name === 'Field Craft' ? 2 : 3,
            getAttributeNames: () => [],
            getAttributeModifier: () => 0
        };
        assert.throws(() => TechniqueFormulaVariables.catalog(ambiguousActor), /variable skill_field_craft is ambiguous/);
    });
});

test('mixed area outcomes pay normal costs once, while all misses pay the failure vector once', async () => {
    await withWorld(async ({ actor, target1, target2 }) => {
        actor.setHealth(actor.maxHealth);
        const effectMechanics = mechanics({
            target: 'area',
            check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' },
            costs: [{ resource: 'health', amount: 5 }, { resource: 'health', amount: 2 }],
            failureCosts: [{ resource: 'health', amount: 1 }],
            effects: [{ id: 'blast', kind: 'damage', amount: 4, damageMode: 'technique' }]
        });
        learn(actor, 'technique-blast', effectMechanics);
        const outcomes = new Map([[target1.id, true], [target2.id, false]]);
        const mixed = await TechniqueService.execute({
            operationId: 'mixed-area-attempt', turnId: 'turn-1', actor, techniqueId: 'technique-blast', targetIds: [target1.id, target2.id],
            assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async ({ target }) => ({ success: outcomes.get(target.id), roll: target.id })
        });
        assert.equal(mixed.success, true);
        assert.equal(mixed.costOutcome, 'normal');
        assert.equal(actor.health, actor.maxHealth - 7);
        assert.deepEqual(mixed.costs.map(cost => [cost.key, cost.amount, cost.previousValue, cost.newValue]), [['health', 7, actor.maxHealth, actor.maxHealth - 7]]);
        assert.equal(target1.health, target1.maxHealth - 4);
        assert.equal(target2.health, target2.maxHealth);

        actor.setHealth(actor.maxHealth - 7);
        const allMiss = await TechniqueService.execute({
            operationId: 'all-miss-area-attempt', turnId: 'turn-1', actor, techniqueId: 'technique-blast', targetIds: [target1.id, target2.id],
            assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async () => ({ success: false })
        });
        assert.equal(allMiss.success, false);
        assert.equal(allMiss.costOutcome, 'failure');
        assert.equal(actor.health, actor.maxHealth - 8);
        assert.deepEqual(allMiss.costs.map(cost => cost.amount), [1]);
        assert.equal(target1.health, target1.maxHealth - 4);
        assert.equal(target2.health, target2.maxHealth);
    });
});

test('unaffordable discovery is recorded without charging, rolling, or applying effects', async () => {
    await withWorld(async ({ actor, target1 }) => {
        actor.setHealth(4);
        const candidate = definition('technique-candidate', mechanics({
            target: 'single',
            check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' },
            costs: [{ resource: 'health', amount: 3 }],
            failureCosts: [{ resource: 'health', amount: 5 }],
            effects: [{ id: 'restore', kind: 'healing', amount: 2 }]
        }));
        let checks = 0;
        const request = {
            operationId: 'too-poor-attempt', turnId: 'turn-1', actor, candidate,
            candidateDiscipline: { id: 'discipline-test', name: 'Test Discipline', description: 'Test only.', publicAccess: true },
            acquisition: { definitionRevision: 1, provenance: { kind: 'discovery', reason: 'A qualified test discovery.' } },
            targetIds: [target1.id], origin: 'editor',
            prepareCheck: async () => { checks += 1; return { success: false }; }
        };
        const receipt = await TechniqueService.execute(request);
        assert.equal(receipt.success, false);
        assert.deepEqual(receipt.costs, []);
        assert.equal(checks, 0);
        assert.equal(actor.health, 4);
        assert.equal(actor.techniques.length, 0);
        assert.equal(TechniqueService.getDefinition(candidate.id), null);
        assert.deepEqual(TechniqueService.getReceipt('too-poor-attempt'), receipt);
        const saved = JSON.parse(JSON.stringify(TechniqueService.toJSON()));
        const corrupt = JSON.parse(JSON.stringify(saved));
        corrupt.receipts.find(entry => entry.operationId === 'too-poor-attempt').failure.resources[0].nextValue = 4;
        assert.throws(() => TechniqueService.validateState(corrupt), /nextValue|bounds/);
        TechniqueService.hydrate(saved);
        assert.deepEqual(TechniqueService.getReceipt('too-poor-attempt'), receipt);
        actor.setHealth(10);
        assert.deepEqual(await TechniqueService.execute(request), receipt);
        assert.equal(actor.health, 10);
        assert.equal(checks, 0);
        assert.equal(TechniqueService.getDefinition(candidate.id), null);
        const { createPlayerTechniqueSession } = require('../PlayerTechniqueIntent.js');
        const session = createPlayerTechniqueSession({ resolveActor: () => actor });
        const referenceXml = `<resolutionPlan><technique><actor>${actor.name}</actor><intent>Recall the attempt.</intent><techniqueId>${candidate.id}</techniqueId><operationId>too-poor-attempt</operationId><targets><targetId>${target1.id}</targetId></targets></technique></resolutionPlan>`;
        assert.equal(session.parsePlan(referenceXml, { checkpointId: 1 }).value[0].argumentsObject.operationId, 'too-poor-attempt');
        const newSession = createPlayerTechniqueSession({ resolveActor: () => actor });
        assert.throws(() => newSession.parsePlan(referenceXml.replace('<operationId>too-poor-attempt</operationId>', '<newAttempt>true</newAttempt>'), { checkpointId: 1 }), /unknown technique/i);
    });
});

test('insufficient mana records a single failed attempt and replay ignores later balances', async () => {
    await withWorld(async ({ actor, target1, target2 }) => {
        actor.setNeedBarValue('mana', 90);
        actor.setHealth(10);
        target1.setHealth(3);
        target2.setHealth(3);
        learn(actor, 'technique-mana-area-failure', mechanics({
            target: 'area',
            check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' },
            costs: [
                { resource: 'need', needId: 'mana', direction: 'decrease', amount: 65, perTarget: true },
                { resource: 'health', amount: 1, perTarget: true }
            ],
            failureCosts: [{ resource: 'need', needId: 'mana', direction: 'decrease', amount: 1 }],
            effects: [{ id: 'restore', kind: 'healing', amount: 2 }]
        }));
        actor.setNeedBarValue('mana', 0);
        const available = TechniqueService.getAvailable(actor, { includeBlocked: true }).find(row => row.techniqueId === 'technique-mana-area-failure');
        assert.equal(available.available, false);
        actor.setNeedBarValue('mana', 90);
        let checks = 0;
        const request = { operationId: 'mana-area-failure', turnId: 'mana-failure-turn', actor,
            techniqueId: 'technique-mana-area-failure', targetIds: [target1.id, target2.id],
            prepareCheck: async () => { checks++; return { success: true }; } };
        const receipt = await TechniqueService.execute(request);
        assert.equal(receipt.committed, true);
        assert.equal(receipt.success, false);
        assert.equal(receipt.costOutcome, 'none');
        assert.equal(receipt.failure.kind, 'insufficient_resources');
        const mana = receipt.failure.resources.find(resource => resource.key === 'need:mana' && resource.costOutcome === 'normal');
        assert.equal(mana.amount, 130);
        assert.equal(mana.value, 90);
        assert.deepEqual(receipt.costs, []);
        assert.deepEqual(receipt.checks, []);
        assert.deepEqual(receipt.effects, []);
        assert.equal(actor.getNeedBarValue('mana'), 90);
        assert.equal(actor.health, 10);
        assert.equal(target1.health, 3);
        assert.equal(target2.health, 3);
        actor.setNeedBarValue('mana', 500);
        assert.deepEqual(await TechniqueService.execute(request), receipt);
        assert.equal(actor.getNeedBarValue('mana'), 500);
        assert.equal(actor.health, 10);
        assert.equal(target1.health, 3);
        assert.equal(target2.health, 3);
        assert.equal(checks, 0);
        assert.equal(TechniqueService.getReceiptsForTurn('mana-failure-turn').length, 1);
    }, { includeMana: true });
});

test('a qualified discovery learns on its first failed attempt; an unqualified discovery leaves no staged world state', async () => {
    await withWorld(async ({ actor }) => {
        actor.setHealth(8);
        const candidate = { ...definition('technique-first-attempt', mechanics({
            check: { kind: 'skill', skill: 'Strength', difficulty: 'Hard' },
            costs: [{ resource: 'health', amount: 2 }],
            effects: [{ id: 'restore', kind: 'healing', amount: 4 }]
        })), disciplineId: 'discipline-discovered' };
        const candidateDiscipline = { id: 'discipline-discovered', name: 'Discovered Discipline', description: 'A test discipline.', publicAccess: true };
        const failed = await TechniqueService.execute({
            operationId: 'qualified-first-failure', turnId: 'discovery-turn', actor, candidate, candidateDiscipline, origin: 'editor',
            acquisition: { definitionRevision: 1, provenance: { kind: 'discovery', reason: 'Qualified first attempt.' } },
            prepareCheck: async () => ({ success: false, result: 'failed' })
        });
        assert.equal(failed.success, false);
        assert.equal(actor.techniques[0].techniqueId, candidate.id);
        assert.equal(actor.health, 6);
        assert.equal(failed.effects[0].success, false);
        assert.ok(TechniqueService.getDefinition(candidate.id));

        const rejectedCandidate = definition('technique-unqualified', mechanics({ effects: [{ id: 'restore', kind: 'healing', amount: 4 }] }));
        const restrictedDiscipline = { id: 'discipline-restricted', name: 'Restricted Discipline', description: 'Requires advanced access.', accessRequirements: [{ kind: 'level', minimum: actor.level + 1 }] };
        await assert.rejects(TechniqueService.execute({
            operationId: 'unqualified-discovery', turnId: 'discovery-turn', actor, candidate: { ...rejectedCandidate, disciplineId: restrictedDiscipline.id }, candidateDiscipline: restrictedDiscipline, origin: 'editor',
            acquisition: { definitionRevision: 1, provenance: { kind: 'discovery', reason: 'Unqualified fixture request.' } }
        }), /Cannot learn Technique technique-unqualified.*level/);
        assert.equal(actor.techniques.some(entry => entry.techniqueId === rejectedCandidate.id), false);
        assert.equal(TechniqueService.getDefinition(rejectedCandidate.id), null);
        assert.equal(TechniqueService.getReceipt('unqualified-discovery'), null);
    });
});

test('trusted first use grants private access only on commit and still enforces acquisition requirements', async () => {
    await withWorld(async ({ actor }) => {
        const privateDiscipline = { id: 'discipline-first-private', name: 'Private Arts', description: 'Private practice.', publicAccess: false };
        TechniqueService.addDiscipline(privateDiscipline);
        const revision = mechanics({ effects: [{ id: 'restore', kind: 'healing', amount: 2 }] });
        const candidate = { ...definition('technique-first-private', revision), disciplineId: privateDiscipline.id };
        const options = { operationId: 'first-private-use', turnId: 'private-turn', actor, candidate, origin: 'editor', acquisition: { establishDisciplineAccess: true, provenance: { kind: 'discovery', reason: 'Discovered by practice.' } } };
        const rejectedCandidate = { ...candidate, revisions: [mechanics({ check: { kind: 'skill', skill: 'Strength', difficulty: 'Hard' }, effects: [{ id: 'restore', kind: 'healing', amount: 2 }] })] };
        await assert.rejects(TechniqueService.execute({ ...options, candidate: rejectedCandidate, prepareCheck: async () => { throw new Error('Preparation cancelled'); } }), /Preparation cancelled/);
        assert.deepEqual(actor.disciplineAccess, []);
        assert.equal(TechniqueService.getDefinition(candidate.id), null);
        const IdGenerator = require('../IdGenerator.js');
        const originalRegister = IdGenerator.register;
        const healthBeforeRegistrationFailure = actor.health;
        try {
            IdGenerator.register = () => { throw new Error('ID registration failed'); };
            await assert.rejects(TechniqueService.execute(options), /ID registration failed/);
        } finally { IdGenerator.register = originalRegister; }
        assert.deepEqual(actor.disciplineAccess, []);
        assert.equal(actor.techniques.length, 0);
        assert.equal(actor.health, healthBeforeRegistrationFailure);
        assert.equal(TechniqueService.getDefinition(candidate.id), null);
        assert.equal(TechniqueService.getReceipt(options.operationId), null);
        const result = await TechniqueService.execute(options);
        assert.equal(actor.disciplineAccess[0].disciplineId, privateDiscipline.id);
        assert.match(actor.disciplineAccess[0].provenance.reason, /Discovered by practice\./);
        assert.equal(actor.techniques[0].techniqueId, candidate.id);
        assert.deepEqual(await TechniqueService.execute(options), result);
        assert.equal(actor.disciplineAccess.length, 1);
        const restricted = { ...definition('technique-first-restricted', { ...revision, acquisitionRequirements: [{ kind: 'level', minimum: actor.level + 10 }] }), disciplineId: privateDiscipline.id };
        await assert.rejects(TechniqueService.execute({ ...options, operationId: 'first-private-restricted', candidate: restricted }), /level/i);
        assert.equal(TechniqueService.getDefinition(restricted.id), null);
        assert.equal(actor.techniques.length, 1);
        assert.deepEqual(Player.fromJSON(actor.toJSON()).disciplineAccess, actor.disciplineAccess);
    });
});

test('replaying a committed candidate learn after discipline rename returns its receipt without reverting metadata', async () => {
    await withWorld(async ({ actor }) => {
        const candidate = definition('technique-replay-renamed-discipline', mechanics({ effects: [{ id: 'ward', kind: 'buff', status: { name: 'Ward', description: 'A ward.', duration: 1, attributes: [{ attribute: 'strength', modifier: 1 }] } }] }));
        delete candidate.disciplineId;
        const candidateDiscipline = { name: 'Field Warding', description: 'A reusable defensive practice.', publicAccess: true };
        const first = TechniqueService.learn({ operationId: 'learn-before-discipline-rename', actor, candidate, candidateDiscipline, provenance, origin: 'editor' });
        const disciplineId = TechniqueService.getDefinition(candidate.id).disciplineId;
        const expected = TechniqueService.getDisciplineEditContext(actor);
        TechniqueService.editDisciplines({
            actor, edits: [{ id: disciplineId, name: 'Protective Forms', description: 'The renamed saved practice.' }],
            accessIds: actor.disciplineAccess.map(entry => entry.disciplineId), expected
        });
        const replay = TechniqueService.learn({ operationId: 'learn-before-discipline-rename', actor, candidate, candidateDiscipline, provenance, origin: 'editor' });
        assert.deepEqual(replay, first);
        assert.equal(TechniqueService.getDiscipline(disciplineId).name, 'Protective Forms', 'receipt replay cannot restore the proposal name over the renamed saved record');
        assert.equal(actor.techniques.filter(entry => entry.techniqueId === candidate.id).length, 1);
    });
});

test('missing discipline errors list live and detached staged IDs, with an explicit empty catalogue marker', async () => {
    await withWorld(async ({ actor }) => {
        assert.throws(() => TechniqueService.getDisciplineIcon('missing-live-discipline'), /Available discipline IDs: discipline-test/);

        const stagedId = 'discipline_detached_warding';
        const wardMechanics = mechanics({ effects: [{ id: 'ward', kind: 'buff', status: { name: 'Ward', description: 'A staged ward.', duration: 1, attributes: [{ attribute: 'strength', modifier: 1 }] } }] });
        const first = { ...definition('technique-detached-first', wardMechanics), disciplineId: stagedId };
        const second = { ...definition('technique-detached-second', wardMechanics), disciplineId: 'missing-detached-discipline' };
        const catalogBefore = TechniqueService.toJSON();
        assert.throws(() => TechniqueService.prepareLearningBatch([{
            actor, operationId: 'detached-discipline-diagnostic',
            techniques: [
                { candidate: first, candidateDiscipline: { id: stagedId, name: 'Detached Warding', description: 'A staged field.', publicAccess: true }, provenance },
                { candidate: second, provenance }
            ]
        }]), error => {
            assert.match(error.message, /Missing initial discipline missing-detached-discipline/);
            assert.match(error.message, /Available discipline IDs:.*discipline-test.*discipline_detached_warding/);
            return true;
        });
        assert.deepEqual(TechniqueService.toJSON(), catalogBefore, 'failed staged validation does not install detached entries');

        TechniqueService.reset();
        assert.throws(() => TechniqueService.getDisciplineIcon('missing-empty-discipline'), /Available discipline IDs: none/);
    });
});

test('automatic first-use healing compiles the managed recipe, pays its full cost, and respects missing-health bounds', async () => {
    await withWorld(async ({ actor }) => {
        actor.setLevel(3);
        actor.setSkillValue('Spellcasting', 3);
        actor.setAttribute('intelligence', 18);
        actor.setHealth(actor.maxHealth - 5);
        const beforeMana = actor.getNeedBarValue('mana');
        const candidate = definition('technique-managed-discovery', {
            revision: 1,
            target: { kind: 'self' },
            check: { kind: 'automatic' },
            recipe: { recipeId: 'standard-healing', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', effectId: 'restore' }
        });
        const receipt = await TechniqueService.execute({
            operationId: 'managed-discovery-use', turnId: 'managed-discovery-turn', actor, candidate,
            candidateDiscipline: { id: 'discipline-test', name: 'Test Discipline', description: 'Test only.', publicAccess: true },
            acquisition: { definitionRevision: 1, provenance: { kind: 'discovery', reason: 'Managed healing recipe fixture.' } }
        });

        assert.equal(receipt.effects[0].amount, 24);
        assert.equal(actor.getNeedBarValue('mana'), beforeMana - 83);
        assert.equal(actor.health, actor.maxHealth);
        assert.equal(TechniqueService.getDefinition(candidate.id).revisions[0].balance.recipeId, 'standard-healing');
    }, { includeMana: true });
});

test('managed improvement consumes evidence once, restores it on failed install, and replays its saved revision', async () => {
    await withWorld(async ({ actor }) => {
        actor.setLevel(3);
        actor.setSkillValue('Spellcasting', 3);
        actor.setAttribute('intelligence', 18);
        const definitionId = 'technique-managed-improvement';
        TechniqueService.addDefinition(definition(definitionId, {
            revision: 1, target: { kind: 'self', allowDead: false }, check: { kind: 'automatic' },
            recipe: { recipeId: 'standard-healing', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', effectId: 'restore' }
        }), { actor, origin: 'automatic' });
        TechniqueService.learn({ operationId: 'managed-improvement-learn', actor, techniqueId: definitionId, provenance });
        TechniqueService.recordEvidence({
            operationId: 'managed-improvement-evidence', actor, techniqueId: definitionId,
            evidence: { id: 'managed-improvement-training', kind: 'training', description: 'Completed focused efficiency practice.', worldMinute: 0 }
        });
        const originalSetTechniques = actor.setTechniques.bind(actor);
        let writes = 0;
        actor.setTechniques = entries => {
            writes += 1;
            if (writes === 1) throw new Error('Injected personal installation failure.');
            return originalSetTechniques(entries);
        };
        const improve = {
            operationId: 'managed-efficiency-improvement', actor, techniqueId: definitionId,
            improvement: { stepId: 'efficiency', reason: 'The training supports more efficient use.' },
            evidenceIds: ['managed-improvement-training'],
            provenance: { kind: 'training', reason: 'Focused efficiency practice.' }
        };
        assert.throws(() => TechniqueService.improve(improve), /Injected personal installation failure/);
        assert.equal(TechniqueService.getReceipt(improve.operationId), null);
        assert.equal(actor.techniques[0].personalRevision, 1);
        assert.equal(actor.techniques[0].evidence[0].usedBy, undefined);

        actor.setTechniques = originalSetTechniques;
        const receipt = TechniqueService.improve(improve);
        assert.equal(actor.techniques[0].personalRevision, 2);
        assert.equal(actor.techniques[0].revisionHistory.length, 1);
        assert.equal(actor.techniques[0].evidence[0].usedBy, improve.operationId);
        assert.equal(actor.techniques[0].mechanics.balance.parameters.baseCost, 90);
        assert.equal(actor.techniques[0].mechanics.effects[0].amount.formula, 'round(10 + 3 * level + 1 * skill_spellcasting + 0.5 * attribute_intelligence_modifier)');
        const malformedReceiptState = TechniqueService.toJSON();
        malformedReceiptState.receipts.find(item => item.operationId === improve.operationId).request.improvement.unreviewed = true;
        assert.throws(() => TechniqueService.validateState(malformedReceiptState, { actors: [actor], things: [] }), /improvement.*unsupported/);
        Globals.config.techniques = { ...(Globals.config.techniques || {}), balance: { ...structuredClone(require('../TechniqueBalancePolicy.js').DEFAULT_POLICY), healing: { standard: { ...require('../TechniqueBalancePolicy.js').DEFAULT_POLICY.healing.standard, levelCoefficient: 20 } } } };
        assert.deepEqual(TechniqueService.improve(improve), receipt, 'a committed improvement replay returns its original saved revision after policy change');
        assert.equal(actor.techniques[0].mechanics.balance.policy.snapshot.healing.levelCoefficient, 3);
    }, { includeMana: true });
});

test('initial candidate batch rejects actor or policy changes made after preparation', async () => {
    await withWorld(async ({ actor }) => {
        actor.setLevel(3);
        actor.setSkillValue('Spellcasting', 3);
        actor.setAttribute('intelligence', 18);
        const candidate = definition('technique-stale-batch', {
            revision: 1, target: { kind: 'self', allowDead: false }, check: { kind: 'automatic' },
            recipe: { recipeId: 'standard-healing', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', effectId: 'restore' }
        });
        const prepared = TechniqueService.prepareLearningBatch([{
            actor, operationId: 'stale-technique-batch',
            techniques: [{ candidate, candidateDiscipline: { id: 'discipline-test', name: 'Test Discipline', description: 'Test only.', publicAccess: true }, provenance }]
        }]);
        actor.setSkillValue('Spellcasting', 4);
        assert.throws(() => TechniqueService.commitLearningBatch(prepared), /changed during initial technique preparation/);
        assert.equal(actor.techniques.length, 0);
        assert.equal(TechniqueService.getDefinition(candidate.id), null);

        actor.setSkillValue('Spellcasting', 3);
        const policyPrepared = TechniqueService.prepareLearningBatch([{
            actor, operationId: 'stale-policy-batch',
            techniques: [{ candidate: { ...candidate, id: 'technique-policy-stale-batch' }, candidateDiscipline: { id: 'discipline-test', name: 'Test Discipline', description: 'Test only.', publicAccess: true }, provenance }]
        }]);
        const policy = structuredClone(require('../TechniqueBalancePolicy.js').DEFAULT_POLICY);
        policy.healing.standard.levelCoefficient += 0.25;
        Globals.config.techniques = { ...(Globals.config.techniques || {}), balance: policy };
        assert.throws(() => TechniqueService.commitLearningBatch(policyPrepared), /balance policy changed during initial preparation/);
        assert.equal(actor.techniques.length, 0);
        assert.equal(TechniqueService.getDefinition('technique-policy-stale-batch'), null);
    }, { includeMana: true });
});

test('managed use rejects an actor stat change during asynchronous preparation before charging or healing', async () => {
    await withWorld(async ({ actor }) => {
        actor.setLevel(3);
        actor.setSkillValue('Spellcasting', 3);
        actor.setAttribute('intelligence', 18);
        const definitionId = 'technique-stale-use';
        TechniqueService.addDefinition(definition(definitionId, {
            revision: 1, target: { kind: 'self', allowDead: false }, check: { kind: 'skill', skill: 'Spellcasting', difficulty: 'Easy' },
            recipe: { recipeId: 'standard-healing', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', effectId: 'restore' }
        }), { actor, origin: 'automatic' });
        TechniqueService.learn({ operationId: 'stale-use-learn', actor, techniqueId: definitionId, provenance });
        actor.setHealth(actor.health - 10);
        const initialHealth = actor.health;
        const initialMana = actor.getNeedBarValue('mana');
        await assert.rejects(TechniqueService.execute({
            operationId: 'stale-managed-attempt', turnId: 'stale-managed-turn', actor, techniqueId: definitionId,
            prepareCheck: async () => {
                actor.setAttribute('intelligence', 16);
                return { success: true };
            }
        }), /changed during preparation/);
        assert.equal(actor.health, initialHealth);
        assert.equal(actor.getNeedBarValue('mana'), initialMana);
        assert.equal(TechniqueService.getReceipt('stale-managed-attempt'), null);
    }, { includeMana: true });
});

test('missing or inactive named need costs reject before a roll or mutation', async () => {
    await withWorld(async ({ actor }) => {
        const before = actor.health;
        learn(actor, 'technique-inactive-need', mechanics({
            costs: [{ resource: 'need', needId: 'inactive-resource', direction: 'decrease', amount: 3 }],
            effects: [{ id: 'heal', kind: 'healing', amount: 2 }]
        }));
        let checkCount = 0;
        await assert.rejects(TechniqueService.execute({
            operationId: 'missing-need-cost', turnId: 'need-turn', actor, techniqueId: 'technique-inactive-need',
            prepareCheck: async () => { checkCount += 1; return { success: true }; }
        }), /Need resource inactive-resource is missing or inactive/);
        assert.equal(checkCount, 0);
        assert.equal(actor.health, before);
        assert.equal(TechniqueService.getReceipt('missing-need-cost'), null);
    });
});

test('learned mechanics win by default; differing equipped grants require an explicit pinned source and reject removal before commit', async () => {
    await withWorld(async ({ actor }) => {
        const base = mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] });
        learn(actor, 'technique-source-pinning', base);
        const secondRevision = { ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 6 }] }), revision: 2 };
        TechniqueService.reviseDefinition('technique-source-pinning', secondRevision, { actor, origin: 'editor' });

        const grant = (id, revision) => ({
            id, sourceItemId: `item-${id}`, techniqueId: 'technique-source-pinning', definitionRevision: revision,
            provenance: { kind: 'item', reason: 'Pinned equipment fixture.' }
        });
        const firstItem = new Thing({ id: 'item-grant-one', name: 'First Focus', description: 'First technique grant.', thingType: 'item', slot: 'hands', techniqueGrants: [grant('grant-one', 1)] });
        const secondItem = new Thing({ id: 'item-grant-two', name: 'Second Focus', description: 'Second technique grant.', thingType: 'item', slot: 'hands', techniqueGrants: [grant('grant-two', 2)] });
        actor.addInventoryItem(firstItem);
        actor.addInventoryItem(secondItem);
        assert.equal(actor.equipItemInSlot(firstItem, 'Right hand'), true);
        assert.equal(actor.equipItemInSlot(secondItem, 'Left hand'), true);

        assert.equal(TechniqueService.resolveSource(actor, 'technique-source-pinning').sourceId, 'learned:technique-source-pinning');
        assert.equal(TechniqueService.resolveSource(actor, 'technique-source-pinning', 'grant-one').definitionRevision, 1);
        assert.equal(TechniqueService.resolveSource(actor, 'technique-source-pinning', 'grant-two').definitionRevision, 2);
        const selected = await TechniqueService.prepare({ operationId: 'selected-grant-use', turnId: 'source-turn', actor, techniqueId: 'technique-source-pinning', sourceId: 'grant-two', expectedDefinitionRevision: 2 });
        assert.equal(selected.source.sourceId, 'grant-two');
        assert.equal(actor.unequipItemId(secondItem.id), true);
        const beforeCommitHealth = actor.health;
        assert.throws(() => TechniqueService.commit(selected), /Selected technique source grant-two is no longer available/);
        assert.equal(actor.health, beforeCommitHealth);
        assert.equal(TechniqueService.getReceipt('selected-grant-use'), null);
    }, { gearSlotsYaml: 'gear_slots:\n  hands:\n    - Right hand\n    - Left hand\n' });
});

test('repeated weaker buffs refresh one provenance-linked effect without reducing its strength, then expire', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const buff = amount => mechanics({
            target: 'single',
            effects: [{
                id: 'steady-guard', kind: 'buff', stacking: 'refresh', refreshPolicy: 'stronger',
                status: { name: 'Steady Guard', description: 'A focused defensive stance.', duration: 3, attributes: [{ attribute: 'Strength', modifier: amount }], skills: [], needBars: [] }
            }]
        });
        learn(actor, 'technique-repeated-buff', buff(4));
        learn(target1, 'technique-repeated-buff', buff(4));
        TechniqueService.improve({
            operationId: 'weaker-buff-revision', actor: target1, techniqueId: 'technique-repeated-buff',
            mechanics: { ...buff(1), revision: 2 }, provenance: { kind: 'editor', reason: 'Weaker personal buff fixture.' }, origin: 'editor'
        });

        await TechniqueService.execute({ operationId: 'stronger-buff', turnId: 'buff-turn-1', actor, techniqueId: 'technique-repeated-buff', targetIds: [target1.id] });
        let active = target1.getIntrinsicStatusEffects().filter(effect => effect.techniqueProvenance?.techniqueId === 'technique-repeated-buff');
        assert.equal(active.length, 1);
        assert.equal(active[0].attributes[0].modifier, 4);
        assert.equal(active[0].duration, 3);

        Globals.advanceTime(1);
        await TechniqueService.execute({ operationId: 'weaker-buff-refresh', turnId: 'buff-turn-2', actor: target1, techniqueId: 'technique-repeated-buff', targetIds: [target1.id] });
        active = target1.getIntrinsicStatusEffects().filter(effect => effect.techniqueProvenance?.techniqueId === 'technique-repeated-buff');
        assert.equal(active.length, 1);
        assert.equal(active[0].attributes[0].modifier, 4);
        assert.equal(active[0].duration, 3);

        Globals.advanceTime(3);
        target1.tickStatusEffects(3);
        target1.clearExpiredStatusEffects();
        assert.equal(target1.getIntrinsicStatusEffects().some(effect => effect.techniqueProvenance?.techniqueId === 'technique-repeated-buff'), false);
    });
});

test('operation replay returns the original receipt; a distinct operation deliberately repeats the same action', async () => {
    await withWorld(async ({ actor }) => {
        const effectMechanics = mechanics({ costs: [{ resource: 'health', amount: 2 }], effects: [{ id: 'heal', kind: 'healing', amount: 3 }] });
        learn(actor, 'technique-heal-repeat', effectMechanics);
        actor.setHealth(8);
        const start = actor.health;
        const options = { turnId: 'turn-repeat', actor, techniqueId: 'technique-heal-repeat' };
        const first = await TechniqueService.execute({ ...options, operationId: 'repeat-op-1' });
        const replay = await TechniqueService.execute({ ...options, operationId: 'repeat-op-1' });
        const intentionalRepeat = await TechniqueService.execute({ ...options, operationId: 'repeat-op-2' });
        assert.deepEqual(replay, first);
        assert.equal(first.costOutcome, 'normal');
        assert.equal(intentionalRepeat.costOutcome, 'normal');
        assert.equal(actor.health, Math.min(actor.maxHealth, start - 2 + 3 - 2 + 3));
        assert.equal(first.costs[0].amount, 2);
        assert.equal(intentionalRepeat.costs[0].amount, 2);
        assert.equal(TechniqueService.getReceiptsForTurn('turn-repeat').length, 2);
    });
});

test('committed technique receipt notification failure retries once on replay without repeating mechanics', async () => {
    await withWorld(async ({ actor }) => {
        learn(actor, 'technique-notification-retry', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] }));
        actor.setHealth(actor.health - 10);
        let calls = 0;
        TechniqueService.setReceiptObserver(() => {
            calls += 1;
            if (calls === 1) throw new Error('Chat history transport failed.');
        });
        try {
            const request = { operationId: 'notification-retry-use', turnId: 'notification-retry-turn', actor, techniqueId: 'technique-notification-retry' };
            const before = actor.health;
            await assert.rejects(TechniqueService.execute(request), error => error.committedOperationId === request.operationId && /notification failed/.test(error.message));
            const committedHealth = actor.health;
            assert.equal(committedHealth, before + 3);
            assert.equal(TechniqueService.getReceipt(request.operationId).operationId, request.operationId);
            assert.deepEqual(await TechniqueService.execute(request), TechniqueService.getReceipt(request.operationId));
            assert.equal(actor.health, committedHealth, 'the replay repairs notification only and does not apply healing again');
            assert.equal(calls, 2);
            assert.equal(TechniqueService.retryReceiptNotification(request.operationId), false, 'a successful notification is not delivered again');
            assert.equal(calls, 2);
        } finally {
            TechniqueService.setReceiptObserver(null);
        }
    });
});

test('action icon identities persist independently and stale targets cannot attach across actor or world replacement', async () => {
    await withWorld(async ({ actor }) => {
        actor.setAbilities([{ id: 'stable-ability-id', name: 'Stable Ability', description: 'A fixture ability.' }]);
        const actors = new Map([[actor.id, actor]]);
        const abilityTarget = resolveActionIconTarget('ability', `${actor.id}:stable-ability-id`, { players: actors });
        abilityTarget.imagePrompt = 'Silver leaf, square icon.';
        abilityTarget.imageId = 'ability-image-1';
        const savedPlayer = actor.toJSON();
        Player.unregister(actor);
        const restoredActor = Player.fromJSON(savedPlayer);
        actors.set(restoredActor.id, restoredActor);
        assert.deepEqual(restoredActor.getAbilityById('stable-ability-id'), {
            id: 'stable-ability-id', name: 'Stable Ability', description: 'A fixture ability.', shortDescription: '', type: 'Passive', level: 1,
            imagePrompt: 'Silver leaf, square icon.', imageId: 'ability-image-1', statusEffects: []
        });
        assert.throws(() => abilityTarget.imageId, /actor .* changed during image generation/);

        learn(restoredActor, 'technique-icon-persistence', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] }));
        const techniqueTarget = resolveActionIconTarget('technique', 'technique-icon-persistence');
        const disciplineTarget = resolveActionIconTarget('discipline', 'discipline-test');
        const actorMap = new Map([[restoredActor.id, restoredActor]]);
        const mechanicsFingerprint = getTechniqueRuntimeFingerprint({ actors: actorMap, things: new Map() });
        techniqueTarget.imagePrompt = 'Blue star, square icon.';
        techniqueTarget.imageId = 'technique-image-1';
        disciplineTarget.imagePrompt = 'Bronze compass, square icon.';
        disciplineTarget.imageId = 'discipline-image-1';
        const state = TechniqueService.toJSON();
        assert.deepEqual(state.icons['technique-icon-persistence'], { imageId: 'technique-image-1', imagePrompt: 'Blue star, square icon.' });
        assert.deepEqual(state.disciplineIcons['discipline-test'], { imageId: 'discipline-image-1', imagePrompt: 'Bronze compass, square icon.' });
        assert.equal(TechniqueService.toJSON({ includePresentation: false }).icons, undefined);
        assert.equal(TechniqueService.toJSON({ includePresentation: false }).disciplineIcons, undefined);
        assert.equal(getTechniqueRuntimeFingerprint({ actors: actorMap, things: new Map() }), mechanicsFingerprint);
        TechniqueService.hydrate(state);
        assert.deepEqual(TechniqueService.getIcon('technique-icon-persistence'), { imageId: 'technique-image-1', imagePrompt: 'Blue star, square icon.' });
        assert.deepEqual(TechniqueService.getDisciplineIcon('discipline-test'), { imageId: 'discipline-image-1', imagePrompt: 'Bronze compass, square icon.' });
        assert.throws(() => techniqueTarget.imageId, /runtime was reset or loaded/);
        assert.throws(() => disciplineTarget.imageId, /runtime was reset or loaded/);
    });
});

test('a synchronous effect failure rolls back resource debit and earlier effects without issuing a receipt', async () => {
    await withWorld(async ({ actor, target1 }) => {
        actor.setHealth(actor.maxHealth);
        target1.setHealth(target1.maxHealth - 8);
        const beforeActorHealth = actor.health;
        const beforeTargetHealth = target1.health;
        learn(actor, 'technique-rollback', mechanics({
            target: 'single',
            costs: [{ resource: 'health', amount: 2 }],
            effects: [{ id: 'first-heal', kind: 'healing', amount: 1 }, { id: 'second-heal', kind: 'healing', amount: 1 }]
        }));
        const modifyHealth = target1.modifyHealth.bind(target1);
        let calls = 0;
        target1.modifyHealth = (...args) => {
            calls += 1;
            if (calls === 2) throw new Error('Injected second-effect failure.');
            return modifyHealth(...args);
        };

        await assert.rejects(TechniqueService.execute({
            operationId: 'rollback-attempt', turnId: 'rollback-turn', actor, techniqueId: 'technique-rollback', targetIds: [target1.id]
        }), /Injected second-effect failure/);
        assert.equal(actor.health, beforeActorHealth);
        assert.equal(target1.health, beforeTargetHealth);
        assert.equal(TechniqueService.getReceipt('rollback-attempt'), null);
    });
});

test('personal improvements are isolated by owner and retain the previous pinned mechanics', async () => {
    await withWorld(({ actor, target1 }) => {
        const base = mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] });
        learn(actor, 'technique-personal-revision', base);
        learn(target1, 'technique-personal-revision', base);
        TechniqueService.improve({
            operationId: 'owner-one-edit', actor, techniqueId: 'technique-personal-revision',
            mechanics: { ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 8 }] }), revision: 2 },
            provenance: { kind: 'editor', reason: 'Test personal mechanics editor.' }, origin: 'editor'
        });
        assert.equal(actor.techniques[0].personalRevision, 2);
        assert.equal(actor.techniques[0].mechanics.effects[0].amount, 8);
        assert.equal(actor.techniques[0].revisionHistory[0].effects[0].amount, 3);
        assert.equal(target1.techniques[0].personalRevision, 1);
        assert.equal(target1.techniques[0].mechanics.effects[0].amount, 3);
    });
});

test('mechanics fingerprints change for owned upgrades and gear access, but ignore use receipts', async () => {
    await withWorld(async ({ actor }) => {
        learn(actor, 'technique-fingerprint', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] }));
        actor.setHealth(actor.health - 2);
        const actors = new Map([[actor.id, actor]]);
        const things = new Map();
        const learned = getTechniqueRuntimeFingerprint({ actors, things });

        await TechniqueService.execute({ operationId: 'fingerprint-use', turnId: 'fingerprint-turn', actor, techniqueId: 'technique-fingerprint' });
        assert.equal(getTechniqueRuntimeFingerprint({ actors, things }), learned, 'execution receipts and health changes do not change the mechanics fingerprint');

        const revision = { ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 5 }] }), revision: 2 };
        TechniqueService.improve({ operationId: 'fingerprint-edit', actor, techniqueId: 'technique-fingerprint', mechanics: revision, provenance: { kind: 'editor', reason: 'Fingerprint fixture edit.' }, origin: 'editor' });
        const upgraded = getTechniqueRuntimeFingerprint({ actors, things });
        assert.notEqual(upgraded, learned);

        things.set('thing-fingerprint', { id: 'thing-fingerprint', techniqueGrants: [{ id: 'grant-fingerprint', sourceItemId: 'thing-fingerprint', techniqueId: 'technique-fingerprint', definitionRevision: 1 }], equippedBy: actor, equippedSlot: 'hand' });
        assert.notEqual(getTechniqueRuntimeFingerprint({ actors, things }), upgraded);
    });
});

test('historical NPC use receipts hydrate after the NPC has been removed from the world', async () => {
    await withWorld(async ({ actor, target1 }) => {
        learn(target1, 'technique-historical-receipt', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }));
        const receipt = await TechniqueService.execute({ operationId: 'removed-npc-use', turnId: 'npc-turn-1', actor: target1, techniqueId: 'technique-historical-receipt' });
        assert.equal(receipt.actorId, target1.id);
        const savedTechniqueState = TechniqueService.toJSON();

        Player.unregister(target1);
        assert.equal(Player.getById(target1.id), null);
        assert.equal(TechniqueService.validateState(savedTechniqueState, { actors: [actor], things: [] }), true);
        TechniqueService.hydrate(savedTechniqueState);
        assert.deepEqual(TechniqueService.getReceipt('removed-npc-use'), receipt);
        assert.equal(TechniqueService.getReceiptsForTurn('npc-turn-1').length, 1);
    });
});

test('legacy saves hydrate empty technique state and malformed nested receipts are rejected', async () => {
    await withWorld(async ({ actor }) => {
        assert.equal(TechniqueService.validateState(undefined, { actors: [actor], things: [] }), true);
        TechniqueService.hydrate(undefined);
        assert.deepEqual(TechniqueService.toJSON(), { version: 1, disciplines: [], definitions: [], receipts: [], icons: {}, disciplineIcons: {} });
        const legacyPlayer = actor.toJSON();
        delete legacyPlayer.techniques;
        delete legacyPlayer.disciplineAccess;
        Player.unregister(actor);
        const restored = Player.fromJSON(legacyPlayer);
        assert.deepEqual(restored.techniques, []);
        assert.deepEqual(restored.disciplineAccess, []);

        TechniqueService.addDiscipline({ id: 'discipline-test', name: 'Test Discipline', description: 'Test only.', publicAccess: true });
        learn(restored, 'technique-malformed-receipt', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }));
        const receipt = await TechniqueService.execute({ operationId: 'valid-for-corruption', turnId: 'receipt-validation', actor: restored, techniqueId: 'technique-malformed-receipt' });
        const saved = TechniqueService.toJSON();
        const malformed = JSON.parse(JSON.stringify(saved));
        malformed.receipts.find(entry => entry.operationId === receipt.operationId).effects[0].effectId = '';
        assert.throws(() => TechniqueService.validateState(malformed, { actors: [restored], things: [] }), /receipt.effect.effectId/);
    });
});

test('game save files round-trip learned mechanics, buff provenance, pinned item grants, and committed receipts', async () => {
    await withWorld(async ({ actor, location, region }) => {
        const previousSceneSummaries = Globals.sceneSummaries;
        const saveRoot = path.join(process.cwd(), 'tmp');
        fs.mkdirSync(saveRoot, { recursive: true });
        const saveDir = fs.mkdtempSync(path.join(saveRoot, 'technique-save-roundtrip-'));
        const legacyDir = fs.mkdtempSync(path.join(saveRoot, 'technique-save-legacy-'));
        Globals.sceneSummaries = { serialize: () => ({}), load: () => {}, clear() {} };

        const roundTripMechanics = mechanics({
            costs: [{ resource: 'health', amount: 4 }],
            effects: [{ id: 'ward', kind: 'buff', status: { name: 'Roundtrip Ward', description: 'A persisted defensive ward.', duration: 6, attributes: [{ attribute: 'Strength', modifier: 2 }], skills: [], needBars: [] } }]
        });
        try {
            TechniqueService.addDefinition(definition('technique-save-roundtrip', roundTripMechanics), { actor, origin: 'editor' });
            learn(actor, 'technique-save-roundtrip', roundTripMechanics);
            const personalRevision = { ...roundTripMechanics, revision: 2, effects: [{ ...roundTripMechanics.effects[0], status: { ...roundTripMechanics.effects[0].status, attributes: [{ attribute: 'Strength', modifier: 3 }] } }] };
            TechniqueService.improve({
                operationId: 'roundtrip-personal-improvement', actor, techniqueId: 'technique-save-roundtrip', mechanics: personalRevision,
                provenance: { kind: 'editor', reason: 'Persist the owner revision.' }, origin: 'editor'
            });
            const item = new Thing({
                id: 'technique-save-item', name: 'Ward Lens', description: 'Pins a catalogue revision.', thingType: 'item', slot: 'hands',
                techniqueGrants: [{ id: 'grant-save-roundtrip', sourceItemId: 'technique-save-item', techniqueId: 'technique-save-roundtrip', definitionRevision: 1, teaches: false, provenance: { kind: 'item', reason: 'The lens preserves the original ward.' } }]
            });
            actor.addInventoryItem(item);
            assert.equal(actor.equipItemInSlot(item, 'Right hand'), true);

            const initialHealth = actor.health;
            const receipt = await TechniqueService.execute({
                operationId: 'roundtrip-committed-use', turnId: 'save-roundtrip-turn', actor,
                techniqueId: 'technique-save-roundtrip', targetIds: [actor.id], expectedDefinitionRevision: 1, expectedPersonalRevision: 2
            });
            const healthAfterUse = actor.health;
            assert.equal(receipt.costs[0].delta, -4);
            assert.equal(receipt.costs[0].newValue, initialHealth - 4);
            assert.equal(receipt.source.personalRevision, 2);
            const wardBeforeSave = JSON.parse(JSON.stringify(actor.getIntrinsicStatusEffects().find(effect => effect.name === 'Roundtrip Ward')));
            assert.equal(wardBeforeSave.techniqueProvenance.personalRevision, 2);
            assert.equal(wardBeforeSave.techniqueProvenance.operationId, receipt.operationId);

            const serializationContext = {
                currentPlayer: actor,
                gameLocations: new Map([[location.id, location]]), gameLocationExits: new Map(), regions: new Map([[region.id, region]]),
                chatHistory: [], generatedImages: new Map(), things: new Map([[item.id, item]]), players: new Map([[actor.id, actor]]),
                skills: new Map(), factions: new Map(), pendingRegionStubs: new Map()
            };
            const serializedState = Utils.serializeGameState(serializationContext);
            serializedState.metadata.saveFileSaveVersion = Number(Globals.currentSaveVersion);
            await Utils.writeSerializedGameState(saveDir, serializedState);

            const hydrationContext = () => ({
                gameLocations: new Map(), gameLocationExits: new Map(), regions: new Map(), chatHistoryRef: [], generatedImages: new Map(),
                things: new Map(), players: new Map(), skills: new Map(), factions: new Map(), jobQueue: [], imageJobs: new Map(),
                pendingLocationImages: new Map(), npcGenerationPromises: new Map(), pendingRegionStubs: new Map()
            });
            const savedReceipt = JSON.parse(JSON.stringify(receipt));
            const loaded = Utils.loadSerializedGameState(saveDir);
            Utils.hydrateGameState(loaded, hydrationContext());

            const restoredActor = Player.getById(actor.id);
            const restoredItem = Thing.getById(item.id);
            assert.ok(restoredActor);
            assert.ok(restoredItem);
            Globals.currentPlayer = restoredActor;
            assert.equal(restoredActor.health, healthAfterUse);
            assert.equal(restoredActor.techniques.find(entry => entry.techniqueId === 'technique-save-roundtrip').personalRevision, 2);
            assert.deepEqual(restoredItem.techniqueGrants, item.techniqueGrants);
            assert.equal(restoredActor.getGear()['Right hand'].itemId, item.id);
            const wardAfterLoad = JSON.parse(JSON.stringify(restoredActor.getIntrinsicStatusEffects().find(effect => effect.name === 'Roundtrip Ward')));
            assert.deepEqual(wardAfterLoad, wardBeforeSave);
            assert.deepEqual(TechniqueService.getReceipt('roundtrip-committed-use'), savedReceipt);
            assert.deepEqual(TechniqueService.getReceipt('roundtrip-committed-use').costs[0], receipt.costs[0]);

            const replay = await TechniqueService.execute({
                operationId: 'roundtrip-committed-use', turnId: 'save-roundtrip-turn', actor: restoredActor,
                techniqueId: 'technique-save-roundtrip', targetIds: [restoredActor.id], expectedDefinitionRevision: 1, expectedPersonalRevision: 2
            });
            assert.deepEqual(replay, savedReceipt);
            assert.equal(restoredActor.health, healthAfterUse, 'replaying after load must not charge health again');
            assert.equal(restoredActor.getIntrinsicStatusEffects().filter(effect => effect.name === 'Roundtrip Ward').length, 1);

            const malformed = Utils.loadSerializedGameState(saveDir);
            malformed.techniques = { version: 1, disciplines: [], definitions: [], receipts: [], unreviewed: true };
            assert.throws(() => Utils.hydrateGameState(malformed, hydrationContext()), /unreviewed is unsupported/);
            assert.deepEqual(TechniqueService.getReceipt('roundtrip-committed-use'), savedReceipt, 'invalid technique state must fail before replacing the live catalogue');
            fs.writeFileSync(path.join(saveDir, 'techniques.json'), '{ invalid JSON');
            assert.throws(() => Utils.loadSerializedGameState(saveDir), SyntaxError, 'a malformed present techniques.json must not be treated as an absent legacy file');

            const emptyLegacyContext = {
                currentPlayer: null,
                gameLocations: new Map(), gameLocationExits: new Map(), regions: new Map(), chatHistory: [], generatedImages: new Map(),
                things: new Map(), players: new Map(), skills: new Map(), factions: new Map(), pendingRegionStubs: new Map()
            };
            const emptyLegacySave = Utils.serializeGameState(emptyLegacyContext);
            emptyLegacySave.metadata.saveFileSaveVersion = Number(Globals.currentSaveVersion);
            await Utils.writeSerializedGameState(legacyDir, emptyLegacySave);
            fs.unlinkSync(path.join(legacyDir, 'techniques.json'));
            const legacyLoaded = Utils.loadSerializedGameState(legacyDir);
            assert.equal(legacyLoaded.techniques, undefined);
            Utils.hydrateGameState(legacyLoaded, hydrationContext());
            assert.deepEqual(TechniqueService.toJSON(), { version: 1, disciplines: [], definitions: [], receipts: [], icons: {}, disciplineIcons: {} });
        } finally {
            Globals.sceneSummaries = previousSceneSummaries;
            fs.rmSync(saveDir, { recursive: true, force: true });
            fs.rmSync(legacyDir, { recursive: true, force: true });
        }
    }, { gearSlotsYaml: 'gear_slots:\n  hands:\n    - Right hand\n    - Left hand\n' });
});

test('isolated technique API routes create, preview, learn, and edit real persisted actor mechanics', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const actors = new Map([[actor.id, actor], [target1.id, target1]]);
        const app = express();
        app.use(express.json());
        registerTechniqueApiRoutes(app, {
            getCurrentPlayer: () => actor,
            getActors: () => actors,
            effectiveTechniqueLocation: character => character.location?.id ?? null
        });
        const server = app.listen(0, '0.0.0.0');
        await new Promise(resolve => server.once('listening', resolve));
        try {
            const base = `http://0.0.0.0:${server.address().port}`;
            const request = async (route, method = 'GET', body) => {
                const response = await fetch(`${base}${route}`, {
                    method,
                    headers: body ? { 'Content-Type': 'application/json' } : {},
                    ...(body ? { body: JSON.stringify(body) } : {})
                });
                return { status: response.status, body: await response.json() };
            };

            const initial = await request(`/api/techniques?actor=${actor.id}&catalog=true`);
            assert.equal(initial.status, 200);
            assert.equal(initial.body.actorId, actor.id);
            assert.equal(initial.body.canUse, true);
            assert.ok(initial.body.targets.some(entry => entry.id === target1.id));

            const discipline = await request('/api/techniques/disciplines', 'POST', {
                id: 'discipline-api-test', name: 'API Test', description: 'Isolated API discipline.', publicAccess: true,
                provenance: { kind: 'editor', reason: 'Route test fixture.' }
            });
            assert.equal(discipline.status, 200);
            const created = await request('/api/techniques/catalog', 'POST', {
                id: 'technique-api-test', disciplineId: 'discipline-api-test', name: 'API Mend', description: 'A test heal.',
                semanticKey: 'api-mend', aliases: [], provenance: { kind: 'editor', reason: 'Route test fixture.' },
                revisions: [mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: { formula: 'level * 2', bindings: { level: { kind: 'level' } } } }] })]
            });
            assert.equal(created.status, 200);
            assert.equal(created.body.definition.id, 'technique-api-test');

            const preview = await request('/api/techniques/preview', 'POST', { actorId: actor.id, mechanics: created.body.definition.revisions[0] });
            assert.equal(preview.status, 200);
            assert.equal(preview.body.mechanics.effects[0].amount, actor.level * 2);

            const learned = await request('/api/techniques/technique-api-test/learn', 'POST', {
                actorId: actor.id, operationId: 'api-learn-test', definitionRevision: 1,
                provenance: { kind: 'editor', reason: 'Route test learning.' }
            });
            assert.equal(learned.status, 200);
            assert.equal(learned.body.receipt.kind, 'learn');
            assert.equal(actor.techniques[0].techniqueId, 'technique-api-test');

            const improved = await request('/api/techniques/technique-api-test/personal', 'PUT', {
                actorId: actor.id, operationId: 'api-edit-test',
                mechanics: { ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 9 }] }), revision: 2 },
                provenance: { kind: 'editor', reason: 'Route test personal edit.' }
            });
            assert.equal(improved.status, 200);
            assert.equal(improved.body.receipt.kind, 'improve');
            assert.equal(actor.techniques[0].mechanics.effects[0].amount, 9);

            const invalid = await request('/api/techniques/catalog', 'POST', {
                id: 'technique-api-invalid', disciplineId: 'discipline-api-test', name: 'Invalid', description: 'Invalid formula.', semanticKey: 'invalid',
                provenance: { kind: 'editor', reason: 'Invalid fixture.' },
                revisions: [mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: { formula: 'missing + 1', bindings: {} } }] })]
            });
            assert.equal(invalid.status, 400);
            assert.match(invalid.body.error, /unknown formula variable missing/);
            assert.match(invalid.body.stack, /Error/);
            assert.equal(TechniqueService.getDefinition('technique-api-invalid'), null);
        } finally {
            if (server.listening) {
                server.closeAllConnections();
                await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
            }
        }
    });
});

test('legacy duplicate semantic identities retain IDs and require exact references when ambiguous', async () => {
    await withWorld(({ actor, target1 }) => {
        const first = definition('legacy-shared-one', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }));
        TechniqueService.addDefinition(first, { origin: 'editor' });
        const saved = TechniqueService.toJSON();
        const savedFirst = saved.definitions.find(item => item.id === first.id);
        savedFirst.unique = true;
        const second = structuredClone(savedFirst);
        second.id = 'legacy-shared-two';
        second.name = 'Other legacy technique';
        second.revisions[0].effects[0].amount = 2;
        saved.definitions.push(second);
        TechniqueService.hydrate(saved);
        assert.equal(TechniqueService.getDefinition(first.id).revisions[0].effects[0].amount, 1);
        assert.equal(TechniqueService.getDefinition(second.id).revisions[0].effects[0].amount, 2);
        const copy = definition('candidate-ambiguous', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }));
        copy.semanticKey = first.semanticKey;
        assert.throws(() => TechniqueService.prepareLearningBatch([{ actor, operationId: 'ambiguous-legacy', techniques: [{ candidate: copy, provenance }] }]), error => {
            assert.match(error.message, /ambiguous|multiple/i);
            assert.match(error.message, /legacy-shared-one/);
            assert.match(error.message, /legacy-shared-two/);
            return true;
        });
        assert.equal(actor.techniques.length, 0);
        TechniqueService.commitLearningBatch(TechniqueService.prepareLearningBatch([
            { actor, operationId: 'legacy-first', techniques: [{ techniqueId: first.id, provenance }] },
            { actor: target1, operationId: 'legacy-second', techniques: [{ techniqueId: second.id, provenance }] }
        ]));
        assert.equal(actor.techniques[0].techniqueId, first.id);
        assert.equal(target1.techniques[0].techniqueId, second.id);
        assert.equal(TechniqueService.toJSON().definitions.filter(item => item.id.startsWith('legacy-shared-')).length, 2);
    });
});

test('generated NPC technique XML accepts only known canonical IDs and initializes owners independently', async () => {
    await withWorld(({ actor, target1, target2 }) => {
        const authored = mechanics({ effects: [{ id: 'guard', kind: 'buff', stacking: 'refresh', refreshPolicy: 'stronger', status: { name: 'Guard', description: 'A defensive stance.', duration: 4, attributes: [{ attribute: 'Strength', modifier: 2 }], skills: [], needBars: [] } }] });
        TechniqueService.addDefinition(definition('technique-npc-common', authored), { origin: 'editor' });
        TechniqueService.addDefinition(definition('technique-npc-unique', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] })), { origin: 'editor' });
        const legacy = TechniqueService.toJSON();
        legacy.definitions.find(item => item.id === 'technique-npc-unique').unique = true;
        TechniqueService.hydrate(legacy);

        const parsed = xml => {
            const document = Utils.parseXmlDocumentStrict(xml, 'text/xml');
            return parseGeneratedNpcTechniques(document.documentElement);
        };
        assert.deepEqual(parsed('<npc><startingTechniques><techniqueId>technique-npc-common</techniqueId></startingTechniques></npc>'), ['technique-npc-common']);
        assert.deepEqual(parsed('<npc/>'), []);
        assert.throws(() => parsed('<npc><startingTechniques attr="no"><techniqueId>technique-npc-common</techniqueId></startingTechniques></npc>'), /only <techniqueId> children/);
        assert.throws(() => parsed('<npc><startingTechniques><techniqueId>missing-technique</techniqueId></startingTechniques></npc>'), /not an exact canonical technique ID in the current world catalogue/);
        const quantityXml = Utils.parseXmlDocumentStrict('<npc><startingTechniques><techniqueId>technique-npc-unique</techniqueId></startingTechniques></npc>', 'text/xml');
        assert.deepEqual(parseGeneratedNpcTechniques(quantityXml.documentElement, { quantity: 2 }), ['technique-npc-unique']);
        assert.throws(() => parsed('<npc><startingTechniques><techniqueId>technique-npc-common</techniqueId><techniqueId>technique-npc-common</techniqueId></startingTechniques></npc>'), /distinct/);

        applyGeneratedNpcTechniques(target1, ['technique-npc-common']);
        applyGeneratedNpcTechniques(target2, ['technique-npc-common']);
        assert.equal(target1.techniques[0].techniqueId, 'technique-npc-common');
        assert.equal(target2.techniques[0].techniqueId, 'technique-npc-common');
        assert.notEqual(target1.techniques, target2.techniques);
        TechniqueService.improve({
            operationId: 'generated-npc-personal-edit', actor: target1, techniqueId: 'technique-npc-common',
            mechanics: { ...authored, revision: 2, effects: [{ ...authored.effects[0], status: { ...authored.effects[0].status, attributes: [{ attribute: 'Strength', modifier: 6 }] } }] },
            provenance: { kind: 'editor', reason: 'Generated actor isolation fixture.' }, origin: 'editor'
        });
        assert.equal(target1.techniques[0].mechanics.effects[0].status.attributes[0].modifier, 6);
        assert.equal(target2.techniques[0].mechanics.effects[0].status.attributes[0].modifier, 2);
    });
});

test('TinyBrain technique intent parser enforces child-only fields and canonical targets', () => {
    const parsed = TechniquePrompt.parseTechniqueIntent('<techniqueIntent><kind>use</kind><actor>Test Actor</actor><intent>Heal Target One.</intent><techniqueId>technique-canonical</techniqueId><targets><targetId>target-1</targetId></targets></techniqueIntent>');
    assert.deepEqual(parsed, { actor: 'Test Actor', intent: 'Heal Target One.', techniqueId: 'technique-canonical', targetIds: ['target-1'] });
    assert.equal(TechniquePrompt.parseTechniqueIntent('<techniqueIntent><kind>none</kind></techniqueIntent>'), null);
    assert.throws(() => TechniquePrompt.parseTechniqueIntent('<techniqueIntent mode="use"><kind>use</kind><actor>Test Actor</actor><intent>Heal.</intent><techniqueId>technique-canonical</techniqueId><targets><targetId>target-1</targetId></targets></techniqueIntent>'), /attributes/);
    assert.throws(() => TechniquePrompt.parseTechniqueIntent('<techniqueIntent><kind>use</kind><actor>Test Actor</actor><intent>Heal.</intent><techniqueId>technique-canonical</techniqueId><targets><targetId>target-1</targetId><targetId>target-1</targetId></targets></techniqueIntent>'), /distinct actor IDs/);
    assert.throws(() => TechniquePrompt.parseTechniqueIntent('<techniqueIntent><kind>use</kind><actor>Test Actor</actor><intent>Heal.</intent><techniqueId>technique-canonical</techniqueId><targets><targetId>target-1</targetId></targets><ignored>value</ignored></techniqueIntent>'), /unsupported <ignored>/);
});

test('event suppression accepts only the exact committed mutation reference and leaves unrelated effects actionable', async () => {
    await withWorld(async ({ actor }) => {
        learn(actor, 'technique-receipt-event', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 2 }] }));
        actor.setHealth(actor.health - 5);
        const receipt = await TechniqueService.execute({ operationId: 'event-reference-use', turnId: 'event-turn', actor, techniqueId: 'technique-receipt-event' });
        const xml = `<events><healRecover><characterName>${actor.name}</characterName><techniqueReceipt><operationId>${receipt.operationId}</operationId><mutationId>${receipt.effects[0].mutationId}</mutationId></techniqueReceipt></healRecover></events>`;
        const parsed = Utils.parseXmlDocumentStrict(xml, 'text/xml');
        const linked = parsed.documentElement.firstChild;
        assert.equal(TechniqueEvents.suppressReferencedMutation(linked, 'healRecover'), true);

        const unrelatedXml = `<events><healRecover><characterName>${actor.name}</characterName><amount>2</amount></healRecover></events>`;
        const unrelated = Utils.parseXmlDocumentStrict(unrelatedXml, 'text/xml').documentElement.firstChild;
        assert.equal(TechniqueEvents.suppressReferencedMutation(unrelated, 'healRecover'), false);

        const wrongReferenceXml = `<events><healRecover><characterName>${actor.name}</characterName><techniqueReceipt><operationId>${receipt.operationId}</operationId><mutationId>other-action</mutationId></techniqueReceipt></healRecover></events>`;
        const wrongReference = Utils.parseXmlDocumentStrict(wrongReferenceXml, 'text/xml').documentElement.firstChild;
        assert.throws(() => TechniqueEvents.suppressReferencedMutation(wrongReference, 'healRecover'), /does not belong to receipt/);
    });
});

test('Thing create commit binds grants to the new item and copies get fresh pinned grant identities', async () => {
    await withWorld(() => {
        TechniqueService.addDefinition(definition('technique-item-grant', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 2 }] })), { origin: 'editor' });
        const mutations = new ThingMutationService({ ThingClass: Thing, getModExtensionRegistry: () => null });
        const prepared = mutations.prepareCreate({
            name: 'Granting Focus', description: 'Temporarily grants access to a technique.', thingType: 'item',
            techniqueGrants: [{ id: 'grant-pending', techniqueId: 'technique-item-grant', definitionRevision: 1, teaches: false, provenance: { kind: 'item', reason: 'Pinned item grant fixture.' } }]
        });
        assert.equal(prepared.candidate.id, null);
        assert.equal(prepared.candidate.techniqueGrants[0].sourceItemId, null);

        const runtimeThings = new Map();
        const { thing, receipt } = mutations.commitCreate(prepared, { runtimeRegistry: runtimeThings });
        assert.equal(receipt.operation, 'create');
        assert.equal(thing.techniqueGrants[0].sourceItemId, thing.id);
        assert.equal(runtimeThings.get(thing.id), thing);
        const hydrated = Thing.fromJSON(JSON.parse(JSON.stringify(thing.toJSON())), { register: false });
        assert.deepEqual(hydrated.techniqueGrants, thing.techniqueGrants);

        const copy = thing.copy({ name: 'Copied Granting Focus' });
        assert.notEqual(copy.id, thing.id);
        assert.notEqual(copy.techniqueGrants[0].id, thing.techniqueGrants[0].id);
        assert.equal(copy.techniqueGrants[0].sourceItemId, copy.id);
        assert.equal(copy.techniqueGrants[0].techniqueId, thing.techniqueGrants[0].techniqueId);
        assert.equal(copy.techniqueGrants[0].definitionRevision, thing.techniqueGrants[0].definitionRevision);
        assert.throws(() => thing.techniqueGrants = [{ ...copy.techniqueGrants[0], sourceItemId: thing.id }], /already belongs to another item/);
        assert.equal(thing.techniqueGrants[0].id, 'grant-pending');
    });
});

test('cross-discipline membership stages atomically, persists, and remains idempotent', async () => {
    await withWorld(({ actor }) => {
        TechniqueService.addDiscipline({ id: 'discipline-second', name: 'Second Discipline', description: 'A second practice.', publicAccess: false });
        TechniqueService.addDiscipline({ id: 'discipline-private', name: 'Private Discipline', description: 'A private practice.', publicAccess: false });
        const raw = definition('shared-membership', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }));
        raw.disciplineId = 'discipline-private';
        TechniqueService.addDefinition(raw, { origin: 'editor' });
        assert.deepEqual(Technique.fromJSON(raw).toJSON().disciplineIds, ['discipline-private']);
        const group = { actor, operationId: 'membership-init', techniques: [
            { techniqueId: raw.id, disciplineId: 'discipline-second', provenance },
            { techniqueId: raw.id, disciplineId: 'discipline-second', provenance }
        ] };
        const before = TechniqueService.toJSON();
        const prepared = TechniqueService.prepareLearningBatch([group], { origin: 'editor' });
        assert.deepEqual(TechniqueService.toJSON(), before);
        assert.deepEqual(TechniqueService.getPreparedLearningCatalogue(prepared).definitions.find(item => item.id === raw.id).disciplineIds, ['discipline-private', 'discipline-second']);
        const original = actor.setTechniques;
        let firstWrite = true;
        actor.setTechniques = function (value) {
            if (firstWrite) { firstWrite = false; throw new Error('membership write failure'); }
            return original.call(this, value);
        };
        try { assert.throws(() => TechniqueService.commitLearningBatch(prepared), /membership write failure/); }
        finally { actor.setTechniques = original; }
        assert.deepEqual(TechniqueService.toJSON(), before);
        assert.deepEqual(actor.disciplineAccess, []);
        assert.deepEqual(actor.techniques, []);
        TechniqueService.commitLearningBatch(TechniqueService.prepareLearningBatch([group], { origin: 'editor' }));
        assert.equal(actor.techniques.length, 1);
        assert.deepEqual(actor.disciplineAccess.map(entry => entry.disciplineId), ['discipline-second']);
        const saved = TechniqueService.toJSON();
        assert.deepEqual(saved.definitions.find(item => item.id === raw.id).disciplineIds, ['discipline-private', 'discipline-second']);
        TechniqueService.hydrate(JSON.parse(JSON.stringify(saved)));
        assert.deepEqual(TechniqueService.getDefinition(raw.id).disciplineIds, ['discipline-private', 'discipline-second']);
        const outsider = new Player({ id: 'membership-outsider', name: 'Outsider', description: 'An untrained actor.' });
        assert.throws(() => TechniqueService.learn({ actor: outsider, operationId: 'membership-denied', techniqueId: raw.id, provenance }), /access/i);
        TechniqueService.grantDiscipline({ actor: outsider, operationId: 'membership-grant', disciplineId: 'discipline-second', provenance });
        TechniqueService.learn({ actor: outsider, operationId: 'membership-allowed', techniqueId: raw.id, provenance });
        assert.equal(outsider.techniques.length, 1);
    });
});

test('initial learning stages access atomically, restores it on write failure, and rejects stale access', async () => {
    await withWorld(({ actor }) => {
        const candidate = definition('atomic-access-technique', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }));
        const group = { actor, operationId: 'atomic-access-init', techniques: [{ candidate, provenance }] };
        const before = TechniqueService.toJSON();
        const prepared = TechniqueService.prepareLearningBatch([group], { origin: 'editor' });
        assert.deepEqual(actor.disciplineAccess, []);
        assert.equal(actor.techniques.length, 0);
        const original = actor.setTechniques;
        let first = true;
        actor.setTechniques = function (value) {
            if (first) { first = false; throw new Error('injected actor write failure'); }
            return original.call(this, value);
        };
        try { assert.throws(() => TechniqueService.commitLearningBatch(prepared), /injected actor write failure/); }
        finally { actor.setTechniques = original; }
        assert.deepEqual(actor.disciplineAccess, []);
        assert.equal(actor.techniques.length, 0);
        assert.deepEqual(TechniqueService.toJSON(), before);
        const stale = TechniqueService.prepareLearningBatch([group], { origin: 'editor' });
        TechniqueService.grantDiscipline({ actor, operationId: 'intervening-access', disciplineId: 'discipline-test', provenance });
        assert.throws(() => TechniqueService.commitLearningBatch(stale), /changed during initial technique preparation/);
        assert.equal(actor.techniques.length, 0);
        assert.equal(TechniqueService.getDefinition(candidate.id), null);
        assert.equal(TechniqueService.getReceipt(group.operationId), null);
    });
});

test('domain ID migration rewrites live technique receipts and learned sources while preserving operation identity', async () => {
    await withWorld(async ({ actor, location, region }) => {
        const DomainIdMigration = require('../DomainIdMigration.js');
        const previousSceneSummaries = Globals.sceneSummaries;
        Globals.sceneSummaries = { serialize: () => ({}), load() {}, clear() {} };
        try {
            const id = 'technique-old-ward';
            const ward = mechanics({ effects: [{ id: 'ward', kind: 'buff', status: { name: 'Guard', description: 'Protection.', duration: 2, attributes: [{ attribute: 'Strength', modifier: 1 }] } }] });
            TechniqueService.addDefinition(definition(id, ward), { actor, origin: 'editor' });
            learn(actor, id, ward);
            const receipt = await TechniqueService.execute({ operationId: 'operation-stable', turnId: 'turn-stable', actor, techniqueId: id, targetIds: [actor.id] });
            const snapshot = Utils.serializeGameState({ currentPlayer: actor, gameLocations: new Map([[location.id, location]]), gameLocationExits: new Map(), regions: new Map([[region.id, region]]), chatHistory: [], generatedImages: new Map(), things: new Map(), players: new Map([[actor.id, actor]]), skills: new Map(), factions: new Map(), pendingRegionStubs: new Map() });
            snapshot.metadata.saveFileSaveVersion = 1.2;
            const { serialized, replacements } = DomainIdMigration.prepare(snapshot);
            const changed = serialized.techniques.receipts.find(item => item.operationId === receipt.operationId);
            assert.ok(changed);
            assert.equal(changed.operationId, 'operation-stable');
            assert.equal(changed.techniqueId, replacements[id]);
            assert.equal(changed.actorId, replacements[actor.id]);
            assert.ok(changed.effects[0].mutationId.includes(replacements[actor.id]));
            assert.equal(changed.source.sourceId, `learned:${replacements[id]}`);
            assert.equal(TechniqueService.validateState(serialized.techniques, { actors: Object.values(serialized.players), things: [] }), true);
            const { createHydrationContext } = require('./helpers/locationFixtures.js');
            const context = createHydrationContext();
            Utils.hydrateGameState(serialized, { ...context, preserveRuntimeSnapshot: true });
            assert.equal(TechniqueService.getReceipt('operation-stable').effects[0].mutationId, changed.effects[0].mutationId);
            assert.equal(context.players.get(replacements[actor.id]).techniques[0].techniqueId, replacements[id]);
        } finally { Globals.sceneSummaries = previousSceneSummaries; }
    });
});

test('domain migration rewrites equipped status and grant source identities in receipts', async () => {
    await withWorld(async ({ actor, location, region }) => {
        const DomainIdMigration = require('../DomainIdMigration.js');
        const previousSceneSummaries = Globals.sceneSummaries;
        Globals.sceneSummaries = { serialize: () => ({}), load() {}, clear() {} };
        try {
            const id = 'technique-old-guard';
            const ward = mechanics({ effects: [{ id: 'ward', kind: 'buff', status: { name: 'Guard', description: 'Protection.', duration: 2, attributes: [{ attribute: 'Strength', modifier: 1 }] } }] });
            TechniqueService.addDefinition(definition(id, ward), { actor, origin: 'editor' });
            const item = new Thing({ id: 'thing_old_lens', name: 'Ward Lens', description: 'A lens.', thingType: 'item', slot: 'hands', causeStatusEffect: { applyToEquipper: true, id: 'status_old_aura', name: 'Lens Aura', description: 'A protective aura.', duration: -1, techniqueGrants: [{ id: 'tgrant_old_guard', techniqueId: id, definitionRevision: 1, provenance: { kind: 'item', reason: 'Lens grant.' } }] } });
            actor.addInventoryItem(item);
            assert.equal(actor.equipItemInSlot(item, 'Right hand'), true);
            const status = actor.getStatusEffects().find(effect => effect.id.startsWith('equipped_status:'));
            const sourceId = `status:${actor.id}:${status.techniqueGrants[0].id}`;
            await TechniqueService.execute({ operationId: 'equipped-operation', turnId: 'turn-1', actor, techniqueId: id, sourceId, targetIds: [actor.id] });
            const snapshot = Utils.serializeGameState({ currentPlayer: actor, gameLocations: new Map([[location.id, location]]), gameLocationExits: new Map(), regions: new Map([[region.id, region]]), chatHistory: [], generatedImages: new Map(), things: new Map([[item.id, item]]), players: new Map([[actor.id, actor]]), skills: new Map(), factions: new Map(), pendingRegionStubs: new Map() });
            snapshot.metadata.saveFileSaveVersion = 1.2;
            const { serialized, replacements } = DomainIdMigration.prepare(snapshot);
            const receipt = serialized.techniques.receipts.find(entry => entry.operationId === 'equipped-operation');
            assert.equal(receipt.source.sourceId, `status:${replacements[actor.id]}:equipped_grant:${replacements[item.id]}:${replacements.tgrant_old_guard}`);
            assert.equal(receipt.source.statusId, `equipped_status:${replacements[item.id]}:${replacements.status_old_aura}`);
        } finally { Globals.sceneSummaries = previousSceneSummaries; }
    }, { gearSlotsYaml: 'gear_slots:\n  hands:\n    - Right hand\n    - Left hand\n' });
});

test('reused item family creates distinct Things and rebinds each technique grant', async () => {
    await withWorld(async () => {
        const ItemReuseService = require('../ItemReuseService.js');
        TechniqueService.addDefinition(definition('technique-family-grant', mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 2 }] })), { origin: 'editor' });
        let calls = 0;
        const service = new ItemReuseService({
            rarityDefinitions: [{ key: 'common', label: 'Common', prevalence: 1 }],
            matchFamilies: async ({ requests }) => requests.map(({ candidates }) => ({ familyReference: candidates[0].reference })),
            authorFamily: async () => {
                calls++;
                return { name: 'Ward Focus', minimumRarity: 'common', maximumRarity: 'common', variants: [{
                    name: 'Ward Focus', description: 'A focus that grants a ward.', itemOrScenery: 'item', rarity: 'common',
                    attributeBonuses: [], techniqueGrants: [{ techniqueId: 'technique-family-grant', definitionRevision: 1, teaches: false, provenance: { kind: 'item', reason: 'Focus grants a ward.' } }]
                }] };
            }
        });
        const mutations = new ThingMutationService({ ThingClass: Thing, getModExtensionRegistry: () => null });
        const session = service.createSession();
        const rawFirst = await session.resolve({ name: 'Ward Focus', rarity: 'common' });
        const rawSecond = await session.resolve({ name: 'Ward Focus', rarity: 'common' });
        const create = raw => mutations.commitCreate(mutations.prepareCreate({
            name: raw.name, description: raw.description, thingType: 'item', rarity: raw.rarity,
            techniqueGrants: raw.techniqueGrants
        })).thing;
        const first = create(rawFirst);
        const second = create(rawSecond);
        session.commit();
        assert.equal(calls, 1);
        assert.notEqual(first.id, second.id);
        assert.notEqual(first.techniqueGrants[0].id, second.techniqueGrants[0].id);
        assert.equal(first.techniqueGrants[0].sourceItemId, first.id);
        assert.equal(second.techniqueGrants[0].sourceItemId, second.id);
        assert.equal(first.techniqueGrants[0].techniqueId, 'technique-family-grant');
    });
});

test('charge technique aggregates exact owned item costs, checks both outcomes, and replays the committed receipt', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const cell = new Thing({ name: 'Energy Cell', description: 'A cell.', thingType: 'item', chargePool: { mode: 'continuous', amount: 0.3, capacity: 1, unit: 'energy' } });
        actor.addInventoryItem(cell);
        const cost = amount => ({ resource: 'charge', binding: 'ownedItem', itemId: cell.id, amount });
        learn(actor, 'technique-cell', mechanics({ target: 'single', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' }, costs: [cost(0.1), cost(0.2)], failureCosts: [cost(0.1)], effects: [{ id: 'restore', kind: 'healing', amount: 1 }] }));
        let rolls = 0;
        const options = { operationId: 'cell-use', turnId: 'cell-turn', actor, techniqueId: 'technique-cell', targetIds: [target1.id], prepareCheck: async () => { rolls++; return { success: true }; } };
        const receipt = await TechniqueService.execute(options);
        assert.equal(cell.chargePool.amount, 0);
        assert.equal(receipt.costs[0].amount, 0.3);
        assert.deepEqual(await TechniqueService.execute(options), receipt);
        assert.equal(rolls, 1);
        const insufficient = await TechniqueService.execute({ ...options, operationId: 'cell-unaffordable' });
        assert.equal(insufficient.success, false);
        assert.deepEqual(insufficient.costs, []);
        assert.equal(cell.chargePool.amount, 0);
        assert.equal(rolls, 1);
    });
});

test('per-target component costs sum across actual area targets and replay without another debit', async () => {
    await withWorld(async ({ actor, target1, target2 }) => {
        actor.setHealth(20);
        target1.setHealth(3);
        target2.setHealth(3);
        learn(actor, 'technique-per-target-pricing', mechanics({
            target: 'area',
            costs: [{ resource: 'health', amount: 2, perTarget: true }, { resource: 'health', amount: 1, perTarget: true }],
            effects: [{ id: 'restore', kind: 'healing', amount: 2 }]
        }));
        const request = { operationId: 'area-priced-once', turnId: 'area-turn', actor, techniqueId: 'technique-per-target-pricing', targetIds: [target1.id, target2.id] };
        const receipt = await TechniqueService.execute(request);
        assert.equal(actor.health, 9);
        assert.equal(target1.health, 5);
        assert.equal(target2.health, 5);
        assert.deepEqual(await TechniqueService.execute(request), receipt);
        assert.equal(actor.health, 9);
        assert.equal(target1.health, 5);
    });
});

test('inline summon preparation is pure and undo removes the staged template and actor', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor, location }) => {
        Utility.reset();
        const registry = new Map([[actor.id, actor]]);
        Utility.setActorRegistry(registry);
        try {
            const effect = Utility.normalizeEffect({ id: 'summon', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template: { name: 'Test Familiar', description: 'A temporary familiar.', level: 1, attributes: {}, skills: {} } });
            const before = Utility.toJSON();
            const prepared = Utility.prepareEffect({ actor, target: actor, effect, operationId: 'summon-rollback' });
            assert.deepEqual(Utility.toJSON(), before);
            assert.equal(registry.size, 1);
            const applied = Utility.applyEffect({ actor, target: actor, effect, prepared, operationId: 'summon-rollback' });
            assert.ok(registry.has(applied.receipt.actorId));
            assert.equal(Utility.toJSON().templates.length, 1);
            applied.undo();
            assert.deepEqual(Utility.toJSON(), before);
            assert.equal(registry.has(applied.receipt.actorId), false);
            assert.equal(Player.getById(applied.receipt.actorId), null);
            assert.equal(location.npcIds.includes(applied.receipt.actorId), false);
        } finally {
            Utility.reset();
            Utility.setActorRegistry(new Map());
        }
    });
});

test('area teleport moves the player and selected party cohort together', async () => {
    await withWorld(async ({ actor, target1, region }) => {
        const destination = new Location({ id: 'teleport-destination', name: 'Destination', description: 'A destination.', regionId: region.id });
        assert.equal(actor.addPartyMember(target1.id), true);
        learn(actor, 'technique-area-teleport', mechanics({ target: 'area', effects: [{ id: 'travel', kind: 'teleport', destinationId: destination.id }] }));
        const receipt = await TechniqueService.execute({ operationId: 'area-party-teleport', turnId: 'teleport-turn', actor, techniqueId: 'technique-area-teleport', targetIds: [actor.id, target1.id] });
        assert.equal(receipt.success, true);
        assert.equal(actor.currentLocation, destination.id);
        assert.equal(target1.isInPlayerParty, true);
        assert.equal(actor.partyMembers.has(target1.id), true);
    });
});

test('resurrection restores dead player and party NPC while preserving unrelated statuses', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor, target1 }) => {
        assert.equal(actor.addPartyMember(target1.id), true);
        const effect = Utility.normalizeEffect({ id: 'revive', kind: 'resurrection', health: 4 });
        for (const [caster, dead] of [[actor, target1], [target1, actor]]) {
            const deceasedName = dead === actor ? 'deceased' : 'Deceased';
            const incapacitatedName = dead === actor ? 'incapacitated' : 'Incapacitated';
            dead.addStatusEffect({ name: deceasedName, description: 'Deceased', duration: null });
            dead.addStatusEffect({ name: incapacitatedName, description: 'Incapacitated', duration: null });
            dead.addStatusEffect({ name: 'Blessed', description: 'Blessed', duration: 3 });
            dead.isDead = true;
            dead.setHealth(0);
            const prepared = Utility.prepareEffect({ actor: caster, target: dead, effect, operationId: `revive-${dead.id}` });
            const result = Utility.applyEffect({ actor: caster, target: dead, effect, prepared, operationId: `revive-${dead.id}` });
            assert.equal(dead.isDead, false);
            assert.equal(dead.health, 4);
            assert.deepEqual(dead.toJSON().statusEffects.map(status => status.name), ['Blessed']);
            result.undo();
            assert.equal(dead.isDead, true);
            assert.equal(dead.health, 0);
            assert.ok(dead.toJSON().statusEffects.some(status => status.name === deceasedName));
            dead.isDead = false;
            dead.setHealth(4);
            dead.setStatusEffects([]);
        }
    });
});

test('reviewed rebase affects only one owner, preserves history and replays its receipt', async () => {
    await withWorld(({ actor, target1 }) => {
        const id = 'technique-reviewed-rebase';
        const base = mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 3 }] });
        learn(actor, id, base);
        learn(target1, id, base);
        const editor = { kind: 'editor', reason: 'Review personal revision.' };
        TechniqueService.improve({ operationId: 'rebase-personal-edit', actor, techniqueId: id, mechanics: { ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 8 }] }), revision: 2 }, provenance: editor, origin: 'editor' });
        TechniqueService.reviseDefinition(id, { ...mechanics({ effects: [{ id: 'heal', kind: 'healing', amount: 6 }] }), revision: 2 }, { actor, origin: 'editor' });
        const request = { actor, techniqueId: id, expectedDefinitionRevision: 1, expectedPersonalRevision: 2, expectedCatalogRevision: 2, targetDefinitionRevision: 2 };
        const preview = TechniqueService.previewPersonalReset(request);
        assert.equal(preview.mode, 'rebase');
        assert.equal(preview.before.effects[0].amount, 8);
        assert.equal(preview.after.effects[0].amount, 6);
        assert.equal(actor.techniques[0].personalRevision, 2);
        const receipt = TechniqueService.resetPersonal({ ...request, operationId: 'rebase-owner', provenance: editor });
        assert.equal(actor.techniques[0].definitionRevision, 2);
        assert.equal(actor.techniques[0].personalRevision, 3);
        assert.equal(actor.techniques[0].revisionHistory.at(-1).effects[0].amount, 8);
        assert.equal(target1.techniques[0].definitionRevision, 1);
        assert.equal(target1.techniques[0].mechanics.effects[0].amount, 3);
        assert.deepEqual(TechniqueService.resetPersonal({ ...request, operationId: 'rebase-owner', provenance: editor }), receipt);
        assert.throws(() => TechniqueService.previewPersonalReset(request), /stale/);
        assert.equal(TechniqueService.getDefinition(id).revisions.length, 2);
    });
});

test('weapon technique uses selected equipped source, mitigates modified damage, and replays once', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const weapon = new Thing({ id: 'weapon-test-blade', name: 'Test Blade', description: 'A blade.', thingType: 'item', slot: 'weapon' });
        actor.addInventoryItem(weapon);
        assert.equal(actor.equipItemInSlot(weapon, 'Right hand'), true);
        learn(actor, 'technique-weapon-hit', mechanics({ target: 'single', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 }, effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 2, bonus: 1 }] }));
        target1.setHealth(15);
        let rolls = 0;
        const request = { operationId: 'weapon-hit', turnId: 'weapon-turn', actor, techniqueId: 'technique-weapon-hit', weaponItemId: weapon.id, targetIds: [target1.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async ({ weaponItemId }) => {
            rolls++;
            assert.equal(weaponItemId, weapon.id);
            return { success: true, damage: { weaponThingId: weapon.id, calculation: { unmitigatedDamage: 4, toughnessReduction: 2, damageEffectivenessMultiplier: 1 } } };
        } };
        const receipt = await TechniqueService.execute(request);
        assert.equal(target1.health, 8);
        assert.deepEqual(await TechniqueService.execute(request), receipt);
        assert.equal(target1.health, 8);
        assert.equal(rolls, 1);
        await assert.rejects(TechniqueService.execute({ ...request, operationId: 'wrong-weapon', weaponItemId: 'missing' }), /not equipped/);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n    - Left hand\n' });
});

test('weapon charge payment is native once and rejects an explicit underpayment', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const weapon = new Thing({ id: 'weapon-powered-test', name: 'Powered Blade', description: 'A powered blade.', thingType: 'item', slot: 'weapon', chargePool: { mode: 'continuous', amount: 10, capacity: 10, unit: 'energy', costPerUse: 2 } });
        actor.addInventoryItem(weapon);
        assert.equal(actor.equipItemInSlot(weapon, 'Right hand'), true);
        const strike = [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }];
        const check = { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 };
        learn(actor, 'technique-powered-hit', mechanics({ target: 'single', check, effects: strike }));
        const options = { operationId: 'powered-miss', turnId: 'powered-turn', actor, techniqueId: 'technique-powered-hit', weaponItemId: weapon.id, targetIds: [target1.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async () => ({ success: false }) };
        const receipt = await TechniqueService.execute(options);
        assert.equal(weapon.chargePool.amount, 8);
        assert.deepEqual(await TechniqueService.execute(options), receipt);
        assert.equal(weapon.chargePool.amount, 8);
        const charge = amount => ({ resource: 'charge', binding: 'ownedItem', itemId: weapon.id, amount });
        learn(actor, 'technique-powered-underpay', mechanics({ target: 'single', check, costs: [charge(1)], effects: strike }));
        await assert.rejects(TechniqueService.execute({ ...options, operationId: 'powered-underpay', techniqueId: 'technique-powered-underpay' }), /below its native cost/);
        assert.equal(weapon.chargePool.amount, 8);
        learn(actor, 'technique-powered-explicit', mechanics({ target: 'single', check, costs: [charge(3)], effects: strike }));
        await TechniqueService.execute({ ...options, operationId: 'powered-explicit', techniqueId: 'technique-powered-explicit' });
        assert.equal(weapon.chargePool.amount, 5);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n' });
});

test('summon expiry returns existing party NPC and removes a dead template summon with owned items dropped', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor, target1, location, region }) => {
        Utility.reset();
        const registry = new Map([[actor.id, actor], [target1.id, target1]]);
        Utility.setActorRegistry(registry);
        try {
            const origin = new Location({ id: 'summon-origin', name: 'Origin', description: 'An origin.', regionId: region.id });
            target1.setLocation(origin);
            origin.addNpcId(target1.id);
            const oldEffect = Utility.normalizeEffect({ id: 'existing', kind: 'summon', summonMode: 'existing', actorId: target1.id, lifetimeMinutes: 3 });
            const oldPrepared = Utility.prepareEffect({ actor, target: actor, effect: oldEffect, operationId: 'existing-expiry' });
            Utility.applyEffect({ actor, target: actor, effect: oldEffect, prepared: oldPrepared, operationId: 'existing-expiry' });
            assert.equal(actor.addPartyMember(target1.id), true);
            assert.deepEqual(Utility.expireDue(oldPrepared.expiresAtWorldMinute - 1), []);
            assert.deepEqual(Utility.expireDue(oldPrepared.expiresAtWorldMinute), [{ actorId: target1.id, disposition: 'returned' }]);
            assert.equal(target1.currentLocation, origin.id);
            assert.equal(target1.isInPlayerParty, false);
            assert.equal(origin.npcIds.includes(target1.id), true);
            const effect = Utility.normalizeEffect({ id: 'new', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template: { name: 'Expiry Familiar', description: 'A temporary familiar.', level: 1, attributes: {}, skills: {} } });
            const prepared = Utility.prepareEffect({ actor, target: actor, effect, operationId: 'new-expiry' });
            const result = Utility.applyEffect({ actor, target: actor, effect, prepared, operationId: 'new-expiry' });
            const familiar = registry.get(result.receipt.actorId);
            const item = new Thing({ id: 'summon-owned-item', name: 'Found Token', description: 'A found token.', thingType: 'item' });
            familiar.addInventoryItem(item);
            const stock = new Thing({ id: 'summon-barter-stock', name: 'Stock Token', description: 'Barter stock.', thingType: 'item' });
            familiar.addBarterInventoryItem(stock);
            familiar.isDead = true;
            assert.deepEqual(Utility.expireDue(prepared.expiresAtWorldMinute), [{ actorId: familiar.id, disposition: 'removed' }]);
            assert.equal(Player.getById(familiar.id), null);
            assert.equal(registry.has(familiar.id), false);
            assert.equal(location.npcIds.includes(familiar.id), false);
            assert.equal(location.thingIds.includes(item.id), true);
            assert.equal(location.thingIds.includes(stock.id), true);
            assert.equal(stock.metadata.barterOwnerId, undefined);
            assert.equal(Utility.toJSON().active.length, 0);
        } finally { Utility.reset(); Utility.setActorRegistry(new Map()); }
    });
});

test('active summon and template survive a save file and reject malformed state before installation', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor, location, region }) => {
        const priorSummaries = Globals.sceneSummaries;
        Globals.sceneSummaries = { serialize: () => ({}), load() {}, clear() {} };
        const saveDir = fs.mkdtempSync(path.join(process.cwd(), 'tmp', 'summon-roundtrip-'));
        Utility.reset();
        const players = new Map([[actor.id, actor]]);
        Utility.setActorRegistry(players);
        try {
            const effect = Utility.normalizeEffect({ id: 'summon', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template: { name: 'Saved Familiar', description: 'A saved familiar.', level: 1, attributes: {}, skills: {} } });
            learn(actor, 'technique-summon-save', mechanics({ effects: [effect] }));
            const receipt = await TechniqueService.execute({ actor, techniqueId: 'technique-summon-save', operationId: 'summon-save', turnId: 'summon-save-turn', targetIds: [actor.id] });
            const mutation = receipt.effects[0].mutation;
            const savedSummons = Utility.toJSON();
            const serialized = Utils.serializeGameState({ currentPlayer: actor, gameLocations: new Map([[location.id, location]]), gameLocationExits: new Map(), regions: new Map([[region.id, region]]), chatHistory: [], generatedImages: new Map(), things: new Map(), players, skills: new Map(), factions: new Map(), pendingRegionStubs: new Map() });
            serialized.metadata.saveFileSaveVersion = Number(Globals.currentSaveVersion);
            const legacy = JSON.parse(JSON.stringify(serialized).replaceAll(mutation.actorId, 'legacy-summoned-actor').replaceAll(mutation.templateId, 'legacy-summon-template'));
            legacy.metadata.saveFileSaveVersion = 1.2;
            const migrated = require('../DomainIdMigration.js').prepare(legacy);
            const migratedLease = migrated.serialized.techniqueSummons.active[0];
            assert.equal(migratedLease.actorId, migrated.replacements['legacy-summoned-actor']);
            assert.equal(migratedLease.templateId, migrated.replacements['legacy-summon-template']);
            assert.equal(migratedLease.destinationLocationId, migrated.replacements[location.id]);
            const migratedMutation = migrated.serialized.techniques.receipts.find(entry => entry.operationId === 'summon-save').effects[0].mutation;
            assert.equal(migratedMutation.actorId, migratedLease.actorId);
            assert.equal(migratedMutation.templateId, migratedLease.templateId);
            assert.equal(migratedMutation.destinationId, migratedLease.destinationLocationId);
            await Utils.writeSerializedGameState(saveDir, serialized);
            const loaded = Utils.loadSerializedGameState(saveDir);
            assert.deepEqual(loaded.techniqueSummons, savedSummons);
            const context = () => ({ gameLocations: new Map(), gameLocationExits: new Map(), regions: new Map(), chatHistoryRef: [], generatedImages: new Map(), things: new Map(), players: new Map(), skills: new Map(), factions: new Map(), jobQueue: [], imageJobs: new Map(), pendingLocationImages: new Map(), npcGenerationPromises: new Map(), pendingRegionStubs: new Map() });
            const malformed = structuredClone(loaded);
            malformed.techniqueSummons.active[0].templateId = 'missing-template';
            assert.throws(() => Utils.hydrateGameState(malformed, context()), /templateId.*does not exist/);
            assert.equal(Player.getById(actor.id), actor);
            assert.deepEqual(Utility.toJSON(), savedSummons);
            const restored = context();
            Utils.hydrateGameState(loaded, restored);
            assert.deepEqual(Utility.toJSON(), savedSummons);
            assert.ok(restored.players.has(mutation.actorId));
            Utility.setActorRegistry(restored.players);
            const restoredActor = restored.players.get(actor.id);
            Globals.currentPlayer = restoredActor;
            assert.deepEqual(await TechniqueService.execute({ actor: restoredActor, techniqueId: 'technique-summon-save', operationId: 'summon-save', turnId: 'summon-save-turn', targetIds: [actor.id] }), receipt);
            assert.equal(restored.players.size, 2);
            assert.deepEqual(Utility.expireDue(mutation.expiresAtWorldMinute), [{ actorId: mutation.actorId, disposition: 'removed' }]);
        } finally {
            Utility.reset(); Utility.setActorRegistry(new Map()); Globals.sceneSummaries = priorSummaries;
            fs.rmSync(saveDir, { recursive: true, force: true });
        }
    });
});

test('unregistering a summoned actor cancels its lease before later expiry', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor }) => {
        Utility.reset();
        const registry = new Map([[actor.id, actor]]);
        Utility.setActorRegistry(registry);
        try {
            const effect = Utility.normalizeEffect({ id: 'summon', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template: { name: 'Removed Familiar', description: 'A familiar.', level: 1, attributes: {}, skills: {} } });
            const prepared = Utility.prepareEffect({ actor, target: actor, effect, operationId: 'removed-summon' });
            const result = Utility.applyEffect({ actor, target: actor, effect, prepared, operationId: 'removed-summon' });
            assert.equal(Utility.hasActiveLease(result.receipt.actorId), true);
            Player.unregister(registry.get(result.receipt.actorId));
            registry.delete(result.receipt.actorId);
            assert.equal(Utility.hasActiveLease(result.receipt.actorId), false);
            assert.deepEqual(Utility.expireDue(prepared.expiresAtWorldMinute), []);
        } finally { Utility.reset(); Utility.setActorRegistry(new Map()); }
    });
});

test('two equipped weapons keep the source available while requiring an exact selection', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const first = new Thing({ id: 'weapon-choice-one', name: 'First Blade', description: 'A blade.', thingType: 'item', slot: 'weapon' });
        const second = new Thing({ id: 'weapon-choice-two', name: 'Second Blade', description: 'A blade.', thingType: 'item', slot: 'weapon' });
        for (const item of [first, second]) actor.addInventoryItem(item);
        assert.equal(actor.equipItemInSlot(first, 'Right hand'), true);
        assert.equal(actor.equipItemInSlot(second, 'Left hand'), true);
        const id = 'technique-weapon-selection';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 }, effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }] }));
        const available = TechniqueService.getAvailable(actor).find(entry => entry.techniqueId === id);
        assert.equal(available.available, true);
        assert.equal(available.sources[0].available, true);
        assert.equal(available.sources[0].requiresWeaponSelection, true);
        const options = { operationId: 'weapon-selection', turnId: 'selection-turn', actor, techniqueId: id, targetIds: [target1.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async () => ({ success: false }) };
        await assert.rejects(TechniqueService.execute(options), /Multiple weapons.*Select one exact weaponItemId/);
        const receipt = await TechniqueService.execute({ ...options, weaponItemId: second.id });
        assert.equal(receipt.request.weaponItemId, second.id);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n    - Left hand\n' });
});

test('weapon rarity changes during preparation reject without charging or damaging', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const weapon = new Thing({ id: 'weapon-stale-rarity', name: 'Shifting Blade', description: 'A blade.', thingType: 'item', slot: 'weapon', chargePool: { mode: 'continuous', amount: 10, capacity: 10, unit: 'energy', costPerUse: 2 } });
        actor.addInventoryItem(weapon);
        actor.equipItemInSlot(weapon, 'Right hand');
        const id = 'technique-stale-weapon';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 }, effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }] }));
        const health = target1.health;
        await assert.rejects(TechniqueService.execute({ operationId: 'weapon-stale-rarity-use', turnId: 'weapon-stale-turn', actor, techniqueId: id, weaponItemId: weapon.id, targetIds: [target1.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async () => {
            weapon.rarity = 'rare';
            return { success: true, damage: { weaponThingId: weapon.id, calculation: { unmitigatedDamage: 4, toughnessReduction: 0, damageEffectivenessMultiplier: 1 } } };
        } }), /changed during preparation/);
        assert.equal(target1.health, health);
        assert.equal(weapon.chargePool.amount, 10);
        assert.equal(TechniqueService.getReceipt('weapon-stale-rarity-use'), null);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n' });
});

test('weapon technique consumes native attack calculation and scales before mitigation', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const source = fs.readFileSync(path.join(__dirname, '../api.js'), 'utf8');
        const start = source.indexOf('        const computeAttackOutcome =');
        const end = source.indexOf('        const buildAttackSummary =', start);
        assert.ok(start >= 0 && end > start);
        const compute = new Function('sanitizeNamedValue', 'resolveActorSkillInfo', 'resolveSkillDefinition', 'resolveActorAttributeInfo', 'resolveWeaponData', 'resolveDamageEffectivenessMultiplier', 'diceModule', `${source.slice(start, end)}; return computeAttackOutcome;`)(
            value => value || null,
            (_actor, name) => ({ key: name, value: 3, modifiers: [] }),
            () => ({ attribute: 'Strength' }),
            (_actor, name) => ({ key: name, modifier: name === 'Toughness' ? 2 : 1 }),
            (_actor, _name, item) => ({ thingId: item.id, name: item.name, baseDamage: 5, level: 1, rating: 1, rarity: 'common' }),
            rating => rating === 2 ? 0.5 : 1,
            null
        );
        const weapon = new Thing({ id: 'weapon-native-math', name: 'Native Blade', description: 'A blade.', thingType: 'item', slot: 'weapon' });
        actor.addInventoryItem(weapon);
        actor.equipItemInSlot(weapon, 'Right hand');
        const id = 'technique-native-math';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 }, effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 2, bonus: 1 }] }));
        const circumstances = [{ amount: 3, reason: 'higher ground' }, { amount: -2, reason: 'target has cover' }];
        const ordinary = compute({ attackEntry: { circumstanceModifiers: circumstances, attackerInfo: { attackSkill: 'Strength', damageAttribute: 'Strength' }, defenderInfo: { toughnessAttribute: 'Toughness' }, damageEffectiveness: 3 }, attacker: actor, defender: target1, weaponName: weapon.name, exactWeapon: weapon, dieRollOverride: 20 });
        assert.equal(ordinary.hit, true);
        assert.equal(ordinary.damage.calculation.toughnessReduction, 2);
        const adapterStart = source.indexOf('        async function prepareTechniqueCheck(');
        const adapterEnd = source.indexOf('        async function executeTechniqueOperation(', adapterStart);
        assert.ok(adapterStart >= 0 && adapterEnd > adapterStart);
        const adapter = new Function('resolveSkillDefinition', 'resolveActorAttributeKey', 'assertActorCanInitiateAttack', 'Thing', 'computeAttackOutcome', `${source.slice(adapterStart, adapterEnd)}; return prepareTechniqueCheck;`)(() => ({ attribute: 'Strength' }), () => 'Strength', () => {}, Thing, compute);
        const checked = await adapter({ actor, target: target1, technique: { name: 'Native Form' }, weaponItemId: weapon.id, circumstanceModifiers: circumstances, check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Toughness', damageEffectiveness: 2 } }, { dieRollOverride: 20 });
        assert.deepEqual(checked.hitRoll, ordinary.hitRoll);
        assert.equal(checked.hitRoll.circumstanceModifier, 1);
        assert.deepEqual(checked.damage, ordinary.damage, 'native damage calculation stays neutral until target assessment');
        const expected = Math.ceil((ordinary.damage.calculation.unmitigatedDamage * 2 + 1 - 2) * 0.5);
        target1.setHealth(target1.maxHealth);
        const before = target1.health;
        const receipt = await TechniqueService.execute({ operationId: 'native-math-use', turnId: 'native-math-turn', actor, techniqueId: id, weaponItemId: weapon.id, targetIds: [target1.id], assessDamageEffectiveness: async () => [2], prepareCheck: async () => checked });
        assert.equal(receipt.effects[0].weapon.finalDamage, expected);
        assert.equal(target1.health, Math.max(0, before - expected));
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n' });
});

test('party teleport shares one outcome in either target order on hit and miss', async () => {
    for (const success of [true, false]) for (const playerFirst of [true, false]) {
        await withWorld(async ({ actor, target1, location, region }) => {
            const destination = new Location({ id: 'cohort-destination', name: 'Destination', description: 'A destination.', regionId: region.id });
            actor.addPartyMember(target1.id);
            const id = 'technique-cohort-check';
            learn(actor, id, mechanics({ target: 'area', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' }, effects: [{ id: 'travel', kind: 'teleport', destinationId: destination.id }] }));
            let checks = 0;
            const receipt = await TechniqueService.execute({ operationId: `cohort-${success}-${playerFirst}`, turnId: 'cohort-turn', actor, techniqueId: id, targetIds: playerFirst ? [actor.id, target1.id] : [target1.id, actor.id], prepareCheck: async ({ target }) => { checks++; assert.equal(target.id, actor.id); return { success }; } });
            assert.equal(checks, 1);
            assert.deepEqual(receipt.effects.map(effect => effect.success), [success, success]);
            assert.equal(actor.currentLocation, success ? destination.id : location.id);
            assert.equal(actor.partyMembers.has(target1.id), true);
        });
    }
});

test('NPC caster can teleport itself and the player in the same area cast', async () => {
    await withWorld(async ({ actor, target1, location, region }) => {
        const destination = new Location({ id: 'npc-teleport-destination', name: 'Destination', description: 'A destination.', regionId: region.id });
        location.addNpcId(target1.id);
        const id = 'technique-npc-area-teleport';
        learn(target1, id, mechanics({ target: 'area', effects: [{ id: 'travel', kind: 'teleport', destinationId: destination.id }] }));
        await TechniqueService.execute({ operationId: 'npc-teleport-player', turnId: 'npc-teleport-turn', actor: target1, techniqueId: id, targetIds: [actor.id, target1.id] });
        assert.equal(actor.currentLocation, destination.id);
        assert.equal(target1.currentLocation, destination.id);
    });
});

test('native corpse processing retains a leased dead summon until its expiry', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor }) => {
        Utility.reset();
        const registry = new Map([[actor.id, actor]]);
        Utility.setActorRegistry(registry);
        try {
            const effect = Utility.normalizeEffect({ id: 'summon', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template: { name: 'Corpse Familiar', description: 'A familiar.', level: 1, attributes: {}, skills: {} } });
            const prepared = Utility.prepareEffect({ actor, target: actor, effect, operationId: 'corpse-summon' });
            const result = Utility.applyEffect({ actor, target: actor, effect, prepared, operationId: 'corpse-summon' });
            const familiar = registry.get(result.receipt.actorId);
            familiar.isDead = true;
            familiar.corpseCountdown = 0;
            const source = fs.readFileSync(path.join(__dirname, '../api.js'), 'utf8');
            const start = source.indexOf('        function processNpcCorpses(');
            const end = source.indexOf('        const requireLocationId =', start);
            assert.ok(start >= 0 && end > start);
            const deleted = [];
            const process = new Function('require', 'Player', 'deleteNpcById', `${source.slice(start, end)}; return processNpcCorpses;`)(require('node:module').createRequire(require.resolve('../api.js')), Player, id => { deleted.push(id); return { success: true }; });
            assert.deepEqual(process().removed, []);
            assert.deepEqual(deleted, []);
            assert.equal(Utility.hasActiveLease(familiar.id), true);
            assert.deepEqual(Utility.expireDue(prepared.expiresAtWorldMinute), [{ actorId: familiar.id, disposition: 'removed' }]);
        } finally { Utility.reset(); Utility.setActorRegistry(new Map()); }
    });
});

test('weapon damage failure rolls back native charge and prior target mutation', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const weapon = new Thing({ id: 'weapon-rollback', name: 'Rollback Blade', description: 'A blade.', thingType: 'item', slot: 'weapon', chargePool: { mode: 'continuous', amount: 5, capacity: 5, unit: 'energy', costPerUse: 2 } });
        actor.addInventoryItem(weapon); actor.equipItemInSlot(weapon, 'Right hand');
        const check = { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 };
        const id = 'technique-weapon-rollback';
        learn(actor, id, mechanics({ target: 'single', check, effects: [{ id: 'first', kind: 'healing', amount: 1 }, { id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }] }));
        target1.setHealth(5);
        const original = target1.modifyHealth.bind(target1);
        let calls = 0;
        target1.modifyHealth = (...args) => { if (++calls === 2) throw new Error('Injected weapon failure'); return original(...args); };
        await assert.rejects(TechniqueService.execute({ operationId: 'weapon-rollback-use', turnId: 'rollback-turn', actor, techniqueId: id, weaponItemId: weapon.id, targetIds: [target1.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async () => ({ success: true, damage: { weaponThingId: weapon.id, calculation: { unmitigatedDamage: 4, toughnessReduction: 1, damageEffectivenessMultiplier: 1 } } }) }), /Injected weapon failure/);
        assert.equal(target1.health, 5);
        assert.equal(weapon.chargePool.amount, 5);
        assert.equal(TechniqueService.getReceipt('weapon-rollback-use'), null);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n' });
});

test('area weapon hit and miss share one native charge and replay without reroll', async () => {
    await withWorld(async ({ actor, target1, target2 }) => {
        const weapon = new Thing({ id: 'weapon-area', name: 'Area Blade', description: 'A blade.', thingType: 'item', slot: 'weapon', chargePool: { mode: 'continuous', amount: 5, capacity: 5, unit: 'energy', costPerUse: 2 } });
        actor.addInventoryItem(weapon); actor.equipItemInSlot(weapon, 'Right hand');
        const id = 'technique-area-weapon';
        learn(actor, id, mechanics({ target: 'area', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength', damageEffectiveness: 3 }, effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }] }));
        target1.setHealth(10); target2.setHealth(10);
        let checks = 0;
        const options = { operationId: 'area-weapon-use', turnId: 'area-weapon-turn', actor, techniqueId: id, weaponItemId: weapon.id, targetIds: [target1.id, target2.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async ({ target, sharedAttackRoll }) => {
            checks++; assert.ok(sharedAttackRoll);
            return target.id === target1.id ? { success: true, damage: { weaponThingId: weapon.id, calculation: { unmitigatedDamage: 4, toughnessReduction: 1, damageEffectivenessMultiplier: 1 } } } : { success: false };
        } };
        const receipt = await TechniqueService.execute(options);
        assert.equal(weapon.chargePool.amount, 3);
        assert.equal(target1.health, 7); assert.equal(target2.health, 10);
        assert.deepEqual(await TechniqueService.execute(options), receipt);
        assert.equal(checks, 2); assert.equal(weapon.chargePool.amount, 3);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n' });
});

test('party NPC caster and player share a teleport outcome while nonparty target rolls independently', async () => {
    for (const cohortSuccess of [true, false]) {
        await withWorld(async ({ actor, target1, target2, location, region }) => {
            const destination = new Location({ id: 'npc-cohort-destination', name: 'Destination', description: 'A destination.', regionId: region.id });
            actor.addPartyMember(target1.id);
            location.addNpcId(target2.id);
            const id = 'technique-npc-cohort-teleport';
            learn(target1, id, mechanics({ target: 'area', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' }, effects: [{ id: 'travel', kind: 'teleport', destinationId: destination.id }] }));
            const seen = [];
            const receipt = await TechniqueService.execute({ operationId: `npc-cohort-${cohortSuccess}`, turnId: 'npc-cohort-turn', actor: target1, techniqueId: id, targetIds: [target1.id, target2.id, actor.id], prepareCheck: async ({ target }) => { seen.push(target.id); return { success: target.id === actor.id ? cohortSuccess : !cohortSuccess }; } });
            assert.deepEqual(new Set(seen), new Set([actor.id, target2.id]));
            assert.equal(seen.length, 2);
            assert.equal(receipt.effects.find(effect => effect.targetId === actor.id).success, cohortSuccess);
            assert.equal(receipt.effects.find(effect => effect.targetId === target1.id).success, cohortSuccess);
            assert.equal(receipt.effects.find(effect => effect.targetId === target2.id).success, !cohortSuccess);
            assert.equal(actor.currentLocation, cohortSuccess ? destination.id : location.id);
            assert.equal(target2.currentLocation, cohortSuccess ? location.id : destination.id);
        });
    }
});

test('two inline summons reuse one template within a committed operation', async () => {
    const Utility = require('../TechniqueUtilityEffects.js');
    await withWorld(async ({ actor }) => {
        Utility.reset();
        const registry = new Map([[actor.id, actor]]); Utility.setActorRegistry(registry);
        try {
            const template = { name: 'Twin Familiar', description: 'A temporary familiar.', level: 1, attributes: {}, skills: {} };
            const id = 'technique-twin-summon';
            learn(actor, id, mechanics({ effects: [{ id: 'first', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template }, { id: 'second', kind: 'summon', summonMode: 'template', lifetimeMinutes: 3, template }] }));
            const options = { operationId: 'summon-twins', turnId: 'summon-twins-turn', actor, techniqueId: id, targetIds: [actor.id] };
            const receipt = await TechniqueService.execute(options);
            const summoned = receipt.effects.map(effect => effect.mutation);
            assert.notEqual(summoned[0].actorId, summoned[1].actorId);
            assert.equal(summoned[0].templateId, summoned[1].templateId);
            assert.equal(Utility.toJSON().templates.length, 1);
            assert.equal(Utility.toJSON().active.length, 2);
            assert.deepEqual(await TechniqueService.execute(options), receipt);
            assert.equal(registry.size, 3);
        } finally { Utility.reset(); Utility.setActorRegistry(new Map()); }
    });
});

test('runtime utility selection chooses exact existing teleport destination and replays it', async () => {
    await withWorld(async ({ actor, location, region }) => {
        const destination = new Location({ id: 'runtime-destination', name: 'Runtime Destination', description: 'A destination.', regionId: region.id });
        const id = 'technique-runtime-teleport';
        learn(actor, id, mechanics({ effects: [{ id: 'travel', kind: 'teleport' }] }));
        const options = { operationId: 'runtime-teleport-use', turnId: 'runtime-teleport-turn', actor, techniqueId: id, targetIds: [actor.id], utilitySelections: { travel: { destinationId: destination.id } } };
        const receipt = await TechniqueService.execute(options);
        assert.equal(actor.currentLocation, destination.id);
        assert.equal(receipt.effects[0].mutation.fromLocationId, location.id);
        assert.equal(receipt.effects[0].mutation.destinationId, destination.id);
        assert.deepEqual(await TechniqueService.execute(options), receipt);
        await assert.rejects(TechniqueService.execute({ ...options, utilitySelections: { travel: { destinationId: location.id } } }), /different intent|different request|does not match/i);
    });
});

test('teleport preparation expands same-ID stubs before execution and rejects changed IDs or stale mechanics', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../api.js'), 'utf8');
    const start = source.indexOf('        async function prepareTechniqueTeleportDestinations(');
    const end = source.indexOf('        async function executeTechniqueOperation(', start);
    assert.ok(start >= 0 && end > start);
    const preview = { source: { sourceId: 'learned:test' }, mechanics: { effects: [{ id: 'travel', kind: 'teleport' }] }, targetIds: ['actor'] };
    const destination = { id: 'stub', isStub: true };
    const locations = new Map([['stub', destination]]);
    let previews = 0;
    let expand = async entry => { entry.isStub = false; return entry; };
    let after = preview;
    const helper = new Function('TechniqueService', 'gameLocations', 'Location', 'ensuremoveTurnResultDestinationUnstubbed', `${source.slice(start, end)}; return prepareTechniqueTeleportDestinations;`)(
        { preview: () => { previews++; return previews % 2 ? preview : after; } }, locations, { get: id => locations.get(id) }, entry => expand(entry)
    );
    const options = { utilitySelections: { travel: { destinationId: 'stub' } } };
    assert.deepEqual(await helper(options), preview);
    assert.equal(previews, 2);
    destination.isStub = true; previews = 0;
    expand = async () => ({ id: 'different' });
    await assert.rejects(helper(options), /expanded to location.*Select the resulting location ID/);
    destination.isStub = true; previews = 0;
    expand = async entry => { entry.isStub = false; return entry; };
    after = { ...preview, targetIds: ['other'] };
    await assert.rejects(helper(options), /changed while preparing/);
});

test('committed teleport invocation adds current destination context only for the moved player', () => {
    const source = fs.readFileSync(path.join(__dirname, '../api.js'), 'utf8');
    const start = source.indexOf('        function techniqueTeleportDestinationContext(');
    const end = source.indexOf('        async function prepareTechniqueTeleportDestinations(', start);
    assert.ok(start >= 0 && end > start);
    const destination = { id: 'dest', name: 'Courtyard', description: 'A sunny courtyard.', region: { name: 'Vale' }, isStub: false };
    const helper = new Function('Globals', 'gameLocations', 'Location', `${source.slice(start, end)}; return withTechniqueDestinationContext;`)({ currentPlayer: { id: 'player', currentLocation: 'dest' } }, new Map([['dest', destination]]), { get: () => null });
    const invocation = { content: 'Receipt', metadata: { techniqueReceipt: { effects: [{ success: true, kind: 'teleport', mutation: { actorId: 'player', destinationId: 'dest' } }] } } };
    const result = helper(invocation);
    assert.match(result.content, /Courtyard.*sunny courtyard.*Vale/);
    assert.equal(result.metadata.locationRefreshRequested, true);
    assert.deepEqual(result.metadata.techniqueDestinationContext, { id: 'dest', name: 'Courtyard', description: 'A sunny courtyard.', region: 'Vale' });
    const other = structuredClone(invocation); other.metadata.techniqueReceipt.effects[0].mutation.actorId = 'npc';
    assert.equal(helper(other), other);
    destination.isStub = true;
    assert.throws(() => helper(invocation), /unavailable destination/);
});

test('explicit teleport expands stub before costs, retains destination facts, and rejects region remap without mutation', async () => {
    await withWorld(async ({ actor, location, region }) => {
        const stub = new Location({ id: 'explicit-stub', name: 'Unexplored', isStub: true, regionId: region.id });
        const locations = new Map([[location.id, location], [stub.id, stub]]);
        const id = 'technique-stub-teleport';
        learn(actor, id, mechanics({ costs: [{ resource: 'health', amount: 2 }], effects: [{ id: 'travel', kind: 'teleport', destinationId: stub.id }] }));
        const source = fs.readFileSync(path.join(__dirname, '../api.js'), 'utf8');
        const start = source.indexOf('        async function prepareTechniqueTeleportDestinations('), end = source.indexOf('        async function executeTechniqueOperation(', start);
        let mode = 'remap';
        const prepareDestination = new Function('TechniqueService', 'gameLocations', 'Location', 'ensuremoveTurnResultDestinationUnstubbed', `${source.slice(start, end)}; return prepareTechniqueTeleportDestinations;`)(TechniqueService, locations, Location, async destination => {
            assert.equal(actor.currentLocation, location.id);
            assert.equal(actor.health, 15);
            if (mode === 'remap') return { id: 'region-entry' };
            destination.promoteFromStub({ name: 'Courtyard', description: 'A sunny courtyard.', baseLevel: 1 });
            return destination;
        });
        const { prepareTechniqueIntent } = require('../TechniquePrompt.js');
        const run = operationId => prepareTechniqueIntent({ actor, actionText: 'Travel to the courtyard.', turnId: 'stub-turn', operationId, explicitUse: { actorId: actor.id, techniqueId: id, sourceId: `learned:${id}`, definitionRevision: 1, personalRevision: 1, targetIds: [actor.id] }, baseContext: {}, resolveActor: () => actor, assertTarget: () => {}, prepareDestination });
        await assert.rejects(run('stub-remap'), /expanded to location.*Select the resulting location ID.*revised fixed destination/);
        assert.equal(actor.currentLocation, location.id); assert.equal(actor.health, 15);
        assert.equal(TechniqueService.getReceipt('stub-remap'), null);
        mode = 'promote';
        const invocation = await run('stub-success');
        assert.equal(actor.currentLocation, stub.id); assert.equal(actor.health, 13);
        assert.equal(invocation.metadata.techniqueReceipt.effects[0].mutation.destinationId, stub.id);
        const contextStart = source.indexOf('        function techniqueTeleportDestinationContext('), contextEnd = source.indexOf('        async function prepareTechniqueTeleportDestinations(', contextStart);
        const decorate = new Function('Globals', 'gameLocations', 'Location', `${source.slice(contextStart, contextEnd)}; return withTechniqueDestinationContext;`)(Globals, locations, Location);
        const enriched = decorate(invocation);
        assert.match(enriched.content, /Courtyard.*sunny courtyard/);
        assert.equal(enriched.metadata.techniqueDestinationContext.id, stub.id);
        const refreshStart = source.indexOf(`            let location = null;
            const refreshLocationAfterTechnique =`);
        const refreshEnd = source.indexOf('            let travelMetadata = null;', refreshStart);
        assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
        const refresh = new Function('techniqueTeleportDestinationContext', 'gameLocations', 'Location', `${source.slice(refreshStart, refreshEnd)}; return invocations => ({ context: refreshLocationAfterTechnique(invocations), location });`)(() => enriched.metadata.techniqueDestinationContext, locations, Location);
        const refreshed = refresh([enriched]);
        assert.equal(refreshed.location, stub);
        assert.equal(refreshed.location.description, 'A sunny courtyard.');
        mode = 'remap';
        assert.deepEqual(await run('stub-success'), invocation);
        assert.equal(actor.health, 13);
    });
});

test('area technique damage assesses each effect and target, shares one attack die, and replays exact saved ratings', async () => {
    await withWorld(async ({ actor, target1, target2 }) => {
        const id = 'technique-dynamic-area';
        const attack = { kind: 'attack', skill: 'Strength', attribute: 'Strength' };
        learn(actor, id, mechanics({ target: 'area', check: attack, effects: [
            { id: 'first', kind: 'damage', damageMode: 'technique', amount: 5 },
            { id: 'second', kind: 'damage', damageMode: 'technique', amount: 3 },
            { id: 'third', kind: 'damage', damageMode: 'technique', amount: 4 }
        ] }));
        target1.setLevel(10); target2.setLevel(10);
        target1.setHealth(target1.maxHealth); target2.setHealth(target2.maxHealth);
        const before = [target1.health, target2.health], checked = [], observed = [];
        const ratings = { [target1.id]: { first: 1, second: 2, third: 3 }, [target2.id]: { first: 4, second: 5, third: 3 } };
        const options = { operationId: 'dynamic-area-use', turnId: 'dynamic-area-turn', actor, techniqueId: id, targetIds: [target1.id, target2.id],
            assessDamageEffectiveness: async ({ assessments }) => assessments.map(({ target, effect }) => {
                observed.push([target.id, effect.id]); return ratings[target.id][effect.id];
            }),
            prepareCheck: async ({ target, sharedAttackRoll }) => {
                checked.push({ target: target.id, sharedAttackRoll });
                if (sharedAttackRoll.die === null) sharedAttackRoll.die = 17;
                return { success: true, roll: sharedAttackRoll.die };
            }
        };
        const receipt = await TechniqueService.execute(options);
        assert.equal(observed.length, 6);
        assert.equal(new Set(observed.map(([target, effect]) => `${target}:${effect}`)).size, 6);
        assert.equal(checked.length, 2, 'same check is rolled once per target rather than per effect');
        assert.strictEqual(checked[0].sharedAttackRoll, checked[1].sharedAttackRoll);
        assert.equal(checked[0].sharedAttackRoll.die, 17);
        const results = Object.fromEntries(receipt.effects.map(effect => [`${effect.targetId}:${effect.effectId}`, effect]));
        for (const [target, effect, rating, multiplier, amount] of [
            [target1, 'first', 1, 0, 0], [target1, 'second', 2, 0.5, 2], [target1, 'third', 3, 1, 4],
            [target2, 'first', 4, 2, 10], [target2, 'second', 5, 3, 9], [target2, 'third', 3, 1, 4]
        ]) {
            const result = results[`${target.id}:${effect}`];
            assert.equal(result.damageEffectiveness, rating);
            assert.equal(result.damageCalculation.effectivenessMultiplier, multiplier);
            assert.equal(result.amount, amount);
        }
        assert.equal(target1.health, before[0] - 6);
        assert.equal(target2.health, before[1] - 23);
        const saved = JSON.parse(JSON.stringify(TechniqueService.toJSON()));
        TechniqueService.hydrate(saved);
        assert.deepEqual(TechniqueService.getReceipt(options.operationId), receipt);
        assert.deepEqual(await TechniqueService.execute({ ...options, assessDamageEffectiveness: () => { throw new Error('replay must not reassess'); }, prepareCheck: () => { throw new Error('replay must not reroll'); } }), receipt);
        assert.equal(target1.health, before[0] - 6); assert.equal(target2.health, before[1] - 23);
    });
});

test('damage effectiveness rejects missing, extra, and invalid ratings without any cost or damage', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const id = 'technique-invalid-effectiveness';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' }, costs: [{ resource: 'health', amount: 1 }], effects: [{ id: 'strike', kind: 'damage', damageMode: 'technique', amount: 3 }] }));
        const beforeActor = actor.health, beforeTarget = target1.health;
        await assert.rejects(TechniqueService.execute({ operationId: 'missing-rating-resolver', turnId: 'invalid-rating-turn', actor, techniqueId: id, targetIds: [target1.id], prepareCheck: async () => ({ success: true }) }), /effectiveness|resolver/i);
        assert.equal(TechniqueService.getReceipt('missing-rating-resolver'), null);

        for (const [index, ratings] of [undefined, [], [3, 4], [0], [6], [2.5], ['3']].entries()) {
            await assert.rejects(TechniqueService.execute({ operationId: `invalid-rating-${index}`, turnId: 'invalid-rating-turn', actor, techniqueId: id, targetIds: [target1.id],
                assessDamageEffectiveness: async () => ratings, prepareCheck: async () => ({ success: true })
            }), /effectiveness|rating/i);
            assert.equal(actor.health, beforeActor); assert.equal(target1.health, beforeTarget);
            assert.equal(TechniqueService.getReceipt(`invalid-rating-${index}`), null);
        }
    });
});

test('weapon technique uses current target effectiveness once after its modified damage and native defense', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const weapon = new Thing({ id: 'weapon-dynamic-effectiveness', name: 'Dynamic Blade', description: 'A blade.', thingType: 'item', slot: 'weapon' });
        actor.addInventoryItem(weapon); actor.equipItemInSlot(weapon, 'Right hand');
        const id = 'technique-dynamic-weapon';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength' }, effects: [
            { id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 2, bonus: 1 }
        ] }));
        target1.setLevel(10); target1.setHealth(target1.maxHealth);
        const before = target1.health;
        const receipt = await TechniqueService.execute({ operationId: 'dynamic-weapon-use', turnId: 'dynamic-weapon-turn', actor, techniqueId: id, targetIds: [target1.id], weaponItemId: weapon.id,
            assessDamageEffectiveness: async ({ assessments }) => { assert.equal(assessments.length, 1); assert.equal(assessments[0].target.id, target1.id); return [2]; },
            prepareCheck: async () => ({ success: true, damage: { weaponThingId: weapon.id, calculation: { unmitigatedDamage: 4.2, toughnessReduction: 2, damageEffectivenessMultiplier: 1 } } })
        });
        const effect = receipt.effects[0];
        assert.equal(effect.damageEffectiveness, 2);
        assert.equal(effect.amount, 4, 'ceil((4.2 * 2 + 1 - 2) * 0.5)');
        assert.equal(target1.health, before - 4);
    }, { gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n' });
});

test('source and target changes during effectiveness assessment reject before commit', async () => {
    for (const changed of ['source', 'target']) await withWorld(async ({ actor, target1 }) => {
        const id = `technique-stale-assessment-${changed}`;
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' }, costs: [{ resource: 'health', amount: 1 }], effects: [{ id: 'strike', kind: 'damage', damageMode: 'technique', amount: 3 }] }));
        const beforeActor = actor.health, beforeTarget = target1.health;
        await assert.rejects(TechniqueService.execute({ operationId: `stale-rating-${changed}`, turnId: 'stale-rating-turn', actor, techniqueId: id, targetIds: [target1.id],
            assessDamageEffectiveness: async () => {
                if (changed === 'target') target1.resistances = 'Resistant to this effect';
                else actor.setTechniques([]);
                return [3];
            },
            prepareCheck: async () => ({ success: true })
        }), /changed|stale|source|known|available|learned/i);
        assert.equal(actor.health, beforeActor);
        assert.equal(target1.health, beforeTarget);
        assert.equal(TechniqueService.getReceipt(`stale-rating-${changed}`), null);
    });
});

test('effectiveness assessment receives each effective damage type and exact target resistance facts', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const id = 'technique-assessment-nature';
        const common = { kind: 'attack', skill: 'Strength', damageType: 'fire' };
        const override = { kind: 'attack', skill: 'Strength', damageType: 'ice' };
        learn(actor, id, mechanics({ target: 'single', check: common, effects: [
            { id: 'inherited', kind: 'damage', damageMode: 'technique', amount: 1 },
            { id: 'overridden', kind: 'damage', damageMode: 'technique', amount: 1, check: override }
        ] }));
        target1.resistances = 'None'; target1.vulnerabilities = '';
        let seen;
        await TechniqueService.execute({ operationId: 'assessment-nature-use', turnId: 'assessment-nature-turn', actor, techniqueId: id, targetIds: [target1.id],
            assessDamageEffectiveness: async ({ assessments }) => { seen = assessments; return [3, 3]; },
            prepareCheck: async () => ({ success: true })
        });
        assert.deepEqual(seen.map(row => [row.effect.id, row.check.damageType]), [['inherited', 'fire'], ['overridden', 'ice']]);
        assert.ok(seen.every(row => row.target.resistances === 'None' && row.target.vulnerabilities === ''));
    });
});

test('managed weapon recipe adds its compiled bonus to native weapon damage once and replays without another charge', async () => {
    await withWorld(async ({ actor, target1 }) => {
        actor.setLevel(1); actor.setSkillValue('Spellcasting', 0); actor.setAttribute('intelligence', 10);
        const weapon = new Thing({ id: 'managed-weapon-blade', name: 'Powered Blade', description: 'A blade.', thingType: 'item', slot: 'weapon', chargePool: { mode: 'continuous', amount: 10, capacity: 10, unit: 'energy', costPerUse: 2 } });
        actor.addInventoryItem(weapon); assert.equal(actor.equipItemInSlot(weapon, 'Right hand'), true);
        const id = 'technique-managed-weapon';
        TechniqueService.addDefinition(definition(id, { revision: 1, target: { kind: 'single' },
            check: { kind: 'attack', skill: 'Spellcasting', attribute: 'intelligence', toughnessAttribute: 'strength' },
            recipe: { recipeId: 'standard-damage', skillName: 'Spellcasting', attributeName: 'intelligence', resourceProfileId: 'mana', damageMode: 'weapon' } }), { actor, origin: 'automatic' });
        TechniqueService.learn({ operationId: 'learn-managed-weapon', actor, techniqueId: id, provenance });
        const effect = TechniqueService.getDefinition(id).revisions[0].effects[0];
        assert.equal(effect.damageMode, 'weapon');
        const evaluator = require('../public/js/formula-evaluator.js');
        const bonus = evaluator.compile(effect.bonus.formula)(TechniqueFormulaVariables.resolve(effect.bonus.formula, actor));
        let rolls = 0;
        const request = { operationId: 'managed-weapon-use', turnId: 'managed-weapon-turn', actor, techniqueId: id, weaponItemId: weapon.id, targetIds: [target1.id], assessDamageEffectiveness: async () => [2],
            prepareCheck: async () => { rolls++; return { success: true, damage: { weaponThingId: weapon.id, calculation: { unmitigatedDamage: 4, toughnessReduction: 2, damageEffectivenessMultiplier: 1 } } }; } };
        const before = target1.health;
        const receipt = await TechniqueService.execute(request);
        const expected = Math.ceil((4 + bonus - 2) * 0.5);
        assert.equal(receipt.effects[0].amount, expected);
        assert.equal(target1.health, Math.max(0, before - expected));
        assert.equal(weapon.chargePool.amount, 8);
        assert.deepEqual(await TechniqueService.execute(request), receipt);
        assert.equal(weapon.chargePool.amount, 8); assert.equal(rolls, 1);
        const healthAfterHit = target1.health;
        const missRequest = { ...request, operationId: 'managed-weapon-miss', turnId: 'managed-weapon-miss-turn', prepareCheck: async () => ({ success: false }) };
        const miss = await TechniqueService.execute(missRequest);
        assert.equal(target1.health, healthAfterHit);
        assert.equal(weapon.chargePool.amount, 6);
        assert.deepEqual(await TechniqueService.execute(missRequest), miss);
        assert.equal(weapon.chargePool.amount, 6);
    }, { includeMana: true, gearSlotsYaml: 'gear_slots:\n  weapon:\n    - Right hand\n    - Left hand\n' });
});

test('native equipped weapon eligibility agrees across prompt, availability and selection', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const blade = new Thing({ id: 'eligible-hand', name: 'Hand Blade', description: 'A blade.', thingType: 'item', itemTypeDetail: 'Weapon', slot: 'hands', chargePool: { mode: 'continuous', amount: 10, capacity: 10, unit: 'energy', costPerUse: 2 } });
        const glove = new Thing({ id: 'eligible-glove', name: 'Weapon Glove', description: 'A glove.', thingType: 'item', itemTypeDetail: 'Weapon', slot: 'gloves' });
        const pen = new Thing({ id: 'eligible-tool', name: 'Glyph Pen', description: 'A pen.', thingType: 'item', itemTypeDetail: 'Tool', slot: 'accessory' });
        const armor = new Thing({ id: 'ineligible-armor', name: 'Armor', description: 'Armor.', thingType: 'item', itemTypeDetail: 'Armor', slot: 'body' });
        for (const item of [blade, glove, pen, armor]) actor.addInventoryItem(item);
        for (const [item, slot] of [[blade, 'Right hand'], [blade, 'Left hand'], [glove, 'Right glove'], [pen, 'Accessory'], [armor, 'Body']]) assert.equal(actor.equipItemInSlot(item, slot), true);
        const id = 'technique-eligible-equipment';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'attack', skill: 'Strength', attribute: 'Strength', toughnessAttribute: 'Strength' }, effects: [{ id: 'strike', kind: 'damage', damageMode: 'weapon', multiplier: 1, bonus: 0 }] }));
        const context = TechniqueService.getPromptContext([actor])[0];
        assert.deepEqual(context.weaponItems.map(item => item.itemId).sort(), [blade.id, glove.id, pen.id].sort());
        const app = express();
        const actors = new Map([[actor.id, actor], [target1.id, target1]]);
        registerTechniqueApiRoutes(app, { getCurrentPlayer: () => actor, getActors: () => actors, effectiveTechniqueLocation: () => 'fixture' });
        const server = app.listen(0, '0.0.0.0');
        await new Promise(resolve => server.once('listening', resolve));
        try {
            const response = await fetch(`http://0.0.0.0:${server.address().port}/api/techniques?actor=${actor.id}`);
            assert.equal(response.status, 200);
            assert.deepEqual((await response.json()).weaponItems, JSON.parse(JSON.stringify(context.weaponItems)));
        } finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
        const source = context.techniques.find(entry => entry.techniqueId === id).sources[0];
        assert.equal(source.available, true);
        assert.equal(source.requiresWeaponSelection, true);
        pen.setHiddenDiscovery({ hiddenFromPlayer: true, discoveryDifficulty: 'Easy' });
        assert.deepEqual(TechniqueService.getPromptContext([actor])[0].weaponItems.map(item => item.itemId).sort(), [blade.id, glove.id].sort());
        pen.setHiddenDiscovery({ hiddenFromPlayer: false, discoveryDifficulty: null });
        const request = { operationId: 'eligible-selection', turnId: 'eligible-turn', actor, techniqueId: id, targetIds: [target1.id], assessDamageEffectiveness: neutralEffectiveness, prepareCheck: async ({ weaponItemId }) => ({ success: true, damage: { weaponThingId: weaponItemId, calculation: { unmitigatedDamage: 4, toughnessReduction: 0, damageEffectivenessMultiplier: 1 } } }) };
        await assert.rejects(TechniqueService.execute(request), /Multiple weapons.*weaponItemId/);
        await assert.rejects(TechniqueService.execute({ ...request, weaponItemId: armor.id }), /not equipped/);
        const receipt = await TechniqueService.execute({ ...request, weaponItemId: blade.id });
        assert.equal(receipt.request.weaponItemId, blade.id);
        assert.equal(blade.chargePool.amount, 8);
        assert.deepEqual(await TechniqueService.execute({ ...request, weaponItemId: blade.id }), receipt);
        assert.equal(blade.chargePool.amount, 8);
        const stale = { ...request, operationId: 'eligible-stale', weaponItemId: blade.id, prepareCheck: async () => { blade.rarity = 'rare'; return { success: false }; } };
        await assert.rejects(TechniqueService.execute(stale), /changed during preparation/);
        assert.equal(blade.chargePool.amount, 8);
        for (const item of [glove, pen]) {
            const selected = await TechniqueService.execute({ ...request, operationId: `eligible-${item.id}`, weaponItemId: item.id });
            assert.equal(selected.request.weaponItemId, item.id);
        }
        actor.unequipItemId(glove.id); actor.unequipItemId(pen.id);
        const single = TechniqueService.getPromptContext([actor])[0];
        assert.deepEqual(single.weaponItems.map(item => item.itemId), [blade.id]);
        assert.notEqual(single.techniques.find(entry => entry.techniqueId === id).sources[0].requiresWeaponSelection, true);
        let autoSelected;
        await TechniqueService.execute({ ...request, operationId: 'eligible-dedup', prepareCheck: async ({ weaponItemId }) => { autoSelected = weaponItemId; return { success: false }; } });
        assert.equal(autoSelected, blade.id);
        assert.equal(blade.chargePool.amount, 6);
    }, { gearSlotsYaml: 'gear_slots:\n  hands:\n    - Right hand\n    - Left hand\n  gloves:\n    - Right glove\n  accessory:\n    - Accessory\n  body:\n    - Body\n' });
});

test('technique circumstances are assessed once before rolling unique checks and replayed from receipts', async () => {
    await withWorld(async ({ actor, target1, target2 }) => {
        const id = 'technique-circumstance-mixed';
        const attack = { kind: 'attack', skill: 'Strength' };
        const skill = { kind: 'skill', skill: 'Strength', difficulty: 'Easy' };
        const opposed = { kind: 'opposed', skill: 'Strength', opposedSkill: 'Strength' };
        learn(actor, id, mechanics({ target: 'area', check: attack, effects: [
            { id: 'attack-a', kind: 'healing', amount: 1 },
            { id: 'skill', kind: 'healing', amount: 1, check: skill },
            { id: 'attack-b', kind: 'healing', amount: 1, check: attack },
            { id: 'opposed', kind: 'healing', amount: 1, check: opposed },
            { id: 'automatic', kind: 'healing', amount: 1, check: { kind: 'automatic' } }
        ] }));
        let assessments = 0;
        let rolls = 0;
        let shared;
        const modifiers = Array.from({ length: 6 }, (_, index) => [{ amount: index, reason: `Circumstance ${index}` }]);
        const options = {
            actor, techniqueId: id, operationId: 'circumstance-mixed-use', turnId: 'circumstance-mixed-turn',
            targetIds: [target1.id, target2.id],
            assessCircumstanceModifiers: async ({ checks }) => {
                assessments++;
                assert.equal(rolls, 0);
                assert.deepEqual(checks.map(row => [row.target.id, row.check.kind]), [target1, target2]
                    .flatMap(target => ['attack', 'skill', 'opposed'].map(kind => [target.id, kind])));
                return modifiers;
            },
            prepareCheck: async ({ check, sharedAttackRoll, circumstanceModifiers }) => {
                assert.equal(assessments, 1);
                assert.deepEqual(circumstanceModifiers, modifiers[rolls++]);
                if (check.kind === 'attack') {
                    shared ??= sharedAttackRoll;
                    assert.ok(sharedAttackRoll);
                    assert.equal(sharedAttackRoll, shared);
                } else {
                    assert.equal(sharedAttackRoll, undefined);
                }
                return { success: true, circumstanceModifiers };
            }
        };
        const receipt = await TechniqueService.execute(options);
        assert.equal(rolls, 6);
        assert.deepEqual(receipt.checks.filter(row => row.check.kind !== 'automatic').map(row => row.outcome.circumstanceModifiers), modifiers);
        assert.deepEqual(await TechniqueService.execute(options), receipt);
        assert.equal(assessments, 1);
        assert.equal(rolls, 6);
    });
});

test('a changed technique target during circumstance assessment cannot roll, charge, or commit', async () => {
    await withWorld(async ({ actor, target1 }) => {
        const id = 'technique-circumstance-stale';
        learn(actor, id, mechanics({ target: 'single', check: { kind: 'skill', skill: 'Strength', difficulty: 'Easy' },
            costs: [{ resource: 'health', amount: 1 }], effects: [{ id: 'heal', kind: 'healing', amount: 2 }] }));
        const health = actor.health;
        const operationId = 'circumstance-stale-use';
        await assert.rejects(TechniqueService.execute({
            actor, techniqueId: id, operationId, turnId: 'circumstance-stale-turn', targetIds: [target1.id],
            assessCircumstanceModifiers: async () => { target1.setHealth(target1.health - 1); return [[]]; },
            prepareCheck: async () => assert.fail('stale assessment reached a roll')
        }), /changed during circumstance assessment/);
        assert.equal(actor.health, health);
        assert.equal(TechniqueService.getReceipt(operationId), null);
    });
});
