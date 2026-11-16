'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GameplayMutationGate } = require('../GameplayMutationGate');
const ids = require('../RewardIdAllocator');
const results = require('../QuestRewardResults');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('gate serializes operations, permits only genuine nested leases, and does not widen ownership', async () => {
    const gate = new GameplayMutationGate(); const entered = deferred(); const release = deferred(); const order = [];
    const first = gate.run({ playerIds: ['p1'] }, async lease => {
        order.push('first'); entered.resolve();
        assert.equal(await gate.run({ parent: lease, playerIds: ['p1'] }, () => 'nested'), 'nested');
        await assert.rejects(gate.run({ parent: lease, playerIds: ['p2'] }, () => {}), /widen/);
        await assert.rejects(gate.run({ parent: { generation: gate.generation } }, () => {}), /runtime changed/);
        await release.promise; order.push('first-end');
    });
    await entered.promise;
    let registered = false;
    await assert.rejects(gate.run({ rejectIfBusy: true, onAdmitted: () => { registered = true; } }, () => {}), { code: 'GAMEPLAY_BUSY' });
    assert.equal(registered, false);
    const second = gate.run({}, () => order.push('second'));
    release.resolve(); await Promise.all([first, second]);
    assert.deepEqual(order, ['first', 'first-end', 'second']);
});

test('snapshot is synchronous and replacement invalidates before cancel and drains accepted operations', async () => {
    const gate = new GameplayMutationGate(); const entered = deferred(); const release = deferred(); let lease;
    const running = gate.run({}, async context => { lease = context; entered.resolve(); await release.promise; assert.throws(() => gate.assertCurrent(context), /runtime changed/); });
    await entered.promise; let replaced = false;
    const replacement = gate.replace({ cancel: () => { assert.throws(() => gate.assertCurrent(lease), /runtime changed/); release.resolve(); } }, () => { replaced = true; });
    await assert.rejects(gate.run({}, () => {}), { code: 'GAMEPLAY_BUSY' });
    await Promise.all([running, replacement]); assert.equal(replaced, true);
    const generation = gate.generation;
    assert.equal(await gate.snapshot({}, () => 42), 42); assert.equal(gate.generation, generation);
    await assert.rejects(gate.snapshot({}, async () => 42), /synchronous/);
});

test('cancellation failure drains accepted work and keeps admission closed until explicit recovery', async () => {
    const gate = new GameplayMutationGate(); const entered = deferred(); const release = deferred(); let finished = false;
    const running = gate.run({}, async () => { entered.resolve(); await release.promise; finished = true; });
    await entered.promise;
    const replacement = gate.replace({ cancel: () => { throw new Error('cancel failed'); } }, () => assert.fail('must not replace'));
    await Promise.resolve(); assert.equal(finished, false); release.resolve(); await running;
    await assert.rejects(replacement, /cancel failed/); assert.equal(gate.accepting, false);
    await assert.rejects(gate.run({}, () => {}), { code: 'GAMEPLAY_BUSY' });
    await gate.replace({}, () => {}); assert.equal(gate.accepting, true);
});

test('discipline identities use full normalized titles and preserve saved IDs', () => {
    const existing = [{ id: 'legacy_saved_id', name: 'Way of the Silver Moon' }];
    assert.equal(ids.discipline('Way of the Silver Moon', existing), 'legacy_saved_id');
    assert.equal(ids.discipline('Way of the Silver Sun', existing), 'discipline_way_of_the_silver_sun');
    assert.throws(() => ids.discipline('Way of the Silver Moon', existing, 'other'), /conflicts/);
    assert.throws(() => ids.discipline('Another Way', existing, 'legacy_saved_id'), /belongs/);
    const reserved = ids.reserve('quest_reward_benefit_900000');
    assert.equal(reserved, 'quest_reward_benefit_900000');
    assert.notEqual(ids.allocate('quest_reward_benefit'), reserved);
});

