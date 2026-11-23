const CodexBridgeClient = require('./CodexBridgeClient.js');
const path = require('path');
const { resolveStrataRuntimeConfiguration } = require('./StrataRuntime.js');

const DEFAULT_MIN_FREE_VRAM_MIB = 12288;
const DEFAULT_STRATA_CONTEXT_CACHE_DIRECTORY = '/tmp';

function resolveStrataCacheGuard(aiConfig) {
    const value = aiConfig?.strata_cache_guard;
    if (value === undefined) return false;
    if (typeof value !== 'boolean') throw new Error('ai.strata_cache_guard must be a boolean when provided.');
    return value;
}

/** Resolve an effective AI profile's optional handoff without changing legacy modes. */
function resolveImageGenerationHandoff(aiConfig) {
    const value = aiConfig?.image_generation_handoff;
    if (value === undefined || value === null) return null;
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('ai.image_generation_handoff must be an object or null.');
    }
    if (value.provider !== 'strata' && value.provider !== 'adamant') {
        throw new Error('ai.image_generation_handoff.provider must be "strata" or "adamant".');
    }
    const adamant = value.provider === 'adamant';
    if (!adamant && aiConfig.local_llm_provider === 'adamant') return null;
    if (adamant && aiConfig.local_llm_provider !== 'adamant') {
        throw new Error('ai.image_generation_handoff.provider "adamant" requires ai.local_llm_provider "adamant".');
    }
    const providerName = adamant ? 'Adamant' : 'Strata';
    for (const key of Object.keys(value)) {
        if (!['provider', 'min_free_vram_mib', 'mode'].includes(key)) {
            throw new Error(`ai.image_generation_handoff has unknown key "${key}".`);
        }
    }
    for (const key of ['unload_during_image_generation', 'terminate_during_image_generation']) {
        if (aiConfig[key] !== undefined && typeof aiConfig[key] !== 'boolean') {
            throw new Error(`ai.${key} must be a boolean when provided.`);
        }
    }
    const minimum = value.min_free_vram_mib === undefined ? DEFAULT_MIN_FREE_VRAM_MIB : value.min_free_vram_mib;
    const mode = value.mode === undefined ? 'elastic' : value.mode;
    if (mode !== 'elastic' && (adamant || mode !== 'ram_standby')) {
        throw new Error(`ai.image_generation_handoff.mode must be ${adamant ? '"elastic" for Adamant' : '"elastic" or "ram_standby" for Strata'}.`);
    }
    // A directory preference does not enable ownership or GPU handoff. Only an
    // already-managed elastic target can use disk sessions; null disables them.
    const managedElastic = !adamant && mode === 'elastic' && aiConfig.strata_runtime != null;
    const cacheDirectory = managedElastic
        ? (aiConfig.strata_context_cache_directory === undefined ? DEFAULT_STRATA_CONTEXT_CACHE_DIRECTORY : aiConfig.strata_context_cache_directory)
        : null;
    if (cacheDirectory !== null) {
        if (typeof cacheDirectory !== 'string' || !cacheDirectory.trim()
            || !path.isAbsolute(cacheDirectory) || /[\x00-\x1f\x7f]/.test(cacheDirectory)) {
            throw new Error('ai.strata_context_cache_directory must be an absolute directory path or null.');
        }
        if (!resolveStrataRuntimeConfiguration(aiConfig)) {
            throw new Error('ai.strata_context_cache_directory requires ai.strata_runtime ownership of the same endpoint and model.');
        }
    }
    if (!Number.isSafeInteger(minimum) || minimum <= 0) {
        throw new Error('ai.image_generation_handoff.min_free_vram_mib must be a positive integer of total free MiB.');
    }
    if (aiConfig.unload_during_image_generation === true || aiConfig.terminate_during_image_generation === true) {
        throw new Error('ai.image_generation_handoff cannot be combined with unload_during_image_generation or terminate_during_image_generation.');
    }
    if (CodexBridgeClient.normalizeBackend(aiConfig.backend) !== 'openai_compatible') {
        throw new Error(`${providerName} image_generation_handoff requires the openai_compatible backend.`);
    }
    if (aiConfig.local_startup_script_path !== undefined && aiConfig.local_startup_script_path !== null
        && typeof aiConfig.local_startup_script_path !== 'string') {
        throw new Error('ai.local_startup_script_path must be a string or null.');
    }
    if (typeof aiConfig.local_startup_script_path === 'string' && aiConfig.local_startup_script_path.trim()) {
        const ownershipGuidance = adamant ? '' : ' Use ai.strata_runtime for native Strata ownership.';
        throw new Error(`${providerName} image_generation_handoff requires a blank llama.cpp local_startup_script_path.${ownershipGuidance}`);
    }
    return Object.freeze({ provider: value.provider, mode, min_free_vram_mib: minimum,
        ...(cacheDirectory !== null ? { context_cache_directory: path.resolve(cacheDirectory) } : {}) });
}

