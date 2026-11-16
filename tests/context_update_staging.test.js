const test = require('node:test');
const assert = require('node:assert/strict');
const Globals = require('../Globals.js');
const generation = 'stage_world';
const change = value => ({ type: 'entity', projection: 'actor', id: 'npc_1', set: [{ path: 'name', value }] });
const input = (operationId, changes) => ({ runtimeGeneration: generation, operationId, operationVersion: '1', changes });
function setup() {
    Globals.rotateContextRuntime(generation, { projectChange: entry => ({ components: entry.set.map(({ path, value }) => ({
        key: `${entry.id}:${path}`, value, text: `<${path}>${value}</${path}>`
    })) }) });
    Globals.installTurnPromptContext({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Base.\n' }, baselineCoverage: new Map() });
    Globals.contextPublicationReady = true;
}

test('outer commit batches changes; nested failed scope is discarded without erasing surviving work', async () => {
    setup();
    const result = await Globals.withStagedContextUpdates(input('outer', []), async () => {
        Globals.queueContextUpdate(input('first', [change('Ada')]));
        await assert.rejects(Globals.withStagedContextUpdates(input('nested', []), async () => {
            Globals.queueContextUpdate(input('discarded', [change('Bea')]));
            throw new Error('rolled back');
        }), /rolled back/);
        Globals.queueContextUpdate(input('second', [change('Cara')]));
        return 'committed';
    });
    assert.equal(result, 'committed');
    const current = Globals.getTurnPromptContext().compose();
    assert.equal(current.revision, 1);
    assert.match(current.generationPrefix, /Ada/);
    assert.match(current.generationPrefix, /Cara/);
    assert.doesNotMatch(current.generationPrefix, /Bea/);
});

test('before capture from a nested scope is released once even if the outer scope began empty', () => {
    setup();
    const oldCapture = Globals.captureContextBefore, oldRelease = Globals.releaseContextBefore;
    const events = [];
    Globals.captureContextBefore = () => events.push('capture');
    Globals.releaseContextBefore = () => events.push('release');
    try {
        Globals.withStagedContextUpdates(input('outer', []), () => {
            Globals.withStagedContextUpdates(input('nested', [change('Ada')]), () => {});
        });
        assert.deepEqual(events, ['capture', 'release']);
    } finally { Globals.captureContextBefore = oldCapture; Globals.releaseContextBefore = oldRelease; }
});

test('committed stage failure retries exact batch without repeating its callback', () => {
    setup();
    const oldCapture = Globals.captureContextBefore, oldRelease = Globals.releaseContextBefore, oldAppend = Globals.appendContextUpdate;
    const failure = new Error('publication failed');
    let releases = 0, appends = 0, mutations = 0;
    Globals.captureContextBefore = () => {};
    Globals.releaseContextBefore = () => { releases++; };
    Globals.appendContextUpdate = () => { if (++appends === 1) throw failure; };
    try {
        assert.throws(() => Globals.withStagedContextUpdates(input('outer', [change('Ada')]), () => {
            mutations++; Globals.queueContextUpdate(input('write', [change('Ada')])); return 'accepted';
        }), error => error.cause === failure && error.committedOperationId === 'outer');
        assert.equal(releases, 0);
        const result = Globals.withStagedContextUpdates(input('outer', [change('Ada')]), () => { mutations++; });
        assert.equal(result, 'accepted');
        assert.equal(mutations, 1);
        assert.equal(appends, 2);
        assert.equal(releases, 1);
    } finally { Globals.captureContextBefore = oldCapture; Globals.releaseContextBefore = oldRelease; Globals.appendContextUpdate = oldAppend; }
});
