const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const TurnPromptContext = require('../TurnPromptContext.js');
const { loadBuildBasePromptContext, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

test('native current-region baseline and targeted connection update share pending and exit labels', () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('class PendingRegionStubMap extends Map');
    const end = source.indexOf('\nconst pendingRegionStubs =', start);
    const PendingMap = vm.runInNewContext(`${source.slice(start, end)}\nPendingRegionStubMap`);
    const pending = new PendingMap();
    pending.set('pending_1', { id: 'pending_1', name: 'Unexpanded Reach', sourceRegionId: 'region_1' });
    const location = { id: 'location_1', name: 'Gate', description: 'Gate.', items: [], scenery: [], npcIds: [],
        getDetails: () => ({ name: 'Gate', description: 'Gate.' }), getAvailableDirections: () => ['east'],
        getExit: () => ({ destinationRegion: 'region_2' }) };
    const region = { id: 'region_1', name: 'Home', description: 'Home.', toJSON: () => ({ id: 'region_1', name: 'Home', description: 'Home.', locationIds: [location.id] }) };
    const destination = { id: 'region_2', name: 'Far Shore' };
    const player = { id: 'player_1', name: 'Hero', currentLocation: location.id, currentQuests: [], getAbilities: () => [], getPartyMembers: () => [],
        getStatus: () => ({ name: 'Hero', description: '', inventory: [], gear: {}, skills: [] }) };
    const regions = new Map([[region.id, region], [destination.id, destination]]);
    const context = loadBuildBasePromptContext({ currentPlayer: player, config: { soft_quest_limit: 10 }, globals: { currentPlayer: player, location, region, ensureWorldTimeInitialized: () => buildBaseRenderContext().worldTime },
        sandbox: { regions, gameLocations: new Map([[location.id, location]]), pendingRegionStubs: pending,
            findRegionByLocationId: () => region } })();
    const labels = context.currentRegion.connectedRegions.map(value => value.name).sort();
    assert.deepEqual(Array.from(labels), ['Far Shore', 'Unexpanded Reach']);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: context.nativeProjection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: context.nativeProjection.captureBaseline() });
    pending.set('pending_2', { id: 'pending_2', name: 'New Frontier', sourceRegionId: region.id });
    owner.append({ runtimeGeneration: 'world_1', operationId: 'new-region', operationVersion: '1', changes: [{ type: 'entity', projection: 'region', id: region.id, set: [{ path: 'connectedRegions', value: [] }] }] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /New Frontier/);
    assert.doesNotMatch(update, /Far Shore|Unexpanded Reach/);
    assert.equal(pending.size, 2);
});