/** Validate before applying a merged configuration, including inherited prompt profiles. */
function validateImageGenerationHandoffs(configuration, resolveEffectiveAiConfiguration) {
    if (typeof resolveEffectiveAiConfiguration !== 'function') {
        throw new Error('Image generation handoff validation requires the effective AI profile resolver.');
    }
    const rootAi = configuration?.ai;
    const profiles = [{ label: 'ai', ai: rootAi }];
    const promptLabels = new Set();
    for (const [name, profile] of Object.entries(configuration?.ai_model_overrides || {})) {
        if (profile?.image_generation_handoff?.provider === 'adamant') {
            throw new Error(`ai_model_overrides.${name}.image_generation_handoff: configure Adamant handoff in root ai.image_generation_handoff.`);
        }
        if (profile && typeof profile === 'object' && !Array.isArray(profile)) {
            for (const label of Array.isArray(profile.prompts) ? profile.prompts : []) {
                if (typeof label === 'string' && label.trim()) promptLabels.add(label);
            }
        }
    }
    if (configuration?.ai_multimodal?.image_generation_handoff?.provider === 'adamant') {
        throw new Error('ai_multimodal.image_generation_handoff: configure Adamant handoff in root ai.image_generation_handoff.');
    }
    for (const label of promptLabels) {
        profiles.push({ label: `prompt "${label}"`, promptLabel: label });
    }
    if (configuration?.ai_multimodal && typeof configuration.ai_multimodal === 'object') {
        profiles.push({ label: 'ai_multimodal', ai: configuration.ai_multimodal });
    }
    for (const { label, ai: directAi, promptLabel } of profiles) {
        try {
            const ai = promptLabel === undefined
                ? directAi
                : resolveEffectiveAiConfiguration(promptLabel, configuration).aiConfig;
            resolveStrataCacheGuard(ai);
            const handoff = resolveImageGenerationHandoff(ai);
            if (!handoff) continue;
            if (label !== 'ai' && rootAi?.image_generation_handoff?.provider === 'adamant') {
                throw new Error('Use only the root Adamant image_generation_handoff when it is enabled.');
            }
            const providerName = handoff.provider === 'adamant' ? 'Adamant' : 'Strata';
            if (typeof ai.model !== 'string' || !ai.model.trim()) {
                throw new Error(`${providerName} image_generation_handoff requires a configured AI model.`);
            }
            const endpoint = new URL(ai.endpoint);
            if (!['http:', 'https:'].includes(endpoint.protocol)) {
                throw new Error(`${providerName} image_generation_handoff endpoint must use HTTP or HTTPS.`);
            }
            if (String(configuration?.imagegen?.engine || 'comfyui').trim().toLowerCase() !== 'comfyui') {
                throw new Error(`${providerName} image_generation_handoff requires imagegen.engine to be comfyui.`);
            }
            if (configuration?.unload_model_on_switch === true) {
                throw new Error(`${providerName} image_generation_handoff cannot be combined with unload_model_on_switch.`);
            }
            if (typeof configuration?.router_preload_model === 'string' && configuration.router_preload_model.trim()) {
                throw new Error(`${providerName} image_generation_handoff requires a blank router_preload_model.`);
            }
        } catch (cause) {
            throw new Error(`${label}: ${cause.message}`, { cause });
        }
    }
}

module.exports = {
    DEFAULT_STRATA_MIN_FREE_VRAM_MIB: DEFAULT_MIN_FREE_VRAM_MIB,
    DEFAULT_STRATA_CONTEXT_CACHE_DIRECTORY,
    resolveStrataCacheGuard,
    resolveImageGenerationHandoff,
    validateImageGenerationHandoffs
};
