const test = require('node:test');
const assert = require('node:assert/strict');
const {
    DEFAULT_STRATA_MIN_FREE_VRAM_MIB,
    resolveImageGenerationHandoff,
    validateImageGenerationHandoffs
} = require('../ImageGenerationHandoff.js');
const LLMClient = require('../LLMClient.js');

const openAi = { backend: 'openai_compatible', endpoint: 'http://strata.example/v1', model: 'plain-model' };

test('image-generation handoff is optional and resolves a frozen Strata reserve', () => {
    assert.equal(resolveImageGenerationHandoff(undefined), null);
    assert.equal(resolveImageGenerationHandoff({}), null);
    assert.equal(resolveImageGenerationHandoff({ image_generation_handoff: null }), null);

    const defaulted = resolveImageGenerationHandoff({
        ...openAi,
        image_generation_handoff: { provider: 'strata' }
    });
    assert.deepEqual(defaulted, {
        provider: 'strata', mode: 'elastic', min_free_vram_mib: DEFAULT_STRATA_MIN_FREE_VRAM_MIB
    });
    assert.ok(Object.isFrozen(defaulted));

    assert.deepEqual(resolveImageGenerationHandoff({
        ...openAi,
        image_generation_handoff: { provider: 'strata', min_free_vram_mib: 24564 }
    }), { provider: 'strata', mode: 'elastic', min_free_vram_mib: 24564 });

    assert.deepEqual(resolveImageGenerationHandoff({
        ...openAi,
        image_generation_handoff: { provider: 'strata', mode: 'ram_standby' }
    }), { provider: 'strata', mode: 'ram_standby', min_free_vram_mib: DEFAULT_STRATA_MIN_FREE_VRAM_MIB });
});

test('image-generation handoff rejects malformed provider and reserve values', () => {
    for (const handoff of [
        'strata', [], {}, { provider: 'other' },
        { provider: 'strata', min_free_vram_mib: 0 },
        { provider: 'strata', min_free_vram_mib: -1 },
        { provider: 'strata', min_free_vram_mib: 1.5 },
        { provider: 'strata', min_free_vram_mib: true },
        { provider: 'strata', min_free_vram_mib: Number.MAX_SAFE_INTEGER + 1 },
        { provider: 'strata', mode: 'restart' },
        { provider: 'strata', mode: null },
        { provider: 'strata', reserve_mib: 9000 }
    ]) {
        assert.throws(
            () => resolveImageGenerationHandoff({ ...openAi, image_generation_handoff: handoff }),
            /image_generation_handoff/
        );
    }
});

test('image-generation handoff is mutually exclusive with unload, termination, and managed startup', () => {
    for (const invalidAi of [
        { ...openAi, unload_during_image_generation: true },
        { ...openAi, terminate_during_image_generation: true },
        { ...openAi, local_startup_script_path: '  /tmp/start-llama.sh  ' },
        { ...openAi, backend: 'codex' },
        { ...openAi, unload_during_image_generation: 'true' },
        { ...openAi, terminate_during_image_generation: 1 },
        { ...openAi, local_startup_script_path: 42 }
    ]) {
        assert.throws(() => resolveImageGenerationHandoff({
            ...invalidAi,
            image_generation_handoff: { provider: 'strata' }
        }), /image_generation_handoff|Strata|must be a boolean|string or null/);
    }
});