test('result projections validate canonical identity and preserve immutable snapshots', () => {
    const quest = { id: 'q1' };
    const record = { version: 1, benefitId: 'b1', type: 'technique-learn', questId: 'q1', actorId: 'p1', requestFingerprint: 'fp', operation: { domain: 'technique', operationId: 'op1' }, outcome: 'applied', display: { label: 'Learn', summary: 'Learned', technique: { id: 't1', name: 'Strike', disciplineId: 'd1', disciplineName: 'Way', disciplineAccessAdded: true, alreadyLearned: false, catalogueInstalled: false } } };
    const saved = results.set(quest, record); saved.display.label = 'changed';
    assert.equal(results.get(quest, 'b1').display.label, 'Learn');
    assert.throws(() => results.normalizeMap(quest.rewardBenefitResults, { questId: 'q2' }), /questId/);
    assert.throws(() => results.normalizeMap(quest.rewardBenefitResults, { benefits: [] }), /no matching/);
    assert.throws(() => results.set(quest, { ...record, outcome: 'already-satisfied' }), /immutable/);
    assert.throws(() => results.normalize({ ...record, display: { ...record.display, technique: { ...record.display.technique, privatePayload: {} } } }), /privatePayload/);
    assert.throws(() => results.normalize({ ...record, outcome: 'unknown' }), /outcome/);
    assert.throws(() => results.normalizeMap(null), /object map/);
});

test('deferred replacement admission may abort unchanged, or invalidate and drain before installation', async () => {
    const gate = new GameplayMutationGate(); const entered = deferred(); const release = deferred(); let lease;
    const active = gate.run({}, async value => { lease = value; entered.resolve(); await release.promise; });
    await entered.promise; const original = gate.generation;
    const aborted = gate.beginReplacement({ invalidate: false });
    assert.equal(gate.generation, original); gate.assertCurrent(lease);
    await assert.rejects(gate.run({}, () => {}), { code: 'GAMEPLAY_BUSY' });
    assert.throws(() => gate.endReplacement({}), /canonical lifecycle lease/);
    gate.endReplacement(aborted); assert.equal(gate.accepting, true);
    const token = gate.beginReplacement({ invalidate: false }); let canceled = false;
    const draining = gate.drainReplacement(token, { cancel: () => { canceled = true; assert.throws(() => gate.assertCurrent(lease), /runtime changed/); } });
    assert.equal(canceled, true); assert.equal(gate.generation, original + 1);
    release.resolve(); await active; await draining; gate.endReplacement(token);
    assert.equal(await gate.run({}, () => 'ready'), 'ready');
});

test('runtime admission does not reject its own tracking and nested work reuses trusted context', async () => {
    const Runtime = require('../RewardGameplayRuntime');
    const gate = new GameplayMutationGate(); let active = 0; let generation = 0; let player = { id: 'actor' }; const request = { id: 'request' };
    const runtime = new Runtime({ gate, getPlayer: () => player, getNativeGeneration: () => generation, isDecisionBusy: () => active > 0, assertRequestAllowed: () => {}, onAdmitted: () => { active++; return () => { active--; }; } });
    await runtime.run(async context => {
        assert.equal(active, 1); assert.equal(context.request, request);
        await runtime.run(async nested => { assert.equal(nested, context); runtime.assertCurrent(); });
        await assert.rejects(gate.run({ rejectIfBusy: true }, () => {}), { code: 'GAMEPLAY_BUSY' });
    }, { request, decision: true });
    assert.equal(active, 0);
    active = 1; await assert.rejects(runtime.run(() => {}, { decision: true }), { code: 'GAMEPLAY_BUSY' }); active = 0;
    await assert.rejects(runtime.run(() => { generation++; runtime.assertCurrent(); }), { code: 'STALE_GAMEPLAY_OPERATION' });
    await assert.rejects(runtime.run(() => { player = { id: 'actor' }; runtime.assertCurrent(); }), { code: 'STALE_GAMEPLAY_OPERATION' });
    assert.equal(active, 0);
});

