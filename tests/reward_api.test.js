'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { GameplayMutationGate } = require('../GameplayMutationGate'); const Runtime = require('../RewardGameplayRuntime');
const Api = require('../QuestRewardApi'); const Globals = require('../Globals');

test('delivery HTTP adapter admits its own tracked decision and rejects external busy work', async () => {
    const gate = new GameplayMutationGate(); const player = { id: 'p1' }; let active = 0, called = 0; const routes = {};
    const runtime = new Runtime({ gate, getPlayer: () => player, getNativeGeneration: () => 0, isDecisionBusy: () => active > 0, assertRequestAllowed: () => {}, onAdmitted: () => { active++; return () => { active--; }; } });
    const app = { get: (path, handler) => { routes[`GET ${path}`] = handler; }, post: (path, handler) => { routes[`POST ${path}`] = handler; } };
    const large = { getRuntimeGeneration: () => 0, decide: command => { called++; assert.equal(command.player, player); return { id: 'd1', questId: 'q1', status: 'declined', result: { display: { summary: 'Declined' } }, reward: { name: 'Bench' } }; }, pendingGateDetails: () => null };
    const scope = { app, currentPlayer: player, characterOwnershipService: {}, questLargeItemRewardService: large, chatHistory: [], assertRewardGameplayCurrent: () => runtime.assertCurrent() };
    const prior = { reconcile: Globals.reconcileLargeItemDeliveryChat, guard: Globals.assertNoPendingLargeItemDelivery, emit: Globals.emitToClient };
    Globals.emitToClient = () => {};
    try {
        Api.register(scope, { withMutation: (handler, options) => runtime.wrap(handler, options) });
        const invoke = async () => { let status = 200, body; const res = { status(value) { status = value; return this; }, json(value) { body = value; return this; } }; await routes['POST /api/quests/large-item-deliveries/:id/decide']({ params: { id: 'd1' }, body: { decision: 'declined', revision: 0, runtimeGeneration: 0 } }, res, () => {}); return { status, body }; };
        assert.equal((await invoke()).status, 200); assert.equal(called, 1); assert.equal(active, 0);
        active = 1; const busy = await invoke(); assert.equal(busy.status, 409); assert.equal(busy.body.code, 'GAMEPLAY_BUSY'); assert.equal(called, 1); active = 0;
    } finally { Globals.reconcileLargeItemDeliveryChat = prior.reconcile; Globals.assertNoPendingLargeItemDelivery = prior.guard; Globals.emitToClient = prior.emit; }
});