test('configuration validation checks inherited prompt overrides and image engine conflicts', () => {
    const base = {
        ai: { ...openAi, image_generation_handoff: { provider: 'strata' } },
        imagegen: { engine: 'comfyui' },
        ai_model_overrides: {
            inherited: { prompts: ['image_prompt_generation'], model: 'image-model' },
            disabled: { image_generation_handoff: null }
        }
    };
    const resolver = LLMClient.resolveEffectiveAiConfiguration;
    assert.doesNotThrow(() => validateImageGenerationHandoffs(base, resolver));

    assert.throws(() => validateImageGenerationHandoffs({
        ...base,
        ai_model_overrides: {
            inherited: {
                prompts: ['image_prompt_generation'],
                terminate_during_image_generation: true
            }
        }
    }, resolver), /prompt "image_prompt_generation"/);

    assert.throws(() => validateImageGenerationHandoffs({
        ...base,
        imagegen: { engine: 'nanogpt' }
    }, resolver), /imagegen.engine/);
    assert.throws(() => validateImageGenerationHandoffs({ ...base, unload_model_on_switch: true }, resolver), /unload_model_on_switch/);
    assert.throws(() => validateImageGenerationHandoffs({ ...base, router_preload_model: 'preloaded-router-model' }, resolver), /router_preload_model/);

    assert.throws(() => validateImageGenerationHandoffs({
        ...base,
        ai: { ...base.ai, model: ' ' }
    }, resolver), /configured AI model/);
    assert.throws(() => validateImageGenerationHandoffs({
        ...base,
        ai: { ...base.ai, endpoint: 'ftp://strata.example/v1' }
    }, resolver), /HTTP or HTTPS/);
});

test('configuration validation checks root and multimodal effective handoff settings', () => {
    const rootHandoff = {
        ai: { ...openAi, image_generation_handoff: { provider: 'strata' } },
        imagegen: { engine: 'comfyui' }
    };
    const resolver = LLMClient.resolveEffectiveAiConfiguration;
    assert.doesNotThrow(() => validateImageGenerationHandoffs(rootHandoff, resolver));

    assert.throws(() => validateImageGenerationHandoffs({
        ai: openAi,
        ai_multimodal: {
            backend: 'codex',
            image_generation_handoff: { provider: 'strata' }
        },
        imagegen: { engine: 'comfyui' }
    }, resolver), /ai_multimodal/);
});

test('composed matching prompt overrides are validated without mutating live nested config', () => {
    const live = {
        ai: { ...openAi, image_generation_handoff: { provider: 'strata' } },
        imagegen: { engine: 'comfyui' },
        ai_model_overrides: {
            image: { prompts: ['image_prompt_generation'], model: 'image-model', terminate_during_image_generation: true }
        }
    };
    const before = structuredClone(live);
    assert.throws(() => validateImageGenerationHandoffs(live, LLMClient.resolveEffectiveAiConfiguration), /prompt "image_prompt_generation"/);
    assert.deepEqual(live, before, 'effective-profile validation must leave the source config untouched after rejection');
});

test('managed elastic Strata defaults its cache directory while null disables and explicit paths override', () => {
    const owned = { ...openAi, strata_runtime: { executable: '/opt/strata', profile: 'fixture', resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 } }, image_generation_handoff: { provider: 'strata' } };
    assert.equal(resolveImageGenerationHandoff(owned).context_cache_directory, '/tmp');
    assert.equal(resolveImageGenerationHandoff({ ...owned, strata_context_cache_directory: '/c/tmp' }).context_cache_directory, '/c/tmp');
    assert.equal(Object.hasOwn(resolveImageGenerationHandoff({ ...owned, strata_context_cache_directory: null }), 'context_cache_directory'), false);
    assert.equal(Object.hasOwn(resolveImageGenerationHandoff({ ...openAi, strata_context_cache_directory: '/tmp', image_generation_handoff: { provider: 'strata' } }), 'context_cache_directory'), false);
    assert.equal(Object.hasOwn(resolveImageGenerationHandoff({ ...owned, strata_context_cache_directory: '/tmp', image_generation_handoff: { provider: 'strata', mode: 'ram_standby' } }), 'context_cache_directory'), false);
    assert.equal(resolveImageGenerationHandoff({ ...owned, image_generation_handoff: null }), null);
    assert.throws(() => resolveImageGenerationHandoff({ ...owned, strata_context_cache_directory: 'relative' }), /strata_context_cache_directory/);
    assert.throws(() => resolveImageGenerationHandoff({ ...owned, image_generation_handoff: { provider: 'strata', context_cache_directory: '/tmp' } }), /unknown key/i);
});

