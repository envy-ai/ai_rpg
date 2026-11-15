'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');

function loadHarness({ promptGate = null } = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateThingImage(thing, options = {})');
    const end = source.indexOf('\n// Function to generate a new location', start);
    const completeStart = source.indexOf('function applyCompletedImageJobResult(job, result)');
    const completeEnd = source.indexOf('\n// Process a single job', completeStart);
    const batchStart = source.indexOf('async function processImageJobBatch(jobs)');
    const batchEnd = source.indexOf('\nfunction updateBatchedImageJobs(', batchStart);
    const familyStart = source.indexOf('function getCanonicalFamilyForThing(');
    const guardStart = source.indexOf('function assertPlacedThingImageTarget(');
    const guardEnd = source.indexOf('\n}', guardStart) + 2;
    assert.ok(start >= 0 && end > start && completeStart >= 0 && completeEnd > completeStart && guardStart >= 0 && guardEnd > guardStart && batchStart >= 0 && batchEnd > batchStart);
    const things = new Map(), jobs = [], activeJobs = new Map();
    const context = {
        Thing, ItemCatalogue, things, jobs, config: { imagegen: { enabled: true } }, comfyUIClient: {}, console: { log() {}, error() {} },
        getEntityJob: (type, id) => activeJobs.get(`${type}:${id}`) || null, addJobSubscriber() {}, getJobSnapshot: () => ({}), hasExistingImage: () => true,
        shouldGenerateThingImage: () => true, renderThingImagePrompt: () => ({ renderedTemplate: 'image prompt' }),
        generateImagePromptFromTemplate: async () => { if (promptGate) await promptGate; return { prompt: 'final prompt' }; },
        isImagePromptGenerationFailure: () => false, assignEntityImagePrompt: (thing, value) => { thing.imagePrompt = value; return value; },
        generateImageId: () => `job-${jobs.length + 1}`, resolveThingImageDimensions: () => ({ width: 512, height: 512 }),
        buildNegativePrompt: value => value, getDefaultMegapixels: () => 1,
        createImageJob: (id, payload) => { const job = { id, payload, status: 'queued' }; jobs.push(job); return job; },
        enqueueImageJob() {}, setEntityJob(type, id, jobId) { activeJobs.set(`${type}:${id}`, jobId); }, clearEntityJob(type, id) { activeJobs.delete(`${type}:${id}`); }, emitJobUpdate() {}, discardStaleImageJobMetadata() {},
        JOB_STATUS: { PROCESSING: 'processing', COMPLETED: 'completed', FAILED: 'failed', CANCELED: 'canceled', TIMEOUT: 'timeout' },
        players: new Map(), gameLocations: new Map(), factions: new Map(), Location: { get: () => null },
        isImageJobRuntimeStale: () => false, markImageJobStale() {},
        beginImageJobProcessing: job => { job.status = 'processing'; }, cleanupFinishedImageJobTracking() {},
        processBatchedImageGeneration: async batch => new Map(batch.map(job => [job.id, { imageId: `rendered-${job.id}` }])),
        setTimeout, clearTimeout
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(guardStart, guardEnd)}\n${source.slice(familyStart, start)}\n${source.slice(start, end)}\n${source.slice(completeStart, completeEnd)}\n${source.slice(batchStart, batchEnd)}\nthis.generate = generateThingImage; this.complete = applyCompletedImageJobResult; this.processBatch = processImageJobBatch;`, context);
    Thing.registerRuntimeRegistry(things);
    return { ...context, cleanup() { Thing.unregisterRuntimeRegistry(things); Thing.clear(); } };
}

function item(id, imageId = null) {
    return new Thing({ id, name: 'Stack token', description: 'A token.', thingType: 'item', count: 1, imageId });
}

test('a merge during image prompt preparation never creates a job or overwrites the keeper', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const harness = loadHarness({ promptGate: gate });
    try {
        const keeper = item('image-keeper', 'keeper-image'), incoming = item('image-incoming');
        harness.things.set(keeper.id, keeper); harness.things.set(incoming.id, incoming);
        const holder = new Thing({ id: 'image-holder', name: 'Pouch', description: 'A pouch.', thingType: 'item', isContainer: true });
        const sourceHolder = new Thing({ id: 'image-source-holder', name: 'Source Pouch', description: 'A pouch.', thingType: 'item', isContainer: true });
        holder.addInventoryItem(keeper);
        sourceHolder.addInventoryItem(incoming);
        const pending = harness.generate(incoming);
        await Promise.resolve();
        holder.addInventoryItem(incoming);
        assert.equal(Thing.getById(incoming.id), null);
        release();
        await assert.rejects(pending, /removed|missing|no longer|deleted|stale|live registered/i);
        assert.equal(harness.jobs.length, 0);
        assert.equal(keeper.imageId, 'keeper-image');
        assert.equal(keeper.count, 2);
    } finally { release(); harness.cleanup(); }
});

test('a completed image job cannot attach to a merged-away source while live images still queue', async () => {
    const harness = loadHarness();
    try {
        const keeper = item('complete-keeper', 'keeper-image'), incoming = item('complete-incoming');
        harness.things.set(keeper.id, keeper); harness.things.set(incoming.id, incoming);
        const holder = new Thing({ id: 'complete-holder', name: 'Pouch', description: 'A pouch.', thingType: 'item', isContainer: true });
        holder.addInventoryItem(keeper); holder.addInventoryItem(incoming);
        const staleJob = { id: 'stale-job', status: 'processing', payload: { isThingImage: true, thingId: incoming.id } };
        assert.throws(() => harness.complete(staleJob, { imageId: 'stale-image' }), /removed|missing|no longer|deleted|stale/i);
        assert.equal(keeper.imageId, 'keeper-image');
        const live = item('new-image-target'); harness.things.set(live.id, live);
        holder.addInventoryItem(live, { mergeStacks: false });
        assert.equal((await harness.generate(live)).success, true);
        assert.equal(harness.jobs.length, 1);
        const explicit = await harness.generate(keeper, { force: true, finalImagePrompt: 'Revised image' });
        assert.equal(explicit.success, true);
        assert.equal(harness.jobs.length, 2);
    } finally { harness.cleanup(); }
});

test('a registered but unplaced item cannot start an image job', async () => {
    const harness = loadHarness();
    try {
        const unplaced = item('image-unplaced'); harness.things.set(unplaced.id, unplaced);
        await assert.rejects(harness.generate(unplaced), /must be placed/i);
        assert.equal(unplaced.imageId, null);
        assert.equal(harness.jobs.length, 0);
    } finally { harness.cleanup(); }
});

test('a removed merged source fails its batched image job without failing a live sibling', async () => {
    const harness = loadHarness();
    try {
        const keeper = item('batch-keeper', 'kept-art'), incoming = item('batch-incoming'), sibling = item('batch-sibling');
        for (const thing of [keeper, incoming, sibling]) harness.things.set(thing.id, thing);
        const holder = new Thing({ id: 'batch-holder', name: 'Pouch', description: 'A pouch.', thingType: 'item', isContainer: true });
        holder.addInventoryItem(keeper); holder.addInventoryItem(incoming); holder.addInventoryItem(sibling, { mergeStacks: false });
        const jobs = [
            { id: 'stale', timeout: 1000, status: 'queued', payload: { isThingImage: true, thingId: incoming.id } },
            { id: 'valid', timeout: 1000, status: 'queued', payload: { isThingImage: true, thingId: sibling.id } }
        ];
        await harness.processBatch(jobs);
        assert.equal(jobs[0].status, 'failed');
        assert.match(jobs[0].error, /removed|unplaced/i);
        assert.equal(jobs[1].status, 'completed');
        assert.equal(sibling.imageId, 'rendered-valid');
        assert.equal(keeper.imageId, 'kept-art');
    } finally { harness.cleanup(); }
});

test('concurrent same-family rarity jobs join across levels and completed art reaches all matching live copies', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const harness = loadHarness({ promptGate: gate });
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    try {
        const [family] = ItemCatalogue.commitFamilies([{ name: 'Stack token', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], variants: [{ name: 'Stack token', description: 'A token.', rarity, itemOrScenery: 'item', unscaledAttributeBonuses: [] }] }]);
        const holder = new Thing({ id: 'family-art-holder', name: 'Pouch', description: 'A pouch.', thingType: 'item', isContainer: true });
        const one = new Thing({ id: 'family-art-one', name: 'Stack token', description: 'A token.', thingType: 'item', rarity, level: 1, metadata: { itemFamilyId: family.id } });
        const two = new Thing({ id: 'family-art-two', name: 'Stack token', description: 'A token.', thingType: 'item', rarity, level: 3, metadata: { itemFamilyId: family.id } });
        for (const thing of [one, two]) { harness.things.set(thing.id, thing); holder.addInventoryItem(thing, { mergeStacks: false }); }
        const first = harness.generate(one), second = harness.generate(two);
        await Promise.resolve(); release();
        const [a, b] = await Promise.all([first, second]);
        assert.equal(harness.jobs.length, 1);
        assert.equal(a.jobId, b.jobId);
        harness.complete(harness.jobs[0], { imageId: 'shared-art' });
        assert.equal(one.imageId, 'shared-art'); assert.equal(two.imageId, 'shared-art');
        assert.equal(ItemCatalogue.getFamilyById(family.id).imageByRarity[rarity], 'shared-art');
    } finally { release(); harness.cleanup(); ItemCatalogue.clear(); }
});

test('stale family artwork completion fails without publishing success or overwriting newer art', async () => {
    const harness = loadHarness();
    const rarity = Thing.getAllRarityDefinitions()[0].key;
    try {
        const [family] = ItemCatalogue.commitFamilies([{ name: 'Stack token', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], variants: [{ name: 'Stack token', description: 'A token.', rarity, itemOrScenery: 'item', unscaledAttributeBonuses: [] }] }]);
        const holder = new Thing({ id: 'stale-family-holder', name: 'Pouch', description: 'A pouch.', thingType: 'item', isContainer: true });
        const thing = new Thing({ id: 'stale-family-one', name: 'Stack token', description: 'A token.', thingType: 'item', rarity, level: 1, metadata: { itemFamilyId: family.id } });
        harness.things.set(thing.id, thing); holder.addInventoryItem(thing);
        await harness.generate(thing);
        const job = harness.jobs[0]; job.status = 'processing';
        ItemCatalogue.setFamilyImage(family.id, rarity, 'newer-art', { expectedImageId: null });
        thing.imageId = 'newer-art';
        assert.throws(() => harness.complete(job, { imageId: 'stale-art' }), /changed|stale/i);
        assert.notEqual(job.status, 'completed');
        assert.equal(job.result, undefined);
        assert.equal(thing.imageId, 'newer-art');
        assert.equal(ItemCatalogue.getFamilyById(family.id).imageByRarity[rarity], 'newer-art');
    } finally { harness.cleanup(); ItemCatalogue.clear(); }
});
