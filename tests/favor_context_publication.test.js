const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Individual = require('../IndividualFavor.js');
const Grants = require('../IndividualFavorGrants.js');
const FavorService = require('../FavorService.js');
const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');

test('favor receipt survives postcommit notification failure and exact replay does not rerun effect', async () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        capture: Globals.captureContextBefore, release: Globals.releaseContextBefore, append: Globals.appendContextUpdate };
    Globals.config = withStandardTestConfig(Globals.config);
    const actor = new Player({ id: 'favor_context_actor', name: 'Hero' });
    const provider = new Player({ id: 'favor_context_provider', name: 'Healer', isNPC: true });
    Globals.currentPlayer = actor;
    const findActorById = id => id === actor.id ? actor : id === provider.id ? provider : null;
    const favor = Individual.set({ id: 'favor_context_fixture', providerCharacterId: provider.id, providerIdentity: { name: provider.name },
        name: 'Healing', shortDescription: 'Healing.', description: 'Restores health.', cooldownMinutes: 10,
        presence: 'anywhere', effect: { type: 'heal', params: { magnitude: 'all' } } });
    const grantContext = { player: actor, providerKind: 'individual', operationId: 'favor_context_grant', source: { reason: 'Help.' }, findActorById };
    Grants.commit(Grants.prepare({ providerId: provider.id, existingFavor: { favorId: favor.id } }, grantContext), grantContext);
    actor.setHealth(Math.max(1, actor.maxHealth - 3));
    Globals.rotateContextRuntime('world_1', { projectChange: () => ({ components: [] }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    Globals.contextPublicationReady = true;
    Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
    let appends = 0;
    const failure = new Error('notification failed');
    Globals.appendContextUpdate = () => { if (++appends === 1) throw failure; };
    const options = { request: { providerKind: 'individual', providerId: provider.id, favorId: favor.id }, player: actor,
        worldMinute: 100, deps: { findActorById }, operationId: 'favor_context_activation' };
    try {
        await assert.rejects(FavorService.activate(options), error => error.cause === failure && error.committedOperationId === options.operationId);
        const committedHealth = actor.health;
        assert.equal(committedHealth, actor.maxHealth);
        const replay = await FavorService.activate(options);
        assert.equal(actor.health, committedHealth);
        assert.equal(replay.metadata.operationId, options.operationId);
        assert.equal(appends, 2);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.captureContextBefore = old.capture; Globals.releaseContextBefore = old.release; Globals.appendContextUpdate = old.append;
        Player.clearRuntimeRegistries(); Individual.clear(); Grants.clear(); FavorService.clear();
    }
});

test('favor grant rolls back native write failure and replays committed notification without regrant', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        capture: Globals.captureContextBefore, release: Globals.releaseContextBefore, append: Globals.appendContextUpdate };
    Globals.config = withStandardTestConfig(Globals.config);
    const actor = new Player({ id: 'grant_context_actor', name: 'Hero' });
    const provider = new Player({ id: 'grant_context_provider', name: 'Guide', isNPC: true });
    Globals.currentPlayer = actor;
    const findActorById = id => id === actor.id ? actor : id === provider.id ? provider : null;
    const favor = Individual.set({ id: 'favor_grant_context', providerCharacterId: provider.id, providerIdentity: { name: provider.name },
        name: 'Advice', shortDescription: 'Advice.', description: 'Helpful advice.', cooldownMinutes: 10, presence: 'anywhere' });
    const context = { player: actor, providerKind: 'individual', operationId: 'grant_context_operation', source: { reason: 'Help.' }, findActorById };
    const command = Grants.prepare({ providerId: provider.id, existingFavor: { favorId: favor.id } }, context);
    Globals.rotateContextRuntime('world_1', { projectChange: () => ({ components: [] }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    Globals.contextPublicationReady = true; Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
    let appends = 0; Globals.appendContextUpdate = () => { appends++; };
    try {
        assert.throws(() => Grants.commit(command, { ...context, writeResult: () => { throw new Error('write failed'); } }), /write failed/);
        assert.equal(actor.getIndividualFavorGrant(favor.id), null);
        assert.equal(appends, 0);
        const failure = new Error('publication failed');
        Globals.appendContextUpdate = () => { if (++appends === 1) throw failure; };
        assert.throws(() => Grants.commit(command, context), error => error.cause === failure && error.committedOperationId === context.operationId);
        assert.ok(actor.getIndividualFavorGrant(favor.id));
        const result = Grants.commit(command, context);
        assert.equal(result.operationId, context.operationId);
        assert.equal(appends, 2);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.captureContextBefore = old.capture; Globals.releaseContextBefore = old.release; Globals.appendContextUpdate = old.append;
        Player.clearRuntimeRegistries(); Individual.clear(); Grants.clear();
    }
});