test('default config declares cache path without enabling a Strata handoff', () => {
    const fs = require('node:fs');
    const yaml = require('js-yaml');
    const defaults = yaml.load(fs.readFileSync(require.resolve('../config.default.yaml'), 'utf8'));
    assert.equal(defaults.ai.strata_context_cache_directory, '/tmp');
    assert.equal(defaults.ai.image_generation_handoff, null);
});

test('provider selector disables retained Strata handoff outside Strata and preserves legacy behavior', () => {
    const retained = { ...openAi, image_generation_handoff: { provider: 'strata' } };
    assert.equal(resolveImageGenerationHandoff({ ...retained, local_llm_provider: 'adamant' }), null);
    assert.equal(resolveImageGenerationHandoff({ ...retained, local_llm_provider: null }).provider, 'strata');
    assert.equal(resolveImageGenerationHandoff({ ...retained, local_llm_provider: 'strata' }).provider, 'strata');
    assert.equal(resolveImageGenerationHandoff(retained).provider, 'strata');
});

test('provider selector gates retained managed Strata ownership', () => {
    const { resolveStrataRuntimeConfiguration } = require('../StrataRuntime.js');
    const retained = {
        ...openAi,
        strata_runtime: {
            executable: '/opt/strata', profile: 'fixture',
            resources: { memory_max_mib: 100, memlock_mib: 50, shm_size_mib: 10 }
        }
    };
    assert.equal(resolveStrataRuntimeConfiguration({ ...retained, local_llm_provider: 'adamant' }), null);
    assert.equal(resolveStrataRuntimeConfiguration({ ...retained, local_llm_provider: null }).profile, 'fixture');
    assert.equal(resolveStrataRuntimeConfiguration({ ...retained, local_llm_provider: 'strata' }).profile, 'fixture');
    assert.equal(resolveStrataRuntimeConfiguration(retained).profile, 'fixture');
});

test('root Adamant elastic handoff defaults and allows bridge image writer overrides without inheriting ownership', () => {
    const base = {
        ai: { ...openAi, local_llm_provider: 'adamant', image_generation_handoff: { provider: 'adamant' } },
        imagegen: { engine: 'comfyui' },
        ai_model_overrides: { bridge: { prompts: ['image_prompt_generation'], backend: 'codex' } }
    };
    assert.deepEqual(resolveImageGenerationHandoff(base.ai), {
        provider: 'adamant', mode: 'elastic', min_free_vram_mib: 12288
    });
    assert.doesNotThrow(() => validateImageGenerationHandoffs(base, LLMClient.resolveEffectiveAiConfiguration));
    const effective = LLMClient.resolveEffectiveAiConfiguration('image_prompt_generation', base).aiConfig;
    assert.equal(effective.image_generation_handoff, undefined);
});

test('Adamant handoff requires root ownership and compatible handoff settings', () => {
    const base = { ai: { ...openAi, local_llm_provider: 'adamant', image_generation_handoff: { provider: 'adamant' } }, imagegen: { engine: 'comfyui' } };
    const validate = config => validateImageGenerationHandoffs(config, LLMClient.resolveEffectiveAiConfiguration);
    for (const patch of [
        { ai: { ...base.ai, image_generation_handoff: { provider: 'adamant', mode: 'ram_standby' } } },
        { ai: { ...base.ai, backend: 'codex' } },
        { ai: { ...base.ai, terminate_during_image_generation: true } },
        { ai: { ...base.ai, unload_during_image_generation: true } },
        { imagegen: { engine: 'nanogpt' } },
        { unload_model_on_switch: true },
        { router_preload_model: 'router-model' },
        { ai_model_overrides: { invalid: { prompts: ['image_prompt_generation'], image_generation_handoff: { provider: 'adamant' } } } },
        { ai_multimodal: { ...openAi, image_generation_handoff: { provider: 'adamant' } } }
    ]) assert.throws(() => validate({ ...base, ...patch }));
});
