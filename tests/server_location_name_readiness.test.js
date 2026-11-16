const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ContextEntityReadiness = require('../ContextEntityReadiness.js');
const TurnPromptContext = require('../TurnPromptContext.js');

test('event location name-finalizer failure marks the real generation group failed', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function createLocationFromEvent(');
    const end = source.indexOf('\nasync function createRegionStubFromEvent(', start);
    assert.ok(start >= 0 && end > start);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: () => ({ components: [{ key: 'location:new', value: 'new', text: '<location>New</location>' }] }) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.' }, baselineCoverage: new Map() });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: () => ({ kind: 'current' }), append: input => owner.append(input) });
    const failure = new Error('name finalizer failed');
    const locations = new Map();
    class Location { constructor(data) { Object.assign(this, data); this.id = 'generated_location'; } }
    const region = { id: 'region_1', name: 'Home', addLocationId() {} };
    const context = { Map, Location, gameLocations: locations, regions: new Map([[region.id, region]]), pendingRegionStubs: new Map(),
        Globals: { registerContextGeneratedEntity: (kind, entity) => readiness.register(kind, entity), markContextGenerationFailure: error => readiness.fail(error) },
        currentPlayer: { level: 1 }, findRegionByLocationId: () => region, findLocationByNameLoose: () => null,
        resolveEventLocationStubLevelData: () => ({}), assertNewLocationNameAvailable() {}, getActiveSettingSnapshot: () => ({}),
        normalizeDirection: () => '', directionKeyFromName: () => 'new', buildLocationEventStubMetadata: () => ({}),
        ensureLocationNameAllowed: async () => { throw failure; }, console: { warn() {} } };
    const generate = vm.runInNewContext(`${source.slice(start, end)}\ncreateLocationFromEvent`, context);
    await assert.rejects(readiness.run(() => generate({ name: 'New', originLocation: { id: 'origin' }, createOriginExit: false, expandStub: false })), error => error === failure);
    assert.ok(locations.has('generated_location'));
    assert.equal(owner.compose().revision, 0);
    assert.equal(readiness.isPending('location', 'generated_location'), false);
});
