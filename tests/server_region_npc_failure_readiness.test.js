const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ContextEntityReadiness = require('../ContextEntityReadiness.js');
const TurnPromptContext = require('../TurnPromptContext.js');

test('caught native region NPC generation error fails its enclosing readiness cohort', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateRegionNPCs(');
    const end = source.indexOf('\nasync function ', start + 20);
    assert.ok(start >= 0 && end > start);
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: () => ({ components: [{ key: 'partial', value: 1, text: '<npc>Partial</npc>' }] }) });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.' }, baselineCoverage: new Map() });
    const readiness = new ContextEntityReadiness({ getOwner: () => owner, isEnabled: () => true,
        resolveScope: () => ({ kind: 'local' }), append: input => owner.append(input) });
    const failure = new Error('required region NPC preparation failed');
    const context = { runtimeGenerationId: 0, config: {}, Map, Set, players: new Map(), gameLocations: new Map([['location_1', { id: 'location_1', name: 'Gate' }]]),
        normalizeRegionLocationName: () => { throw failure; },
        isGeneratedNpcTechniqueError: () => false, isGeneratedNpcAbilityAttachmentError: () => false,
        Globals: { markContextGenerationFailure: error => readiness.fail(error) }, console: { warn() {}, debug() {}, log() {} } };
    const generate = vm.runInNewContext(`${source.slice(start, end)}\ngenerateRegionNPCs`, context);
    await assert.rejects(readiness.run(async () => {
        readiness.register('npc', { id: 'partial_npc' });
        const result = await generate({ region: { id: 'region_1', locationIds: ['location_1'] } });
        assert.deepEqual(Array.from(result), []);
    }), error => error === failure);
    assert.equal(owner.compose().revision, 0);
    assert.doesNotMatch(owner.compose().generationPrefix, /Partial/);
});