test('ordinary external work rejects native background busy and parent retains its lease through awaited child settlement', async () => {
    const Runtime = require('../RewardGameplayRuntime');
    const gate = new GameplayMutationGate(); const actor = { id: 'actor' }; let backgroundBusy = true, admissions = 0;
    const runtime = new Runtime({ gate, getPlayer: () => actor, getNativeGeneration: () => 0, isDecisionBusy: () => backgroundBusy, assertRequestAllowed: () => {}, onAdmitted: () => { admissions++; return () => { admissions--; }; } });
    for (const options of [{}, { allowPending: true }, { decision: true }]) {
        await assert.rejects(runtime.run(() => assert.fail('busy operation executed'), options), { code: 'GAMEPLAY_BUSY' });
        assert.equal(admissions, 0);
    }
    backgroundBusy = false;
    const entered = deferred(), finishChild = deferred(); let originalContext;
    const parent = runtime.run(async context => {
        originalContext = context;
        const child = (async () => {
            await finishChild.promise;
            await runtime.run(nested => { assert.equal(nested, context); runtime.assertCurrent(); });
        })();
        entered.resolve();
        await child;
    }, { request: { id: 'parent' } });
    await entered.promise;
    assert.equal(admissions, 1);
    await assert.rejects(runtime.run(() => assert.fail('external operation executed')), { code: 'GAMEPLAY_BUSY' });
    finishChild.resolve(); await parent; assert.equal(admissions, 0);
    assert.throws(() => runtime.assertCurrent(originalContext), { code: 'STALE_GAMEPLAY_OPERATION' });
    assert.equal(await runtime.run(() => 'ready'), 'ready');
});

test('pending delivery retry predicate permits only awarding quest and is rechecked after admission', async () => {
    const Runtime = require('../RewardGameplayRuntime'); const gate = new GameplayMutationGate(); const player = { id: 'p1' }; let pendingQuest = 'q1', admitted = 0, mutateOnAdmission = false;
    const runtime = new Runtime({ gate, getPlayer: () => player, getNativeGeneration: () => 0, isDecisionBusy: () => false,
        assertRequestAllowed: (_request, options) => { if (!options.allowPending) throw Object.assign(new Error('Resolve pending delivery'), { code: 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' }); },
        onAdmitted: () => { admitted++; if (mutateOnAdmission) pendingQuest = 'q2'; return () => { admitted--; }; } });
    const predicate = request => request.params.questId === pendingQuest;
    assert.equal(await runtime.run(() => 'retried', { request: { params: { questId: 'q1' } }, allowPending: predicate }), 'retried');
    await assert.rejects(runtime.run(() => assert.fail('wrong quest ran'), { request: { params: { questId: 'q2' } }, allowPending: predicate }), { code: 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' });
    mutateOnAdmission = true;
    await assert.rejects(runtime.run(() => assert.fail('stale quest ran'), { request: { params: { questId: 'q1' } }, allowPending: predicate }), { code: 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' });
    assert.equal(admitted, 0);
    await assert.rejects(runtime.run(() => {}, { allowPending: () => 'yes' }), /returning boolean/);
});

test('native new technique IDs are sequential and supplied legacy identities remain unchanged', () => {
    const Technique = require('../Technique');
    const definition = { disciplineId: 'discipline_saved_test', name: 'A Long Named Technique', description: 'A technique.', semanticKey: 'sequential-native-test', aliases: [], provenance: { kind: 'training', reason: 'Fixture.' }, revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'heal', kind: 'healing', amount: 1 }] }] };
    assert.match(Technique.create(definition).id, /^technique_\d+$/);
    assert.equal(Technique.create({ ...definition, id: 'legacy_named_technique' }).id, 'legacy_named_technique');
});
