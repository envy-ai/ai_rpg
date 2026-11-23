const test = require('node:test');
const assert = require('node:assert/strict');
const ImageGenerationModelLifecycle = require('../ImageGenerationModelLifecycle.js');
const { createAbortError } = require('../image_client_utils.js');

function harness({ releaseError, renderError, cleanupError, restoreError, onRelease, onRender, restoredExpertSlots = 1000 } = {}) {
    const events = [];
    const warnings = [];
    const target = { endpoint: 'http://adamant.test/v1', model: 'image-model', minFreeVramMiB: 12288 };
    let options;
    const lifecycle = new ImageGenerationModelLifecycle({
        resolveRouterTarget: async () => ({}),
        resolveAdamantTarget: async () => { events.push('resolve'); return target; },
        createAdamantClient: value => {
            events.push('client'); options = value;
            return {
                releaseForImages: async () => { events.push('shrink'); if (onRelease) await onRelease(); if (releaseError) throw releaseError; return { vram_free_mib: 13000 }; },
                restore: async () => {
                    events.push('restore');
                    if (restoreError) throw restoreError;
                    return { expert_slots: restoredExpertSlots, previousExpertSlots: 1000 };
                }
            };
        },
        withExclusiveModelLifecycle: async callback => { events.push('enter'); try { return await callback(); } finally { events.push('exit'); } },
        getComfyClient: () => ({ releaseVram: async () => { events.push('cleanup'); if (cleanupError) throw cleanupError; } }),
        logger: { log() {}, warn(message) { warnings.push(message); } }
    });
    const renderBatch = async () => { events.push('render'); if (onRender) await onRender(target); if (renderError) throw renderError; return 'image'; };
    return { lifecycle, renderBatch, events, warnings, options: () => options };
}

test('Adamant handoff holds the text gate through cleanup and restoration using the captured target', async () => {
    const h = harness({ onRender: async target => { target.model = 'changed'; } });
    assert.equal(await h.lifecycle.run({ mode: 'adamant_vram', renderBatch: h.renderBatch }), 'image');
    assert.deepEqual(h.events, ['enter', 'resolve', 'client', 'shrink', 'render', 'cleanup', 'restore', 'exit']);
    assert.equal(h.options().model, 'image-model');
});

test('Adamant partial restoration warns at a 15% loss and finishes the render batch', async () => {
    const smallShortfall = harness({ restoredExpertSlots: 851 });
    assert.equal(await smallShortfall.lifecycle.run({ mode: 'adamant_vram', renderBatch: smallShortfall.renderBatch }), 'image');
    assert.deepEqual(smallShortfall.warnings, []);

    for (const count of [850, 849]) {
        const largeShortfall = harness({ restoredExpertSlots: count });
        assert.equal(await largeShortfall.lifecycle.run({ mode: 'adamant_vram', renderBatch: largeShortfall.renderBatch }), 'image');
        assert.equal(largeShortfall.warnings.length, 1);
        assert.ok(largeShortfall.warnings[0].includes(`${count} of 1000`));
        assert.deepEqual(largeShortfall.events.slice(-3), ['cleanup', 'restore', 'exit']);
    }
});

test('Adamant preflight failure skips rendering and recovery', async () => {
    const failure = Object.assign(new Error('preflight'), { releaseMayHaveStarted: false });
    const h = harness({ releaseError: failure });
    await assert.rejects(h.lifecycle.run({ mode: 'adamant_vram', renderBatch: h.renderBatch }), error => error === failure);
    assert.deepEqual(h.events, ['enter', 'resolve', 'client', 'shrink', 'exit']);
});

test('Adamant ambiguous shrink failure cleans up and restores before surfacing the error', async () => {
    const failure = Object.assign(new Error('resize timeout'), { releaseMayHaveStarted: true });
    const h = harness({ releaseError: failure });
    await assert.rejects(h.lifecycle.run({ mode: 'adamant_vram', renderBatch: h.renderBatch }), error => error === failure);
    assert.deepEqual(h.events, ['enter', 'resolve', 'client', 'shrink', 'cleanup', 'restore', 'exit']);
});

test('Adamant cancellation after shrink restores before releasing the gate', async () => {
    const controller = new AbortController();
    const h = harness({ onRelease: () => controller.abort(createAbortError('cancel image')) });
    await assert.rejects(h.lifecycle.run({ mode: 'adamant_vram', renderBatch: h.renderBatch, signal: controller.signal }), error => error.name === 'AbortError');
    assert.deepEqual(h.events, ['enter', 'resolve', 'client', 'shrink', 'cleanup', 'restore', 'exit']);
});

test('Adamant render, cleanup and restoration errors all remain visible', async () => {
    const renderError = new Error('render');
    const cleanupError = new Error('cleanup');
    const restoreError = new Error('restore');
    const h = harness({ renderError, cleanupError, restoreError });
    await assert.rejects(h.lifecycle.run({ mode: 'adamant_vram', renderBatch: h.renderBatch }), error => {
        assert.ok(error instanceof AggregateError);
        assert.deepEqual(error.errors, [renderError, cleanupError, restoreError]);
        return true;
    });
    assert.deepEqual(h.events.slice(-4), ['render', 'cleanup', 'restore', 'exit']);
});
