const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');

test('world mutation rolls back status and party without publishing, then batches successful changes', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        owner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'world_context_player', name: 'Hero' });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    const events = [];
    const initialStatuses = player.getStatusEffects().map(effect => effect.description);
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = input => events.push(input);
    try {
        assert.throws(() => Player.withNeedBarWorldMutation(() => {
            player.addStatusEffect('Blessed'); player.addPartyMember('npc_1'); throw new Error('native failure');
        }, { settle: false }), /native failure/);
        assert.equal(player.partyMembers.has('npc_1'), false);
        assert.deepEqual(player.getStatusEffects().map(effect => effect.description), initialStatuses);
        assert.deepEqual(events, ['capture', 'release']);
        events.length = 0;
        Player.withNeedBarWorldMutation(() => { player.addStatusEffect('Blessed'); player.addPartyMember('npc_1'); }, { settle: false });
        const publication = events.find(entry => typeof entry === 'object');
        assert.ok(publication);
        assert.equal(events.filter(entry => typeof entry === 'object').length, 1);
        assert.ok(publication.changes.some(change => change.type === 'party-membership'));
        assert.ok(publication.changes.some(change => change.projection === 'actor' && change.set.some(field => field.path === 'statusEffects')));
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.owner; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Player.clearRuntimeRegistries();
    }
});

test('world mutation publication failure retries the same identity without reapplying committed status', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        owner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'world_context_retry_player', name: 'Hero' });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => 'token';
    Globals.releaseContextBeforeChange = () => {};
    const sent = [];
    Globals.queueContextUpdate = input => { sent.push(input); if (sent.length === 1) throw new Error('publish failed'); };
    try {
        assert.throws(() => Player.withNeedBarWorldMutation(() => player.addStatusEffect('Blessed'), { settle: false }), /committed.*publish failed/);
        const descriptions = player.getStatusEffects().map(effect => effect.description);
        Player.retryContextWorldNotification();
        assert.deepEqual(player.getStatusEffects().map(effect => effect.description), descriptions);
        assert.equal(sent.length, 2);
        assert.equal(sent[0].operationId, sent[1].operationId);
        assert.equal(sent[0].operationVersion, sent[1].operationVersion);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.owner; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Player.clearRuntimeRegistries();
    }
});

test('actual player movement captures origin and destination and rollback emits no move', () => {
    const Location = require('../Location.js');
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        owner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange,
        queue: Globals.queueContextUpdate, installed: Globals.isContextEntityInstalled, arrival: Globals.recordPlayerArrivalVisitState };
    Globals.config = withStandardTestConfig(Globals.config);
    const origin = new Location({ id: 'move_origin', name: 'Origin', description: 'Old.', regionId: 'region_1', checkRegionId: false });
    const destination = new Location({ id: 'move_destination', name: 'Destination', description: 'New.', regionId: 'region_2', checkRegionId: false });
    destination.markVisited = () => {};
    const player = new Player({ id: 'move_player', name: 'Hero', location: origin.id });
    const companion = new Player({ id: 'move_companion', name: 'Companion', isNPC: true, location: origin.id });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.isContextEntityInstalled = () => true; Globals.recordPlayerArrivalVisitState = () => {};
    const events = [];
    Globals.captureContextBeforeChange = input => { events.push(['capture', input.changes.map(change => change.id)]); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push(['release']);
    Globals.queueContextUpdate = input => events.push(['publish', input.changes]);
    try {
        assert.throws(() => Player.withNeedBarWorldMutation(() => { player.setLocation(destination); throw new Error('rollback'); }, { settle: false }), /rollback/);
        assert.equal(player.currentLocation, origin.id);
        assert.equal(events.some(entry => entry[0] === 'publish'), false);
        events.length = 0;
        companion.setLocation(null);
        assert.deepEqual(events, []);
        player.setLocation(destination);
        assert.equal(player.currentLocation, destination.id);
        const published = events.find(entry => entry[0] === 'publish')[1];
        assert.deepEqual(published.filter(change => change.projection === 'location').map(change => change.id), [origin.id, destination.id]);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.owner; Globals.captureContextBeforeChange = old.capture; Globals.releaseContextBeforeChange = old.release;
        Globals.queueContextUpdate = old.queue; Globals.isContextEntityInstalled = old.installed; Globals.recordPlayerArrivalVisitState = old.arrival;
        Player.clearRuntimeRegistries(); Location.removeFromIndex(origin); Location.removeFromIndex(destination);
    }
});

