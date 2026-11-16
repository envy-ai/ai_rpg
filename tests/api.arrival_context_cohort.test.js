const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ContextEntityReadiness = require('../ContextEntityReadiness.js');
const TurnPromptContext = require('../TurnPromptContext.js');

test('native arrival wrapper holds region and landing readiness until both expansions finish', async () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('const ensuremoveTurnResultDestinationUnstubbed = async (');
    const end = source.indexOf('\n        const resolvePendingVehicleDestinationForArrival', start);
    assert.ok(start >= 0 && end > start);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: change => ({ components: [{
        key: `${change.entityKind}:${change.id}`, value: change.id, text: `<ready>${change.id}</ready>` }] }) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.' }, baselineCoverage: new Map() });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: () => ({ kind: 'current' }), append: input => owner.append(input) });
    const landing = { id: 'landing', isStub: true, stubMetadata: {} };
    const entry = { id: 'entry', isStub: true, stubMetadata: { isRegionEntryStub: true } };
    const gameLocations = new Map([[landing.id, landing]]);
    const context = { Map, Globals: { runContextGeneration: callback => readiness.run(callback) }, gameLocations,
        pendingRegionStubs: new Map(), resolvePendingRegionEntryStubForTravelDestination: () => null,
        expandRegionEntryStub: async () => { readiness.register('region', { id: 'region_1' }); return landing; },
        scheduleStubExpansion: async () => {
            assert.equal(owner.compose().revision, 0);
            readiness.register('location', { id: landing.id });
            gameLocations.set(landing.id, { ...landing, isStub: false });
        } };
    const ensure = vm.runInNewContext(`${source.slice(start, end)}\nensuremoveTurnResultDestinationUnstubbed`, context);
    const result = await ensure(entry);
    assert.equal(result.isStub, false);
    assert.equal(owner.compose().revision, 1);
    assert.match(owner.compose().generationPrefix, /<ready>region_1<\/ready>/);
    assert.match(owner.compose().generationPrefix, /<ready>landing<\/ready>/);
});
