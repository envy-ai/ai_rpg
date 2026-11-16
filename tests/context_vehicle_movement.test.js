const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Location = require('../Location.js');
const Region = require('../Region.js');
const { createBaseContextProjection } = require('../BaseContextProjection.js');
const { createPromptEnv, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
const { withStandardTestConfig } = require('./helpers/needBarFixtures.js');

test('actual player movement into and out of a vehicle publishes native vehicle state', () => {
    Globals.contextPublicationReady = false;
    Globals.config = withStandardTestConfig(Globals.config);
    Player.clearRuntimeRegistries(); Region.clear();
    const region = new Region({ id: 'vehicle_move_region', name: 'Island', description: 'An island.' });
    const ground = new Location({ id: 'vehicle_move_ground', name: 'Dock', description: 'A dock.', regionId: region.id });
    const boat = new Location({ id: 'vehicle_move_boat', name: 'Ferry', description: 'A ferry.', regionId: region.id,
        vehicleInfo: { pendingDestination: { rawText: 'Harbor|', regionName: 'Harbor' }, ETA: 100 } });
    ground.markVisited = () => {}; boat.markVisited = () => {};
    const player = new Player({ id: 'vehicle_move_player', name: 'Hero', location: ground.id });
    Globals.currentPlayer = player;
    const context = buildBaseRenderContext({ overrides: { Globals: { saveFileSaveVersion: 1, currentPlayer: { id: player.id }, location: { id: ground.id }, region: { id: region.id } } } });
    const env = createPromptEnv(); require('../nunjucks_filters.js').addItemContextFilter(env);
    const projection = createBaseContextProjection({ promptEnv: env, context,
        resolveTaskScope: () => { throw new Error('Unexpected task-scope resolution'); },
        resolveTarget: ({ projection: kind }) => kind === 'world' ? { id: 'world', scope: 'current', dto: context.worldTime, currentVehicle: player.currentVehicle } : null });
    const owner = Globals.rotateContextRuntime(1, { projectChange: (change, state) => change.projection === 'world' ? projection.projectChange(change, state) : { components: [] } });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    Globals.captureContextBefore = () => {}; Globals.releaseContextBefore = () => {};
    Globals.isContextEntityInstalled = () => true; Globals.recordPlayerArrivalVisitState = () => {};
    Globals.contextPublicationReady = true;
    try {
        player.setLocation(boat);
        assert.match(owner.compose().generationPrefix, /Ferry/);
        const nativeQueue = Globals.queueContextUpdate;
        let failOnce = true;
        Globals.queueContextUpdate = input => { if (failOnce) { failOnce = false; throw new Error('append fault'); } return nativeQueue(input); };
        assert.throws(() => { boat.vehicleInfo = null; }, /committed.*append fault/);
        boat.vehicleInfo = null;
        Globals.queueContextUpdate = nativeQueue;
        const revision = owner.compose().revision;
        const journal = owner.compose().generationPrefix;
        boat.vehicleInfo = null;
        assert.equal(owner.compose().revision, revision);
        assert.equal(owner.compose().generationPrefix, journal);
        assert.match(journal, /<vehicle><remove\/><\/vehicle>/);
        boat.vehicleInfo = { pendingDestination: { rawText: 'Harbor|', regionName: 'Harbor' }, ETA: 100 };
        const beforeLeave = owner.compose().revision;
        player.setLocation(ground);
        assert.equal(owner.compose().revision, beforeLeave + 1);
        assert.match(owner.compose().generationPrefix, /<vehicle><remove\/><\/vehicle>/);
    } finally {
        Globals.contextPublicationReady = false; Globals.currentPlayer = null;
        Player.clearRuntimeRegistries(); Location.removeFromIndex(ground); Location.removeFromIndex(boat); Region.clear();
    }
});