test('NPC placement publishes after terminal commit and aborted capture stays silent', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        owner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'npc_placement_player', name: 'Hero' });
    const npc = new Player({ id: 'npc_placement_actor', name: 'Ada', isNPC: true });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    const events = [];
    Globals.captureContextBeforeChange = () => { events.push('capture'); return 'token'; };
    Globals.releaseContextBeforeChange = () => events.push('release');
    Globals.queueContextUpdate = input => events.push(input);
    try {
        const aborted = Player.captureNpcPlacementBefore(npc);
        Player.abortNpcPlacementCapture(aborted);
        assert.deepEqual(events, ['capture', 'release']);
        events.length = 0;
        const token = Player.captureNpcPlacementBefore(npc);
        npc.setLocation({ id: 'loc_destination' });
        assert.deepEqual(events, ['capture']);
        Player.notifyNpcPlacementCommitted(token);
        assert.equal(events[1].changes[0].id, npc.id);
        assert.equal(events[2], 'release');
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.owner; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue;
        Player.clearRuntimeRegistries();
    }
});

test('faction standing only advances journal when visible favor eligibility crosses a threshold', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        capture: Globals.captureContextBefore, release: Globals.releaseContextBefore };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'standing_context_player', name: 'Hero' });
    const other = new Player({ id: 'standing_context_other', name: 'Other', isNPC: true });
    Globals.currentPlayer = player;
    Globals.rotateContextRuntime('standing_world', { projectChange: () => {
        const eligible = (player.getFactionStanding('faction_1') || 0) >= 10;
        return { components: [{ key: 'rights:repeatableFavors', value: eligible, text: '<favor>Available</favor>' }] };
    } });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' },
        baselineCoverage: new Map([['rights:repeatableFavors', false]]) });
    Globals.contextPublicationReady = true;
    Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
    try {
        other.setFactionStanding('faction_1', 20);
        player.setFactionStanding('faction_1', 5);
        assert.equal(Globals.getTurnPromptContext().revision, 0);
        player.setFactionStanding('faction_1', 10);
        assert.equal(Globals.getTurnPromptContext().revision, 1);
        assert.match(Globals.getTurnPromptContext().compose().generationPrefix, /<favor>Available<\/favor>/);
        player.setFactionStanding('faction_1', 11);
        assert.equal(Globals.getTurnPromptContext().revision, 1);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.captureContextBefore = old.capture; Globals.releaseContextBefore = old.release; Player.clearRuntimeRegistries();
    }
});

test('installed actor name validation preserves index; failed publication retries before next description edit', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        owner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate, installed: Globals.isContextEntityInstalled };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'rename_context_player', name: 'Ada', description: 'Old.' });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true; Globals.isContextEntityInstalled = () => true;
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 'world_1' });
    Globals.captureContextBeforeChange = () => 'token'; Globals.releaseContextBeforeChange = () => {};
    const sent = [];
    Globals.queueContextUpdate = input => { sent.push(input); if (sent.length === 1) throw new Error('publish failed'); };
    try {
        assert.throws(() => player.setName('  '), /name/i);
        assert.equal(Player.getByName('Ada'), player);
        assert.equal(sent.length, 0);
        assert.throws(() => player.setName('Bea'), /committed.*publish failed/);
        assert.equal(Player.getByName('Bea'), player);
        player.setDescription('New.');
        assert.equal(sent.length, 3);
        assert.equal(sent[0].operationVersion, sent[1].operationVersion);
        assert.equal(sent[2].changes[0].set[0].path, 'description');
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.owner; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue; Globals.isContextEntityInstalled = old.installed;
        Player.clearRuntimeRegistries();
    }
});

test('registered Player extension setter publishes through an owner with the registry-derived schema', () => {
    const Registry = require('../ModExtensionRegistry.js');
    const { schemasForPlayerPromptFields } = require('../BaseContextProjection.js');
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady,
        registry: Globals.modExtensionRegistry, installed: Globals.isContextEntityInstalled,
        capture: Globals.captureContextBefore, release: Globals.releaseContextBefore };
    Globals.config = withStandardTestConfig(Globals.config);
    const registry = new Registry();
    registry.registerEntityField({ modName: 'fixture', entityType: 'player', fieldName: 'modText', type: 'string', defaultValue: '' });
    Globals.modExtensionRegistry = registry;
    const player = new Player({ id: 'extension_context_player', name: 'Hero' });
    Globals.currentPlayer = player; Globals.isContextEntityInstalled = () => true;
    const schemas = schemasForPlayerPromptFields(registry.getEntityFields('player'));
    Globals.rotateContextRuntime('extension_world', { schemas, projectChange: change => ({ components: change.set.map(field => ({
        key: `actor:${field.path}`, value: player.getExtensionField(field.path), text: `<${field.path}>${player.getExtensionField(field.path)}</${field.path}>`
    })) }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    Globals.contextPublicationReady = true; Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
    try {
        player.setExtensionField('modText', 'Known fact');
        assert.equal(Globals.getTurnPromptContext().revision, 1);
        assert.match(Globals.getTurnPromptContext().compose().generationPrefix, /<modText>Known fact<\/modText>/);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.modExtensionRegistry = old.registry; Globals.isContextEntityInstalled = old.installed;
        Globals.captureContextBefore = old.capture; Globals.releaseContextBefore = old.release; Player.clearRuntimeRegistries();
    }
});
