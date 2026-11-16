const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const TurnPromptContext = require('../TurnPromptContext.js');
const { createBaseContextProjection } = require('../BaseContextProjection.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');

test('actual remote NPC party join publishes one membership line without an old profile', () => {
    const old = { config: Globals.config, player: Globals.currentPlayer, ready: Globals.contextPublicationReady, owner: Globals.getTurnPromptContext,
        capture: Globals.captureContextBeforeChange, release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate,
        installed: Globals.isContextEntityInstalled };
    Globals.config = withStandardTestConfig(Globals.config);
    const player = new Player({ id: 'party_player', name: 'Hero' });
    const npc = new Player({ id: 'party_npc', name: 'Ada', description: 'A scout.', isNPC: true });
    const env = createPromptEnv(); require('../nunjucks_filters.js').addItemContextFilter(env);
    const dto = { id: npc.id, name: npc.name, description: npc.description, class: 'Scout', race: 'Human',
        personality: { type: 'Calm', traits: '', goals: [], notes: '' }, skills: [], abilities: [], needs: [], inventory: [], statusEffects: [], relationships: [], selectedImportantMemories: [] };
    const actors = new Map([[npc.id, { actor: npc, dto }]]);
    const context = buildBaseRenderContext({ overrides: { Globals: { saveFileSaveVersion: 1, currentPlayer: { id: player.id }, location: null, region: null }, npcs: [], party: [] } });
    const rights = { properties: [], recipients: [], individualEntitlements: [], individualProviders: [], factionFavors: [] };
    context.rewardOwnershipContext = rights; context.factionFavors = [];
    context.nativeRemoteActorIndex = new Map([[npc.id, { name: npc.name, description: npc.description }]]);
    const projection = createBaseContextProjection({ promptEnv: env, context, resolveTaskScope: () => { throw new Error('Unexpected task scope'); },
        resolveTarget: ({ projection: kind, id, scope }) => kind === 'actor' && actors.has(id)
            ? { id, scope: scope?.kind === 'membership' ? 'membership' : (actors.get(id).actor.isInPlayerParty ? 'party' : 'remote'),
                dto: { ...actors.get(id).dto, statusEffects: actors.get(id).actor.getStatusEffects().map(effect => ({ name: effect.name, description: effect.description, duration: effect.duration })) } }
            : kind === 'actor' && id === player.id ? { id, scope: 'player', dto: context.currentPlayer }
                : kind === 'rights' && id === player.id ? { id, scope: 'current', dto: rights } : null });
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.' }, baselineCoverage: projection.captureBaseline() });
    Globals.currentPlayer = player; Globals.contextPublicationReady = true; Globals.isContextEntityInstalled = () => true;
    Globals.getTurnPromptContext = () => owner;
    Globals.captureContextBeforeChange = input => { projection.captureBefore(input); return input; };
    Globals.releaseContextBeforeChange = input => projection.releaseBefore(input);
    Globals.queueContextUpdate = input => owner.append(input);
    try {
        player.addPartyMember(npc.id);
        const update = owner.compose().generationPrefix;
        assert.match(update, /Ada joined the party\./);
        assert.doesNotMatch(update, /<member|<npc|<statusEffects|<needs|<inventory|A scout/);
        npc.addStatusEffect('Blessed');
        const later = owner.compose().generationPrefix;
        assert.match(later, /Blessed/);
        assert.doesNotMatch(later, /A scout|<inventory|<class>/);
        const ContextEntityReadiness = require('../ContextEntityReadiness.js');
        const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
            resolveScope: () => ({ kind: 'party' }), append: input => owner.append(input) });
        const generated = new Player({ id: 'party_new', name: 'Bea', description: 'New guide.', isNPC: true });
        actors.set(generated.id, { actor: generated, dto: { ...dto, id: generated.id, name: generated.name, description: generated.description } });
        Globals.queueContextUpdate = input => { const remaining = readiness.hold(input); if (remaining.length) owner.append({ ...input, changes: remaining }); };
        const priorRevision = owner.compose().revision;
        readiness.run(() => {
            readiness.register('npc', generated);
            player.addPartyMember(generated.id);
            assert.equal(owner.compose().revision, priorRevision);
        });
        const final = owner.compose().generationPrefix;
        assert.equal((final.match(/Bea joined the party\./g) || []).length, 1);
        assert.equal((final.match(/New guide\./g) || []).length, 1);
    } finally {
        Globals.config = old.config; Globals.currentPlayer = old.player; Globals.contextPublicationReady = old.ready;
        Globals.getTurnPromptContext = old.owner; Globals.captureContextBeforeChange = old.capture;
        Globals.releaseContextBeforeChange = old.release; Globals.queueContextUpdate = old.queue; Globals.isContextEntityInstalled = old.installed;
        Player.clearRuntimeRegistries();
    }
});

// These fixtures replace the active owner; release receipts through that same fixture owner.
let savedContextReceiptRelease;
test.beforeEach(() => {
    const globals = require('../Globals.js');
    savedContextReceiptRelease = globals.releaseSettledContextOperationReceipt;
    globals.releaseSettledContextOperationReceipt = input => globals.getTurnPromptContext()?.releaseOperationReceipts?.([input.operationId]);
});
test.afterEach(() => { require('../Globals.js').releaseSettledContextOperationReceipt = savedContextReceiptRelease; });
