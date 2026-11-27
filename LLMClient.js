const IdGenerator = require('./IdGenerator.js');
const axios = require('axios');
const { Console } = require('console');
const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');
const Globals = require('./Globals.js');
const { response } = require('express');
const Utils = require('./Utils.js');
const { LiveDeslopController } = require('./LiveDeslop.js');
const { XmlClosingTagGuard } = require('./XmlClosingTagGuard.js');
const { loadXmlGenerationSchema, loadXmlGenerationSchemaRootName } = require('./XmlGenerationSchema.js');
const { resolveDescriptionLiveDeslopTags } = require('./DescriptionLiveDeslop.js');
const { dump } = require('js-yaml');
const readline = require('readline');
const { AsyncLocalStorage } = require('async_hooks');
const { StringDecoder } = require('string_decoder');
const CodexBridgeClient = require('./CodexBridgeClient.js');
const ClineBridgeClient = require('./ClineBridgeClient.js');
const KimiBridgeClient = require('./KimiBridgeClient.js');
const LlamaCppRouterClient = require('./LlamaCppRouterClient.js');
const { resolveImageGenerationHandoff, resolveStrataCacheGuard } = require('./ImageGenerationHandoff.js');
const { trackAdamantPromptProgress } = require('./AdamantPromptProgress.js');
const StrataImageContextCache = require('./StrataImageContextCache.js');
const { resolveStrataRuntimeConfiguration } = require('./StrataRuntime.js');
const { getPlayerActionToolDefinitions } = require('./ChatToolPolicy.js');
const { formatMessageContent: formatBridgeMessageContent } = require('./bridge_client_utils.js');
const { TinyBrainXmlRepetitionDetector } = require('./TinyBrainXmlRepetition.js');
const LLMCompletionCassette = require('./LLMCompletionCassette.js');
const PromptFailureReporter = require('./PromptFailureReporter.js');
const PromptAuditLog = require('./PromptAuditLog.js');
const { resolveConfiguredPromptMaxAttempts } = require('./PromptRetryPolicy.js');
const { isUnclosedXmlResponse, withResponseRetryFeedback } = require('./XmlRetryFeedback.js');
const { ValidationIssueCollector } = require('./ResponseValidation.js');
const { resolveWorldGenerationMaxTokens } = require('./WorldGenerationTokenBudget.js');
const { filterModelThinkTags, ModelThinkTagPreview } = require('./ModelThinkTags.js');
let sharpModule = null;

const ERROR_LOG_IMAGE_CONTENT_FORMAT_OPTIONS = Object.freeze({
    trimPartType: false,
    dataUrlImagePlaceholder: '[image_url: data url omitted]',
    missingImageUrlPlaceholder: '[image_url]'
});

const PROMPT_PROGRESS_BROADCAST_INTERVAL_MS = 500;
const PROMPT_PROGRESS_COMPLETION_HOLD_MS = 250;
const OAUTH_REFRESH_THRESHOLD_SECONDS = 300;
const PROMPT_OUTPUT_CHARACTER_STATS_FILENAME = 'prompt-output-character-stats.json';
const PROMPT_OUTPUT_CHARACTER_STATS_VERSION = 1;
const COMPLETION_CASSETTE_RESOLUTION = Symbol('completionCassetteResolution');
const RECENT_STORY_MESSAGE_BOUNDARY_MARKER = '[[[AI_RPG_INTERNAL_MESSAGE_BOUNDARY_RECENT_STORY_HISTORY_V1]]]';
const BASE_CONTEXT_SECTION_MESSAGE_BOUNDARY_MARKER = '[[[AI_RPG_INTERNAL_MESSAGE_BOUNDARY_BASE_CONTEXT_SECTION_V1]]]';
const STABLE_CONTEXT_MESSAGE_BOUNDARY_MARKER = '[[[AI_RPG_INTERNAL_MESSAGE_BOUNDARY_STABLE_CONTEXT_V1]]]';
const BASE_CONTEXT_END_MARKER = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
const MAX_BASE_CONTEXT_SECTION_MESSAGE_BOUNDARIES = 12;
const MAX_HTTP_ERROR_BODY_BYTES = 64 * 1024;
const HTTP_ERROR_BODY_TIMEOUT_MS = 2000;
const PROMPT_OUTPUT_CHARACTER_STATS_BASE_LABEL_PREFIXES = Object.freeze([
    'inventory_generation',
    'npc_memories',
    'npc_progression_assignments',
    'npc_ability_assignments',
    'npc_alias_assignments'
]);

class Semaphore {
    constructor(maxConcurrent = 1) {
        this.maxConcurrent = Number.isInteger(maxConcurrent) && maxConcurrent > 0 ? maxConcurrent : 1;
        this.current = 0;
        this.currentBackground = 0;
        this.queue = [];
    }

    maxBackgroundConcurrent() {
        return this.maxConcurrent > 1 ? this.maxConcurrent - 1 : 1;
    }

    canAcquire(background = false) {
        if (this.current >= this.maxConcurrent) {
            return false;
        }
        if (!background) {
            return true;
        }
        if (this.queue.some(entry => entry && entry.background === false
            && (!entry.canAcquire || entry.canAcquire()))) {
            return false;
        }
        return this.currentBackground < this.maxBackgroundConcurrent();
    }

    hasQueuedForeground() {
        return this.queue.some(entry => entry && entry.background === false);
    }

    createPermit(background = false) {
        return { background: Boolean(background) };
    }

    async acquire({ background = false, front = false, signal = null } = {}) {
        if (signal?.aborted) throw signal.reason;
        const isBackground = Boolean(background);
        if (this.canAcquire(isBackground)) {
            this.current += 1;
            if (isBackground) {
                this.currentBackground += 1;
            }
            return this.createPermit(isBackground);
        }
        return new Promise((resolve, reject) => {
            const abort = () => { const index = this.queue.indexOf(entry); if (index >= 0) this.queue.splice(index, 1); reject(signal.reason); };
            const entry = { resolve: permit => { signal?.removeEventListener('abort', abort); resolve(permit); }, background: isBackground };
            signal?.addEventListener('abort', abort, { once: true });
            if (front) {
                this.queue.unshift(entry);
            } else {
                this.queue.push(entry);
            }
        });
    }

    static async acquireAll(semaphores, { background = false, front = false, signal = null } = {}) {
        if (signal?.aborted) throw signal.reason;
        if (!semaphores.length) return [];
        if (new Set(semaphores).size !== semaphores.length) {
            throw new Error('Semaphore acquisition cannot request the same semaphore twice.');
        }
        if (semaphores.length === 1) return [await semaphores[0].acquire({ background, front, signal })];
        const isBackground = Boolean(background);
        // One waiter participates in the existing queues. Neither limit is
        // consumed until all requested slots are available together.
        return new Promise((resolve, reject) => {
            const remove = () => {
                for (const semaphore of semaphores) {
                    const index = semaphore.queue.indexOf(entry);
                    if (index >= 0) semaphore.queue.splice(index, 1);
                }
                signal?.removeEventListener('abort', abort);
            };
            const abort = () => {
                remove();
                reject(signal.reason);
                semaphores.forEach(semaphore => semaphore.dispatch());
            };
            const entry = {
                background: isBackground,
                canAcquire: () => semaphores.every(semaphore => semaphore.canAcquire(isBackground)),
                grant: () => {
                    remove();
                    const permits = semaphores.map(semaphore => {
                        semaphore.current += 1;
                        if (isBackground) semaphore.currentBackground += 1;
                        return semaphore.createPermit(isBackground);
                    });
                    resolve(permits);
                    semaphores.forEach(semaphore => semaphore.dispatch());
                }
            };
            signal?.addEventListener('abort', abort, { once: true });
            for (const semaphore of semaphores) {
                front ? semaphore.queue.unshift(entry) : semaphore.queue.push(entry);
            }
            semaphores.forEach(semaphore => semaphore.dispatch());
        });
    }

    release(permit = null) {
        if (this.current > 0) {
            this.current -= 1;
        }
        if (permit?.background && this.currentBackground > 0) {
            this.currentBackground -= 1;
        }
        this.dispatch();
    }

    setLimit(newLimit) {
        const normalized = Number.isInteger(newLimit) && newLimit > 0 ? newLimit : this.maxConcurrent;
        if (normalized !== this.maxConcurrent) {
            this.maxConcurrent = normalized;
            this.dispatch();
        }
    }

    dispatch() {
        while (this.current < this.maxConcurrent && this.queue.length) {
            const canStart = entry => entry.canAcquire ? entry.canAcquire() : this.canAcquire(entry.background);
            let nextIndex = this.queue.findIndex(entry => entry && entry.background === false && canStart(entry));
            if (nextIndex < 0) {
                nextIndex = this.queue.findIndex(entry => entry && entry.background === true && canStart(entry));
            }
            if (nextIndex < 0) {
                break;
            }

            const next = this.queue[nextIndex];
            if (next?.grant) {
                next.grant();
                continue;
            }
            this.queue.splice(nextIndex, 1);
            if (next && typeof next.resolve === 'function') {
                this.current += 1;
                if (next.background) {
                    this.currentBackground += 1;
                }
                next.resolve(this.createPermit(next.background));
            }
        }
    }
}

class AsyncReadWriteGate {
    constructor() {
        this.activeReaders = 0;
        this.writerActive = false;
        this.queue = [];
    }

    acquireShared({ signal = null } = {}) {
        if (signal?.aborted) return Promise.reject(signal.reason);
        const writerQueued = this.queue.some(entry => entry?.mode === 'exclusive');
        if (!this.writerActive && !writerQueued) {
            this.activeReaders += 1;
            return Promise.resolve(this.createRelease('shared'));
        }
        return this.enqueue('shared', signal);
    }

    acquireExclusive({ signal = null } = {}) {
        if (signal?.aborted) return Promise.reject(signal.reason);
        if (!this.writerActive && this.activeReaders === 0 && this.queue.length === 0) {
            this.writerActive = true;
            return Promise.resolve(this.createRelease('exclusive'));
        }
        return this.enqueue('exclusive', signal);
    }

    enqueue(mode, signal) {
        return new Promise((resolve, reject) => {
            const abort = () => { const index = this.queue.indexOf(entry); if (index >= 0) this.queue.splice(index, 1); reject(signal.reason); this.dispatch(); };
            const entry = { mode, resolve: release => { signal?.removeEventListener('abort', abort); resolve(release); } };
            signal?.addEventListener('abort', abort, { once: true });
            this.queue.push(entry); this.dispatch();
        });
    }

    createRelease(mode) {
        let released = false;
        return () => {
            if (released) {
                return;
            }
            released = true;
            if (mode === 'exclusive') {
                this.writerActive = false;
            } else if (this.activeReaders > 0) {
                this.activeReaders -= 1;
            }
            this.dispatch();
        };
    }

    dispatch() {
        if (this.writerActive) {
            return;
        }
        if (this.activeReaders === 0 && this.queue[0]?.mode === 'exclusive') {
            const writer = this.queue.shift();
            this.writerActive = true;
            writer.resolve(this.createRelease('exclusive'));
            return;
        }
        if (this.queue.some(entry => entry?.mode === 'exclusive')) {
            const writerIndex = this.queue.findIndex(entry => entry?.mode === 'exclusive');
            if (writerIndex === 0 || this.activeReaders > 0) {
                return;
            }
            const readers = this.queue.splice(0, writerIndex);
            for (const reader of readers) {
                this.activeReaders += 1;
                reader.resolve(this.createRelease('shared'));
            }
            return;
        }
        while (this.queue[0]?.mode === 'shared') {
            const reader = this.queue.shift();
            this.activeReaders += 1;
            reader.resolve(this.createRelease('shared'));
        }
    }
}

class LLMClient {
    static #semaphores = new Map();
    static #semaphoreLimit = null;
    static #allModelsSemaphore = null;
    static #allModelsSemaphoreLimit = null;
    static #modelLifecycleGate = new AsyncReadWriteGate();
    static #exclusiveModelLifecycleContext = new AsyncLocalStorage();
    static #protectedStrataWorkflowContext = new AsyncLocalStorage();
    static #heldStrataSession = { kind: 'cold' };
    static #lastCanonicalStrataSession = null;
    static #strataCacheAbandonmentWarnings = new Set();
    static #comfyModelCleanupHandler = null;
    static #managedLocalModelStartupHandler = null;
    static #managedStrataRuntimeHandler = null;
    static #managedLocalLlmGuard = null;
    static #lastPromptModelTarget = null;
    static #routerContextCachePaths = new Set();
    static #promptQueueReservationStates = new WeakMap();
    static #activePromptQueueReservationStates = new Set();
    static #promptQueueReservationContext = new AsyncLocalStorage();
    static #promptQueueRequestContext = new AsyncLocalStorage();
    static #completionCassetteSemaphore = new Semaphore(1);
    static #promptProgressGroupContext = new AsyncLocalStorage();
    static #tinyBrainXmlRepetitionContext = new AsyncLocalStorage();
    static #tinyBrainToolSchemaContext = new AsyncLocalStorage();
    static #xmlOutputContext = new AsyncLocalStorage();
    static #capturedPromptExecutionScopes = new WeakMap();
    static #forcedOutputFixtureSource = null;
    static #forcedOutputFixtureData = null;
    static #forcedOutputLabelCounters = new Map();
    static #thinkTagWarningOwners = new WeakSet();
    static #thinkTagWarningBeforeRuntime = false;
    static #streamProgress = {
        active: new Map(),
        timer: null,
        broadcastTimer: null,
        lastBroadcastTs: 0,
        lastLines: 0,
        lastWidth: 0,
        lastBroadcastHadEntries: false,
        hadEntries: false,
        failedResponsesByGroup: new Map()
    };
    static #streamCounter = 0;
    static #abortControllers = new Map();
    static #activeAttemptControllers = new Set();
    static #controllerAbortIntents = new WeakMap();
    static #cancelAllGeneration = 0;
    static #lastCancelAllReason = 'Prompt canceled by user';
    static #codexUsageStats = {
        promptCount: 0,
        quotaTurnCount: 0
    };
    static #codexQuotaTurnKeys = new Set();
    static #codexQuotaTurnKeyQueue = [];
    static #oauthStates = new Map();
    static #oauthRefreshPromises = new Map();
    static #promptOutputCharacterStats = null;
    static #promptOutputCharacterStatsPath = null;
    static #failedLiveTokenStreamCapabilityKeys = new Set();

    static #isInteractive() {
        return process.stdout && process.stdout.isTTY;
    }

    static #shouldTrackPromptProgress() {
        return LLMClient.#isInteractive()
            || Boolean(Globals?.realtimeHub && typeof Globals.realtimeHub.emit === 'function');
    }

    static #renderStreamProgress() {
        const entries = Array.from(LLMClient.#streamProgress.active.values());
        if (LLMClient.#isInteractive()) {
            const stdout = process.stdout;
            const { moveCursor, clearLine } = readline;

            if (LLMClient.#streamProgress.lastLines > 0) {
                //moveCursor(stdout, 0, -LLMClient.#streamProgress.lastLines);
            }

            let maxWidth = 0;
            const lines = entries.map(entry => {
                const elapsedSec = Math.round((Date.now() - entry.startTs) / 1000);
                const receivedUnit = entry.receivedUnit === 'characters' ? '' : ' bytes';
                const receivedCount = Number.isFinite(entry.receivedCount) ? entry.receivedCount : entry.bytes;
                const line = `📡 ${entry.label} – ${receivedCount}${receivedUnit} – ${elapsedSec}s`;
                if (line.length > maxWidth) {
                    maxWidth = line.length;
                }
                return line;
            });
            maxWidth = Math.max(maxWidth, LLMClient.#streamProgress.lastWidth);

            for (const line of lines) {
                //clearLine(stdout, 0);
                //stdout.write(line.padEnd(maxWidth, ' ') + '\n');
            }

            const extras = Math.max(0, LLMClient.#streamProgress.lastLines - lines.length);
            for (let i = 0; i < extras; i += 1) {
                //clearLine(stdout, 0);
                //stdout.write('\n');
            }

            LLMClient.#streamProgress.lastLines = lines.length;
            LLMClient.#streamProgress.lastWidth = maxWidth;
        }

        const shouldBroadcast = LLMClient.#streamProgress.active.size > 0
            || LLMClient.#streamProgress.lastBroadcastHadEntries;
        if (shouldBroadcast) {
            LLMClient.#broadcastProgress();
        }
    }

    static #ensureProgressTicker() {
        if (!LLMClient.#shouldTrackPromptProgress()) {
            return;
        }
        if (LLMClient.#streamProgress.timer) {
            return;
        }
        LLMClient.#streamProgress.timer = setInterval(() => {
            if (!LLMClient.#streamProgress.active.size) {
                if (LLMClient.#isInteractive() && LLMClient.#streamProgress.lastLines > 0) {
                    // Clear previous lines then stop ticking
                    const { moveCursor, clearLine } = readline;
                    moveCursor(process.stdout, 0, -LLMClient.#streamProgress.lastLines);
                    for (let i = 0; i < LLMClient.#streamProgress.lastLines; i += 1) {
                        clearLine(process.stdout, 0);
                        process.stdout.write('\n');
                    }
                    LLMClient.#streamProgress.lastLines = 0;
                    LLMClient.#streamProgress.lastWidth = 0;
                }
                if (LLMClient.#streamProgress.lastBroadcastHadEntries) {
                    LLMClient.#broadcastProgress(true);
                }
                clearInterval(LLMClient.#streamProgress.timer);
                LLMClient.#streamProgress.timer = null;
                return;
            }
            LLMClient.#renderStreamProgress();
        }, 1000);
    }

    static #trackStreamStart(label, {
        startTimeoutMs = null,
        continueTimeoutMs = null,
        isBackground = false,
        model = null,
        promptText = '',
        progressDisplayLabel = null,
        progressGroupId = null,
        progressGroupTargetLabel = null,
        tinyBrainStep = null,
        retryingStreamId = null,
        retries = 0,
        receivedUnit = 'characters',
        contextProgressEnabled = false
    } = {}) {
        if (!LLMClient.#shouldTrackPromptProgress()) {
            return null;
        }
        const promptLabel = typeof label === 'string' && label.trim() ? label.trim() : 'chat';
        const normalizedPromptLabel = LLMClient.#normalizePromptLabel(promptLabel) || 'chat';
        const startTs = Date.now();
        const startDeadline = Number.isFinite(startTimeoutMs) ? startTs + startTimeoutMs : null;
        const continueDeadline = null; // set after first received data arrives
        const normalizedReceivedUnit = receivedUnit === 'bytes' ? 'bytes' : 'characters';
        const resolvedProgressGroupId = typeof progressGroupId === 'string' && progressGroupId.trim()
            ? progressGroupId.trim()
            : null;
        const resolvedProgressGroupTargetLabel = typeof progressGroupTargetLabel === 'string' && progressGroupTargetLabel.trim()
            ? LLMClient.#normalizePromptLabel(progressGroupTargetLabel)
            : null;
        const progressTargetLabel = resolvedProgressGroupTargetLabel || promptLabel;
        const characterStats = LLMClient.getPromptOutputCharacterStats(progressTargetLabel);
        const targetCharacters = LLMClient.#resolvePromptProgressTargetForRun(progressTargetLabel, characterStats);

        if (resolvedProgressGroupId || retryingStreamId) {
            for (const [existingId, existingEntry] of LLMClient.#streamProgress.active.entries()) {
                if (retryingStreamId ? existingId !== retryingStreamId : existingEntry.progressGroupId !== resolvedProgressGroupId) {
                    continue;
                }
                if (LLMClient.#abortControllers.has(existingId)) {
                    throw new Error(`Prompt progress group '${resolvedProgressGroupId}' cannot run concurrent requests.`);
                }
                if (existingEntry.progressGroupTargetLabel !== resolvedProgressGroupTargetLabel) {
                    throw new Error(`Prompt progress group '${resolvedProgressGroupId}' changed its target label.`);
                }
                const previousReceivedCount = Number.isFinite(existingEntry.receivedCount)
                    ? existingEntry.receivedCount
                    : (Number.isFinite(existingEntry.bytes) ? existingEntry.bytes : 0);
                const previousBytes = Number.isFinite(existingEntry.bytes)
                    ? existingEntry.bytes
                    : previousReceivedCount;
                Object.assign(existingEntry, {
                    promptLabel,
                    normalizedPromptLabel,
                    model: model || null,
                    bytes: previousBytes,
                    receivedCount: previousReceivedCount,
                    receivedUnit: normalizedReceivedUnit,
                    countedPreviewText: '',
                    promptText: typeof promptText === 'string' ? promptText : '',
                    previewText: '',
                    failedResponses: [
                        ...(LLMClient.#streamProgress.failedResponsesByGroup.get(resolvedProgressGroupId) || [])
                    ],
                    responseFailed: false,
                    hasTextPreview: false,
                    stageStartTs: startTs,
                    stageReceivedStartCount: previousReceivedCount,
                    retries,
                    isRetrying: false,
                    startDeadline,
                    continueDeadline,
                    firstByteTs: null,
                    contextProgressEnabled,
                    contextOutputStarted: false,
                    progressPhase: contextProgressEnabled ? 'context' : 'response',
                    contextProgress: null,
                    contextProgressFraction: null,
                    isBackground: Boolean(isBackground),
                    isComplete: false,
                    isGroupWaiting: false
                });
                delete existingEntry.completedAt;
                LLMClient.#ensureProgressTicker();
                LLMClient.#broadcastProgress(false, { force: true });
                return existingId;
            }
        }

        const idNum = ++LLMClient.#streamCounter;
        const id = `${promptLabel}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const labelWithCounter = `${progressDisplayLabel ?? promptLabel}[${idNum}]`;
        LLMClient.#streamProgress.active.set(id, {
            label: labelWithCounter,
            promptLabel,
            normalizedPromptLabel,
            model: model || null,
            bytes: 0,
            receivedCount: 0,
            receivedUnit: normalizedReceivedUnit,
            targetCharacters,
            runCount: characterStats.runs,
            averageOutputCharacters: characterStats.averageOutputCharacters,
            countedPreviewText: '',
            promptText: typeof promptText === 'string' ? promptText : '',
            previewText: '',
            progressGroupId: resolvedProgressGroupId,
            progressGroupTargetLabel: resolvedProgressGroupTargetLabel,
            tinyBrainStep,
            failedResponses: resolvedProgressGroupId
                ? [...(LLMClient.#streamProgress.failedResponsesByGroup.get(resolvedProgressGroupId) || [])]
                : [],
            responseFailed: false,
            hasTextPreview: false,
            startTs,
            stageStartTs: startTs,
            stageReceivedStartCount: 0,
            retries,
            startDeadline,
            continueDeadline,
            firstByteTs: null,
            contextProgressEnabled,
            contextOutputStarted: false,
            progressPhase: contextProgressEnabled ? 'context' : 'response',
            contextProgress: null,
            contextProgressFraction: null,
            isBackground: Boolean(isBackground),
            isGroupWaiting: false
        });
        LLMClient.#ensureProgressTicker();
        LLMClient.#broadcastProgress(false, { force: true });
        return id;
    }

    static #activateStreamStartTimeout(id, startTimeoutMs) {
        if (!id) {
            return;
        }
        const entry = LLMClient.#streamProgress.active.get(id);
        if (!entry) {
            return;
        }
        const now = Date.now();
        entry.stageStartTs = now;
        entry.startDeadline = Number.isFinite(startTimeoutMs)
            ? now + startTimeoutMs
            : null;
        entry.continueDeadline = null;
        LLMClient.#broadcastProgress(false, { force: true });
    }

    static #countTextCharacters(text) {
        if (typeof text !== 'string') {
            return 0;
        }
        return Array.from(text).length;
    }

    static #trackStreamReceived(id, count, continueTimeoutMs = null, previewDelta = '', { trackTimeout = true } = {}) {
        if (!id) return;
        const entry = LLMClient.#streamProgress.active.get(id);
        if (!entry) return;
        const numericCount = Number(count);
        if (!Number.isFinite(numericCount) || numericCount < 0) {
            throw new Error('Stream received count must be a finite number >= 0.');
        }
        const now = Date.now();
        if (!entry.firstByteTs) {
            entry.firstByteTs = now;
        }
        entry.bytes += numericCount;
        entry.receivedCount = Number.isFinite(entry.receivedCount)
            ? entry.receivedCount + numericCount
            : entry.bytes;
        if (typeof previewDelta === 'string' && previewDelta) {
            entry.previewText += previewDelta;
            LLMClient.#renderStreamProgress();
        }
        entry.startDeadline = null;
        if (!trackTimeout) {
            entry.continueDeadline = null;
        } else if (Number.isFinite(continueTimeoutMs)) {
            entry.continueDeadline = now + continueTimeoutMs;
        } else {
            entry.continueDeadline = now;
        }
    }

    static #trackStreamContextProgress(id, progress) {
        const entry = LLMClient.#streamProgress.active.get(id);
        if (entry && (!entry.contextProgressEnabled || entry.contextOutputStarted)) return;
        if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
            throw new TypeError('prompt_progress must be an object containing numeric total and processed token counts.');
        }
        for (const key of ['total', 'processed', 'cache', 'time_ms']) {
            if (progress[key] === undefined && ['cache', 'time_ms'].includes(key)) continue;
            if (typeof progress[key] !== 'number' || !Number.isFinite(progress[key]) || progress[key] < 0) {
                throw new TypeError(`prompt_progress.${key} must be a finite non-negative number; received ${JSON.stringify(progress[key])}. Supply the backend token count or elapsed milliseconds.`);
            }
        }
        if (progress.processed > progress.total || (progress.cache !== undefined && progress.cache > progress.processed)) {
            throw new Error(`prompt_progress requires cache <= processed <= total; received cache=${progress.cache}, processed=${progress.processed}, total=${progress.total}. processed must include cached tokens, without adding cache a second time.`);
        }
        if (!entry) return;
        entry.progressPhase = 'context';
        entry.contextProgress = {
            total: progress.total,
            processed: progress.processed,
            ...(progress.cache === undefined ? {} : { cache: progress.cache }),
            ...(progress.time_ms === undefined ? {} : { timeMs: progress.time_ms })
        };
        entry.contextProgressFraction = progress.total > 0 ? progress.processed / progress.total : null;
        // Context telemetry is not generated output or a continuation-deadline event.
        LLMClient.#renderStreamProgress();
    }

    static #trackStreamGeneratedOutput(id, continueTimeoutMs) {
        const entry = LLMClient.#streamProgress.active.get(id);
        if (!entry) return;
        const now = Date.now();
        const changedPhase = entry.progressPhase === 'context';
        entry.contextOutputStarted = true;
        entry.progressPhase = 'response';
        entry.contextProgress = null;
        entry.contextProgressFraction = null;
        if (!entry.firstByteTs) entry.firstByteTs = now;
        entry.startDeadline = null;
        entry.continueDeadline = Number.isFinite(continueTimeoutMs) ? now + continueTimeoutMs : null;
        if (changedPhase) LLMClient.#broadcastProgress(false, { force: true });
    }

    static #trackStreamCharacters(id, characters, continueTimeoutMs = null, previewDelta = '') {
        LLMClient.#trackStreamReceived(id, characters, continueTimeoutMs, previewDelta);
    }

    static #trackStreamBytes(id, bytes, continueTimeoutMs = null, previewDelta = '') {
        LLMClient.#trackStreamReceived(id, bytes, continueTimeoutMs, previewDelta);
    }

    static #applyStreamPreviewText(id, previewText, continueTimeoutMs = null, { replace = false, trackTimeout = true } = {}) {
        if (!id || typeof previewText !== 'string' || (!previewText && !replace)) {
            return;
        }
        const entry = LLMClient.#streamProgress.active.get(id);
        if (!entry) {
            return;
        }
        const now = Date.now();
        if (!entry.firstByteTs) {
            entry.firstByteTs = now;
        }
        if (replace || !entry.hasTextPreview) {
            entry.previewText = previewText;
        } else {
            entry.previewText += previewText;
        }
        entry.hasTextPreview = true;
        entry.startDeadline = null;
        if (!trackTimeout) {
            entry.continueDeadline = null;
        } else if (Number.isFinite(continueTimeoutMs)) {
            entry.continueDeadline = now + continueTimeoutMs;
        } else {
            entry.continueDeadline = now;
        }
        LLMClient.#renderStreamProgress();
    }

    static #applyPromptPreviewUpdate(id, previewUpdate, continueTimeoutMs = null, {
        trackTimeout = true, visibleText = previewUpdate?.text
    } = {}) {
        if (!id || !previewUpdate || typeof previewUpdate.text !== 'string' || !previewUpdate.text) {
            return false;
        }
        const entry = LLMClient.#streamProgress.active.get(id);
        if (!entry) {
            return false;
        }
        if (entry.receivedUnit !== 'characters') {
            throw new Error('Prompt preview character tracking requires a character-counted progress entry.');
        }

        const nextPreviewText = previewUpdate.text;
        const previousCountedText = typeof entry.countedPreviewText === 'string'
            ? entry.countedPreviewText
            : '';
        let newlyReceivedText = nextPreviewText;

        if (previewUpdate.replace === true) {
            if (nextPreviewText === previousCountedText || previousCountedText.startsWith(nextPreviewText)) {
                newlyReceivedText = '';
            } else if (nextPreviewText.startsWith(previousCountedText)) {
                newlyReceivedText = nextPreviewText.slice(previousCountedText.length);
            }
            entry.countedPreviewText = nextPreviewText;
        } else {
            entry.countedPreviewText = `${previousCountedText}${nextPreviewText}`;
        }

        const receivedCharacters = LLMClient.#countTextCharacters(newlyReceivedText);
        if (receivedCharacters !== 0) {
            LLMClient.#trackStreamReceived(id, receivedCharacters, continueTimeoutMs, '', { trackTimeout });
        }
        LLMClient.#applyStreamPreviewText(
            id,
            visibleText,
            continueTimeoutMs,
            { replace: previewUpdate.replace === true, trackTimeout }
        );
        return true;
    }

    static #warnFilteredThinkTag(runtimeOwner) {
        if (Globals.getTurnPromptContext() !== runtimeOwner
            || (!Globals.realtimeHub || typeof Globals.realtimeHub.emit !== 'function')) return;
        if (runtimeOwner) {
            if (LLMClient.#thinkTagWarningOwners.has(runtimeOwner)) return;
            LLMClient.#thinkTagWarningOwners.add(runtimeOwner);
        } else {
            if (LLMClient.#thinkTagWarningBeforeRuntime) return;
            LLMClient.#thinkTagWarningBeforeRuntime = true;
        }
        Globals.emitToClient(null, 'model_think_tag_filtered', {});
    }

    static #trackStreamStatus(id, statusText, continueTimeoutMs = null) {
        if (!id) return;
        const trimmed = typeof statusText === 'string' ? statusText.trim() : '';
        if (!trimmed) {
            return;
        }
        const entry = LLMClient.#streamProgress.active.get(id);
        if (!entry) {
            return;
        }
        if (entry.hasTextPreview) {
            return;
        }
        const separator = entry.previewText && !entry.previewText.endsWith('\n') ? '\n' : '';
        LLMClient.#trackStreamCharacters(id, 0, continueTimeoutMs, `${separator}${trimmed}\n`);
    }

    static #clearPendingProgressBroadcast() {
        if (LLMClient.#streamProgress.broadcastTimer) {
            clearTimeout(LLMClient.#streamProgress.broadcastTimer);
            LLMClient.#streamProgress.broadcastTimer = null;
        }
    }

    static #scheduleProgressBroadcast(delayMs) {
        if (LLMClient.#streamProgress.broadcastTimer) {
            return;
        }
        const normalizedDelay = Math.max(0, Math.floor(delayMs));
        LLMClient.#streamProgress.broadcastTimer = setTimeout(() => {
            LLMClient.#streamProgress.broadcastTimer = null;
            LLMClient.#broadcastProgress(false, { force: true });
        }, normalizedDelay);
        if (typeof LLMClient.#streamProgress.broadcastTimer.unref === 'function') {
            LLMClient.#streamProgress.broadcastTimer.unref();
        }
    }

    static #normalizeCodexEventKey(value) {
        if (typeof value !== 'string') {
            return '';
        }
        const trimmed = value.trim();
        if (!trimmed) {
            return '';
        }
        return trimmed
            .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
            .replace(/[/.]+/g, '_')
            .replace(/[^a-zA-Z0-9_]+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+|_+$/g, '')
            .toLowerCase();
    }

    static #extractCodexPreviewUpdate(event) {
        if (!event || typeof event !== 'object') {
            return null;
        }
        const typeKey = LLMClient.#normalizeCodexEventKey(
            typeof event.type === 'string' && event.type.trim()
                ? event.type
                : event.method
        );
        if (!typeKey) {
            return null;
        }
        const deltaTypeKeys = new Set([
            'agent_message_delta',
            'agent_message_content_delta',
            'item_agent_message_delta',
            'item_agent_message_content_delta'
        ]);
        if (deltaTypeKeys.has(typeKey)) {
            const deltaText = LLMClient.#extractTextContent(
                event.delta ?? event.text ?? event.content ?? event.message ?? ''
            );
            return deltaText
                ? { text: deltaText, replace: false }
                : null;
        }

        if (typeKey === 'item_completed') {
            const itemTypeKey = LLMClient.#normalizeCodexEventKey(event.item?.type);
            if (!['agent_message', 'assistant_message', 'message'].includes(itemTypeKey)) {
                return null;
            }
            const messageText = LLMClient.#extractTextContent(
                event.item?.text ?? event.item?.content ?? event.item?.message ?? ''
            );
            return messageText
                ? { text: messageText, replace: true }
                : null;
        }

        if (typeKey === 'agent_message') {
            const messageText = LLMClient.#extractTextContent(
                event.text ?? event.content ?? event.message ?? ''
            );
            return messageText
                ? { text: messageText, replace: true }
                : null;
        }

        const lastAgentMessage = typeof event.last_agent_message === 'string'
            ? event.last_agent_message
            : '';
        if (lastAgentMessage) {
            return { text: lastAgentMessage, replace: true };
        }

        return null;
    }

    static #formatCodexProgressEvent(event) {
        if (!event || typeof event !== 'object') {
            return '';
        }
        const type = typeof event.type === 'string' ? event.type.trim() : '';
        if (!type) {
            return '';
        }
        const nestedErrorMessage = typeof event.error?.message === 'string'
            ? event.error.message.trim()
            : '';
        const message = typeof event.message === 'string'
            ? event.message.trim()
            : nestedErrorMessage;
        switch (type) {
            case 'thread.started':
                if (typeof event.thread_id === 'string' && event.thread_id.trim()) {
                    return `Codex thread started (${event.thread_id.trim()}).`;
                }
                return 'Codex thread started.';
            case 'turn.started':
                return 'Codex turn started.';
            case 'turn.completed':
                return 'Codex turn completed.';
            case 'turn.failed':
                return message ? `Codex turn failed: ${message}` : 'Codex turn failed.';
            case 'error':
                return message ? `Codex error: ${message}` : 'Codex reported an error.';
            case 'item.started': {
                const itemType = typeof event.item?.type === 'string' ? event.item.type.trim() : '';
                return itemType ? `Codex started ${itemType}.` : 'Codex started an item.';
            }
            case 'item.completed': {
                const itemType = typeof event.item?.type === 'string' ? event.item.type.trim() : '';
                return itemType ? `Codex completed ${itemType}.` : 'Codex completed an item.';
            }
            default:
                return `Codex event: ${type}`;
        }
    }

    static #isCodexBridgeBackend(backend) {
        return backend === CodexBridgeClient.backendName;
    }

    static #isClineBridgeBackend(backend) {
        return backend === ClineBridgeClient.backendName;
    }

    static #isKimiBridgeBackend(backend) {
        return backend === KimiBridgeClient.backendName;
    }

    static #isCliBridgeBackend(backend) {
        return LLMClient.#isCodexBridgeBackend(backend)
            || LLMClient.#isClineBridgeBackend(backend)
            || LLMClient.#isKimiBridgeBackend(backend);
    }

    static #resolveCliBridgeClient(backend) {
        if (LLMClient.#isCodexBridgeBackend(backend)) {
            return CodexBridgeClient;
        }
        if (LLMClient.#isClineBridgeBackend(backend)) {
            return ClineBridgeClient;
        }
        if (LLMClient.#isKimiBridgeBackend(backend)) {
            return KimiBridgeClient;
        }
        return null;
    }

    static #formatTokenCount(value) {
        return Number.isFinite(value) ? Math.trunc(value).toLocaleString() : '0';
    }

    static #formatEpochTimestamp(epochValue) {
        if (!Number.isFinite(epochValue)) {
            return 'unknown';
        }
        const normalized = epochValue > 1e12 ? epochValue : epochValue * 1000;
        return new Date(normalized).toISOString();
    }

    static #normalizeEpochMilliseconds(epochValue) {
        if (!Number.isFinite(epochValue)) {
            return null;
        }
        return epochValue > 1e12 ? epochValue : epochValue * 1000;
    }

    static #getOrdinalSuffix(dayValue) {
        const day = Number(dayValue);
        if (!Number.isInteger(day)) {
            return '';
        }
        const mod100 = day % 100;
        if (mod100 >= 11 && mod100 <= 13) {
            return 'th';
        }
        const mod10 = day % 10;
        if (mod10 === 1) {
            return 'st';
        }
        if (mod10 === 2) {
            return 'nd';
        }
        if (mod10 === 3) {
            return 'rd';
        }
        return 'th';
    }

    static #formatLocalClockTime(epochValue) {
        const normalized = LLMClient.#normalizeEpochMilliseconds(epochValue);
        if (normalized === null) {
            return null;
        }
        return new Intl.DateTimeFormat('en-US', {
            hour: 'numeric',
            minute: '2-digit'
        }).format(new Date(normalized));
    }

    static #formatLocalMonthDayAtTime(epochValue) {
        const normalized = LLMClient.#normalizeEpochMilliseconds(epochValue);
        if (normalized === null) {
            return null;
        }
        const date = new Date(normalized);
        const monthDayParts = new Intl.DateTimeFormat('en-US', {
            month: 'short',
            day: 'numeric'
        }).formatToParts(date);
        const month = monthDayParts.find(part => part.type === 'month')?.value || '';
        const dayText = monthDayParts.find(part => part.type === 'day')?.value || '';
        const day = Number.parseInt(dayText, 10);
        const timeText = LLMClient.#formatLocalClockTime(epochValue);
        if (!month || !Number.isInteger(day) || !timeText) {
            return null;
        }
        return `${month} ${day}${LLMClient.#getOrdinalSuffix(day)} at ${timeText}`;
    }

    static #buildCodexCreditsLine(credits) {
        if (!credits || typeof credits !== 'object') {
            return null;
        }
        if (credits.unlimited === true || credits.hasCredits === false) {
            return null;
        }
        const rawBalance = typeof credits.balance === 'string'
            ? credits.balance.trim()
            : '';
        if (!rawBalance) {
            return null;
        }
        const numericBalance = Number(rawBalance.replace(/,/g, ''));
        if (Number.isFinite(numericBalance) && numericBalance <= 0) {
            return null;
        }
        return `${rawBalance} credits`;
    }

    static #buildCodexQuotaWindowLine(label, window, { includeDate = false } = {}) {
        if (!window || typeof window !== 'object') {
            return null;
        }
        const usedPercent = Number(window.usedPercent);
        const remainingPercent = Number.isFinite(usedPercent)
            ? Math.max(0, 100 - Math.trunc(usedPercent))
            : null;
        const resetText = includeDate
            ? LLMClient.#formatLocalMonthDayAtTime(Number(window.resetsAt))
            : LLMClient.#formatLocalClockTime(Number(window.resetsAt));
        let line = `${label}: ${remainingPercent === null ? 'remaining unknown' : `${remainingPercent}% remaining`}`;
        if (resetText) {
            line += `; resets ${resetText}`;
        }
        return line;
    }

    static #formatCodexRateLimitWindow(label, window) {
        if (!window || typeof window !== 'object') {
            return `${label}: unavailable`;
        }
        const usedPercent = Number(window.usedPercent);
        const remainingPercent = Number.isFinite(usedPercent)
            ? Math.max(0, 100 - Math.trunc(usedPercent))
            : null;
        const duration = Number.isFinite(Number(window.windowDurationMins))
            ? `${Math.trunc(Number(window.windowDurationMins))}m`
            : 'unknown';
        const resetAt = LLMClient.#formatEpochTimestamp(Number(window.resetsAt));
        return `${label}: used=${Number.isFinite(usedPercent) ? `${Math.trunc(usedPercent)}%` : 'unknown'}`
            + `${remainingPercent === null ? '' : ` remaining~=${remainingPercent}%`}`
            + ` window=${duration} reset=${resetAt}`;
    }

    static #getCodexRateLimitBuckets(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') {
            return [];
        }
        const buckets = snapshot.rateLimitsByLimitId && typeof snapshot.rateLimitsByLimitId === 'object'
            ? Object.entries(snapshot.rateLimitsByLimitId)
            : [];
        if (buckets.length) {
            return buckets;
        }
        if (snapshot.rateLimits && typeof snapshot.rateLimits === 'object') {
            return [['default', snapshot.rateLimits]];
        }
        return [];
    }

    static #normalizeCodexBucketSelector(value) {
        if (typeof value !== 'string') {
            return '';
        }
        return value
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '');
    }

    static #selectPreferredCodexRateLimitBucket(snapshot, { model = '', aiConfig = null } = {}) {
        const buckets = LLMClient.#getCodexRateLimitBuckets(snapshot);
        if (!buckets.length) {
            return null;
        }

        const requestedModel = typeof model === 'string' && model.trim()
            ? model.trim()
            : (typeof aiConfig?.model === 'string' ? aiConfig.model.trim() : '');
        const normalizedRequestedModel = LLMClient.#normalizeCodexBucketSelector(requestedModel);
        const genericCodexNames = new Set(['codex', 'gpt5codex', 'gpt54codex', 'gpt54minicodex']);

        const matchBucket = (predicate) => {
            for (const [bucketKey, bucketValue] of buckets) {
                if (!bucketValue || typeof bucketValue !== 'object') {
                    continue;
                }
                if (predicate(bucketKey, bucketValue)) {
                    return [bucketKey, bucketValue];
                }
            }
            return null;
        };

        if (normalizedRequestedModel) {
            const exactMatch = matchBucket((bucketKey, bucketValue) => {
                const candidates = [
                    bucketKey,
                    bucketValue.limitId,
                    bucketValue.limitName
                ].map(entry => LLMClient.#normalizeCodexBucketSelector(entry));
                return candidates.includes(normalizedRequestedModel);
            });
            if (exactMatch) {
                return exactMatch;
            }
        }

        const genericCodexMatch = matchBucket((bucketKey, bucketValue) => {
            const candidates = [
                bucketKey,
                bucketValue.limitId,
                bucketValue.limitName
            ].map(entry => LLMClient.#normalizeCodexBucketSelector(entry));
            return candidates.some(candidate => genericCodexNames.has(candidate));
        });
        if (genericCodexMatch) {
            return genericCodexMatch;
        }

        return buckets[0];
    }

    static #formatSingleCodexRateLimitBucket(bucketKey, bucketValue) {
        const label = bucketValue?.limitName || bucketValue?.limitId || bucketKey;
        const plan = bucketValue?.planType ? `plan=${bucketValue.planType}` : 'plan=unknown';
        const credits = (() => {
            const snapshotCredits = bucketValue?.credits;
            if (!snapshotCredits || typeof snapshotCredits !== 'object') {
                return 'credits=unavailable';
            }
            if (snapshotCredits.unlimited === true) {
                return 'credits=unlimited';
            }
            if (snapshotCredits.hasCredits === false) {
                return 'credits=none';
            }
            if (typeof snapshotCredits.balance === 'string' && snapshotCredits.balance.trim()) {
                return `credits=${snapshotCredits.balance.trim()}`;
            }
            return 'credits=available';
        })();
        return `${label} { ${plan}; ${credits}; ${LLMClient.#formatCodexRateLimitWindow('primary', bucketValue?.primary)}; `
            + `${LLMClient.#formatCodexRateLimitWindow('secondary', bucketValue?.secondary)} }`;
    }

    static #formatCodexRateLimits(snapshot, { model = '', aiConfig = null } = {}) {
        if (!snapshot || typeof snapshot !== 'object') {
            return 'rate limits unavailable';
        }
        const selectedBucket = LLMClient.#selectPreferredCodexRateLimitBucket(snapshot, { model, aiConfig });
        if (!selectedBucket) {
            return 'rate limits unavailable';
        }
        const [bucketKey, bucketValue] = selectedBucket;
        return LLMClient.#formatSingleCodexRateLimitBucket(bucketKey, bucketValue);
    }

    static #buildCodexQuotaChatEntry(snapshot, { model = '', aiConfig = null } = {}) {
        const selectedBucket = LLMClient.#selectPreferredCodexRateLimitBucket(snapshot, { model, aiConfig });
        if (!selectedBucket) {
            return null;
        }

        const [bucketKey, bucketValue] = selectedBucket;
        if (!bucketValue || typeof bucketValue !== 'object') {
            return null;
        }

        const label = bucketValue.limitName || bucketValue.limitId || bucketKey || 'Codex';
        const primaryWindow = bucketValue.primary && typeof bucketValue.primary === 'object'
            ? bucketValue.primary
            : null;
        const usedPercent = Number(primaryWindow?.usedPercent);
        const remainingPercent = Number.isFinite(usedPercent)
            ? Math.max(0, 100 - Math.trunc(usedPercent))
            : null;
        const resetAtRaw = Number(primaryWindow?.resetsAt);
        const credits = bucketValue.credits && typeof bucketValue.credits === 'object'
            ? bucketValue.credits
            : null;
        const secondaryWindow = bucketValue.secondary && typeof bucketValue.secondary === 'object'
            ? bucketValue.secondary
            : null;
        const creditsLine = LLMClient.#buildCodexCreditsLine(credits);
        const primaryLine = LLMClient.#buildCodexQuotaWindowLine('Primary', primaryWindow, { includeDate: false });
        const secondaryLine = LLMClient.#buildCodexQuotaWindowLine('Secondary', secondaryWindow, { includeDate: true });
        const summaryItems = [creditsLine, primaryLine, secondaryLine]
            .filter(line => typeof line === 'string' && line.trim())
            .map(line => ({
                icon: '•',
                text: line.trim(),
                category: 'status'
            }));
        if (!summaryItems.length) {
            return null;
        }

        const metadata = {
            excludeFromBaseContextHistory: true,
            codexQuotaSnapshot: {
                limitId: bucketValue.limitId || null,
                limitName: bucketValue.limitName || label,
                remainingPercent,
                usedPercent: Number.isFinite(usedPercent) ? Math.trunc(usedPercent) : null,
                creditsBalance: typeof credits?.balance === 'string' ? credits.balance.trim() : null,
                resetAt: Number.isFinite(resetAtRaw) ? LLMClient.#formatEpochTimestamp(resetAtRaw) : null,
                primary: primaryWindow ? {
                    remainingPercent,
                    usedPercent: Number.isFinite(usedPercent) ? Math.trunc(usedPercent) : null,
                    resetAt: Number.isFinite(resetAtRaw) ? LLMClient.#formatEpochTimestamp(resetAtRaw) : null
                } : null,
                secondary: secondaryWindow ? {
                    remainingPercent: Number.isFinite(Number(secondaryWindow.usedPercent))
                        ? Math.max(0, 100 - Math.trunc(Number(secondaryWindow.usedPercent)))
                        : null,
                    usedPercent: Number.isFinite(Number(secondaryWindow.usedPercent))
                        ? Math.trunc(Number(secondaryWindow.usedPercent))
                        : null,
                    resetAt: Number.isFinite(Number(secondaryWindow.resetsAt))
                        ? LLMClient.#formatEpochTimestamp(Number(secondaryWindow.resetsAt))
                        : null
                } : null
            }
        };

        return {
            role: 'assistant',
            type: 'status-summary',
            content: summaryItems.map(item => item.text).join('\n'),
            summaryTitle: '🌀 Codex Quota',
            summaryItems,
            timestamp: new Date().toISOString(),
            metadata
        };
    }

    static #appendCodexQuotaChatEntry({ snapshot = null, clientId = null, model = '', aiConfig = null } = {}) {
        if (!snapshot || typeof snapshot !== 'object') {
            return null;
        }
        if (typeof Globals?.appendChatEntry !== 'function') {
            throw new Error('Globals.appendChatEntry is not available.');
        }
        const entry = LLMClient.#buildCodexQuotaChatEntry(snapshot, { model, aiConfig });
        if (!entry) {
            return null;
        }
        return Globals.appendChatEntry(entry, {
            clientId: typeof clientId === 'string' && clientId.trim() ? clientId.trim() : null,
            emitClientRefresh: true,
            refreshPayload: {
                reason: 'codex_quota_check'
            }
        });
    }

    static #consumeCodexQuotaTurn(metadata = null) {
        if (!metadata || typeof metadata !== 'object') {
            return false;
        }
        const explicitCount = metadata.__codexQuotaCountAsTurn;
        if (explicitCount !== true) {
            return false;
        }
        const turnKey = typeof metadata.__codexQuotaTurnKey === 'string'
            ? metadata.__codexQuotaTurnKey.trim()
            : '';
        if (!turnKey) {
            throw new Error('Codex quota turn counting requires metadata.__codexQuotaTurnKey when __codexQuotaCountAsTurn is true.');
        }
        if (LLMClient.#codexQuotaTurnKeys.has(turnKey)) {
            return false;
        }
        LLMClient.#codexQuotaTurnKeys.add(turnKey);
        LLMClient.#codexQuotaTurnKeyQueue.push(turnKey);
        const maxTrackedTurnKeys = 1000;
        while (LLMClient.#codexQuotaTurnKeyQueue.length > maxTrackedTurnKeys) {
            const expiredKey = LLMClient.#codexQuotaTurnKeyQueue.shift();
            if (expiredKey) {
                LLMClient.#codexQuotaTurnKeys.delete(expiredKey);
            }
        }
        return true;
    }

    static async #reportCodexUsage({
        metadataLabel = '',
        model = '',
        usage = null,
        aiConfig = null,
        attemptNumber = 1,
        clientId = null,
        metadata = null
    } = {}) {
        if (!usage || typeof usage !== 'object') {
            return;
        }
        const inputTokens = Number(usage.input_tokens);
        const cachedInputTokens = Number(usage.cached_input_tokens);
        const outputTokens = Number(usage.output_tokens);
        const totalTokens = Number(usage.total_tokens);
        if (
            !Number.isFinite(inputTokens)
            && !Number.isFinite(cachedInputTokens)
            && !Number.isFinite(outputTokens)
            && !Number.isFinite(totalTokens)
        ) {
            return;
        }

        LLMClient.#codexUsageStats.promptCount += 1;
        const promptIndex = LLMClient.#codexUsageStats.promptCount;
        const label = typeof metadataLabel === 'string' && metadataLabel.trim()
            ? metadataLabel.trim()
            : 'unknown';
        const modelLabel = typeof model === 'string' && model.trim() ? model.trim() : 'codex';
        console.log(
            `[codex usage ${promptIndex}] prompt=${label} attempt=${attemptNumber} model=${modelLabel}`
            + ` input=${LLMClient.#formatTokenCount(inputTokens)}`
            + ` cached=${LLMClient.#formatTokenCount(cachedInputTokens)}`
            + ` output=${LLMClient.#formatTokenCount(outputTokens)}`
            + ` total=${LLMClient.#formatTokenCount(totalTokens)}`
        );

        if (!LLMClient.#consumeCodexQuotaTurn(metadata)) {
            return;
        }

        LLMClient.#codexUsageStats.quotaTurnCount += 1;
        const quotaTurnIndex = LLMClient.#codexUsageStats.quotaTurnCount;
        if (quotaTurnIndex % 5 !== 0) {
            return;
        }

        try {
            const rateLimits = await CodexBridgeClient.readRateLimits({ aiConfig });
            console.log(`[codex quota turn ${quotaTurnIndex}] ${LLMClient.#formatCodexRateLimits(rateLimits, { model, aiConfig })}`);
            try {
                LLMClient.#appendCodexQuotaChatEntry({
                    snapshot: rateLimits,
                    clientId,
                    model,
                    aiConfig
                });
            } catch (error) {
                console.warn(`[codex quota turn ${quotaTurnIndex}] chat notice failed: ${error?.message || error}`);
            }
        } catch (error) {
            console.warn(`[codex quota turn ${quotaTurnIndex}] failed: ${error?.message || error}`);
        }
    }

    static #completeStreamProgressEntry(id, entry) {
        entry.isComplete = true;
        entry.isGroupWaiting = false;
        entry.startDeadline = null;
        entry.continueDeadline = null;
        entry.completedAt = Date.now();
        LLMClient.#broadcastProgress(false, { force: true });
        setTimeout(() => {
            const currentEntry = LLMClient.#streamProgress.active.get(id);
            if (currentEntry !== entry || currentEntry?.isComplete !== true) {
                return;
            }
            LLMClient.#streamProgress.active.delete(id);
            const allDone = LLMClient.#streamProgress.active.size === 0;
            if (allDone) {
                LLMClient.#streamProgress.lastBroadcastHadEntries = false;
            }
            LLMClient.#broadcastProgress(allDone, { force: true });
        }, PROMPT_PROGRESS_COMPLETION_HOLD_MS);
    }

    static #trackStreamEnd(id) {
        if (!id) return;
        if (LLMClient.#streamProgress.broadcastTimer) {
            LLMClient.#broadcastProgress(false, { force: true });
        }
        const entry = LLMClient.#streamProgress.active.get(id);
        LLMClient.#abortControllers.delete(id);
        if (!entry) {
            if (!LLMClient.#streamProgress.active.size) {
                LLMClient.#streamProgress.lastBroadcastHadEntries = false;
                LLMClient.#broadcastProgress(true);
            }
            return;
        }
        entry.isRetrying = false;
        if (entry.progressGroupId) {
            entry.isComplete = false;
            entry.isGroupWaiting = true;
            entry.startDeadline = null;
            entry.continueDeadline = null;
            entry.completedAt = Date.now();
            LLMClient.#broadcastProgress(false, { force: true });
            return;
        }
        LLMClient.#completeStreamProgressEntry(id, entry);
    }

    static #trackStreamRetry(id, receivedBeforeCompletion) {
        const entry = LLMClient.#streamProgress.active.get(id);
        entry.isRetrying = true;
        entry.retries += 1;
        entry.bytes = receivedBeforeCompletion;
        entry.receivedCount = receivedBeforeCompletion;
        entry.stageReceivedStartCount = receivedBeforeCompletion;
        entry.countedPreviewText = '';
        entry.previewText = '';
        entry.hasTextPreview = false;
        entry.startDeadline = null;
        entry.continueDeadline = null;
        entry.firstByteTs = null;
        entry.progressPhase = 'response';
        entry.contextProgress = null;
        entry.contextProgressFraction = null;
        LLMClient.#broadcastProgress(false, { force: true });
    }

    static recordPromptProgressGroupFailure(progressGroupId, responseText) {
        const resolvedGroupId = typeof progressGroupId === 'string' ? progressGroupId.trim() : '';
        if (!resolvedGroupId) {
            throw new Error('Prompt progress group id is required when recording a failed response.');
        }
        if (typeof responseText !== 'string') {
            throw new Error('Prompt progress failed response text must be a string.');
        }

        const failedResponses = [
            ...(LLMClient.#streamProgress.failedResponsesByGroup.get(resolvedGroupId) || []),
            filterModelThinkTags(responseText).text
        ];
        LLMClient.#streamProgress.failedResponsesByGroup.set(resolvedGroupId, failedResponses);

        let latestEntry = null;
        let latestPromptId = null;
        for (const [promptId, entry] of LLMClient.#streamProgress.active.entries()) {
            if (entry?.progressGroupId !== resolvedGroupId) {
                continue;
            }
            entry.failedResponses = [...failedResponses];
            latestEntry = entry;
            latestPromptId = promptId;
        }
        if (latestEntry) {
            latestEntry.responseFailed = true;
            LLMClient.#broadcastProgress(false, { force: true });
        }
        const hub = Globals?.realtimeHub;
        if (hub && typeof hub.emit === 'function') {
            hub.emit(null, 'prompt_progress_group_failure', {
                type: 'prompt_progress_group_failure',
                progressGroupId: resolvedGroupId,
                promptId: latestPromptId,
                failedResponses: [...failedResponses]
            });
        }
    }

    static clearPromptProgressGroup(progressGroupId, { recordOutputCharacters = false } = {}) {
        const resolvedGroupId = typeof progressGroupId === 'string' ? progressGroupId.trim() : '';
        if (!resolvedGroupId) {
            throw new Error('Prompt progress group id is required when clearing group state.');
        }
        if (typeof recordOutputCharacters !== 'boolean') {
            throw new Error('Prompt progress group recordOutputCharacters must be a boolean.');
        }
        LLMClient.#streamProgress.failedResponsesByGroup.delete(resolvedGroupId);
        let recordingError = null;
        let recordedOutput = false;
        for (const [promptId, entry] of LLMClient.#streamProgress.active.entries()) {
            if (entry?.progressGroupId !== resolvedGroupId) {
                continue;
            }
            LLMClient.#abortControllers.delete(promptId);
            if (recordOutputCharacters && !recordedOutput) {
                try {
                    if (entry.receivedUnit !== 'characters') {
                        throw new Error(`Prompt progress group '${resolvedGroupId}' cannot record non-character output stats.`);
                    }
                    if (typeof entry.progressGroupTargetLabel !== 'string' || !entry.progressGroupTargetLabel) {
                        throw new Error(`Prompt progress group '${resolvedGroupId}' is missing its target label.`);
                    }
                    const receivedCount = Number.isFinite(entry.receivedCount)
                        ? entry.receivedCount
                        : entry.bytes;
                    LLMClient.recordPromptOutputCharacters(entry.progressGroupTargetLabel, receivedCount);
                    recordedOutput = true;
                } catch (error) {
                    recordingError = error;
                }
            }
            LLMClient.#completeStreamProgressEntry(promptId, entry);
        }
        if (recordingError) {
            throw recordingError;
        }
    }

    static cancelPrompt(streamId, reason = 'Prompt canceled by user') {
        return LLMClient.#abortPrompt(streamId, {
            reason,
            mode: 'cancel'
        });
    }

    static retryPrompt(streamId, reason = 'Prompt retry requested by user') {
        return LLMClient.#abortPrompt(streamId, {
            reason,
            mode: 'retry'
        });
    }

    static cancelAllPrompts(reason = 'Prompt canceled by user') {
        const resolvedReason = typeof reason === 'string' && reason.trim()
            ? reason.trim()
            : 'Prompt canceled by user';
        const entries = Array.from(LLMClient.#abortControllers.entries());
        const activeAttemptControllers = Array.from(LLMClient.#activeAttemptControllers);
        const activeReservationStates = Array.from(LLMClient.#activePromptQueueReservationStates);
        const controllers = new Set([
            ...activeAttemptControllers,
            ...entries.map(([, controller]) => controller).filter(Boolean)
        ]);
        const canceledPromptIds = [];
        const cancellationErrors = [];

        LLMClient.#cancelAllGeneration += 1;
        LLMClient.#lastCancelAllReason = resolvedReason;
        for (const state of activeReservationStates) {
            state.cancelled = true;
            state.cancellationReason = resolvedReason;
            state.cancellationController.abort(LLMClient.#createPromptCancellationError(resolvedReason));
        }

        for (const [streamId, controller] of entries) {
            if (!controller) {
                cancellationErrors.push(`Prompt '${streamId}' has no abort controller.`);
                continue;
            }
            LLMClient.#abortControllers.delete(streamId);
            canceledPromptIds.push(streamId);
        }

        for (const controller of controllers) {
            LLMClient.#controllerAbortIntents.set(controller, 'cancel');
            try {
                if (!controller.signal.aborted) {
                    controller.abort(LLMClient.#createPromptCancellationError(resolvedReason));
                }
            } catch (error) {
                const message = error?.message || String(error);
                cancellationErrors.push(`Prompt attempt failed to cancel: ${message}`);
            }
        }

        if (cancellationErrors.length) {
            throw new Error(cancellationErrors.join(' '));
        }

        return {
            canceledCount: controllers.size,
            canceledPromptIds,
            trackedBefore: entries.length,
            trackedAfter: LLMClient.#abortControllers.size,
            activeAttemptsBefore: activeAttemptControllers.length,
            activeAttemptsAfter: LLMClient.#activeAttemptControllers.size,
            activeReservationsBefore: activeReservationStates.length,
            activeReservationsAfter: LLMClient.#activePromptQueueReservationStates.size,
            activeAfterRequest: LLMClient.#streamProgress.active.size
        };
    }

    static hasActivePrompts() {
        return LLMClient.#streamProgress.active.size > 0
            || LLMClient.#abortControllers.size > 0
            || LLMClient.#activeAttemptControllers.size > 0
            || LLMClient.#activePromptQueueReservationStates.size > 0;
    }

    static async waitForPromptDrain({ timeoutMs = 5000, pollIntervalMs = 50 } = {}) {
        const normalizedTimeoutMs = Number(timeoutMs);
        if (!Number.isFinite(normalizedTimeoutMs) || normalizedTimeoutMs < 0) {
            throw new Error('waitForPromptDrain timeoutMs must be a finite number >= 0.');
        }

        const normalizedPollIntervalMs = Number(pollIntervalMs);
        if (!Number.isFinite(normalizedPollIntervalMs) || normalizedPollIntervalMs <= 0) {
            throw new Error('waitForPromptDrain pollIntervalMs must be a finite number > 0.');
        }

        const startedAt = Date.now();
        const timeoutAt = startedAt + Math.floor(normalizedTimeoutMs);

        while (true) {
            const activeCount = LLMClient.#streamProgress.active.size;
            const trackedCount = LLMClient.#abortControllers.size;
            const activeAttemptCount = LLMClient.#activeAttemptControllers.size;
            const activeReservationCount = LLMClient.#activePromptQueueReservationStates.size;
            if (
                activeCount === 0
                && trackedCount === 0
                && activeAttemptCount === 0
                && activeReservationCount === 0
            ) {
                return {
                    elapsedMs: Date.now() - startedAt,
                    activeCount,
                    trackedCount,
                    activeAttemptCount,
                    activeReservationCount
                };
            }

            if (Date.now() >= timeoutAt) {
                throw new Error(
                    `Timed out waiting for prompt drain after ${Math.floor(normalizedTimeoutMs)}ms `
                    + `(active=${activeCount}, tracked=${trackedCount}, attempts=${activeAttemptCount}, reservations=${activeReservationCount}).`
                );
            }

            await new Promise(resolve => setTimeout(resolve, Math.floor(normalizedPollIntervalMs)));
        }
    }

    static #abortPrompt(streamId, { reason = 'Prompt canceled by user', mode = 'cancel' } = {}) {
        const resolvedId = typeof streamId === 'string' ? streamId.trim() : '';
        if (!resolvedId) {
            throw new Error('Prompt id is required.');
        }
        const controller = LLMClient.#abortControllers.get(resolvedId);
        if (!controller) {
            throw new Error(`Prompt '${resolvedId}' is not active.`);
        }
        const normalizedMode = mode === 'retry' ? 'retry' : 'cancel';
        LLMClient.#controllerAbortIntents.set(controller, normalizedMode);
        LLMClient.#abortControllers.delete(resolvedId);
        controller.abort(normalizedMode === 'cancel'
            ? LLMClient.#createPromptCancellationError(reason)
            : new Error(reason));
        return true;
    }

    static #createPromptCancellationError(reason = 'Prompt canceled by user') {
        const message = typeof reason === 'string' && reason.trim()
            ? reason.trim()
            : 'Prompt canceled by user';
        const error = new Error(message);
        error.name = 'PromptCancellationError';
        error.code = 'PROMPT_CANCELLED';
        return error;
    }

    static isPromptCancellationError(error) {
        return error?.code === 'PROMPT_CANCELLED'
            || error?.name === 'PromptCancellationError';
    }

    static #throwIfPromptCanceled(controller, cancelAllGeneration) {
        if (controller?.signal?.aborted) {
            const reason = controller.signal.reason;
            if (controller.ownedRequestSignal?.aborted) throw controller.ownedRequestSignal.reason;
            if (LLMClient.isPromptCancellationError(reason) || LLMClient.#controllerAbortIntents.get(controller) === 'retry') {
                throw reason;
            }
            throw LLMClient.#createPromptCancellationError(reason?.message || reason);
        }
        if (cancelAllGeneration !== LLMClient.#cancelAllGeneration) {
            const error = LLMClient.#createPromptCancellationError(LLMClient.#lastCancelAllReason);
            if (controller && !controller.signal.aborted) {
                LLMClient.#controllerAbortIntents.set(controller, 'cancel');
                controller.abort(error);
            }
            throw error;
        }
    }

    static async #waitForPromptRetryDelay(milliseconds, controller, cancelAllGeneration) {
        const delayMs = Number(milliseconds);
        if (!Number.isFinite(delayMs) || delayMs < 0) {
            throw new Error('Prompt retry delay must be a finite number >= 0.');
        }
        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
        if (delayMs === 0) {
            return;
        }

        await new Promise((resolve, reject) => {
            let settled = false;
            const finish = callback => value => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                controller?.signal?.removeEventListener('abort', onAbort);
                callback(value);
            };
            const onResolve = finish(resolve);
            const onReject = finish(reject);
            const timer = setTimeout(onResolve, delayMs);
            const onAbort = () => onReject(
                controller?.signal?.reason
                || LLMClient.#createPromptCancellationError(LLMClient.#lastCancelAllReason)
            );
            if (controller?.signal?.aborted) {
                onAbort();
                return;
            }
            controller?.signal?.addEventListener('abort', onAbort, { once: true });
        });
        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
    }

    static #broadcastProgress(isFinal = false, { force = false } = {}) {
        if (isFinal || force) {
            LLMClient.#clearPendingProgressBroadcast();
        }
        const hub = Globals?.realtimeHub;
        if (!hub || typeof hub.emit !== 'function') {
            return;
        }
        const now = Date.now();
        const shouldBroadcast = LLMClient.#streamProgress.active.size > 0
            || LLMClient.#streamProgress.lastBroadcastHadEntries
            || isFinal;
        if (!shouldBroadcast) {
            return;
        }
        if (!isFinal && !force) {
            const elapsedSinceBroadcast = now - LLMClient.#streamProgress.lastBroadcastTs;
            if (
                LLMClient.#streamProgress.lastBroadcastTs > 0
                && elapsedSinceBroadcast < PROMPT_PROGRESS_BROADCAST_INTERVAL_MS
            ) {
                LLMClient.#scheduleProgressBroadcast(
                    PROMPT_PROGRESS_BROADCAST_INTERVAL_MS - elapsedSinceBroadcast,
                );
                return;
            }
        }
        const entries = Array.from(LLMClient.#streamProgress.active.entries()).map(([id, entry]) => {
            const deadline = entry.continueDeadline || entry.startDeadline || null;
            const timeoutSeconds = deadline ? Math.max(0, Math.round((deadline - now) / 1000)) : null;
            const stageStartTs = Number.isFinite(entry.stageStartTs) ? entry.stageStartTs : entry.startTs;
            const latencyMs = entry.firstByteTs ? (entry.firstByteTs - stageStartTs) : null;
            const elapsedAfterFirst = entry.firstByteTs ? Math.max(1, (now - entry.firstByteTs) / 1000) : null;
            const receivedCount = Number.isFinite(entry.receivedCount) ? entry.receivedCount : entry.bytes;
            const receivedUnit = entry.receivedUnit === 'characters' ? 'characters' : 'bytes';
            const stageReceivedStartCount = Number.isFinite(entry.stageReceivedStartCount)
                ? entry.stageReceivedStartCount
                : 0;
            const stageReceivedCount = receivedCount - stageReceivedStartCount;
            const avgReceivedPerSecond = elapsedAfterFirst ? Math.round(stageReceivedCount / elapsedAfterFirst) : null;
            const targetCharacters = Number.isFinite(entry.targetCharacters) ? entry.targetCharacters : null;
            const isComplete = entry.isComplete === true;
            const isGroupWaiting = entry.isGroupWaiting === true;
            const progressFraction = isComplete
                ? 1
                : targetCharacters === null
                ? null
                : LLMClient.calculatePromptProgressFraction(receivedCount, targetCharacters);
            return {
                id,
                label: entry.label,
                model: entry.model || null,
                bytes: entry.bytes,
                receivedCount,
                receivedUnit,
                targetCharacters,
                progressFraction,
                progressPhase: entry.progressPhase === 'context' ? 'context' : 'response',
                contextProgressFraction: Number.isFinite(entry.contextProgressFraction) ? entry.contextProgressFraction : null,
                contextProgress: entry.contextProgress ? { ...entry.contextProgress } : null,
                isComplete,
                isGroupWaiting,
                isRetrying: entry.isRetrying === true,
                runCount: Number.isInteger(entry.runCount) ? entry.runCount : 0,
                averageOutputCharacters: Number.isFinite(entry.averageOutputCharacters)
                    ? entry.averageOutputCharacters
                    : null,
                promptText: typeof entry.promptText === 'string' ? entry.promptText : '',
                previewText: typeof entry.previewText === 'string' ? entry.previewText : '',
                progressGroupId: typeof entry.progressGroupId === 'string' ? entry.progressGroupId : null,
                progressGroupTargetLabel: typeof entry.progressGroupTargetLabel === 'string'
                    ? entry.progressGroupTargetLabel
                    : null,
                ...(entry.tinyBrainStep ? { tinyBrainStep: { ...entry.tinyBrainStep } } : {}),
                failedResponses: Array.isArray(entry.failedResponses)
                    ? entry.failedResponses.filter(response => typeof response === 'string')
                    : [],
                responseFailed: entry.responseFailed === true,
                seconds: Math.round((now - entry.startTs) / 1000),
                timeoutSeconds,
                retries: entry.retries ?? 0,
                latencyMs,
                avgBps: avgReceivedPerSecond,
                avgReceivedPerSecond,
                isBackground: Boolean(entry.isBackground)
            };
        });
        if (entries.length === 0 && !isFinal) {
            return;
        }
        const hasForegroundEntries = entries.some(entry => !entry.isBackground);
        if (hasForegroundEntries) {
            LLMClient.#streamProgress.hadEntries = true;
        }
        const payload = {
            type: 'prompt_progress',
            entries,
            done: isFinal || entries.length === 0
        };
        try {
            hub.emit(null, 'prompt_progress', payload);
            LLMClient.#streamProgress.lastBroadcastTs = now;
            LLMClient.#streamProgress.lastBroadcastHadEntries = entries.length > 0 && !isFinal;
            const activeForeground = Array.from(LLMClient.#streamProgress.active.values())
                .filter(entry => !entry.isBackground);
            const allDone = isFinal && activeForeground.length === 0;
            if (allDone && LLMClient.#streamProgress.hadEntries) {
                hub.emit(null, 'prompt_progress_cleared', {
                    type: 'prompt_progress_cleared',
                    timestamp: new Date().toISOString()
                });
                LLMClient.#streamProgress.hadEntries = false;
            }
        } catch (error) {
            console.warn('Failed to broadcast prompt progress:', error?.message || error);
        }
    }

    static ensureAiConfig() {
        const globalConfig = Globals?.config;
        if (!globalConfig || typeof globalConfig !== 'object') {
            throw new Error('Globals.config is not set; AI configuration unavailable.');
        }
        const aiConfig = globalConfig.ai;
        if (!aiConfig || typeof aiConfig !== 'object') {
            throw new Error('Globals.config.ai is not set; AI configuration unavailable.');
        }
        return aiConfig;
    }

    static resolveBackend(aiConfigOverride = null) {
        const config = aiConfigOverride || LLMClient.ensureAiConfig();
        return CodexBridgeClient.normalizeBackend(config?.backend);
    }

    static getConfigurationErrors(aiConfigOverride = null) {
        const config = aiConfigOverride === null
            ? Globals?.config?.ai
            : aiConfigOverride;
        let backend = null;
        try {
            backend = LLMClient.resolveBackend(config);
        } catch (error) {
            return [error.message];
        }
        const bridgeClient = LLMClient.#resolveCliBridgeClient(backend);
        const errors = (bridgeClient || CodexBridgeClient).getConfigurationErrors(config);
        try {
            LLMClient.resolveSharedPrefixCacheConfiguration(config);
        } catch (error) {
            errors.push(error.message);
        }
        if (config?.xml_closing_tag_guard !== undefined && typeof config.xml_closing_tag_guard !== 'boolean') errors.push('AI xml_closing_tag_guard must be a boolean when provided.');
        if (config?.live_deslop !== undefined && typeof config.live_deslop !== 'boolean') {
            errors.push('AI live_deslop must be a boolean when provided.');
        }
        if (
            config?.xml_repetition_fix !== undefined
            && typeof config.xml_repetition_fix !== 'boolean'
        ) {
            errors.push('AI xml_repetition_fix must be a boolean when provided.');
        }
        if (
            config?.unload_during_image_generation !== undefined
            && typeof config.unload_during_image_generation !== 'boolean'
        ) {
            errors.push('AI unload_during_image_generation must be a boolean when provided.');
        }
        if (
            config?.terminate_during_image_generation !== undefined
            && typeof config.terminate_during_image_generation !== 'boolean'
        ) {
            errors.push('AI terminate_during_image_generation must be a boolean when provided.');
        }
        if (
            config?.local_startup_script_path !== undefined
            && config.local_startup_script_path !== null
            && typeof config.local_startup_script_path !== 'string'
        ) {
            errors.push('AI local_startup_script_path must be a string when provided.');
        }
        if (
            config?.router_slot_cache_enabled !== undefined
            && typeof config.router_slot_cache_enabled !== 'boolean'
        ) {
            errors.push('AI router_slot_cache_enabled must be a boolean when provided.');
        }
        if (config?.router_slot_cache_directory !== undefined) {
            try {
                LLMClient.resolveRouterSlotCacheDirectory(config);
            } catch (error) {
                errors.push(error.message);
            }
        }
        if (
            config?.terminate_during_image_generation === true
            && (
                typeof config.local_startup_script_path !== 'string'
                || !config.local_startup_script_path.trim()
            )
        ) {
            errors.push(
                'AI local_startup_script_path is required when terminate_during_image_generation is true.'
            );
        }
        if (
            config?.unload_during_image_generation === true
            && config?.terminate_during_image_generation === true
        ) {
            errors.push(
                'AI unload_during_image_generation and terminate_during_image_generation cannot both be true.'
            );
        }
        try {
            resolveImageGenerationHandoff(config);
            resolveStrataRuntimeConfiguration(config);
        } catch (error) {
            errors.push(error.message);
        }
        return errors;
    }

    static isConfigured(aiConfigOverride = null) {
        try {
            return LLMClient.getConfigurationErrors(aiConfigOverride).length === 0;
        } catch (_) {
            return false;
        }
    }

    static getMaxConcurrent(aiConfigOverride = null) {
        const config = aiConfigOverride || LLMClient.ensureAiConfig();
        const backend = LLMClient.resolveBackend(config);
        const bridgeClient = LLMClient.#resolveCliBridgeClient(backend);
        if (bridgeClient) {
            return bridgeClient.getMaxConcurrent(config);
        }
        const raw = Number(config?.max_concurrent_requests);
        if (Number.isInteger(raw) && raw > 0) {
            return raw;
        }
        return 1;
    }

    static resolveMaxConcurrentAllModels(configOverride = Globals?.config) {
        const raw = configOverride?.max_concurrent_requests_all_models;
        if (raw === undefined || raw === null || raw === '') {
            return null;
        }
        const numeric = Number(raw);
        if (!Number.isInteger(numeric) || numeric < 1) {
            throw LLMClient.#configurationError('max_concurrent_requests_all_models must be a positive integer when provided.');
        }
        return numeric;
    }

    static resolveUnloadModelOnSwitch(configOverride = Globals?.config) {
        const value = configOverride?.unload_model_on_switch;
        if (value === undefined || value === null) {
            return false;
        }
        if (typeof value !== 'boolean') {
            throw LLMClient.#configurationError('unload_model_on_switch must be a boolean when provided.');
        }
        return value;
    }

    static resolveRouterSlotCacheDirectory(aiConfigOverride = Globals?.config?.ai) {
        const value = aiConfigOverride?.router_slot_cache_directory;
        if (value === undefined || value === null) {
            return '/dev/shm';
        }
        if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value.trim())) {
            throw LLMClient.#configurationError(
                'AI router_slot_cache_directory must be a nonblank absolute path when provided.'
            );
        }
        return path.normalize(value.trim());
    }

    static resolveRouterSlotCacheEnabled(aiConfigOverride = Globals?.config?.ai) {
        const value = aiConfigOverride?.router_slot_cache_enabled;
        if (value === undefined || value === null) {
            return false;
        }
        if (typeof value !== 'boolean') {
            throw LLMClient.#configurationError(
                'AI router_slot_cache_enabled must be a boolean when provided.'
            );
        }
        return value;
    }

    static resolveSharedPrefixCacheConfiguration(aiConfig = Globals?.config?.ai) {
        resolveStrataCacheGuard(aiConfig);
        const value = aiConfig?.shared_prefix_cache;
        if (value === undefined || value === null) return null;
        const localProvider = aiConfig.local_llm_provider;
        if ((localProvider === 'adamant' && value.provider === 'strata')
            || (localProvider === 'strata' && value.provider === 'adamant')) return null;
        if (!LLMClient.#isPlainObject(value)
            || Object.keys(value).some(key => key !== 'provider' && key !== 'endpoint' && key !== 'prime_base_context')
            || (value.prime_base_context !== undefined && typeof value.prime_base_context !== 'boolean')
            || !['strata', 'adamant'].includes(value.provider)
            || typeof value.endpoint !== 'string'
            || !value.endpoint.trim()) {
            throw LLMClient.#configurationError(
                'AI shared_prefix_cache must be null or { provider: "strata" or "adamant", endpoint: "<chat endpoint>", prime_base_context?: boolean }.'
            );
        }
        let url;
        try {
            url = new URL(value.endpoint.trim());
        } catch (_) {
            throw LLMClient.#configurationError('AI shared_prefix_cache.endpoint must be an absolute HTTP(S) URL.');
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
            throw LLMClient.#configurationError('AI shared_prefix_cache.endpoint must be an HTTP(S) URL without embedded credentials.');
        }
        if (LLMClient.resolveBackend(aiConfig) !== 'openai_compatible') {
            throw LLMClient.#configurationError('AI shared_prefix_cache requires the openai_compatible backend.');
        }
        const endpoint = LLMClient.resolveChatEndpoint(value.endpoint);
        if (endpoint !== LLMClient.resolveChatEndpoint(aiConfig.endpoint)) {
            throw LLMClient.#configurationError(
                'AI shared_prefix_cache.endpoint must match the effective AI endpoint; clear or update it in endpoint overrides.'
            );
        }
        return { provider: value.provider, endpoint,
            primeBaseContext: value.provider === 'strata' && value.prime_base_context !== false };
    }

    // Strata resumes a recurrent-state model only from checkpoints: the pinned
    // strata_prefix, a turn checkpoint at the last <|im_start|> of a prompt, and
    // periodic ones that its eviction thins out. Consecutive base-context prompts
    // share everything up to the task message, but no checkpoint sits there, so
    // each one fell back to the pin. Priming sends the shared messages alone with
    // max_tokens 1; its turn checkpoint lands exactly where the next prompts diverge.
    static #sharedPrefixPrimeState = { key: null, tokens: 0, verified: false };
    // Hash of the last request's messages up to and including its task message.
    // A request with the same hash belongs to the same transcript (a later
    // TinyBrain checkpoint, retry, XML continuation or tool step), even when an
    // earlier assistant turn was rewritten; it diverges after the task, so a
    // prime could only rewind Strata's live session and discard its end.
    static #lastSharedPrefixTranscript = null;

    static #hashMessages(messages) {
        return require('crypto').createHash('sha256').update(JSON.stringify(messages)).digest('hex');
    }

    static resetSharedPrefixPrimeStateForTests() {
        LLMClient.#sharedPrefixPrimeState = { key: null, tokens: 0, verified: false };
        LLMClient.#lastSharedPrefixTranscript = null;
    }

    static getSharedPrefixPrimeStateForTests() {
        return { ...LLMClient.#sharedPrefixPrimeState };
    }

    static buildSharedPrefixPrimeRequest(payload, taskContent) {
        const pinned = payload?.strata_prefix?.messages;
        if (!Number.isInteger(pinned) || typeof taskContent !== 'string' || !taskContent.trim()
            || !Array.isArray(payload.messages)) {
            return null;
        }
        const taskIndex = payload.messages.findIndex((message, index) => index >= pinned
            && message?.role === 'user' && message.content === taskContent);
        // Nothing between the pin and the task: the pin already covers the shared part.
        if (taskIndex <= pinned) return null;
        const messages = payload.messages.slice(0, taskIndex);
        const streamProgress = payload.stream === true && payload.return_progress === true;
        const primePayload = { ...payload, messages, stream: streamProgress, max_tokens: 1 };
        for (const key of ['stream_options', 'max_completion_tokens', 'n', 'strata_checkpoint']) delete primePayload[key];
        if (streamProgress) primePayload.stream_options = { include_usage: true };
        else delete primePayload.return_progress;
        const key = require('crypto').createHash('sha256').update(JSON.stringify({
            model: payload.model ?? null,
            messages,
            tools: payload.tools ?? null,
            functions: payload.functions ?? null,
            chat_template_kwargs: payload.chat_template_kwargs ?? null,
            strata_prefix: payload.strata_prefix
        })).digest('hex');
        return { key, payload: primePayload, transcriptKey: LLMClient.#hashMessages(payload.messages.slice(0, taskIndex + 1)) };
    }

    static async #consumeSharedPrefixPrimeStream(stream, { signal, onContextProgress }) {
        if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
            throw new Error('Shared-prefix priming expected an SSE response stream.');
        }
        const decoder = new StringDecoder('utf8');
        let buffer = '';
        let usage = null;
        const processLine = line => {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) return;
            const text = trimmed.slice(5).trim();
            if (!text || text === '[DONE]') return;
            let parsed;
            try { parsed = JSON.parse(text); }
            catch (cause) { throw new Error('Shared-prefix priming received invalid SSE JSON.', { cause }); }
            if (parsed?.error) {
                throw new Error(`Shared-prefix priming failed: ${parsed.error.message || JSON.stringify(parsed.error)}`);
            }
            if (Object.prototype.hasOwnProperty.call(parsed || {}, 'prompt_progress')) {
                onContextProgress(parsed.prompt_progress);
            }
            if (parsed?.usage && typeof parsed.usage === 'object') usage = parsed.usage;
            // The priming token is not output from the user's completion.
        };
        const abort = () => stream.destroy(signal.reason instanceof Error ? signal.reason : new Error('Shared-prefix priming cancelled.'));
        if (signal?.aborted) {
            abort();
        } else {
            signal?.addEventListener('abort', abort, { once: true });
        }
        try {
            for await (const chunk of stream) {
                buffer += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';
                for (const line of lines) processLine(line);
            }
            buffer += decoder.end();
            if (buffer) processLine(buffer);
            return usage;
        } finally {
            signal?.removeEventListener('abort', abort);
        }
    }

    static shouldSendSharedPrefixPrime(prime) {
        if (!prime) return false;
        if (prime.transcriptKey === LLMClient.#lastSharedPrefixTranscript) return false;
        const state = LLMClient.#sharedPrefixPrimeState;
        return !(state.key === prime.key && state.verified);
    }

    // Every request on this endpoint replaces Strata's live session; null for
    // requests without a base-context task.
    static recordSharedPrefixRequestSent(prime) {
        LLMClient.#lastSharedPrefixTranscript = prime ? prime.transcriptKey : null;
    }

    static recordSharedPrefixPrime(prime, usage) {
        const tokens = Number(usage?.prompt_tokens);
        LLMClient.#sharedPrefixPrimeState = {
            key: prime.key,
            tokens: Number.isFinite(tokens) ? tokens : 0,
            verified: true
        };
    }

    // After a primed prompt: keep skipping the prime only while Strata reports
    // that it actually resumed at (or past) the primed checkpoint.
    static recordSharedPrefixPrimedResult(prime, usage, { contextCachedTokens = null } = {}) {
        const state = LLMClient.#sharedPrefixPrimeState;
        if (!prime || state.key !== prime.key) return;
        const usageCachedTokens = usage?.prompt_tokens_details?.cached_tokens;
        const cached = usageCachedTokens === undefined || usageCachedTokens === null
            ? contextCachedTokens
            : usageCachedTokens;
        // The prime's own count includes its assistant header; allow that slack.
        const reachedCheckpoint = typeof cached === 'number' && Number.isFinite(cached)
            && cached >= 0 && state.tokens > 0 && cached >= state.tokens - 32;
        LLMClient.#sharedPrefixPrimeState = { ...state, verified: reachedCheckpoint };
    }

    static applySharedPrefixCachePolicy(payload, {
        aiConfig,
        endpoint,
        boundaryMessage = null,
        isBaseContextPrompt = false,
        metadataLabel = '',
        baseContext = null
    } = {}) {
        const capability = LLMClient.resolveSharedPrefixCacheConfiguration(aiConfig);
        if (!capability) return payload;
        if (endpoint !== capability.endpoint) {
            throw LLMClient.#configurationError(
                'AI shared_prefix_cache does not authorize the requested endpoint; configure a matching AI profile or disable shared_prefix_cache.'
            );
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'strata_prefix')) {
            throw LLMClient.#configurationError('AI shared_prefix_cache cannot be combined with a manually supplied strata_prefix.');
        }
        const label = LLMClient.#normalizePromptLabel(metadataLabel);
        if (baseContext && !isBaseContextPrompt) {
            throw new Error('Shared-prefix baseContext metadata requires the native base-context boundary.');
        }
        if (!isBaseContextPrompt || label === 'generic_prompt' || label === 'generic_prompt_nocontext') {
            return payload;
        }
        if (payload.messages.some(message => Array.isArray(message?.content)
            && message.content.some(part => part?.type === 'image_url'))) {
            return payload;
        }
        if (!baseContext && !boundaryMessage) return payload;
        if (baseContext !== null) {
            const prefix = baseContext?.generationPrefix;
            const tail = `</contextUpdate>\n${BASE_CONTEXT_END_MARKER}`;
            if (typeof prefix !== 'string' || !prefix.endsWith(tail)
                || !Number.isSafeInteger(baseContext.revision) || baseContext.revision < 0
                || !((typeof baseContext.runtimeGeneration === 'number'
                    && Number.isSafeInteger(baseContext.runtimeGeneration) && baseContext.runtimeGeneration >= 0)
                    || (typeof baseContext.runtimeGeneration === 'string' && baseContext.runtimeGeneration.trim()))
                || typeof baseContext.turnToken !== 'string' || !baseContext.turnToken.trim()) {
                throw new Error('Shared-prefix pin requires the current runtime, turn, revision and complete context-update generationPrefix.');
            }
            const beforeEndMarker = prefix.slice(0, -BASE_CONTEXT_END_MARKER.length);
            const markers = [STABLE_CONTEXT_MESSAGE_BOUNDARY_MARKER,
                BASE_CONTEXT_SECTION_MESSAGE_BOUNDARY_MARKER, RECENT_STORY_MESSAGE_BOUNDARY_MARKER];
            let finalBoundaryEnd = 0;
            for (const marker of markers) {
                const index = beforeEndMarker.lastIndexOf(marker);
                if (index >= 0 && index + marker.length > finalBoundaryEnd) {
                    finalBoundaryEnd = index + marker.length;
                }
            }
            const finalBaseMessage = beforeEndMarker.slice(finalBoundaryEnd);
            if (!finalBaseMessage.endsWith('</contextUpdate>\n')) {
                throw new Error('Shared-prefix pin could not locate the terminal context-update close in the composed base message.');
            }
            const matches = [];
            payload.messages.forEach((message, index) => {
                if (message?.role === 'user' && message.content === finalBaseMessage) matches.push(index);
            });
            if (matches.length !== 1) {
                throw new Error(`Shared-prefix pin expected exactly one final normalized base envelope, found ${matches.length}.`);
            }
            const message = matches[0];
            const chars = Array.from(finalBaseMessage.slice(0, -'</contextUpdate>\n'.length)).length;
            if (chars <= 0 || message >= payload.messages.length - 1) {
                throw new Error('Shared-prefix pin must precede the context-update close and a fresh task message.');
            }
            return { ...payload, strata_prefix: { message, chars } };
        }
        const prefixMessageCount = payload.messages.indexOf(boundaryMessage);
        if (prefixMessageCount < 1 || prefixMessageCount >= payload.messages.length) {
            throw LLMClient.#configurationError('Shared-prefix boundary was not preserved in the final request messages.');
        }
        return { ...payload, strata_prefix: { messages: prefixMessageCount } };
    }

    static resolveRouterPreloadModel(configOverride = Globals?.config) {
        const configuredValue = configOverride?.router_preload_model;
        if (
            configuredValue !== undefined
            && configuredValue !== null
            && typeof configuredValue !== 'string'
        ) {
            throw LLMClient.#configurationError(
                'router_preload_model must be a string when provided.'
            );
        }

        const configuredModel = typeof configuredValue === 'string'
            ? configuredValue.trim()
            : '';
        const mainModel = typeof configOverride?.ai?.model === 'string'
            ? configOverride.ai.model.trim()
            : '';
        const model = configuredModel || mainModel;
        if (!model) {
            throw LLMClient.#configurationError(
                'Router model preloading requires router_preload_model or ai.model.'
            );
        }
        return model;
    }

    static shouldPreloadRouterModel(configOverride = Globals?.config) {
        const configuredValue = configOverride?.router_preload_model;
        if (
            configuredValue !== undefined
            && configuredValue !== null
            && typeof configuredValue !== 'string'
        ) {
            throw LLMClient.#configurationError(
                'router_preload_model must be a string when provided.'
            );
        }
        if (typeof configuredValue === 'string' && configuredValue.trim()) {
            return true;
        }
        if (LLMClient.resolveUnloadModelOnSwitch(configOverride)) {
            return true;
        }

        const imagePromptConfiguration = LLMClient.#resolveEffectiveAiConfiguration(
            'image_prompt_generation',
            configOverride
        );
        return imagePromptConfiguration.aiConfig?.unload_during_image_generation === true;
    }

    static async #readHttpErrorBody(error, signal) {
        const body = error?.response?.data;
        if (body === undefined || body === null) return null;
        let text;
        if (typeof body.on === 'function' && typeof body.removeListener === 'function') {
            text = await new Promise((resolve, reject) => {
                const chunks = [];
                let bytes = 0;
                let settled = false;
                const cleanup = () => {
                    clearTimeout(timer);
                    body.removeListener('data', onData);
                    body.removeListener('end', onEnd);
                    body.removeListener('error', onError);
                    body.removeListener('aborted', onAborted);
                    body.removeListener('close', onClose);
                    signal.removeEventListener('abort', onAbort);
                };
                const finish = (readError = null) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    if (readError) reject(readError);
                    else resolve(Buffer.concat(chunks).toString('utf8'));
                };
                const onData = chunk => {
                    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                    const remaining = MAX_HTTP_ERROR_BODY_BYTES - bytes;
                    chunks.push(buffer.subarray(0, remaining));
                    bytes += Math.min(buffer.length, remaining);
                    if (buffer.length > remaining) {
                        error.responseBodyTruncated = true;
                        finish();
                        body.destroy();
                    }
                };
                const onEnd = () => finish();
                const onError = readError => finish(readError);
                const onAborted = () => finish(new Error('HTTP error response body was aborted.'));
                const onClose = () => {
                    if (!body.readableEnded) finish(new Error('HTTP error response body closed before completion.'));
                };
                const onAbort = () => {
                    finish(signal.reason);
                    body.destroy();
                };
                const timer = setTimeout(() => {
                    finish(new Error('Timed out reading HTTP error response body.'));
                    body.destroy();
                }, HTTP_ERROR_BODY_TIMEOUT_MS);
                body.on('data', onData);
                body.on('end', onEnd);
                body.on('error', onError);
                body.on('aborted', onAborted);
                body.on('close', onClose);
                signal.addEventListener('abort', onAbort, { once: true });
                if (signal.aborted) onAbort();
                else if (body.readableEnded) finish();
            });
            error.response.data = text;
        } else {
            const buffer = Buffer.isBuffer(body)
                ? body
                : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
            if (buffer.length > MAX_HTTP_ERROR_BODY_BYTES) error.responseBodyTruncated = true;
            text = buffer.subarray(0, MAX_HTTP_ERROR_BODY_BYTES).toString('utf8');
        }
        error.responseBody = text;
        return text;
    }

    static #markContextLimitError(error, responseBody, errorStatus) {
        if (errorStatus !== 400 && errorStatus !== 413) return false;
        let decodedBody;
        if (typeof responseBody === 'string') {
            try { decodedBody = JSON.parse(responseBody); }
            catch (_) { decodedBody = responseBody; }
        }
        const providerError = decodedBody?.error;
        const providerMessage = typeof providerError?.message === 'string'
            ? providerError.message
            : (typeof decodedBody?.message === 'string'
                ? decodedBody.message
                : (typeof providerError === 'string' ? providerError : (responseBody || error.message)));
        const codes = [providerError?.code, providerError?.type, decodedBody?.code, error?.code];
        const hasContextCode = codes.some(code => typeof code === 'string'
            && /^(?:context_length_exceeded|context_window_exceeded|max_context_length_exceeded|prompt_too_long)$/i.test(code));
        const message = typeof providerMessage === 'string' ? providerMessage.trim() : '';
        const hasContextMessage = /request exceeds the context window|maximum context length[\s\S]{0,180}(?:tokens|exceeded|requested)|context (?:window|length)[\s\S]{0,180}(?:exceed|too (?:long|large)|no room)|(?:prompt|input)[\s\S]{0,100}(?:too long|exceeds)[\s\S]{0,100}(?:context|token)/i.test(message);
        if (!hasContextCode && !hasContextMessage) return false;

        const originalMessage = error.message;
        error.providerErrorMessage = message;
        error.isContextLimitError = true;
        error.nonRetryable = true;
        if (error.code !== undefined) error.originalCode = error.code;
        error.code = 'LLM_CONTEXT_LIMIT_EXCEEDED';
        error.status = errorStatus;
        error.message = message && !originalMessage.includes(message)
            ? `${originalMessage}: ${message}`
            : originalMessage;
        if (typeof error.stack === 'string') {
            error.stack = `${error.name || 'Error'}: ${error.message}\n${error.stack.split('\n').slice(1).join('\n')}`;
        }
        return true;
    }

    static #isExplicitStreamingUnsupported(error, errorStatus) {
        if (errorStatus !== 400 || typeof error?.responseBody !== 'string') return false;
        let body;
        try { body = JSON.parse(error.responseBody); }
        catch (_) { body = error.responseBody; }
        const message = typeof body?.error?.message === 'string' ? body.error.message
            : typeof body?.error === 'string' ? body.error
                : typeof body?.message === 'string' ? body.message
                    : typeof body === 'string' ? body : '';
        // Require an explicit streaming rejection, not an unrelated HTTP parameter error.
        return /\bstream(?:ing)?(?:\s*\+\s*(?:tools|logprobs))*\s+(?:(?:is|are)\s+)?(?:unsupported|not supported|not implemented)\b|\bunsupported\s+stream(?:ing)?\b/i.test(message);
    }

    static #isRetryableNetworkError(error, errorStatus = undefined) {
        const normalizedStatus = Number(errorStatus ?? error?.status ?? error?.response?.status);
        if (Number.isFinite(normalizedStatus)) {
            return false;
        }
        if (axios.isCancel?.(error) || error?.name === 'AbortError' || error?.code === 'ERR_CANCELED') {
            return false;
        }

        const retryableCodes = new Set([
            'EAI_AGAIN',
            'ECONNABORTED',
            'ECONNREFUSED',
            'ECONNRESET',
            'ENETUNREACH',
            'ENOTFOUND',
            'EPIPE',
            'ETIMEDOUT',
            'ERR_HTTP_CONTENT_LENGTH_MISMATCH',
            'ERR_HTTP2_STREAM_CANCEL',
            'ERR_NETWORK',
            'ERR_SOCKET_CLOSED',
            'ERR_STREAM_PREMATURE_CLOSE'
        ]);
        const rawCode = typeof error?.code === 'string' ? error.code : '';
        if (retryableCodes.has(rawCode) || rawCode.startsWith('UND_ERR_')) {
            return true;
        }
        if (Array.isArray(error?.errors)) {
            return error.errors.some(innerError => LLMClient.#isRetryableNetworkError(innerError));
        }
        if (error?.cause && error.cause !== error) {
            return LLMClient.#isRetryableNetworkError(error.cause);
        }
        return Boolean(error?.request && !error?.response);
    }

    static #hashSecret(value) {
        return createHash('sha256').update(String(value || '')).digest('hex');
    }

    static #normalizeOAuthKey(aiConfig) {
        if (!aiConfig || typeof aiConfig !== 'object') {
            return null;
        }
        const raw = aiConfig['oauth-key'] ?? aiConfig.oauthKey;
        if (raw === undefined || raw === null || raw === '') {
            return null;
        }
        if (typeof raw !== 'string') {
            throw new Error('ai.oauth-key must be a string when configured.');
        }
        const trimmed = raw.trim();
        if (!trimmed) {
            return null;
        }
        return trimmed;
    }

    static #normalizeOAuthUrl(aiConfig) {
        if (!aiConfig || typeof aiConfig !== 'object') {
            return null;
        }
        const raw = aiConfig['oauth-url'] ?? aiConfig.oauthUrl;
        if (raw === undefined || raw === null || raw === '') {
            return null;
        }
        if (typeof raw !== 'string') {
            throw new Error('ai.oauth-url must be a string when configured.');
        }
        const trimmed = raw.trim();
        if (!trimmed) {
            return null;
        }
        return trimmed;
    }

    static #normalizeOAuthClientId(aiConfig) {
        if (!aiConfig || typeof aiConfig !== 'object') {
            return null;
        }
        const raw = aiConfig['oauth-client-id'] ?? aiConfig.oauthClientId;
        if (raw === undefined || raw === null || raw === '') {
            return null;
        }
        if (typeof raw !== 'string') {
            throw new Error('ai.oauth-client-id must be a string when configured.');
        }
        const trimmed = raw.trim();
        return trimmed || null;
    }

    static #getOAuthCacheDir() {
        const baseDir = Globals?.baseDir || process.cwd();
        const cacheDir = path.join(baseDir, 'tmp', 'oauth');
        fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
        try {
            fs.chmodSync(cacheDir, 0o700);
        } catch (_) {
            // Some filesystems do not support chmod; the write path below still uses private file modes.
        }
        return cacheDir;
    }

    static #getOAuthCacheKey({ tokenUrl, refreshToken }) {
        return LLMClient.#hashSecret(`${tokenUrl || ''}\n${refreshToken || ''}`);
    }

    static #getOAuthCachePath(cacheKey) {
        return path.join(LLMClient.#getOAuthCacheDir(), `${cacheKey}.json`);
    }

    static #buildOAuthRefreshHeaders(effectiveHeaders = {}) {
        const headers = {};
        if (effectiveHeaders && typeof effectiveHeaders === 'object') {
            for (const [key, value] of Object.entries(effectiveHeaders)) {
                const normalized = String(key || '').trim();
                const lower = normalized.toLowerCase();
                if (!normalized || lower === 'authorization' || lower === 'content-type' || lower === 'content-length') {
                    continue;
                }
                if (typeof value === 'string') {
                    headers[normalized] = value;
                }
            }
        }
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
        return headers;
    }

    static #loadOAuthState(cacheKey, bootstrapRefreshToken) {
        const cached = LLMClient.#oauthStates.get(cacheKey);
        if (cached) {
            return cached;
        }

        const cachePath = LLMClient.#getOAuthCachePath(cacheKey);
        let state = {
            accessToken: '',
            refreshToken: bootstrapRefreshToken,
            expiresAt: 0,
            expiresIn: 0,
            tokenType: 'Bearer',
            scope: ''
        };
        try {
            if (fs.existsSync(cachePath)) {
                const raw = fs.readFileSync(cachePath, 'utf8');
                const payload = JSON.parse(raw);
                if (payload && typeof payload === 'object') {
                    state = {
                        accessToken: typeof payload.accessToken === 'string'
                            ? payload.accessToken
                            : (typeof payload.access_token === 'string' ? payload.access_token : ''),
                        refreshToken: typeof payload.refreshToken === 'string'
                            ? payload.refreshToken
                            : (typeof payload.refresh_token === 'string' ? payload.refresh_token : bootstrapRefreshToken),
                        expiresAt: Number(payload.expiresAt ?? payload.expires_at) || 0,
                        expiresIn: Number(payload.expiresIn ?? payload.expires_in) || 0,
                        tokenType: typeof payload.tokenType === 'string'
                            ? payload.tokenType
                            : (typeof payload.token_type === 'string' ? payload.token_type : 'Bearer'),
                        scope: typeof payload.scope === 'string' ? payload.scope : ''
                    };
                }
            }
        } catch (error) {
            console.warn(`Failed to read OAuth cache; refreshing from configured key: ${error.message}`);
        }

        if (!state.refreshToken) {
            state.refreshToken = bootstrapRefreshToken;
        }
        LLMClient.#oauthStates.set(cacheKey, state);
        return state;
    }

    static #saveOAuthState(cacheKey, bootstrapRefreshToken, state) {
        const cachePath = LLMClient.#getOAuthCachePath(cacheKey);
        const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
        const payload = {
            accessToken: state.accessToken || '',
            refreshToken: state.refreshToken || bootstrapRefreshToken,
            expiresAt: Number(state.expiresAt) || 0,
            expiresIn: Number(state.expiresIn) || 0,
            tokenType: state.tokenType || 'Bearer',
            scope: state.scope || ''
        };
        fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
        try {
            fs.chmodSync(tmpPath, 0o600);
        } catch (_) {
            // Non-POSIX filesystems may ignore chmod after creation.
        }
        fs.renameSync(tmpPath, cachePath);
        LLMClient.#oauthStates.set(cacheKey, payload);
    }

    static #invalidateOAuthAccessToken(oauthConfig) {
        if (!oauthConfig?.refreshToken || !oauthConfig?.tokenUrl) {
            return;
        }
        const cacheKey = LLMClient.#getOAuthCacheKey(oauthConfig);
        const state = LLMClient.#loadOAuthState(cacheKey, oauthConfig.refreshToken);
        const invalidated = {
            ...state,
            accessToken: '',
            expiresAt: 0
        };
        LLMClient.#saveOAuthState(cacheKey, oauthConfig.refreshToken, invalidated);
    }

    static #isOAuthStateFresh(state) {
        if (!state?.accessToken) {
            return false;
        }
        const expiresAt = Number(state.expiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= 0) {
            return false;
        }
        const expiresIn = Number(state.expiresIn);
        const thresholdSeconds = Number.isFinite(expiresIn) && expiresIn > 0
            ? Math.max(OAUTH_REFRESH_THRESHOLD_SECONDS, expiresIn * 0.5)
            : OAUTH_REFRESH_THRESHOLD_SECONDS;
        return expiresAt - Date.now() >= thresholdSeconds * 1000;
    }

    static async #refreshOAuthState(oauthConfig, currentState, effectiveHeaders = {}) {
        const refreshToken = currentState?.refreshToken || oauthConfig?.refreshToken;
        if (!refreshToken) {
            throw new Error('OAuth refresh token is missing.');
        }

        const data = new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: refreshToken
        });
        if (oauthConfig?.clientId) {
            data.set('client_id', oauthConfig.clientId);
        }
        const authHeaders = {
            ...LLMClient.#buildOAuthRefreshHeaders(effectiveHeaders)
        };

        let response;
        try {
            response = await axios.post(
                oauthConfig.tokenUrl,
                data.toString(),
                {
                    headers: authHeaders,
                    timeout: 30000,
                    validateStatus: () => true
                }
            );
        } catch (error) {
            throw new Error(`OAuth token refresh request failed: ${error.message}`);
        }

        const payload = typeof response.data === 'string'
            ? (() => {
                try {
                    return JSON.parse(response.data);
                } catch (_) {
                    return {};
                }
            })()
            : (response.data || {});

        if (response.status === 401 || response.status === 403) {
            const detail = typeof payload.error_description === 'string' && payload.error_description.trim()
                ? `: ${payload.error_description.trim()}`
                : '';
            throw new Error(`OAuth credentials rejected (HTTP ${response.status})${detail}`);
        }
        if (response.status !== 200) {
            const detail = typeof payload.error_description === 'string' && payload.error_description.trim()
                ? `: ${payload.error_description.trim()}`
                : '';
            throw new Error(`OAuth token refresh failed (HTTP ${response.status})${detail}`);
        }
        if (!payload || typeof payload.access_token !== 'string' || !payload.access_token.trim()) {
            throw new Error('OAuth token refresh response did not include an access token.');
        }

        const expiresIn = Number(payload.expires_in) || 0;
        return {
            accessToken: payload.access_token.trim(),
            refreshToken: typeof payload.refresh_token === 'string' && payload.refresh_token.trim()
                ? payload.refresh_token.trim()
                : refreshToken,
            expiresAt: expiresIn > 0 ? Date.now() + (expiresIn * 1000) : 0,
            expiresIn,
            tokenType: typeof payload.token_type === 'string' && payload.token_type.trim()
                ? payload.token_type.trim()
                : 'Bearer',
            scope: typeof payload.scope === 'string' ? payload.scope : ''
        };
    }

    static async #resolveOAuthAccessToken(oauthConfig, effectiveHeaders = {}) {
        const cacheKey = LLMClient.#getOAuthCacheKey(oauthConfig);
        const currentState = LLMClient.#loadOAuthState(cacheKey, oauthConfig.refreshToken);
        if (LLMClient.#isOAuthStateFresh(currentState)) {
            return currentState.accessToken;
        }

        const existingRefresh = LLMClient.#oauthRefreshPromises.get(cacheKey);
        if (existingRefresh) {
            return existingRefresh;
        }

        const refreshPromise = (async () => {
            const latestState = LLMClient.#loadOAuthState(cacheKey, oauthConfig.refreshToken);
            if (LLMClient.#isOAuthStateFresh(latestState)) {
                return latestState.accessToken;
            }
            const refreshed = await LLMClient.#refreshOAuthState(
                oauthConfig,
                latestState,
                effectiveHeaders
            );
            LLMClient.#saveOAuthState(cacheKey, oauthConfig.refreshToken, refreshed);
            return refreshed.accessToken;
        })();

        LLMClient.#oauthRefreshPromises.set(cacheKey, refreshPromise);
        try {
            return await refreshPromise;
        } finally {
            LLMClient.#oauthRefreshPromises.delete(cacheKey);
        }
    }

    static #ensureSemaphore(key, maxConcurrent, log = null) {
        const limit = Number.isInteger(maxConcurrent) && maxConcurrent > 0
            ? maxConcurrent
            : 1;
        const resolvedKey = key || 'default';
        const logFn = typeof log === 'function' ? log : null;
        const existing = LLMClient.#semaphores.get(resolvedKey);
        if (!existing) {
            const sem = new Semaphore(limit);
            LLMClient.#semaphores.set(resolvedKey, sem);
            if (logFn) {
                logFn(`🔒 LLMClient semaphore initialized for ${resolvedKey} with maxConcurrent=${limit}`);
            }
            return sem;
        }
        if (LLMClient.#semaphoreLimit !== limit) {
            LLMClient.#semaphoreLimit = limit;
            existing.setLimit(limit);
            if (logFn) {
                logFn(`🔒 LLMClient semaphore limit updated for ${resolvedKey} to maxConcurrent=${limit}`);
            }
        }
        return existing;
    }

    static #ensureAllModelsSemaphore(log = null) {
        const limit = LLMClient.resolveMaxConcurrentAllModels();
        if (limit === null) {
            return null;
        }
        const logFn = typeof log === 'function' ? log : null;
        if (!LLMClient.#allModelsSemaphore) {
            LLMClient.#allModelsSemaphore = new Semaphore(limit);
            LLMClient.#allModelsSemaphoreLimit = limit;
            if (logFn) {
                logFn(`🔒 LLMClient all-model semaphore initialized with maxConcurrent=${limit}`);
            }
            return LLMClient.#allModelsSemaphore;
        }
        if (LLMClient.#allModelsSemaphoreLimit !== limit) {
            LLMClient.#allModelsSemaphoreLimit = limit;
            LLMClient.#allModelsSemaphore.setLimit(limit);
            if (logFn) {
                logFn(`🔒 LLMClient all-model semaphore limit updated to maxConcurrent=${limit}`);
            }
        }
        return LLMClient.#allModelsSemaphore;
    }

    static async #beginPromptQueueReservationRequest(reservation, signal = null) {
        if (reservation === null || reservation === undefined) {
            return null;
        }
        if ((typeof reservation !== 'object' && typeof reservation !== 'function') || !reservation) {
            throw new Error('queueReservation must be created by LLMClient.withPromptQueueReservation().');
        }
        const state = LLMClient.#promptQueueReservationStates.get(reservation);
        if (!state || state.released) {
            throw new Error('queueReservation is invalid or has already been released.');
        }
        if (state.cancelled) {
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
        if (state.yielded) throw new Error('Cannot use a prompt queue reservation while it is yielded for user input.');
        const inheritsOwner = LLMClient.#promptQueueReservationContext.getStore() === reservation;
        if (!inheritsOwner && (state.requestSemaphore.current || state.requestSemaphore.queue.length)) {
            throw new Error('A prompt queue reservation cannot be used by concurrent chatCompletion requests.');
        }
        const permit = await state.requestSemaphore.acquire({ signal });
        if (state.cancelled) {
            state.requestSemaphore.release(permit);
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
        state.requestPermit = permit;
        state.activeRequest = true;
        return state;
    }

    static #endPromptQueueReservationRequest(state) {
        if (state) {
            state.activeRequest = false;
            state.requestSemaphore.release(state.requestPermit);
            state.requestPermit = null;
        }
    }

    static async #retainPromptQueueReservationCompletionCassettePermit(state, signal = null) {
        if (!state) {
            throw new Error('Prompt queue reservation state is required for cassette serialization.');
        }
        if (state.completionCassettePermit) {
            return;
        }
        if (state.cancelled) {
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
        state.completionCassettePermit = await LLMClient.#completionCassetteSemaphore.acquire({ signal });
        if (state.cancelled) {
            LLMClient.#completionCassetteSemaphore.release(state.completionCassettePermit);
            state.completionCassettePermit = null;
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
    }

    static async #retainPromptQueueReservationPermits(state, {
        semaphore,
        semaphoreKey,
        allModelsSemaphore,
        background = false,
        signal = null
    } = {}) {
        if (!state) {
            throw new Error('Prompt queue reservation state is required.');
        }
        if (!semaphore || typeof semaphore.acquire !== 'function' || typeof semaphore.release !== 'function') {
            throw new Error('Prompt queue reservation requires a valid model semaphore.');
        }
        if (state.cancelled) {
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
        if (state.acquired && state.allModelsSemaphore !== allModelsSemaphore) {
            throw new Error('Prompt queue reservation cannot change the all-model concurrency configuration while active.');
        }
        const isBackground = state.acquired ? state.background : Boolean(background);
        if (state.semaphore && (state.semaphore !== semaphore || state.semaphoreKey !== semaphoreKey)) {
            // Keep the logical all-model slot, but never hold one model while
            // awaiting another: two nested programs may exchange model targets.
            state.semaphore.release(state.semaphorePermit);
            state.semaphore = null;
            state.semaphoreKey = null;
            state.semaphorePermit = null;
        }
        const missingModel = !state.semaphore;
        const missingGlobal = allModelsSemaphore && !state.allModelsSemaphorePermit;
        const semaphores = [
            ...(missingModel ? [semaphore] : []),
            ...(missingGlobal ? [allModelsSemaphore] : [])
        ];
        const permits = await Semaphore.acquireAll(semaphores, { background: isBackground, signal });
        if (state.cancelled) {
            semaphores.forEach((entry, index) => entry.release(permits[index]));
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
        let index = 0;
        if (missingModel) {
            state.semaphore = semaphore;
            state.semaphoreKey = semaphoreKey;
            state.semaphorePermit = permits[index++];
        }
        if (missingGlobal) state.allModelsSemaphorePermit = permits[index];
        state.acquired = true;
        state.allModelsSemaphore = allModelsSemaphore;
        state.background = isBackground;
    }

    static #releasePromptQueueReservation(state) {
        if (!state || state.released) {
            return;
        }
        if (state.activeRequest) {
            throw new Error('Cannot release a prompt queue reservation while chatCompletion is still active.');
        }
        state.released = true;
        if (state.acquired) {
            if (state.allModelsSemaphore) {
                state.allModelsSemaphore.release(state.allModelsSemaphorePermit);
            }
            if (state.semaphore) state.semaphore.release(state.semaphorePermit);
            state.acquired = false;
        }
        if (state.completionCassettePermit) {
            LLMClient.#completionCassetteSemaphore.release(state.completionCassettePermit);
            state.completionCassettePermit = null;
        }
    }

    static #promptExecutionContexts() {
        return [
            LLMClient.#promptQueueReservationContext,
            LLMClient.#promptQueueRequestContext,
            LLMClient.#promptProgressGroupContext,
            LLMClient.#tinyBrainToolSchemaContext,
            LLMClient.#tinyBrainXmlRepetitionContext,
            LLMClient.#xmlOutputContext
        ];
    }

    static #runPromptExecutionScope(stores, callback) {
        if (typeof callback !== 'function') {
            throw new TypeError('Prompt execution scope requires a callback.');
        }
        const contexts = LLMClient.#promptExecutionContexts();
        const run = index => index === contexts.length
            ? callback()
            : contexts[index].run(stores[index], () => run(index + 1));
        return run(0);
    }

    static withDetachedPromptScope(callback) {
        // Independent deferred work must queue normally, rather than borrowing
        // the reservation or UI/tool state of whichever caller scheduled it.
        // This changes async inheritance only; the parent's permits stay held.
        return LLMClient.#runPromptExecutionScope([null, null, null, null, null, null], callback);
    }

    static capturePromptExecutionScope() {
        const stores = LLMClient.#promptExecutionContexts().map(context => context.getStore() ?? null);
        const requireCapturedScope = scope => {
            const captured = LLMClient.#capturedPromptExecutionScopes.get(scope);
            if (!captured) throw new TypeError('Expected a native captured prompt execution scope.');
            return captured;
        };
        const scope = Object.freeze({
            isCompatibleWith(other) {
                const otherStores = requireCapturedScope(other);
                return stores.every((store, index) => store === otherStores[index]);
            },
            run(callback) {
                const captured = requireCapturedScope(scope);
                const reservation = captured[0];
                if (reservation) {
                    const state = LLMClient.#promptQueueReservationStates.get(reservation);
                    if (!state || state.released) throw new Error('Captured prompt execution scope has a released queue reservation.');
                    if (state.cancelled) throw LLMClient.#createPromptCancellationError(state.cancellationReason);
                    if (state.yielded) throw new Error('Captured prompt execution scope has a yielded queue reservation.');
                }
                return LLMClient.#runPromptExecutionScope(captured, callback);
            }
        });
        LLMClient.#capturedPromptExecutionScopes.set(scope, stores);
        return scope;
    }

    static async withPromptQueueReservation(callback) {
        if (typeof callback !== 'function') {
            throw new Error('withPromptQueueReservation requires an async callback.');
        }
        const inherited = LLMClient.#promptQueueReservationContext.getStore();
        if (inherited) {
            const inheritedState = LLMClient.#promptQueueReservationStates.get(inherited);
            if (!inheritedState || inheritedState.released) {
                throw new Error('Inherited prompt queue reservation has already been released.');
            }
            if (inheritedState.cancelled) throw LLMClient.#createPromptCancellationError(inheritedState.cancellationReason);
            return await callback(inherited);
        }
        const reservation = Object.freeze({});
        const state = {
            acquired: false,
            activeRequest: false,
            yielded: false,
            released: false,
            semaphore: null,
            semaphoreKey: null,
            semaphorePermit: null,
            allModelsSemaphore: null,
            allModelsSemaphorePermit: null,
            completionCassettePermit: null,
            background: false,
            cancelled: false,
            cancellationReason: null,
            cancellationController: new AbortController(),
            requestSemaphore: new Semaphore(1),
            requestPermit: null,
            requests: new Set()
        };
        LLMClient.#promptQueueReservationStates.set(reservation, state);
        LLMClient.#activePromptQueueReservationStates.add(state);
        let result;
        let failure = null;
        try {
            result = await callback(reservation);
        } catch (error) {
            failure = error;
            state.cancelled = true;
            state.cancellationReason = error?.message || 'Owning prompt failed.';
            state.cancellationController.abort(error);
        } finally {
            try {
                // Promise.all may reject before its other owned children settle.
                // Abort only this owner's children and drain them before releasing
                // its slots, preserving the original callback failure.
                while (state.requests.size) {
                    const outcomes = await Promise.allSettled([...state.requests]);
                    if (!failure) failure = outcomes.find(outcome => outcome.status === 'rejected')?.reason || null;
                }
                LLMClient.#releasePromptQueueReservation(state);
            } finally {
                LLMClient.#activePromptQueueReservationStates.delete(state);
            }
        }
        if (failure) throw failure;
        return result;
    }

    static async withPromptQueueReservationNested(reservation, callback) {
        if (typeof callback !== 'function') {
            throw new Error('withPromptQueueReservationNested requires an async callback.');
        }
        const state = reservation && LLMClient.#promptQueueReservationStates.get(reservation);
        if (!state || state.released) throw new Error('Nested prompt work requires an active queue reservation.');
        if (LLMClient.#promptQueueRequestContext.getStore() === reservation) {
            throw new Error('Cannot start nested prompt work from an active chatCompletion callback. Await the completion first.');
        }
        if (state.yielded) throw new Error('Cannot start nested prompt work while its queue reservation is yielded.');
        if (state.cancelled) throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        let result;
        let failure = null;
        try {
            result = await LLMClient.#promptQueueReservationContext.run(reservation, callback);
        } catch (error) {
            failure = error;
        }
        // A parser can catch this error and retry before the root owner ends.
        // Finish sibling requests before returning control to that next stage.
        while (state.requests.size) {
            const outcomes = await Promise.allSettled([...state.requests]);
            if (!failure) failure = outcomes.find(outcome => outcome.status === 'rejected')?.reason || null;
        }
        if (failure) throw failure;
        return result;
    }

    static hasPromptQueueReservation() {
        const reservation = LLMClient.#promptQueueReservationContext.getStore();
        const state = reservation && LLMClient.#promptQueueReservationStates.get(reservation);
        return Boolean(state && !state.released && !state.yielded);
    }

    static async withPromptQueueReservationYield(reservation, callback) {
        if (typeof callback !== 'function') {
            throw new Error('withPromptQueueReservationYield requires an async callback.');
        }
        if ((typeof reservation !== 'object' && typeof reservation !== 'function') || !reservation) {
            throw new Error('withPromptQueueReservationYield requires a queue reservation.');
        }
        const state = LLMClient.#promptQueueReservationStates.get(reservation);
        if (!state || state.released) {
            throw new Error('Cannot yield an invalid or released prompt queue reservation.');
        }
        if (state.activeRequest) {
            throw new Error('Cannot yield a prompt queue reservation while chatCompletion is active.');
        }
        if (state.yielded) {
            throw new Error('Cannot yield a prompt queue reservation recursively.');
        }
        if (state.cancelled) {
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }
        if (!state.acquired && !state.completionCassettePermit) {
            return await LLMClient.#promptQueueReservationContext.run(null, callback);
        }

        const retained = {
            semaphore: state.semaphore,
            semaphoreKey: state.semaphoreKey,
            allModelsSemaphore: state.allModelsSemaphore,
            completionCassette: Boolean(state.completionCassettePermit),
            background: state.background
        };
        state.yielded = true;
        if (state.allModelsSemaphore) {
            state.allModelsSemaphore.release(state.allModelsSemaphorePermit);
        }
        if (state.semaphore) {
            state.semaphore.release(state.semaphorePermit);
        }
        if (state.completionCassettePermit) {
            LLMClient.#completionCassetteSemaphore.release(state.completionCassettePermit);
            state.completionCassettePermit = null;
        }
        state.acquired = false;
        state.semaphorePermit = null;
        state.allModelsSemaphorePermit = null;

        let callbackResult;
        let callbackError = null;
        try {
            callbackResult = await LLMClient.#promptQueueReservationContext.run(null, callback);
        } catch (error) {
            callbackError = error;
        }

        if (state.cancelled) {
            state.yielded = false;
            throw LLMClient.#createPromptCancellationError(state.cancellationReason);
        }

        let reacquireError = null;
        let semaphorePermit = null;
        let allModelsSemaphorePermit = null;
        let completionCassettePermit = null;
        try {
            const signal = state.cancellationController.signal;
            if (retained.completionCassette) {
                completionCassettePermit = await LLMClient.#completionCassetteSemaphore.acquire({ front: true, signal });
            }
            const semaphores = [retained.semaphore, retained.allModelsSemaphore].filter(Boolean);
            const permits = await Semaphore.acquireAll(semaphores, { background: retained.background, front: true, signal });
            if (retained.semaphore) semaphorePermit = permits[0];
            if (retained.allModelsSemaphore) allModelsSemaphorePermit = permits[retained.semaphore ? 1 : 0];
            state.acquired = Boolean(retained.semaphore || retained.allModelsSemaphore);
            state.semaphore = retained.semaphore;
            state.semaphoreKey = retained.semaphoreKey;
            state.semaphorePermit = semaphorePermit;
            state.allModelsSemaphore = retained.allModelsSemaphore;
            state.allModelsSemaphorePermit = allModelsSemaphorePermit;
            state.completionCassettePermit = completionCassettePermit;
            state.background = retained.background;
        } catch (error) {
            reacquireError = error;
            if (allModelsSemaphorePermit && retained.allModelsSemaphore) {
                retained.allModelsSemaphore.release(allModelsSemaphorePermit);
            }
            if (semaphorePermit) {
                retained.semaphore.release(semaphorePermit);
            }
            if (completionCassettePermit) {
                LLMClient.#completionCassetteSemaphore.release(completionCassettePermit);
            }
        } finally {
            state.yielded = false;
        }

        if (callbackError && reacquireError) {
            throw new AggregateError(
                [callbackError, reacquireError],
                'Prompt queue reservation work failed and its permits could not be reacquired.'
            );
        }
        if (reacquireError) {
            throw reacquireError;
        }
        if (callbackError) {
            throw callbackError;
        }
        return callbackResult;
    }

    static async withExclusiveModelLifecycle(callback) {
        if (typeof callback !== 'function') {
            throw new Error('withExclusiveModelLifecycle requires an async callback.');
        }
        const inherited = LLMClient.#exclusiveModelLifecycleContext.getStore();
        if (inherited?.active === true) {
            return callback();
        }
        const release = await LLMClient.#modelLifecycleGate.acquireExclusive();
        const owner = { active: true };
        try {
            return await LLMClient.#exclusiveModelLifecycleContext.run(owner, callback);
        } finally {
            owner.active = false;
            release();
        }
    }

    static hasExclusiveModelLifecycle() {
        return LLMClient.#exclusiveModelLifecycleContext.getStore()?.active === true;
    }

    /** Retain one native lifecycle admission across a complete bounded side conversation. */
    static async withProtectedStrataWorkflow(callback) {
        if (typeof callback !== 'function') throw new TypeError('withProtectedStrataWorkflow requires a callback.');
        const inherited = LLMClient.#protectedStrataWorkflowContext.getStore();
        if (inherited?.active) return callback();
        const currentOwner = LLMClient.#exclusiveModelLifecycleContext.getStore();
        const ownsLifecycleOwner = currentOwner?.active !== true;
        const owner = ownsLifecycleOwner ? { active: false } : currentOwner;
        const scope = { active: true, release: null, cache: null, savedSession: null };
        return LLMClient.#exclusiveModelLifecycleContext.run(owner, () =>
            LLMClient.#protectedStrataWorkflowContext.run(scope, async () => {
                let result;
                const errors = [];
                try { result = await callback(); }
                catch (error) { errors.push(error); }
                if (scope.cache?.hasSavedSnapshot) {
                    try {
                        await scope.cache.restore();
                        LLMClient.#heldStrataSession = scope.savedSession;
                        LLMClient.#lastCanonicalStrataSession = scope.savedSession;
                    } catch (error) {
                        if (StrataImageContextCache.isRecoverableError(error)) {
                            LLMClient.recoverStrataCacheFailure(error, { phase: 'restore' });
                        } else {
                            LLMClient.#heldStrataSession = { kind: 'cold' };
                            LLMClient.#lastCanonicalStrataSession = null;
                            errors.push(error);
                        }
                    }
                }
                scope.active = false;
                if (ownsLifecycleOwner) owner.active = false;
                scope.release?.();
                if (errors.length > 1) {
                    throw new AggregateError(errors, 'Strata side workflow and native session recovery both failed.');
                }
                if (errors.length) throw errors[0];
                return result;
            }));
    }

    static hasProtectedStrataSnapshot() {
        const scope = LLMClient.#protectedStrataWorkflowContext.getStore();
        return scope?.active === true && scope.cache?.hasSavedSnapshot === true;
    }

    /** Retain the diagnostic, abandon only cache bookkeeping and keep the request running. */
    static recoverStrataCacheFailure(error, { phase = 'session', metadataLabel = 'strata_cache' } = {}) {
        if (!StrataImageContextCache.isRecoverableError(error)) throw error;
        const scope = LLMClient.#protectedStrataWorkflowContext.getStore();
        if (scope?.active) {
            scope.cache = null;
            scope.savedSession = null;
        }
        LLMClient.#heldStrataSession = { kind: 'cold' };
        LLMClient.#lastCanonicalStrataSession = null;
        const diagnostic = PromptFailureReporter.reportRecoverable(error, { metadataLabel, kind: 'cache' });
        console.error(`Strata context cache ${phase} failed; continuing with a cache miss:\n${diagnostic.stack}`);
        return diagnostic;
    }

    static #isTrackedStrataAttempt(attemptRuntime) {
        if (!attemptRuntime || attemptRuntime.adamantSlotsEndpoint
            || LLMClient.#isCliBridgeBackend(attemptRuntime.backend)) return false;
        const capability = LLMClient.resolveSharedPrefixCacheConfiguration(attemptRuntime.aiConfig);
        if (capability?.provider === 'adamant') return false;
        return capability?.endpoint === attemptRuntime.resolvedEndpoint
            || LLMClient.#heldStrataSession?.endpoint === attemptRuntime.resolvedEndpoint
            || LLMClient.#lastCanonicalStrataSession?.endpoint === attemptRuntime.resolvedEndpoint;
    }

    static #abandonUnverifiedStrataSession(reason) {
        const warningKey = `${LLMClient.#heldStrataSession.endpoint || ''}:${reason}`;
        LLMClient.#heldStrataSession = { kind: 'cold' };
        LLMClient.#lastCanonicalStrataSession = null;
        if (!LLMClient.#strataCacheAbandonmentWarnings.has(warningKey)) {
            LLMClient.#strataCacheAbandonmentWarnings.add(warningKey);
            console.warn(`Strata cache provenance unavailable (${reason}); accepting a cache miss because ai.strata_cache_guard is false.`);
        }
    }

    static #handleStrataProvenanceFailure(aiConfig, reason, message) {
        if (resolveStrataCacheGuard(aiConfig)) {
            LLMClient.recoverStrataCacheFailure(StrataImageContextCache.cacheError(new Error(message)), {
                phase: 'provenance'
            });
        } else LLMClient.#abandonUnverifiedStrataSession(reason);
    }

    static #markStrataTransportStarted(attemptRuntime, recoveryOwner) {
        if (LLMClient.#isTrackedStrataAttempt(attemptRuntime)) {
            const canonicalIdentity = LLMClient.#canonicalStrataIdentity(attemptRuntime);
            const runtimeContext = Globals.getTurnPromptContext();
            LLMClient.#heldStrataSession = {
                kind: 'unknown', endpoint: attemptRuntime.resolvedEndpoint,
                model: attemptRuntime.resolvedModel,
                recoveryOwner,
                recoveryScope: LLMClient.#protectedStrataWorkflowContext.getStore(),
                runtimeContext,
                canonical: Boolean(canonicalIdentity),
                runtimeGeneration: canonicalIdentity?.runtimeGeneration ?? runtimeContext?.runtimeGeneration ?? null,
                compatibility: LLMClient.#strataTransportCompatibility(attemptRuntime),
                intentionalContinuation: false
            };
        }
    }

    static #markStrataControlledContinuation(recoveryOwner) {
        const held = LLMClient.#heldStrataSession;
        const scope = LLMClient.#protectedStrataWorkflowContext.getStore();
        if (held.kind === 'unknown' && scope?.active
            && held.recoveryOwner === recoveryOwner && held.recoveryScope === scope) {
            // This receipt belongs only to a validated native continuation. The
            // next real dispatch replaces it, so a later failed transport does
            // not inherit permission to resume an ambiguous held session.
            held.intentionalContinuation = true;
        }
    }

    static #canonicalStrataIdentity(attemptRuntime) {
        const base = attemptRuntime?.effectiveBaseContext;
        const payload = attemptRuntime?.payload;
        const pin = payload?.strata_prefix;
        if (!base || !pin || !Number.isSafeInteger(pin.message) || pin.message < 0
            || !Number.isSafeInteger(pin.chars) || pin.chars <= 0
            || typeof base.generationPrefix !== 'string'
            || !base.generationPrefix.endsWith(`</contextUpdate>\n${BASE_CONTEXT_END_MARKER}`)
            || !((typeof base.runtimeGeneration === 'number'
                && Number.isSafeInteger(base.runtimeGeneration) && base.runtimeGeneration >= 0)
                || (typeof base.runtimeGeneration === 'string' && base.runtimeGeneration.trim()))
            || typeof base.turnToken !== 'string' || !base.turnToken.trim()
            || !Number.isSafeInteger(base.revision) || base.revision < 0) return null;
        const beforeEndMarker = base.generationPrefix.slice(0, -BASE_CONTEXT_END_MARKER.length);
        const markers = [STABLE_CONTEXT_MESSAGE_BOUNDARY_MARKER,
            BASE_CONTEXT_SECTION_MESSAGE_BOUNDARY_MARKER, RECENT_STORY_MESSAGE_BOUNDARY_MARKER];
        let finalBoundaryEnd = 0;
        for (const marker of markers) {
            const index = beforeEndMarker.lastIndexOf(marker);
            if (index >= 0 && index + marker.length > finalBoundaryEnd) finalBoundaryEnd = index + marker.length;
        }
        const finalBaseMessage = beforeEndMarker.slice(finalBoundaryEnd);
        const close = '</contextUpdate>\n';
        const pinned = payload.messages?.[pin.message];
        if (!finalBaseMessage.endsWith(close) || pinned?.role !== 'user'
            || pinned.content !== finalBaseMessage
            || pin.message >= payload.messages.length - 1
            || pin.chars !== Array.from(finalBaseMessage.slice(0, -close.length)).length) return null;
        return { runtimeGeneration: base.runtimeGeneration };
    }

    static #strataTransportCompatibility(attemptRuntime) {
        const payload = attemptRuntime.payload;
        return createHash('sha256').update(JSON.stringify({
            model: attemptRuntime.resolvedModel,
            endpoint: attemptRuntime.resolvedEndpoint,
            tools: payload?.tools ?? null,
            functions: payload?.functions ?? null,
            tool_choice: payload?.tool_choice ?? null,
            function_call: payload?.function_call ?? null,
            parallel_tool_calls: payload?.parallel_tool_calls ?? null,
            chat_template_kwargs: payload?.chat_template_kwargs ?? null,
            system: payload?.messages?.filter(message => message?.role === 'system') ?? []
        })).digest('hex');
    }

    static #markStrataTransportCompleted(attemptRuntime, metadataLabel) {
        if (!LLMClient.#isTrackedStrataAttempt(attemptRuntime)) return;
        const handoff = resolveImageGenerationHandoff(attemptRuntime.aiConfig);
        const runtimeTarget = handoff?.mode === 'elastic' && handoff.context_cache_directory
            ? resolveStrataRuntimeConfiguration(attemptRuntime.aiConfig) : null;
        const managedRuntime = LLMClient.#managedStrataRuntimeHandler;
        const capturedOwnership = attemptRuntime.managedStrataOwnership;
        const cacheTarget = runtimeTarget && typeof managedRuntime === 'function'
            && capturedOwnership?.ownerId && capturedOwnership?.instanceId
            && Number.isSafeInteger(capturedOwnership.hostPid)
            && Number.isSafeInteger(capturedOwnership.apiStarted) ? {
            endpoint: attemptRuntime.resolvedEndpoint,
            model: attemptRuntime.resolvedModel,
            headers: { ...attemptRuntime.baseAxiosOptions.headers },
            contextCacheDirectory: handoff.context_cache_directory,
            ensureRuntimeReady: async ({ signal = null } = {}) => {
                const ownership = await managedRuntime({
                    target: runtimeTarget, endpoint: attemptRuntime.resolvedEndpoint,
                    model: attemptRuntime.resolvedModel, signal
                });
                if (['ownerId', 'instanceId', 'hostPid', 'apiStarted'].some(key =>
                    ownership?.[key] !== capturedOwnership[key])) {
                    throw new Error('Managed Strata owner/instance/API start changed after the canonical session was held.');
                }
                return ownership;
            }
        } : null;
        const canonicalIdentity = LLMClient.#canonicalStrataIdentity(attemptRuntime);
        const held = {
            kind: 'held', endpoint: attemptRuntime.resolvedEndpoint,
            model: attemptRuntime.resolvedModel,
            metadataLabel,
            cacheTarget,
            canonical: Boolean(canonicalIdentity),
            runtimeGeneration: canonicalIdentity?.runtimeGeneration ?? null,
            compatibility: LLMClient.#strataTransportCompatibility(attemptRuntime)
        };
        LLMClient.#heldStrataSession = held;
        if (held.canonical) LLMClient.#lastCanonicalStrataSession = held;
    }

    static async #admitProtectedStrataAttempt(attemptRuntime, signal, recoveryOwner,
        { requiresExclusive = false } = {}) {
        const inheritedExclusive = LLMClient.hasExclusiveModelLifecycle();
        let exclusive = inheritedExclusive || requiresExclusive;
        let release = inheritedExclusive ? null : (exclusive
            ? await LLMClient.#modelLifecycleGate.acquireExclusive({ signal })
            : await LLMClient.#modelLifecycleGate.acquireShared({ signal }));
        try {
            while (true) {
                const scope = LLMClient.#protectedStrataWorkflowContext.getStore();
                if (!scope?.active || scope.cache?.hasSavedSnapshot || attemptRuntime.adamantSlotsEndpoint
                    || LLMClient.#isCliBridgeBackend(attemptRuntime.backend)) return release;
                const strata = LLMClient.resolveSharedPrefixCacheConfiguration(attemptRuntime.aiConfig);
                if (strata?.provider === 'adamant') return release;
                const held = LLMClient.#heldStrataSession;
                const endpoint = attemptRuntime.resolvedEndpoint;
                const canonicalIdentity = LLMClient.#canonicalStrataIdentity(attemptRuntime);
                const compatibleBase = Boolean(canonicalIdentity);
                const compatibility = LLMClient.#strataTransportCompatibility(attemptRuntime);
                const knownEndpoint = held.endpoint || LLMClient.#lastCanonicalStrataSession?.endpoint;
                if (held.kind === 'held' && held.canonical
                    && (held.model !== attemptRuntime.resolvedModel || held.endpoint !== endpoint)
                    && LLMClient.resolveUnloadModelOnSwitch()) {
                    LLMClient.#handleStrataProvenanceFailure(attemptRuntime.aiConfig, 'model or endpoint switch',
                        'A model or endpoint switch could displace the protected Strata session; native restoration requires the original owned model to remain loaded.');
                    return release;
                }
                if ((endpoint !== strata?.endpoint && endpoint !== knownEndpoint)
                    || (held.kind === 'cold' && compatibleBase)
                    || (held.kind === 'held' && held.canonical && compatibleBase
                    && held.endpoint === endpoint && held.model === attemptRuntime.resolvedModel
                    && held.runtimeGeneration === canonicalIdentity.runtimeGeneration
                    && held.compatibility === compatibility)) return release;
                if (held.kind === 'held' && held.endpoint !== endpoint) {
                    // Independent endpoints leave Strata's held session alone. Switching
                    // a managed model/instance is handled only by its own explicit owner.
                    if (LLMClient.resolveUnloadModelOnSwitch()) {
                        LLMClient.#handleStrataProvenanceFailure(attemptRuntime.aiConfig, 'model switch',
                            'Cannot preserve the protected Strata canonical session across this model switch.');
                    }
                    return release;
                }
                if (held.kind === 'held' && held.canonical && held.model !== attemptRuntime.resolvedModel) {
                    LLMClient.#handleStrataProvenanceFailure(attemptRuntime.aiConfig, 'loaded model switch',
                        'Cannot protect the canonical Strata session while changing its loaded model.');
                    return release;
                }
                if (held.kind === 'unknown') {
                    // A validated native continuation may resume its own partial
                    // canonical or no-base conversation. Owner identity alone
                    // never admits a retry after an actual failed transport.
                    const runtimeContext = Globals.getTurnPromptContext();
                    if (held.intentionalContinuation === true
                        && held.recoveryOwner === recoveryOwner && held.recoveryScope === scope
                        && held.runtimeContext === runtimeContext
                        && held.canonical === compatibleBase
                        && held.runtimeGeneration === (canonicalIdentity?.runtimeGeneration ?? runtimeContext?.runtimeGeneration ?? null)
                        && held.endpoint === endpoint && held.model === attemptRuntime.resolvedModel
                        && held.compatibility === compatibility) return release;
                    LLMClient.#handleStrataProvenanceFailure(attemptRuntime.aiConfig, 'failed transport',
                        'Strata held-session provenance is unknown after a failed transport; continuing without preserving its cached session.');
                    return release;
                }
                if (held.kind === 'held' && !held.canonical && LLMClient.#lastCanonicalStrataSession) {
                    LLMClient.#handleStrataProvenanceFailure(attemptRuntime.aiConfig, 'canonical session displaced',
                        'Strata canonical session was displaced before a protected workflow could save it.');
                    return release;
                }
                if (held.kind === 'held' && held.canonical) {
                    const target = held.cacheTarget;
                    let targetEndpointMatches = false;
                    if (typeof target?.endpoint === 'string') {
                        try { targetEndpointMatches = LLMClient.resolveChatEndpoint(target.endpoint) === held.endpoint; }
                        catch (_) { /* An unparseable captured target has no proven cache provenance. */ }
                    }
                    const usableTarget = target && targetEndpointMatches
                        && target.model === held.model
                        && typeof target.contextCacheDirectory === 'string' && path.isAbsolute(target.contextCacheDirectory)
                        && typeof target.ensureRuntimeReady === 'function';
                    if (!usableTarget) {
                        LLMClient.#handleStrataProvenanceFailure(attemptRuntime.aiConfig, 'no verified managed elastic cache target',
                            'Protected Strata session has no captured managed elastic cache target for its canonical endpoint/model.');
                        return release;
                    }
                }
                if (!exclusive) {
                    // Never inspect provenance while another protected owner is
                    // restoring it. Upgrade without retaining a reader lease,
                    // then reread the held session after exclusive admission.
                    release();
                    release = null;
                    release = await LLMClient.#modelLifecycleGate.acquireExclusive({ signal });
                    exclusive = true;
                    continue;
                }
                // Transfer this native admission to the bounded workflow. An
                // already retained scope may still need its first snapshot if a
                // canonical child completed after the workflow began cold.
                if (!scope.release) {
                    scope.release = release || (() => {});
                    release = null;
                    if (!inheritedExclusive) LLMClient.#exclusiveModelLifecycleContext.getStore().active = true;
                }
                try {
                    if (held.kind === 'held' && held.canonical) {
                        scope.cache = new StrataImageContextCache({ ...held.cacheTarget });
                        const snapshot = await scope.cache.save();
                        if (snapshot.saved) scope.savedSession = held;
                        else {
                            LLMClient.#heldStrataSession = { kind: 'cold' };
                            LLMClient.#lastCanonicalStrataSession = null;
                        }
                    }
                } catch (error) {
                    if (!StrataImageContextCache.isRecoverableError(error)) throw error;
                    LLMClient.recoverStrataCacheFailure(error, { phase: 'save' });
                }
                return release;
            }
        } catch (error) {
            release?.();
            throw error;
        }
    }

    /** Discard session provenance only after native world-replacement work drains. */
    static async retireStrataSessionForRuntimeReplacement() {
        return LLMClient.withExclusiveModelLifecycle(async () => {
            LLMClient.#heldStrataSession = { kind: 'cold' };
            LLMClient.#lastCanonicalStrataSession = null;
            LLMClient.#strataCacheAbandonmentWarnings.clear();
        });
    }

    static resetModelSwitchTracking() {
        LLMClient.#lastPromptModelTarget = null;
        LLMClient.#routerContextCachePaths.clear();
        LLMClient.#heldStrataSession = { kind: 'cold' };
        LLMClient.#lastCanonicalStrataSession = null;
        LLMClient.#strataCacheAbandonmentWarnings.clear();
    }

    static #trackRouterContextCacheTarget(target) {
        if (
            !target
            || target.isLocalRouter !== true
            || target.slotCacheEnabled !== true
        ) {
            return null;
        }
        const model = typeof target.model === 'string' ? target.model.trim() : '';
        const slotCacheDirectory = typeof target.slotCacheDirectory === 'string'
            ? target.slotCacheDirectory.trim()
            : '';
        if (!model || !slotCacheDirectory || !path.isAbsolute(slotCacheDirectory)) {
            throw new Error('Local llama.cpp router context-cache tracking requires a model and absolute cache directory.');
        }
        const cachePath = path.join(
            path.normalize(slotCacheDirectory),
            LlamaCppRouterClient.buildSlotCacheFilename(model)
        );
        LLMClient.#routerContextCachePaths.add(cachePath);
        return cachePath;
    }

    static resolveRouterContextCachePaths(configOverride = Globals?.config) {
        const cachePaths = new Set(LLMClient.#routerContextCachePaths);
        if (!configOverride || typeof configOverride !== 'object' || Array.isArray(configOverride)) {
            return Array.from(cachePaths).sort();
        }

        const addConfiguration = (aiConfig, modelOverride = null) => {
            if (!aiConfig || typeof aiConfig !== 'object' || Array.isArray(aiConfig)) {
                return;
            }
            if (!LLMClient.resolveRouterSlotCacheEnabled(aiConfig)) {
                return;
            }
            const startupScriptPath = typeof aiConfig.local_startup_script_path === 'string'
                ? aiConfig.local_startup_script_path.trim()
                : '';
            const model = typeof modelOverride === 'string' && modelOverride.trim()
                ? modelOverride.trim()
                : (typeof aiConfig.model === 'string' ? aiConfig.model.trim() : '');
            if (!startupScriptPath || !model) {
                return;
            }
            const slotCacheDirectory = LLMClient.resolveRouterSlotCacheDirectory(aiConfig);
            cachePaths.add(path.join(
                slotCacheDirectory,
                LlamaCppRouterClient.buildSlotCacheFilename(model)
            ));
        };

        addConfiguration(configOverride.ai);
        addConfiguration(configOverride.ai, configOverride.router_preload_model);

        const promptLabels = new Set();
        const overrideProfiles = configOverride.ai_model_overrides;
        if (overrideProfiles && typeof overrideProfiles === 'object' && !Array.isArray(overrideProfiles)) {
            for (const profile of Object.values(overrideProfiles)) {
                if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
                    continue;
                }
                for (const promptLabel of Array.isArray(profile.prompts) ? profile.prompts : []) {
                    if (typeof promptLabel === 'string' && promptLabel.trim()) {
                        promptLabels.add(promptLabel.trim());
                    }
                }
            }
        }
        for (const promptLabel of promptLabels) {
            addConfiguration(
                LLMClient.resolveEffectiveAiConfiguration(promptLabel, configOverride).aiConfig
            );
        }

        return Array.from(cachePaths).sort();
    }

    static async deleteRouterContextCacheFiles({
        configOverride = Globals?.config,
        fileSystem = fs,
        logger = console
    } = {}) {
        if (!fileSystem?.promises || typeof fileSystem.promises.unlink !== 'function') {
            throw new Error('Router context-cache cleanup requires fileSystem.promises.unlink().');
        }
        if (!logger || typeof logger.log !== 'function') {
            throw new Error('Router context-cache cleanup requires logger.log().');
        }

        const deleted = [];
        const failures = [];
        for (const cachePath of LLMClient.resolveRouterContextCachePaths(configOverride)) {
            try {
                await fileSystem.promises.unlink(cachePath);
                deleted.push(cachePath);
                LLMClient.#routerContextCachePaths.delete(cachePath);
                logger.log(`🧹 Deleted llama.cpp context cache ${cachePath}.`);
            } catch (error) {
                if (error?.code === 'ENOENT') {
                    LLMClient.#routerContextCachePaths.delete(cachePath);
                    continue;
                }
                failures.push(new Error(
                    `Failed to delete llama.cpp context cache ${cachePath}: ${error?.message || String(error)}`,
                    { cause: error }
                ));
            }
        }
        if (failures.length) {
            throw new AggregateError(
                failures,
                `Failed to delete one or more llama.cpp context cache files: ${failures.map(error => error.message).join('; ')}`
            );
        }
        return { deleted };
    }

    static deleteRouterContextCacheFilesSync({
        configOverride = Globals?.config,
        fileSystem = fs,
        logger = console
    } = {}) {
        if (!fileSystem || typeof fileSystem.unlinkSync !== 'function') {
            throw new Error('Synchronous router context-cache cleanup requires fileSystem.unlinkSync().');
        }
        if (!logger || typeof logger.log !== 'function') {
            throw new Error('Synchronous router context-cache cleanup requires logger.log().');
        }

        const deleted = [];
        const failures = [];
        for (const cachePath of LLMClient.resolveRouterContextCachePaths(configOverride)) {
            try {
                fileSystem.unlinkSync(cachePath);
                deleted.push(cachePath);
                LLMClient.#routerContextCachePaths.delete(cachePath);
                logger.log(`🧹 Deleted llama.cpp context cache ${cachePath}.`);
            } catch (error) {
                if (error?.code === 'ENOENT') {
                    LLMClient.#routerContextCachePaths.delete(cachePath);
                    continue;
                }
                failures.push(new Error(
                    `Failed to delete llama.cpp context cache ${cachePath}: ${error?.message || String(error)}`,
                    { cause: error }
                ));
            }
        }
        if (failures.length) {
            throw new AggregateError(
                failures,
                `Failed to delete one or more llama.cpp context cache files: ${failures.map(error => error.message).join('; ')}`
            );
        }
        return { deleted };
    }

    static #resolvePromptModelTarget(attemptRuntime, { required = false } = {}) {
        if (!attemptRuntime || typeof attemptRuntime !== 'object') {
            throw new Error('Prompt model target resolution requires attempt runtime data.');
        }
        if (attemptRuntime.backend !== 'openai_compatible') {
            if (required) {
                throw LLMClient.#configurationError(
                    'unload_model_on_switch requires the openai_compatible backend.'
                );
            }
            return null;
        }

        const endpoint = typeof attemptRuntime.resolvedEndpoint === 'string'
            ? attemptRuntime.resolvedEndpoint.trim()
            : '';
        const model = typeof attemptRuntime.resolvedModel === 'string'
            ? attemptRuntime.resolvedModel.trim()
            : '';
        if (!endpoint || !model) {
            if (required) {
                throw LLMClient.#configurationError(
                    'unload_model_on_switch requires a configured endpoint and model.'
                );
            }
            return null;
        }
        const routerBaseUrl = LlamaCppRouterClient.resolveRouterBaseUrl(endpoint);
        const startupScriptPath = typeof attemptRuntime.aiConfig?.local_startup_script_path === 'string'
            ? attemptRuntime.aiConfig.local_startup_script_path.trim()
            : '';
        const target = {
            key: `${routerBaseUrl}\n${model}`,
            endpoint,
            model,
            headers: {
                ...(attemptRuntime.baseAxiosOptions?.headers || {})
            },
            timeoutMs: attemptRuntime.resolvedTimeout,
            isLocalRouter: Boolean(startupScriptPath),
            slotCacheEnabled: LLMClient.resolveRouterSlotCacheEnabled(attemptRuntime.aiConfig),
            slotCacheDirectory: LLMClient.resolveRouterSlotCacheDirectory(attemptRuntime.aiConfig)
        };
        LLMClient.#trackRouterContextCacheTarget(target);
        return target;
    }

    static #recordPromptModelTarget(attemptRuntime) {
        LLMClient.#lastPromptModelTarget = LLMClient.#resolvePromptModelTarget(attemptRuntime);
    }

    static #emitRouterModelUnloadWarning({ previousTarget, currentTarget, promptLabel, cause } = {}) {
        const message = `Failed to unload llama.cpp model "${previousTarget.model}" before switching to "${currentTarget.model}". The game will continue and submit the prompt to the router anyway.`;
        const details = cause?.stack || cause?.message || String(cause);
        console.warn(`⚠️ ${message} ${details}`);
        try {
            if (!Globals?.realtimeHub || typeof Globals.realtimeHub.emit !== 'function') {
                return;
            }
            Globals.emitToClient(null, 'llama_router_unload_warning', {
                message,
                promptLabel,
                previousModel: previousTarget.model,
                currentModel: currentTarget.model,
                details
            });
        } catch (warningError) {
            console.warn(
                `⚠️ Failed to broadcast llama.cpp model-unload warning: ${warningError?.message || String(warningError)}`
            );
        }
    }

    static async #unloadPreviousPromptModelOnSwitch({ attemptRuntime, metadataLabel, log, signal = null } = {}) {
        const currentTarget = LLMClient.#resolvePromptModelTarget(attemptRuntime, { required: true });
        const previousTarget = LLMClient.#lastPromptModelTarget;
        if (!previousTarget || previousTarget.key === currentTarget.key) {
            LLMClient.#lastPromptModelTarget = currentTarget;
            return;
        }

        const promptLabel = typeof metadataLabel === 'string' && metadataLabel.trim()
            ? metadataLabel.trim()
            : 'unknown';
        const previousRouter = new LlamaCppRouterClient({
            endpoint: previousTarget.endpoint,
            model: previousTarget.model,
            headers: previousTarget.headers,
            timeoutMs: previousTarget.timeoutMs,
            slotCacheDirectory: previousTarget.slotCacheDirectory,
            signal
        });
        const switchesWithinManagedLocalRouter = previousTarget.isLocalRouter === true
            && currentTarget.isLocalRouter === true
            && LlamaCppRouterClient.resolveRouterBaseUrl(previousTarget.endpoint)
                === LlamaCppRouterClient.resolveRouterBaseUrl(currentTarget.endpoint);
        const preservesSlotCache = switchesWithinManagedLocalRouter
            && previousTarget.slotCacheEnabled === true
            && currentTarget.slotCacheEnabled === true;
        if (preservesSlotCache) {
            try {
                const previousStatus = await previousRouter.getModelStatus();
                if (previousStatus.value !== 'unloaded') {
                    const saveState = await previousRouter.saveSlotCache();
                    if (typeof log === 'function') {
                        log(
                            `🧠 Saved llama.cpp slot ${previousRouter.slotId} context for model "${previousTarget.model}" to ${saveState.cachePath}.`
                        );
                    }
                }
            } catch (error) {
                if (signal?.aborted) {
                    throw signal.reason || error;
                }
                console.warn(
                    `⚠️ Failed to save llama.cpp context cache for model "${previousTarget.model}"; continuing model switch: ${error?.message || String(error)}`
                );
            }
        }

        let unloadState;
        try {
            unloadState = await previousRouter.unloadModelIfLoaded();
        } catch (cause) {
            if (signal?.aborted) {
                throw signal.reason || cause;
            }
            LLMClient.#emitRouterModelUnloadWarning({
                previousTarget,
                currentTarget,
                promptLabel,
                cause
            });
        }

        if (unloadState && typeof log === 'function') {
            if (unloadState.unloadedByClient) {
                log(
                    `🧠 Unloaded previous llama.cpp model "${previousTarget.model}" before switching to "${currentTarget.model}".`
                );
            } else {
                log(
                    `🧠 Previous llama.cpp model "${previousTarget.model}" was already unloaded before switching to "${currentTarget.model}".`
                );
            }
        }

        if (preservesSlotCache) {
            const currentRouter = new LlamaCppRouterClient({
                endpoint: currentTarget.endpoint,
                model: currentTarget.model,
                headers: currentTarget.headers,
                timeoutMs: currentTarget.timeoutMs,
                slotCacheDirectory: currentTarget.slotCacheDirectory,
                signal
            });
            try {
                const cacheExists = await currentRouter.slotCacheFileExists();
                if (cacheExists && typeof log === 'function') {
                    log(
                        `🧠 Submitted llama.cpp slot ${currentRouter.slotId} restore for model "${currentTarget.model}"; `
                        + 'the router will load and wait for the model before restoring.'
                    );
                }
                const restoreState = await currentRouter.restoreSlotCacheIfPresent();
                if (restoreState.restored && typeof log === 'function') {
                    log(
                        `🧠 Restored llama.cpp slot ${currentRouter.slotId} context for model "${currentTarget.model}" and deleted ${restoreState.cachePath}.`
                    );
                } else if (!cacheExists && typeof log === 'function') {
                    log(
                        `🧠 No saved slot cache exists for replacement model "${currentTarget.model}"; `
                        + 'the queued prompt will let the llama.cpp router load and wait for it.'
                    );
                }
            } catch (cause) {
                if (signal?.aborted) {
                    throw signal.reason || cause;
                }
                if (cause?.slotCacheDeleteFailed === true) {
                    cause.isModelSwitchError = true;
                    throw cause;
                }
                console.warn(
                    `⚠️ Failed to restore llama.cpp context cache for model "${currentTarget.model}"; continuing without it: ${cause?.message || String(cause)}`
                );
            }
        }

        LLMClient.#lastPromptModelTarget = currentTarget;
    }

    static setComfyModelCleanupHandler(handler = null) {
        if (handler !== null && typeof handler !== 'function') {
            throw new Error('ComfyUI model cleanup handler must be a function or null.');
        }
        LLMClient.#comfyModelCleanupHandler = handler;
    }

    static setManagedLocalModelStartupHandler(handler = null) {
        if (handler !== null && typeof handler !== 'function') {
            throw new Error('Managed local model startup handler must be a function or null.');
        }
        LLMClient.#managedLocalModelStartupHandler = handler;
    }

    static setManagedLocalLlmGuard(handler = null) {
        if (handler !== null && typeof handler !== 'function') throw new TypeError('Managed local LLM guard must be a function or null.');
        LLMClient.#managedLocalLlmGuard = handler;
    }

    static setManagedStrataRuntimeHandler(handler = null) {
        if (handler !== null && typeof handler !== 'function') {
            throw new TypeError('Managed Strata readiness handler must be a function or null.');
        }
        LLMClient.#managedStrataRuntimeHandler = handler;
    }

    static async #ensureManagedStrataBeforePrompt({ attemptRuntime, metadataLabel, signal = null }) {
        const target = resolveStrataRuntimeConfiguration(attemptRuntime.aiConfig);
        if (!target) return;
        try {
            if (typeof LLMClient.#managedStrataRuntimeHandler !== 'function') {
                throw new Error('AI RPG-owned Strata is not initialized; restart the game server after configuring ownership.');
            }
            return await LLMClient.#managedStrataRuntimeHandler({
                target,
                endpoint: attemptRuntime.resolvedEndpoint,
                model: attemptRuntime.resolvedModel,
                allowRamStandby: resolveImageGenerationHandoff(attemptRuntime.aiConfig)?.mode === 'ram_standby',
                signal
            });
        } catch (cause) {
            if (signal?.aborted || LLMClient.isPromptCancellationError(cause)) throw signal?.reason || cause;
            const error = new Error(`Failed to verify AI RPG-owned Strata for prompt "${metadataLabel}": ${cause.message}`, { cause });
            error.isModelSwitchError = true;
            throw error;
        }
    }

    static async #ensureManagedLocalModelBeforePrompt({ aiConfig, metadataLabel, signal = null } = {}) {
        if (aiConfig?.terminate_during_image_generation !== true) {
            return;
        }
        const label = typeof metadataLabel === 'string' && metadataLabel.trim()
            ? metadataLabel.trim()
            : 'unknown';
        const startupScriptPath = typeof aiConfig.local_startup_script_path === 'string'
            ? aiConfig.local_startup_script_path.trim()
            : '';
        if (!startupScriptPath) {
            const error = new Error(
                `Cannot run LLM prompt "${label}": local_startup_script_path is missing while terminate_during_image_generation is enabled.`
            );
            error.isModelSwitchError = true;
            throw error;
        }
        if (typeof LLMClient.#managedLocalModelStartupHandler !== 'function') {
            const error = new Error(
                `Cannot run LLM prompt "${label}": managed local llama.cpp startup switching is not configured.`
            );
            error.isModelSwitchError = true;
            throw error;
        }
        try {
            if (signal?.aborted) {
                throw signal.reason || LLMClient.#createPromptCancellationError();
            }
            await LLMClient.#managedLocalModelStartupHandler({
                aiConfig,
                metadataLabel: label,
                startupScriptPath,
                signal
            });
            if (signal?.aborted) {
                throw signal.reason || LLMClient.#createPromptCancellationError();
            }
        } catch (cause) {
            if (signal?.aborted || LLMClient.isPromptCancellationError(cause)) {
                throw signal?.reason || cause;
            }
            const error = new Error(
                `Failed to prepare managed local llama.cpp for LLM prompt "${label}" with startup script "${startupScriptPath}": ${cause?.message || String(cause)}`,
                { cause }
            );
            error.isModelSwitchError = true;
            throw error;
        }
    }

    static async #unloadComfyModelsBeforePrompt({ aiConfig, metadataLabel, signal = null } = {}) {
        if (aiConfig?.unload_during_image_generation !== true && !resolveImageGenerationHandoff(aiConfig)) {
            return;
        }
        const label = typeof metadataLabel === 'string' && metadataLabel.trim()
            ? metadataLabel.trim()
            : 'unknown';
        if (typeof LLMClient.#comfyModelCleanupHandler !== 'function') {
            const error = new Error(
                `Cannot run LLM prompt "${label}": ComfyUI model cleanup is not configured while image model handoff is enabled.`
            );
            error.isPrePromptCleanupError = true;
            throw error;
        }
        try {
            if (signal?.aborted) {
                throw signal.reason || LLMClient.#createPromptCancellationError();
            }
            await LLMClient.#comfyModelCleanupHandler({
                aiConfig,
                metadataLabel: label,
                signal
            });
            if (signal?.aborted) {
                throw signal.reason || LLMClient.#createPromptCancellationError();
            }
        } catch (cause) {
            if (signal?.aborted || LLMClient.isPromptCancellationError(cause)) {
                throw signal?.reason || cause;
            }
            const error = new Error(
                `Failed to unload ComfyUI models before LLM prompt "${label}": ${cause?.message || String(cause)}`,
                { cause }
            );
            error.isPrePromptCleanupError = true;
            throw error;
        }
    }

    static async withPromptProgressGroup({ progressGroupId, progressGroupTargetLabel } = {}, callback) {
        if (typeof callback !== 'function') {
            throw new Error('withPromptProgressGroup requires an async callback.');
        }
        if (typeof progressGroupId !== 'string' || !progressGroupId.trim()) {
            throw new Error('withPromptProgressGroup requires a non-empty progressGroupId.');
        }
        if (typeof progressGroupTargetLabel !== 'string' || !progressGroupTargetLabel.trim()) {
            throw new Error('withPromptProgressGroup requires a non-empty progressGroupTargetLabel.');
        }
        const normalizedTargetLabel = LLMClient.#normalizePromptLabel(progressGroupTargetLabel);
        if (!normalizedTargetLabel) {
            throw new Error('withPromptProgressGroup progressGroupTargetLabel must resolve to a prompt label.');
        }
        if (LLMClient.#promptProgressGroupContext.getStore()) {
            throw new Error('Nested prompt progress groups are not supported.');
        }
        return await LLMClient.#promptProgressGroupContext.run({
            progressGroupId: progressGroupId.trim(),
            progressGroupTargetLabel: normalizedTargetLabel,
            tinyBrainStep: null
        }, callback);
    }

    static hasActivePromptProgressGroup() {
        return Boolean(LLMClient.#promptProgressGroupContext.getStore());
    }

    static setTinyBrainProgressStep(progressGroupId, { label, checkpoint, attempt }) {
        const group = LLMClient.#promptProgressGroupContext.getStore();
        if (group?.progressGroupId !== progressGroupId) {
            throw new Error('TinyBrain progress step must belong to the active prompt progress group.');
        }
        group.tinyBrainStep = { label, checkpoint, attempt };
        for (const entry of LLMClient.#streamProgress.active.values()) {
            if (entry.progressGroupId === progressGroupId && !entry.isComplete) {
                entry.tinyBrainStep = group.tinyBrainStep;
                LLMClient.#broadcastProgress(false, { force: true });
                return;
            }
        }
    }

    static isTinyBrainXmlRepetitionFixEnabled() {
        return Globals?.config?.ai?.xml_repetition_fix === true;
    }

    static async withTinyBrainToolSchema({ metadataLabel, runId = null, queueReservation, toolDefinitions, shareBaseContextTools = false, baseContext = null } = {}, callback) {
        if (typeof callback !== 'function') {
            throw new TypeError('withTinyBrainToolSchema requires an async callback.');
        }
        const label = LLMClient.#normalizePromptLabel(metadataLabel);
        const reservationState = LLMClient.#promptQueueReservationStates.get(queueReservation);
        if (!label || !reservationState || reservationState.released) {
            throw new Error('withTinyBrainToolSchema requires a metadata label and active queue reservation.');
        }
        const activeSchema = LLMClient.#tinyBrainToolSchemaContext.getStore();
        if (activeSchema?.metadataLabel === label && activeSchema.queueReservation === queueReservation
            && (runId === null || activeSchema.runId === runId)) {
            throw new Error('Tiny-brain run tool schema is already initialized for this queue reservation.');
        }
        if (typeof shareBaseContextTools !== 'boolean') throw new TypeError('shareBaseContextTools must be a boolean.');
        if (baseContext !== null && (typeof baseContext !== 'object' || Array.isArray(baseContext)
            || typeof baseContext.generationPrefix !== 'string' || !baseContext.generationPrefix)) {
            throw new TypeError('Tiny-brain baseContext must carry the exact native generation prefix.');
        }
        const executionDefinitions = toolDefinitions === undefined ? [] : toolDefinitions;
        const selection = { tools: executionDefinitions, sharedToolsApplied: false };
        const definitions = selection.tools;
        if (!Array.isArray(definitions)) {
            throw new TypeError('Tiny-brain run toolDefinitions must be an array.');
        }
        const tools = definitions.map((definition, index) => LLMClient.#cloneToolDefinition(
            definition, `Tiny-brain initial tool #${index + 1}`
        ));
        const names = tools.map(definition => definition.function?.name);
        if (names.some(name => typeof name !== 'string' || !name.trim()) || new Set(names).size !== names.length) {
            throw new Error('Tiny-brain initial tools must have unique non-empty function names.');
        }
        const freeze = value => {
            Object.values(value).forEach(child => {
                if (child && typeof child === 'object') freeze(child);
            });
            return Object.freeze(value);
        };
        const executionToolNames = executionDefinitions.map(definition => definition.function.name);
        const nativeToolExecutionEnabled = require('./chat_tool_calls.js').isNativeToolExecutionEnabled({
            config: Globals?.config,
            toolNames: executionToolNames,
            modExtensionRegistry: Globals?.modExtensionRegistry
        });
        const exposedTools = nativeToolExecutionEnabled ? tools : [];
        const schema = Object.freeze({
            metadataLabel: label,
            runId,
            queueReservation,
            baseContextState: { values: baseContext ? [baseContext] : [] },
            tools: freeze(exposedTools),
            executionTools: freeze(executionDefinitions.map((definition, index) => LLMClient.#cloneToolDefinition(definition, `Tiny-brain execution tool #${index + 1}`))),
            sharedToolsApplied: selection.sharedToolsApplied,
            serializedExecutionTools: JSON.stringify(executionDefinitions),
            toolChoice: exposedTools.length ? 'auto' : 'none',
            serializedTools: JSON.stringify(exposedTools),
            toolExecutionState: {
                nativeToolExecutionEnabled,
                executionToolNames: Object.freeze(executionToolNames),
                maxToolCalls: null,
                toolCallsUsed: 0,
                attemptedToolCalls: 0,
                exhaustedToolOnlyResponses: 0,
                negativeEntityLookups: new Map()
            }
        });
        return await LLMClient.#tinyBrainToolSchemaContext.run(schema, callback);
    }

    static #assertTinyBrainToolSchema(payload, schema, { checkToolChoice = true } = {}) {
        if (!schema) return;
        const definitions = checkToolChoice ? schema.tools : schema.executionTools;
        const allowed = new Map(definitions.map(definition => [definition.function.name, JSON.stringify(definition)]));
        const tools = payload.tools === undefined ? [] : payload.tools;
        if (!Array.isArray(tools) || tools.some(definition => (
            allowed.get(definition?.function?.name) !== JSON.stringify(definition)
        )) || payload.functions !== undefined) {
            const error = new Error('Tiny-brain checkpoint tools must use unchanged definitions from the original execution scope.');
            error.isConfigurationError = true;
            throw error;
        }
    }

    static getTinyBrainToolChoice({ metadataLabel, queueReservation } = {}) {
        const schema = LLMClient.#tinyBrainToolSchemaContext.getStore();
        return schema?.metadataLabel === LLMClient.#normalizePromptLabel(metadataLabel)
            && schema.queueReservation === queueReservation
            ? schema.toolChoice
            : null;
    }

    static getTinyBrainToolExecutionState({ metadataLabel, queueReservation, maxToolCalls } = {}) {
        const schema = LLMClient.#tinyBrainToolSchemaContext.getStore();
        if (!schema || schema.metadataLabel !== LLMClient.#normalizePromptLabel(metadataLabel)
            || schema.queueReservation !== queueReservation) {
            return null;
        }
        if (!Number.isInteger(maxToolCalls) || maxToolCalls <= 0) {
            throw new TypeError('Tiny-brain run maxToolCalls must be a positive integer.');
        }
        const state = schema.toolExecutionState;
        if (state.maxToolCalls !== null && state.maxToolCalls !== maxToolCalls) {
            throw new Error('Tiny-brain run tool-call budget cannot change after initialization.');
        }
        state.maxToolCalls = maxToolCalls;
        return state;
    }

    static assertTinyBrainAllowedToolNames({ metadataLabel, queueReservation, allowedToolNames } = {}) {
        const schema = LLMClient.#tinyBrainToolSchemaContext.getStore();
        if (!schema || schema.metadataLabel !== LLMClient.#normalizePromptLabel(metadataLabel)
            || schema.queueReservation !== queueReservation) {
            return;
        }
        const schemaNames = new Set(schema.executionTools.map(definition => definition.function.name));
        if (allowedToolNames.some(name => !schemaNames.has(name))) {
            throw new Error('Tiny-brain allowedToolNames must be a subset of the run tool schema.');
        }
    }

    static async withTinyBrainXmlRepetitionFix({ metadataLabel, maxContinuations } = {}, callback) {
        if (typeof callback !== 'function') {
            throw new Error('withTinyBrainXmlRepetitionFix requires an async callback.');
        }
        const normalizedMetadataLabel = LLMClient.#normalizePromptLabel(metadataLabel);
        if (!normalizedMetadataLabel) {
            throw new Error('withTinyBrainXmlRepetitionFix requires a prompt metadata label.');
        }
        if (!Number.isInteger(maxContinuations) || maxContinuations < 0) {
            throw new RangeError('withTinyBrainXmlRepetitionFix requires non-negative integer maxContinuations.');
        }
        return await LLMClient.#tinyBrainXmlRepetitionContext.run(Object.freeze({
            metadataLabel: normalizedMetadataLabel,
            maxContinuations,
            continuationPrompt: 'continue'
        }), callback);
    }

    static async withTinyBrainXmlRepetitionLogger(onCorrection, callback) {
        if (typeof callback !== 'function') {
            throw new Error('withTinyBrainXmlRepetitionLogger requires an async callback.');
        }
        if (typeof onCorrection !== 'function') {
            throw new Error('withTinyBrainXmlRepetitionLogger requires a correction logger.');
        }
        const currentContext = LLMClient.#tinyBrainXmlRepetitionContext.getStore() || null;
        if (!currentContext) {
            return await callback();
        }
        return await LLMClient.#tinyBrainXmlRepetitionContext.run(Object.freeze({
            ...currentContext,
            onCorrection
        }), callback);
    }

    static writeLogFile({
        prefix = 'log',
        metadataLabel = '',
        payload = '',
        serializeJson = false,
        onFailureMessage = 'Failed to write log file',
        error = '',
        append = '',
    } = {}) {
        try {
            const fs = require('fs');
            const path = require('path');
            const logDir = Globals.getLogDirectory();
            if (!fs.existsSync(logDir)) {
                fs.mkdirSync(logDir, { recursive: true });
            }
            const safeLabel = metadataLabel
                ? metadataLabel.replace(/[^a-z0-9_-]/gi, '_')
                : 'unknown';
            const filePath = path.join(logDir, `ERROR_${prefix}_${safeLabel}_${Date.now()}.log`);

            let dataToWrite = payload;
            if (serializeJson) {
                dataToWrite = JSON.stringify(payload, null, 2);
            } else if (typeof payload !== 'string') {
                dataToWrite = JSON.stringify(payload ?? '', null, 2);
            }

            error = LLMClient.#serializeErrorForLog(error);
            if (error) {
                dataToWrite = `Error Details:\n${error}\n\nPayload:\n${dataToWrite}`;
            }

            const appendText = typeof append === 'string' ? append.trim() : '';
            if (appendText) {
                dataToWrite = `${dataToWrite}\n\n${appendText}`;
            }

            fs.writeFileSync(filePath, dataToWrite || '', 'utf8');
            PromptAuditLog.addLogReference(filePath);
            return filePath;
        } catch (error) {
            console.warn(`${onFailureMessage}: ${error.message}`);
            return null;
        }
    }

    static #serializeErrorForLog(error) {
        if (!error) {
            return '';
        }
        if (typeof error !== 'object') {
            return JSON.stringify(error);
        }

        let details = {};
        if (typeof error.toJSON === 'function') {
            try {
                const jsonDetails = error.toJSON();
                if (jsonDetails && typeof jsonDetails === 'object') {
                    details = { ...jsonDetails };
                }
            } catch (_) {
                details = {};
            }
        }

        if (!Object.keys(details).length) {
            for (const key of Object.keys(error)) {
                details[key] = error[key];
            }
        }

        for (const key of ['message', 'name', 'stack', 'code', 'status']) {
            if (error[key] !== undefined && details[key] === undefined) {
                details[key] = error[key];
            }
        }

        for (const key of ['attemptNumber', 'maxAttempts', 'willRetry']) {
            if (error[key] !== undefined) {
                details[key] = error[key];
            }
        }

        if (Array.isArray(error.errors) && details.errors === undefined) {
            details.errors = error.errors.map((entry) => {
                if (!entry || typeof entry !== 'object') {
                    return { message: String(entry) };
                }
                return {
                    name: entry.name,
                    message: entry.message,
                    code: entry.code,
                    errno: entry.errno,
                    syscall: entry.syscall,
                    address: entry.address,
                    port: entry.port
                };
            });
        }

        return JSON.stringify(details);
    }

    static #formatMessageContent(content) {
        return formatBridgeMessageContent(content, ERROR_LOG_IMAGE_CONTENT_FORMAT_OPTIONS);
    }

    static formatMessagesForErrorLog(messages = []) {
        const systemParts = [];
        const userParts = [];
        const otherParts = [];
        if (Array.isArray(messages)) {
            messages.forEach(message => {
                if (!message || typeof message !== 'object') {
                    return;
                }
                const role = typeof message.role === 'string' ? message.role.trim().toLowerCase() : 'unknown';
                const content = LLMClient.#formatMessageContent(message.content).trim();
                if (!content) {
                    return;
                }
                if (role === 'system') {
                    systemParts.push(content);
                } else if (role === 'user') {
                    userParts.push(content);
                } else {
                    otherParts.push(`[${role || 'unknown'}]\n${content}`);
                }
            });
        }

        const lines = [];
        lines.push('=== SYSTEM PROMPT ===');
        lines.push(systemParts.length ? systemParts.join('\n\n') : '(none)');
        lines.push('');
        lines.push('=== PROMPT ===');
        lines.push(userParts.length ? userParts.join('\n\n') : '(none)');

        if (otherParts.length) {
            lines.push('');
            lines.push('=== OTHER MESSAGES ===');
            lines.push(otherParts.join('\n\n'));
        }

        return lines.join('\n');
    }

    static formatMessagesForPromptProgress(messages = []) {
        const formattedMessages = [];
        if (Array.isArray(messages)) {
            messages.forEach(message => {
                if (!message || typeof message !== 'object') {
                    return;
                }
                const role = typeof message.role === 'string'
                    ? message.role.trim().toLowerCase()
                    : 'unknown';
                const content = LLMClient.#formatMessageContent(message.content).trim();
                if (!content) {
                    return;
                }
                let heading;
                switch (role) {
                    case 'system':
                        heading = 'SYSTEM PROMPT';
                        break;
                    case 'developer':
                        heading = 'DEVELOPER PROMPT';
                        break;
                    case 'user':
                        heading = 'USER PROMPT';
                        break;
                    case 'assistant':
                        heading = 'ASSISTANT RESPONSE';
                        break;
                    case 'tool':
                        heading = 'TOOL RESPONSE';
                        break;
                    default:
                        heading = `${role.toUpperCase() || 'UNKNOWN'} MESSAGE`;
                        break;
                }
                formattedMessages.push(`=== ${heading} ===\n${content}`);
            });
        }
        return formattedMessages.length
            ? formattedMessages.join('\n\n')
            : '=== PROMPT ===\n(none)';
    }

    static getRecentStoryMessageBoundaryMarker() {
        return RECENT_STORY_MESSAGE_BOUNDARY_MARKER;
    }

    static getBaseContextSectionMessageBoundaryMarker() {
        return BASE_CONTEXT_SECTION_MESSAGE_BOUNDARY_MARKER;
    }

    static getStableContextMessageBoundaryMarker() {
        return STABLE_CONTEXT_MESSAGE_BOUNDARY_MARKER;
    }

    static getBaseContextEndMarker() {
        return BASE_CONTEXT_END_MARKER;
    }

    static #cloneToolDefinition(toolDefinition, sourceLabel) {
        if (!toolDefinition || typeof toolDefinition !== 'object' || Array.isArray(toolDefinition)) {
            throw new Error(`${sourceLabel} contains an invalid tool definition.`);
        }
        try {
            return JSON.parse(JSON.stringify(toolDefinition));
        } catch (error) {
            throw new Error(`Failed to clone ${sourceLabel} tool definition: ${error.message}`);
        }
    }

    static resolvePlayerActionToolDefinitions() {
        const config = Globals?.config;
        const { aiConfig } = LLMClient.resolveEffectiveAiConfiguration('player_action', config);
        const tinyBrain = aiConfig.tinybrain === true && aiConfig.tinybrain_prompts?.player_action !== false;
        return getPlayerActionToolDefinitions({ config, modExtensionRegistry: Globals?.modExtensionRegistry || null, tinyBrain });
    }

    static #resolveSharedBaseContextToolDefinitions() {
        return LLMClient.resolvePlayerActionToolDefinitions().map((definition, index) => (
            LLMClient.#cloneToolDefinition(definition, `shared player-action tool #${index + 1}`)
        ));
    }

    static applyBaseContextToolPolicy(messages = [], {
        metadataLabel = '',
        additionalPayload = {},
        preserveCallerToolDefinitions = false,
        fixedToolSchema = false
    } = {}) {
        if (!Array.isArray(messages)) {
            throw new Error('Base-context tool policy requires a messages array.');
        }
        if (!additionalPayload || typeof additionalPayload !== 'object' || Array.isArray(additionalPayload)) {
            throw new Error('Base-context tool policy requires additionalPayload to be an object.');
        }
        if (typeof preserveCallerToolDefinitions !== 'boolean') {
            throw new Error('Base-context tool policy preserveCallerToolDefinitions must be a boolean.');
        }

        let markerCount = 0;
        let markerMessageIndex = -1;
        for (let index = 0; index < messages.length; index += 1) {
            const content = messages[index]?.content;
            if (typeof content !== 'string' || !content.includes(BASE_CONTEXT_END_MARKER)) {
                continue;
            }
            const parts = content.split(BASE_CONTEXT_END_MARKER);
            markerCount += parts.length - 1;
            markerMessageIndex = index;
        }
        if (markerCount === 0) {
            return {
                messages,
                additionalPayload,
                isBaseContextPrompt: false,
                sharedToolsApplied: false
            };
        }
        if (markerCount !== 1 || markerMessageIndex < 0) {
            throw new Error('A base-context prompt must contain exactly one internal end marker.');
        }

        const markerMessage = messages[markerMessageIndex];
        const markerRole = typeof markerMessage?.role === 'string'
            ? markerMessage.role.trim().toLowerCase()
            : '';
        if (markerRole !== 'user') {
            throw new Error('The base-context end marker may only appear in a user message.');
        }
        const markerParts = markerMessage.content.split(BASE_CONTEXT_END_MARKER);
        if (markerParts.length !== 2 || !markerParts[0].trim() || !markerParts[1].trim()) {
            throw new Error('The base-context end marker requires non-empty content on both sides.');
        }

        const normalizedLabel = LLMClient.#normalizePromptLabel(metadataLabel);
        const isGenericPrompt = normalizedLabel === 'generic_prompt'
            || normalizedLabel === 'generic_prompt_nocontext';
        const hadToolDefinitions = LLMClient.#payloadHasToolDefinitions(additionalPayload);
        const explicitlyDisablesToolCalls = (
            typeof additionalPayload.tool_choice === 'string'
            && additionalPayload.tool_choice.trim().toLowerCase() === 'none'
        ) || (
            typeof additionalPayload.function_call === 'string'
            && additionalPayload.function_call.trim().toLowerCase() === 'none'
        );
        const normalizedMessages = messages.flatMap((message, index) => {
            if (index !== markerMessageIndex) {
                return [message];
            }
            if (isGenericPrompt) {
                return [{ ...message, content: `${markerParts[0]}${markerParts[1]}` }];
            }
            return [
                { ...message, content: markerParts[0] },
                { ...message, content: markerParts[1] }
            ];
        });

        if (isGenericPrompt) {
            return {
                messages: normalizedMessages,
                additionalPayload,
                isBaseContextPrompt: true,
                sharedToolsApplied: false
            };
        }
        // The task text after the base-context end; shared-prefix priming checkpoints just before it.
        const baseContextTaskContent = markerParts[1];

        if (fixedToolSchema) {
            return {
                messages: normalizedMessages,
                additionalPayload,
                isBaseContextPrompt: true,
                sharedToolsApplied: false,
                callerToolDefinitionsPreserved: true,
                baseContextTaskContent
            };
        }

        return {
            messages: normalizedMessages,
            additionalPayload,
            isBaseContextPrompt: true,
            sharedToolsApplied: false,
            callerToolDefinitionsPreserved: true,
            toolCallsForbidden: !hadToolDefinitions || explicitlyDisablesToolCalls,
            baseContextTaskContent
        };
    }

    static #payloadToolNames(payload) {
        const names = [];
        for (const [key, legacy] of [['tools', false], ['functions', true]]) {
            const definitions = payload[key];
            if (definitions === undefined || definitions === null) continue;
            if (!Array.isArray(definitions)) throw new TypeError(`${key} must be an array.`);
            for (const definition of definitions) {
                const name = legacy ? definition?.name : definition?.function?.name;
                if (typeof name !== 'string' || !name.trim()) {
                    throw new Error(`${key} contains a tool without a non-empty function name.`);
                }
                names.push(name.trim());
            }
        }
        return [...new Set(names)];
    }

    static #payloadDisablesToolCalls(payload) {
        return [payload.tool_choice, payload.function_call].some(value => (
            typeof value === 'string' && value.trim().toLowerCase() === 'none'
        ));
    }

    static #restrictToolExposure(payload, allowedToolNames) {
        const allowed = new Set(allowedToolNames);
        for (const [key, legacy] of [['tools', false], ['functions', true]]) {
            if (payload[key] === undefined) continue;
            payload[key] = payload[key].filter(definition => allowed.has(legacy ? definition.name : definition.function.name));
            if (!payload[key].length) delete payload[key];
        }
        if (!payload.tools && !payload.functions) {
            payload.tool_choice = 'none';
            delete payload.function_call;
            delete payload.parallel_tool_calls;
            return;
        }
        if (!payload.tools) delete payload.tool_choice;
        if (!payload.functions) delete payload.function_call;
        for (const [key, name] of [
            ['tool_choice', payload.tool_choice?.function?.name],
            ['function_call', payload.function_call?.name]
        ]) {
            if (name && !allowed.has(name)) {
                throw new Error(`${key} requires a tool outside this completion's execution permissions: ${name}`);
            }
        }
    }

    static #appendToolExecutionPermissionGuidance(messages, payload, allowedToolNames) {
        const listedNames = LLMClient.#payloadToolNames(payload);
        if (!listedNames.length) return messages;
        const allowedNames = new Set(allowedToolNames);
        const exposedNames = listedNames.filter(name => allowedNames.has(name));
        if (!exposedNames.length) return messages;
        if (listedNames.every(name => allowedNames.has(name))) return messages;
        const instruction = `You may call ONLY these native tools: ${exposedNames.join(', ')}. All other native tool calls are forbidden and will be rejected.`;
        // This message belongs only to the current payload. Never retain checkpoint
        // restrictions in the caller's transcript or alter the shared/pinned prefix.
        return [...messages, {
            role: 'user',
            content: `Tool execution permissions for this completion:\n${instruction} Return the requested response format; these permissions apply to native function tool calls, not requested XML or structured plans.`
        }];
    }

    static expandPromptMessageBoundaries(messages = [], { onStablePrefixBoundary = null } = {}) {
        if (!Array.isArray(messages)) {
            throw new Error('Prompt message-boundary expansion requires a messages array.');
        }
        if (onStablePrefixBoundary !== null && typeof onStablePrefixBoundary !== 'function') {
            throw new Error('Prompt message-boundary onStablePrefixBoundary must be a function when provided.');
        }

        const expandedMessages = [];
        let recentStoryBoundaryCount = 0;
        let sectionBoundaryCount = 0;
        let stableBoundaryCount = 0;
        let stableBoundaryMessage = null;
        let sourceMessageCount = 0;
        const boundaryDefinitions = [
            {
                marker: BASE_CONTEXT_SECTION_MESSAGE_BOUNDARY_MARKER,
                type: 'section'
            },
            {
                marker: RECENT_STORY_MESSAGE_BOUNDARY_MARKER,
                type: 'recent-story'
            },
            {
                marker: STABLE_CONTEXT_MESSAGE_BOUNDARY_MARKER,
                type: 'stable-context'
            }
        ];

        for (const message of messages) {
            const content = message?.content;
            if (typeof content !== 'string' || !boundaryDefinitions.some(({ marker }) => content.includes(marker))) {
                expandedMessages.push(message);
                continue;
            }

            const role = typeof message?.role === 'string'
                ? message.role.trim().toLowerCase()
                : '';
            if (role !== 'user') {
                throw new Error('Internal prompt message boundaries may only appear in a user message.');
            }

            sourceMessageCount += 1;
            if (sourceMessageCount > 1) {
                throw new Error('Internal prompt message boundaries must all appear in one source user message.');
            }

            const parts = [];
            let stablePartIndex = -1;
            let cursor = 0;
            while (cursor < content.length) {
                let nextBoundary = null;
                for (const definition of boundaryDefinitions) {
                    const index = content.indexOf(definition.marker, cursor);
                    if (index < 0 || (nextBoundary && index >= nextBoundary.index)) {
                        continue;
                    }
                    nextBoundary = { ...definition, index };
                }
                if (!nextBoundary) {
                    break;
                }

                parts.push(content.slice(cursor, nextBoundary.index));
                cursor = nextBoundary.index + nextBoundary.marker.length;
                if (nextBoundary.type === 'recent-story') {
                    recentStoryBoundaryCount += 1;
                } else {
                    sectionBoundaryCount += 1;
                    if (nextBoundary.type === 'stable-context') {
                        stableBoundaryCount += 1;
                        stablePartIndex = parts.length;
                    }
                }
            }
            parts.push(content.slice(cursor));

            if (recentStoryBoundaryCount > 1) {
                throw new Error('A prompt may contain only one recent-story message boundary.');
            }
            if (stableBoundaryCount > 1) {
                throw new Error('A prompt may contain only one stable-context message boundary.');
            }
            if (sectionBoundaryCount > MAX_BASE_CONTEXT_SECTION_MESSAGE_BOUNDARIES) {
                throw new Error(`A prompt may contain at most ${MAX_BASE_CONTEXT_SECTION_MESSAGE_BOUNDARIES} base-context section message boundaries.`);
            }
            if (parts.some(part => !part.trim())) {
                throw new Error('Internal prompt message boundaries require non-empty content between every boundary.');
            }

            const sectionMessages = parts.map(part => ({ ...message, content: part }));
            if (stablePartIndex >= 0) stableBoundaryMessage = sectionMessages[stablePartIndex];
            expandedMessages.push(...sectionMessages);
        }

        if (stableBoundaryMessage && onStablePrefixBoundary) onStablePrefixBoundary(stableBoundaryMessage);

        return recentStoryBoundaryCount > 0 || sectionBoundaryCount > 0
            ? expandedMessages
            : messages;
    }

    static #buildPromptCachebusterLine() {
        return `[cachebuster:${IdGenerator.nextSequential('cachebuster')}]`;
    }

    static #isPromptCachebusterEnabled(rawValue) {
        if (rawValue === undefined) {
            return false;
        }
        if (rawValue === true || rawValue === false) {
            return rawValue;
        }
        throw new Error('AI cachebuster must be a boolean when configured.');
    }

    static #prependCachebusterToMessageContent(content, cachebusterLine) {
        if (typeof cachebusterLine !== 'string' || !cachebusterLine.trim()) {
            return content;
        }
        if (content === null || content === undefined) {
            return cachebusterLine;
        }
        if (typeof content === 'string') {
            return `${cachebusterLine}\n\n${content}`;
        }
        if (Array.isArray(content)) {
            return [
                { type: 'text', text: cachebusterLine },
                ...content
            ];
        }
        if (typeof content === 'object' && typeof content.text === 'string') {
            return {
                ...content,
                text: `${cachebusterLine}\n\n${content.text}`
            };
        }
        throw new Error(
            'Prompt cachebuster requires the final user message content to be a string, '
            + 'an array of content parts, or an object with a text field.'
        );
    }

    static #applyPromptCachebuster(messages, enabled = false) {
        if (enabled !== true || !Array.isArray(messages) || messages.length === 0) {
            return messages;
        }

        let finalUserMessageIndex = -1;
        for (let index = messages.length - 1; index >= 0; index -= 1) {
            const role = typeof messages[index]?.role === 'string'
                ? messages[index].role.trim().toLowerCase()
                : '';
            if (role === 'user') {
                finalUserMessageIndex = index;
                break;
            }
        }

        if (finalUserMessageIndex < 0) {
            return messages;
        }

        const targetMessage = messages[finalUserMessageIndex];
        const modifiedMessages = messages.slice();
        modifiedMessages[finalUserMessageIndex] = {
            ...targetMessage,
            content: LLMClient.#prependCachebusterToMessageContent(
                targetMessage?.content,
                LLMClient.#buildPromptCachebusterLine()
            )
        };
        return modifiedMessages;
    }

    static #resolveSystemPromptAppend(configured) {
        if (configured === undefined || configured === null || configured === '') {
            return null;
        }
        if (typeof configured !== 'string') {
            throw LLMClient.#configurationError('ai.sysprompt_append must be a string or null when provided.');
        }
        const trimmed = configured.trim();
        return trimmed || null;
    }

    static #applySystemPromptAppend(messages, configuredAppend) {
        const appendText = LLMClient.#resolveSystemPromptAppend(configuredAppend);
        if (!appendText) {
            return messages;
        }
        if (!Array.isArray(messages) || messages.length === 0) {
            throw LLMClient.#configurationError('ai.sysprompt_append requires at least one request message.');
        }

        const appendedMessages = messages.slice();
        const appendMessage = {
            role: 'system',
            content: appendText
        };
        let lastSystemMessageIndex = -1;
        for (let index = 0; index < appendedMessages.length; index += 1) {
            const role = typeof appendedMessages[index]?.role === 'string'
                ? appendedMessages[index].role.trim().toLowerCase()
                : '';
            if (role === 'system') {
                lastSystemMessageIndex = index;
            }
        }

        if (lastSystemMessageIndex >= 0) {
            appendedMessages.splice(lastSystemMessageIndex + 1, 0, appendMessage);
        } else {
            appendedMessages.unshift(appendMessage);
        }
        return appendedMessages;
    }

    static logPrompt({
        prefix = 'prompt',
        metadataLabel = '',
        systemPrompt = '',
        generationPrompt = '',
        response = '',
        reasoning = '',
        sections = [],
        totalTokens = null,
        model = null,
        endpoint = null,
        requestPayload = null,
        responsePayload = null,
        output = 'stdout',
        filePath = null,
        append = false,
        responseLabel = 'RESPONSE',
        markResponseBoundaries = false,
        warnOnFailure = true
    } = {}) {
        const resolvedOutput = LLMClient.resolveOutput(output);
        const isSilent = resolvedOutput === 'silent';
        const outputConsole = resolvedOutput === 'stderr'
            ? new Console({ stdout: process.stderr, stderr: process.stderr })
            : new Console({ stdout: process.stdout, stderr: process.stdout });
        const statsHeaderLines = LLMClient.#buildPromptOutputCharacterStatsHeader(metadataLabel);
        try {
            const fs = require('fs');
            const path = require('path');
            const logDir = Globals.getLogDirectory();
            if (!fs.existsSync(logDir)) {
                fs.mkdirSync(logDir, { recursive: true });
            }

            let resolvedFilePath = null;
            if (filePath !== null && filePath !== undefined && filePath !== '') {
                if (typeof filePath !== 'string') {
                    throw new Error('Prompt log filePath must be a string when provided.');
                }
                resolvedFilePath = path.resolve(filePath);
                const resolvedLogDir = path.resolve(logDir);
                if (
                    resolvedFilePath !== resolvedLogDir
                    && !resolvedFilePath.startsWith(`${resolvedLogDir}${path.sep}`)
                ) {
                    throw new Error('Prompt log filePath must be inside the configured logs directory.');
                }
                if (append && !fs.existsSync(resolvedFilePath)) {
                    throw new Error(`Cannot append to missing prompt log file: ${resolvedFilePath}`);
                }
            } else {
                if (append) {
                    throw new Error('Prompt log append requires filePath.');
                }
                const safeLabel = metadataLabel
                    ? metadataLabel.replace(/[^a-z0-9_-]/gi, '_')
                    : 'unknown';
                const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                resolvedFilePath = path.join(logDir, `${timestamp}_${prefix}_${safeLabel}.log`);
            }

            const lines = [];
            if (!append) {
                lines.push(...statsHeaderLines);
            }

            const resolveModelAndEndpoint = () => {
                const globalConfig = Globals?.config || {};
                const aiConfigSource = globalConfig.ai || {};
                let aiConfig;
                try {
                    aiConfig = JSON.parse(JSON.stringify(aiConfigSource));
                } catch (_) {
                    aiConfig = { ...aiConfigSource };
                }

                const { overrides } = LLMClient.#resolveAiModelOverrides(metadataLabel, globalConfig);
                if (overrides) {
                    Object.entries(overrides).forEach(([key, value]) => {
                        aiConfig[key] = value;
                    });
                }

                const resolvedModel = model || aiConfig.model || null;
                let resolvedEndpoint = endpoint || aiConfig.endpoint || null;
                if (resolvedEndpoint) {
                    try {
                        resolvedEndpoint = LLMClient.resolveChatEndpoint(resolvedEndpoint);
                    } catch (_) {
                        // leave as provided if normalization fails
                    }
                }

                return { resolvedModel, resolvedEndpoint };
            };

            const { resolvedModel, resolvedEndpoint } = resolveModelAndEndpoint();
            if (!append && (resolvedModel || resolvedEndpoint || Number.isFinite(totalTokens))) {
                lines.push('=== MODEL INFO ===');
                if (resolvedModel) {
                    lines.push(`Model: ${resolvedModel}`);
                }
                if (resolvedEndpoint) {
                    lines.push(`API: ${resolvedEndpoint}`);
                }
                if (Number.isFinite(totalTokens)) {
                    lines.push(`Tokens: ${totalTokens}`);
                }
                lines.push('');
            }

            if (requestPayload && typeof requestPayload === 'object') {
                try {
                    lines.push('=== REQUEST PAYLOAD ===');
                    lines.push(JSON.stringify(requestPayload, null, 2));
                    lines.push('');
                } catch (_) {
                    // ignore payload serialization issues
                }
            }

            if (responsePayload && typeof responsePayload === 'object') {
                try {
                    lines.push('=== RESPONSE JSON ===');
                    lines.push(JSON.stringify(responsePayload, null, 2));
                    lines.push('');
                } catch (_) {
                    // ignore payload serialization issues
                }
            }

            if (Number.isFinite(totalTokens)) {
                lines.push(`=== TOTAL TOKENS: ${totalTokens} ===`, '');
            }

            if (systemPrompt) {
                lines.push('=== SYSTEM PROMPT ===', systemPrompt, '');
            }

            if (generationPrompt) {
                lines.push('=== GENERATION PROMPT ===', generationPrompt, '');
            }

            if (reasoning) {
                lines.push('=== REASONING ===', reasoning, '');
            }

            if (Array.isArray(sections)) {
                for (const entry of sections) {
                    if (!entry) {
                        continue;
                    }
                    const title = typeof entry.title === 'string' && entry.title.trim()
                        ? entry.title.trim()
                        : null;
                    const content = entry.content !== undefined && entry.content !== null
                        ? String(entry.content)
                        : '';
                    if (!title || !content) {
                        continue;
                    }
                    lines.push(`=== ${title.toUpperCase()} ===`, content, '');
                }
            }

            if (response || markResponseBoundaries) {
                const normalizedResponseLabel = typeof responseLabel === 'string' && responseLabel.trim()
                    ? responseLabel.trim().toUpperCase()
                    : 'RESPONSE';
                if (markResponseBoundaries) {
                    lines.push(
                        `=== ${normalizedResponseLabel} BEGIN ===`,
                        response || '',
                        `=== ${normalizedResponseLabel} END ===`,
                        ''
                    );
                } else {
                    lines.push(`=== ${normalizedResponseLabel} ===`, response, '');
                }
            }

            if (!lines.length) {
                return null;
            }

            const logText = lines.join('\n');
            if (append) {
                fs.appendFileSync(resolvedFilePath, `\n${logText}`, 'utf8');
            } else {
                fs.writeFileSync(resolvedFilePath, logText, 'utf8');
            }
            if (!isSilent) {
                outputConsole.log(`Prompt log written to ${resolvedFilePath}`);
            }
            PromptAuditLog.addLogReference(resolvedFilePath);
            return resolvedFilePath;
        } catch (error) {
            const errorMessage = error?.message || String(error);
            if (warnOnFailure) {
                console.warn(`Prompt logging warning: failed to write prompt log file: ${errorMessage}`);
            }
            return null;
        }
    }

    static #cloneAiConfig() {
        const source = LLMClient.ensureAiConfig();
        try {
            return JSON.parse(JSON.stringify(source));
        } catch (error) {
            throw new Error(`Failed to clone AI configuration: ${error.message}`);
        }
    }

    static #normalizePromptLabel(label) {
        if (typeof label !== 'string') {
            return '';
        }
        return label
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '');
    }

    static #normalizePromptProgressTargetPatternKey(pattern) {
        if (typeof pattern !== 'string') {
            return { wildcard: false, key: '' };
        }
        const trimmed = pattern.trim().toLowerCase();
        if (!trimmed) {
            return { wildcard: false, key: '' };
        }
        const wildcard = trimmed.endsWith('*');
        const body = wildcard ? trimmed.slice(0, -1) : trimmed;
        let normalized = body
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+/, '');
        if (!wildcard) {
            normalized = normalized.replace(/_+$/g, '');
        }
        return { wildcard, key: normalized };
    }

    static #getPromptProgressCharacterTargets(config = Globals?.config) {
        const promptProgressConfig = config?.prompt_progress;
        if (promptProgressConfig === undefined || promptProgressConfig === null) {
            return null;
        }
        if (!promptProgressConfig || typeof promptProgressConfig !== 'object' || Array.isArray(promptProgressConfig)) {
            throw new Error('config.prompt_progress must be an object when configured.');
        }
        const targets = promptProgressConfig.character_targets;
        if (targets === undefined || targets === null) {
            return null;
        }
        if (!targets || typeof targets !== 'object' || Array.isArray(targets)) {
            throw new Error('config.prompt_progress.character_targets must be an object.');
        }
        return targets;
    }

    static #hasPromptProgressCharacterTargetsConfigured(config = Globals?.config) {
        return LLMClient.#getPromptProgressCharacterTargets(config) !== null;
    }

    static resolvePromptProgressCharacterTarget(label, config = Globals?.config) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(label);
        if (!normalizedLabel) {
            throw new Error('Prompt progress character target resolution requires a prompt label.');
        }

        const targets = LLMClient.#getPromptProgressCharacterTargets(config);
        if (!targets) {
            return 5000;
        }

        const exactTargets = new Map();
        const prefixTargets = [];
        for (const [rawPattern, rawTarget] of Object.entries(targets)) {
            const numericTarget = Number(rawTarget);
            if (!Number.isFinite(numericTarget) || numericTarget <= 0) {
                throw new Error(`Prompt progress character target "${rawPattern}" must be a finite number > 0.`);
            }
            const { wildcard, key } = LLMClient.#normalizePromptProgressTargetPatternKey(rawPattern);
            if (!key) {
                throw new Error(`Prompt progress character target "${rawPattern}" has an empty label pattern.`);
            }
            if (wildcard) {
                prefixTargets.push({ prefix: key, target: numericTarget, rawPattern });
            } else {
                exactTargets.set(key, numericTarget);
            }
        }

        if (exactTargets.has(normalizedLabel)) {
            return exactTargets.get(normalizedLabel);
        }

        let match = null;
        for (const candidate of prefixTargets) {
            if (!normalizedLabel.startsWith(candidate.prefix)) {
                continue;
            }
            if (!match || candidate.prefix.length > match.prefix.length) {
                match = candidate;
            }
        }
        if (match) {
            return match.target;
        }

        return 5000;
    }

    static #resolvePromptProgressTargetForRun(label, characterStats) {
        const configuredTarget = LLMClient.resolvePromptProgressCharacterTarget(label);
        const averageOutputCharacters = Number(characterStats?.averageOutputCharacters);
        if (Number.isFinite(averageOutputCharacters) && averageOutputCharacters > 0) {
            return averageOutputCharacters;
        }
        return configuredTarget;
    }

    static calculatePromptProgressFraction(receivedCharacters, targetCharacters) {
        const received = Number(receivedCharacters);
        if (!Number.isFinite(received) || received < 0) {
            throw new Error('Prompt progress received characters must be a finite number >= 0.');
        }
        const target = Number(targetCharacters);
        if (!Number.isFinite(target) || target <= 0) {
            throw new Error('Prompt progress target characters must be a finite number > 0.');
        }
        if (received <= target) {
            return 0.75 * (received / target);
        }
        return 0.75 + 0.25 * (1 - (0.5 ** ((received - target) / target)));
    }

    static #getPromptOutputCharacterStatsPath() {
        return path.join(Globals.getLogDirectory(), PROMPT_OUTPUT_CHARACTER_STATS_FILENAME);
    }

    static #createEmptyPromptOutputCharacterStatsFile() {
        return {
            version: PROMPT_OUTPUT_CHARACTER_STATS_VERSION,
            updatedAt: null,
            prompts: {}
        };
    }

    static #assertPromptOutputCharacterStatNumber(value, pathLabel, { integer = true, allowNull = false } = {}) {
        if (value === null && allowNull) {
            return;
        }
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
            throw new Error(`Prompt output character stats invalid numeric value at ${pathLabel}.`);
        }
        if (integer && !Number.isInteger(value)) {
            throw new Error(`Prompt output character stats invalid numeric value at ${pathLabel}; expected an integer.`);
        }
    }

    static #validatePromptOutputCharacterStatsFile(stats, statsPath) {
        if (!stats || typeof stats !== 'object' || Array.isArray(stats)) {
            throw new Error(`Prompt output character stats file must contain an object: ${statsPath}`);
        }
        if (stats.version !== PROMPT_OUTPUT_CHARACTER_STATS_VERSION) {
            throw new Error(
                `Prompt output character stats file has unsupported version at ${statsPath}; `
                + `expected ${PROMPT_OUTPUT_CHARACTER_STATS_VERSION}.`
            );
        }
        if (!(stats.updatedAt === null || typeof stats.updatedAt === 'string')) {
            throw new Error(`Prompt output character stats updatedAt must be a string or null: ${statsPath}`);
        }
        if (!stats.prompts || typeof stats.prompts !== 'object' || Array.isArray(stats.prompts)) {
            throw new Error(`Prompt output character stats prompts must be an object: ${statsPath}`);
        }
        for (const [rawLabel, entry] of Object.entries(stats.prompts)) {
            const normalizedLabel = LLMClient.#normalizePromptLabel(rawLabel);
            if (!normalizedLabel || rawLabel !== normalizedLabel) {
                throw new Error(`Prompt output character stats prompt key "${rawLabel}" must be a normalized prompt label.`);
            }
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                throw new Error(`Prompt output character stats entry for "${rawLabel}" must be an object.`);
            }
            LLMClient.#assertPromptOutputCharacterStatNumber(entry.runs, `prompts.${rawLabel}.runs`);
            LLMClient.#assertPromptOutputCharacterStatNumber(
                entry.totalOutputCharacters,
                `prompts.${rawLabel}.totalOutputCharacters`
            );
            LLMClient.#assertPromptOutputCharacterStatNumber(
                entry.averageOutputCharacters,
                `prompts.${rawLabel}.averageOutputCharacters`,
                { integer: false, allowNull: true }
            );
            LLMClient.#assertPromptOutputCharacterStatNumber(
                entry.lastOutputCharacters,
                `prompts.${rawLabel}.lastOutputCharacters`,
                { allowNull: true }
            );
            if (!(entry.updatedAt === null || typeof entry.updatedAt === 'string')) {
                throw new Error(`Prompt output character stats updatedAt for "${rawLabel}" must be a string or null.`);
            }
            if (entry.runs === 0) {
                if (
                    entry.totalOutputCharacters !== 0
                    || entry.averageOutputCharacters !== null
                    || entry.lastOutputCharacters !== null
                    || entry.updatedAt !== null
                ) {
                    throw new Error(`Prompt output character stats entry for "${rawLabel}" is inconsistent for zero runs.`);
                }
            } else if (entry.averageOutputCharacters === null || entry.lastOutputCharacters === null) {
                throw new Error(`Prompt output character stats entry for "${rawLabel}" is missing run values.`);
            }
        }
    }

    static #loadPromptOutputCharacterStats() {
        const statsPath = LLMClient.#getPromptOutputCharacterStatsPath();
        if (
            LLMClient.#promptOutputCharacterStats
            && LLMClient.#promptOutputCharacterStatsPath === statsPath
        ) {
            return LLMClient.#promptOutputCharacterStats;
        }

        let stats;
        if (!fs.existsSync(statsPath)) {
            stats = LLMClient.#createEmptyPromptOutputCharacterStatsFile();
        } else {
            const raw = fs.readFileSync(statsPath, 'utf8');
            try {
                stats = JSON.parse(raw);
            } catch (error) {
                throw new Error(`Prompt output character stats invalid JSON at ${statsPath}: ${error.message}`);
            }
            LLMClient.#validatePromptOutputCharacterStatsFile(stats, statsPath);
        }
        stats = LLMClient.#canonicalizePromptOutputCharacterStatsFile(stats);
        LLMClient.#validatePromptOutputCharacterStatsFile(stats, statsPath);

        LLMClient.#promptOutputCharacterStats = stats;
        LLMClient.#promptOutputCharacterStatsPath = statsPath;
        return stats;
    }

    static #writePromptOutputCharacterStats(stats) {
        const statsPath = LLMClient.#getPromptOutputCharacterStatsPath();
        const logDir = path.dirname(statsPath);
        fs.mkdirSync(logDir, { recursive: true });
        LLMClient.#validatePromptOutputCharacterStatsFile(stats, statsPath);
        const tmpPath = `${statsPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPath, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');
        fs.renameSync(tmpPath, statsPath);
        LLMClient.#promptOutputCharacterStats = stats;
        LLMClient.#promptOutputCharacterStatsPath = statsPath;
    }

    static #emptyPromptOutputCharacterStatsEntry() {
        return {
            runs: 0,
            totalOutputCharacters: 0,
            averageOutputCharacters: null,
            lastOutputCharacters: null,
            updatedAt: null
        };
    }

    static #resolvePromptOutputCharacterStatsLabel(label) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(label);
        if (!normalizedLabel) {
            return '';
        }
        for (const baseLabel of PROMPT_OUTPUT_CHARACTER_STATS_BASE_LABEL_PREFIXES) {
            if (normalizedLabel === baseLabel || normalizedLabel.startsWith(`${baseLabel}_`)) {
                return baseLabel;
            }
        }
        return normalizedLabel;
    }

    static #mergePromptOutputCharacterStatsEntry(existingEntry, nextEntry) {
        if (!existingEntry) {
            return { ...nextEntry };
        }
        const runs = existingEntry.runs + nextEntry.runs;
        const totalOutputCharacters = existingEntry.totalOutputCharacters + nextEntry.totalOutputCharacters;
        let latest = existingEntry;
        const existingUpdatedAt = typeof existingEntry.updatedAt === 'string' ? existingEntry.updatedAt : '';
        const nextUpdatedAt = typeof nextEntry.updatedAt === 'string' ? nextEntry.updatedAt : '';
        if (nextUpdatedAt && (!existingUpdatedAt || nextUpdatedAt >= existingUpdatedAt)) {
            latest = nextEntry;
        }

        return {
            runs,
            totalOutputCharacters,
            averageOutputCharacters: runs > 0 ? totalOutputCharacters / runs : null,
            lastOutputCharacters: runs > 0 ? latest.lastOutputCharacters : null,
            updatedAt: runs > 0 ? latest.updatedAt : null
        };
    }

    static #canonicalizePromptOutputCharacterStatsFile(stats) {
        const canonicalPrompts = {};
        for (const [rawLabel, entry] of Object.entries(stats.prompts)) {
            const statsLabel = LLMClient.#resolvePromptOutputCharacterStatsLabel(rawLabel);
            if (!statsLabel) {
                throw new Error(`Prompt output character stats prompt key "${rawLabel}" must resolve to a prompt label.`);
            }
            canonicalPrompts[statsLabel] = LLMClient.#mergePromptOutputCharacterStatsEntry(
                canonicalPrompts[statsLabel],
                entry
            );
        }
        return {
            ...stats,
            prompts: canonicalPrompts
        };
    }

    static #normalizePromptProgressTargetPatternDisplay(pattern) {
        const { wildcard, key } = LLMClient.#normalizePromptProgressTargetPatternKey(pattern);
        if (!key) {
            throw new Error(`Prompt progress character target "${pattern}" has an empty label pattern.`);
        }
        if (wildcard) {
            for (const baseLabel of PROMPT_OUTPUT_CHARACTER_STATS_BASE_LABEL_PREFIXES) {
                if (key === baseLabel || key === `${baseLabel}_`) {
                    return baseLabel;
                }
            }
        }
        return wildcard ? `${key}*` : key;
    }

    static getPromptOutputCharacterStats(label) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(label);
        if (!normalizedLabel) {
            throw new Error('Prompt output character stats require a prompt label.');
        }
        const statsLabel = LLMClient.#resolvePromptOutputCharacterStatsLabel(normalizedLabel);
        const stats = LLMClient.#loadPromptOutputCharacterStats();
        const entry = stats.prompts[statsLabel];
        if (!entry) {
            return LLMClient.#emptyPromptOutputCharacterStatsEntry();
        }
        return { ...entry };
    }

    static listPromptOutputCharacterStats({ includeConfiguredTargets = true } = {}) {
        const stats = LLMClient.#loadPromptOutputCharacterStats();
        const rowsByLabel = new Map();

        const addRow = (label, entry, targetCharacters = null) => {
            const promptLabel = typeof label === 'string' ? label.trim() : '';
            if (!promptLabel) {
                throw new Error('Prompt output character stats list encountered an empty prompt label.');
            }
            const sourceEntry = entry || LLMClient.#emptyPromptOutputCharacterStatsEntry();
            rowsByLabel.set(promptLabel, {
                prompt: promptLabel,
                runs: sourceEntry.runs,
                totalOutputCharacters: sourceEntry.totalOutputCharacters,
                averageOutputCharacters: sourceEntry.averageOutputCharacters,
                lastOutputCharacters: sourceEntry.lastOutputCharacters,
                updatedAt: sourceEntry.updatedAt,
                targetCharacters
            });
        };

        for (const [label, entry] of Object.entries(stats.prompts)) {
            addRow(label, entry);
        }

        if (includeConfiguredTargets) {
            const targets = LLMClient.#getPromptProgressCharacterTargets();
            if (targets) {
                for (const [rawPattern, rawTarget] of Object.entries(targets)) {
                    const targetCharacters = Number(rawTarget);
                    if (!Number.isFinite(targetCharacters) || targetCharacters <= 0) {
                        throw new Error(`Prompt progress character target "${rawPattern}" must be a finite number > 0.`);
                    }
                    const displayLabel = LLMClient.#normalizePromptProgressTargetPatternDisplay(rawPattern);
                    if (rowsByLabel.has(displayLabel)) {
                        rowsByLabel.get(displayLabel).targetCharacters = targetCharacters;
                    } else {
                        addRow(displayLabel, LLMClient.#emptyPromptOutputCharacterStatsEntry(), targetCharacters);
                    }
                }
            }
        }

        return Array.from(rowsByLabel.values())
            .sort((a, b) => a.prompt.localeCompare(b.prompt));
    }

    static clearPromptOutputCharacterStats() {
        const currentStats = LLMClient.#loadPromptOutputCharacterStats();
        const clearedPromptCount = Object.keys(currentStats.prompts).length;
        const stats = LLMClient.#createEmptyPromptOutputCharacterStatsFile();
        stats.updatedAt = new Date().toISOString();
        LLMClient.#writePromptOutputCharacterStats(stats);
        return {
            clearedPromptCount,
            updatedAt: stats.updatedAt
        };
    }

    static recordPromptOutputCharacters(label, outputCharacters) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(label);
        if (!normalizedLabel) {
            throw new Error('Prompt output character stats require a prompt label.');
        }
        if (LLMClient.#hasPromptProgressCharacterTargetsConfigured()) {
            LLMClient.resolvePromptProgressCharacterTarget(normalizedLabel);
        }
        const characterCount = Number(outputCharacters);
        if (!Number.isFinite(characterCount) || characterCount < 0 || !Number.isInteger(characterCount)) {
            throw new Error('Prompt output character count must be a finite integer >= 0.');
        }

        const stats = LLMClient.#loadPromptOutputCharacterStats();
        const statsLabel = LLMClient.#resolvePromptOutputCharacterStatsLabel(normalizedLabel);
        const previous = stats.prompts[statsLabel] || LLMClient.#emptyPromptOutputCharacterStatsEntry();
        const updatedAt = new Date().toISOString();
        const runs = previous.runs + 1;
        const totalOutputCharacters = previous.totalOutputCharacters + characterCount;
        stats.prompts[statsLabel] = {
            runs,
            totalOutputCharacters,
            averageOutputCharacters: totalOutputCharacters / runs,
            lastOutputCharacters: characterCount,
            updatedAt
        };
        stats.updatedAt = updatedAt;
        LLMClient.#writePromptOutputCharacterStats(stats);
        return { ...stats.prompts[statsLabel] };
    }

    static resetPromptOutputCharacterStatsForTests() {
        LLMClient.#promptOutputCharacterStats = null;
        LLMClient.#promptOutputCharacterStatsPath = null;
    }

    static resetLiveTokenStreamCapabilitiesForTests() {
        LLMClient.#failedLiveTokenStreamCapabilityKeys.clear();
    }

    static #buildPromptOutputCharacterStatsHeader(metadataLabel) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(metadataLabel) || 'unknown';
        const statsLabel = LLMClient.#resolvePromptOutputCharacterStatsLabel(normalizedLabel) || normalizedLabel;
        const stats = LLMClient.getPromptOutputCharacterStats(normalizedLabel);
        const lines = [
            '=== PROMPT OUTPUT CHARACTER STATS ===',
            `Prompt: ${statsLabel}`,
            `Runs: ${stats.runs}`,
            `Average Output Characters: ${stats.averageOutputCharacters === null ? 'null' : stats.averageOutputCharacters}`
        ];
        if (statsLabel !== normalizedLabel) {
            lines.push(`Source Prompt: ${normalizedLabel}`);
        }
        if (stats.lastOutputCharacters !== null) {
            lines.push(`Latest Output Characters: ${stats.lastOutputCharacters}`);
        }
        lines.push('');
        return lines;
    }

    static #recordSuccessfulCompletionOutputCharacters(metadataLabel, responseContent, { toolCalls = [] } = {}) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(metadataLabel);
        if (!normalizedLabel) {
            return null;
        }
        const outputCharacters = LLMClient.#countTextCharacters(responseContent);
        if (outputCharacters === 0 && Array.isArray(toolCalls) && toolCalls.length > 0) {
            return null;
        }
        return LLMClient.recordPromptOutputCharacters(normalizedLabel, outputCharacters);
    }

    static resetForcedOutputState() {
        if (
            LLMClient.#completionCassetteSemaphore.current > 0
            || LLMClient.#completionCassetteSemaphore.queue.length > 0
        ) {
            throw new Error('Cannot reset forced-output state while completion cassette requests are active or queued.');
        }
        LLMClient.#forcedOutputFixtureSource = null;
        LLMClient.#forcedOutputFixtureData = null;
        LLMClient.#forcedOutputLabelCounters = new Map();
        LLMClient.#completionCassetteSemaphore = new Semaphore(1);
        LLMCompletionCassette.resetRuntimeState();
    }

    static #getCompletionCassetteSerializationStatus() {
        return {
            active: LLMClient.#completionCassetteSemaphore.current > 0,
            queued: LLMClient.#completionCassetteSemaphore.queue.length
        };
    }

    static #resolveForcedOutputFixturePath() {
        const envPath = typeof process.env.LLM_FORCE_OUTPUTS_FILE === 'string'
            ? process.env.LLM_FORCE_OUTPUTS_FILE.trim()
            : '';
        if (envPath) {
            return envPath;
        }
        const configPath = typeof Globals?.config?.ai?.force_outputs_file === 'string'
            ? Globals.config.ai.force_outputs_file.trim()
            : '';
        return configPath || '';
    }

    static #loadForcedOutputFixtureFromDisk(sourcePath) {
        const fs = require('fs');
        const path = require('path');
        const baseDir = Globals?.baseDir || process.cwd();
        const resolvedPath = path.isAbsolute(sourcePath)
            ? sourcePath
            : path.join(baseDir, sourcePath);
        if (!fs.existsSync(resolvedPath)) {
            throw new Error(`Forced output fixture file not found: ${resolvedPath}`);
        }
        const raw = fs.readFileSync(resolvedPath, 'utf8');
        let parsed = null;
        try {
            parsed = JSON.parse(raw);
        } catch (error) {
            throw new Error(`Forced output fixture JSON is invalid (${resolvedPath}): ${error.message}`);
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error(`Forced output fixture must be a JSON object: ${resolvedPath}`);
        }
        if (LLMCompletionCassette.isVersion2Document(parsed)) {
            return LLMCompletionCassette.parseReplayDocument(parsed, {
                sourcePath,
                resolvedPath
            });
        }
        const groupsSource = (() => {
            if (parsed.byMetadataLabel && typeof parsed.byMetadataLabel === 'object' && !Array.isArray(parsed.byMetadataLabel)) {
                return parsed.byMetadataLabel;
            }
            if (parsed.labels && typeof parsed.labels === 'object' && !Array.isArray(parsed.labels)) {
                return parsed.labels;
            }
            if (parsed.outputs && typeof parsed.outputs === 'object' && !Array.isArray(parsed.outputs)) {
                return parsed.outputs;
            }
            const excluded = new Set(['strict', 'description']);
            const inferred = {};
            for (const [key, value] of Object.entries(parsed)) {
                if (excluded.has(key)) {
                    continue;
                }
                inferred[key] = value;
            }
            return inferred;
        })();
        if (!groupsSource || typeof groupsSource !== 'object' || Array.isArray(groupsSource)) {
            throw new Error(`Forced output fixture must define object groups under byMetadataLabel/labels/outputs: ${resolvedPath}`);
        }

        const groups = new Map();
        for (const [label, entries] of Object.entries(groupsSource)) {
            if (!Array.isArray(entries)) {
                throw new Error(`Forced output fixture label "${label}" must be an array in ${resolvedPath}.`);
            }
            groups.set(String(label), entries);
        }
        if (!groups.size) {
            throw new Error(`Forced output fixture has no label entries: ${resolvedPath}`);
        }

        return {
            sourcePath,
            resolvedPath,
            strict: parsed.strict !== false,
            groups
        };
    }

    static #getForcedOutputFixture() {
        const sourcePath = LLMClient.#resolveForcedOutputFixturePath();
        if (!sourcePath) {
            return null;
        }
        if (LLMClient.#forcedOutputFixtureData && LLMClient.#forcedOutputFixtureSource === sourcePath) {
            return LLMClient.#forcedOutputFixtureData;
        }
        const fixture = LLMClient.#loadForcedOutputFixtureFromDisk(sourcePath);
        LLMClient.#forcedOutputFixtureSource = sourcePath;
        LLMClient.#forcedOutputFixtureData = fixture;
        LLMClient.#forcedOutputLabelCounters = new Map();
        return fixture;
    }

    static #resolveForcedOutputFromFixture(metadataLabel = '', requestDescriptor = null) {
        const fixture = LLMClient.#getForcedOutputFixture();
        if (!fixture) {
            return null;
        }

        if (fixture.version === LLMCompletionCassette.version) {
            if (!requestDescriptor) {
                throw new Error('Version 2 completion cassette replay requires a request descriptor.');
            }
            const lease = LLMCompletionCassette.beginReplay(fixture, requestDescriptor);
            return {
                [COMPLETION_CASSETTE_RESOLUTION]: true,
                output: lease.response,
                lease
            };
        }

        const rawLabel = typeof metadataLabel === 'string' ? metadataLabel.trim() : '';
        const normalizedLabel = LLMClient.#normalizePromptLabel(rawLabel) || 'unknown';
        const preferredLabels = [];
        if (rawLabel) {
            preferredLabels.push(rawLabel);
        }
        preferredLabels.push(normalizedLabel);
        if (!preferredLabels.includes('unknown')) {
            preferredLabels.push('unknown');
        }

        let resolvedLabel = null;
        let bucket = null;
        for (const key of preferredLabels) {
            if (fixture.groups.has(key)) {
                resolvedLabel = key;
                bucket = fixture.groups.get(key);
                break;
            }
        }

        const resolveGroupedBucket = (baseLabel) => {
            const normalizedBase = typeof baseLabel === 'string' ? baseLabel.trim() : '';
            if (!normalizedBase) {
                return null;
            }
            const prefix = `${normalizedBase}_group_`;
            const groupedEntries = [];
            for (const [key, entries] of fixture.groups.entries()) {
                if (!key.startsWith(prefix)) {
                    continue;
                }
                const suffix = key.slice(prefix.length).trim();
                const order = Number.parseInt(suffix, 10);
                groupedEntries.push({
                    key,
                    entries,
                    hasNumericOrder: Number.isInteger(order),
                    order: Number.isInteger(order) ? order : Number.MAX_SAFE_INTEGER,
                    suffix
                });
            }

            if (!groupedEntries.length) {
                return null;
            }

            groupedEntries.sort((left, right) => {
                if (left.hasNumericOrder && right.hasNumericOrder && left.order !== right.order) {
                    return left.order - right.order;
                }
                if (left.hasNumericOrder !== right.hasNumericOrder) {
                    return left.hasNumericOrder ? -1 : 1;
                }
                return left.key.localeCompare(right.key);
            });

            const flattened = groupedEntries.flatMap(entry => entry.entries);
            return flattened.length ? flattened : null;
        };

        if (!bucket) {
            const promptPrefixedKeys = [];
            for (const key of preferredLabels) {
                if (!key || key === 'unknown') {
                    continue;
                }
                promptPrefixedKeys.push(`prompt_${key}`);
            }
            for (const key of promptPrefixedKeys) {
                if (fixture.groups.has(key)) {
                    resolvedLabel = key;
                    bucket = fixture.groups.get(key);
                    break;
                }
            }
        }

        if (!bucket) {
            for (const key of preferredLabels) {
                const groupedBucket = resolveGroupedBucket(key);
                if (groupedBucket) {
                    resolvedLabel = key;
                    bucket = groupedBucket;
                    break;
                }
            }
        }

        if (!bucket) {
            if (fixture.strict) {
                throw new Error(`No forced output bucket configured for metadataLabel "${rawLabel || 'unknown'}" (normalized="${normalizedLabel}").`);
            }
            return null;
        }

        const index = LLMClient.#forcedOutputLabelCounters.get(resolvedLabel) || 0;
        if (index >= bucket.length) {
            if (fixture.strict) {
                throw new Error(`Forced output bucket "${resolvedLabel}" is exhausted at index ${index} (total=${bucket.length}).`);
            }
            return null;
        }

        const entry = bucket[index];
        LLMClient.#forcedOutputLabelCounters.set(resolvedLabel, index + 1);
        if (typeof entry !== 'string' && (!entry || typeof entry !== 'object')) {
            throw new Error(`Forced output entry "${resolvedLabel}" index ${index} must be a string or object.`);
        }
        return entry;
    }

    static getCompletionCassetteStatus() {
        const serialization = LLMClient.#getCompletionCassetteSerializationStatus();
        const replaySource = LLMClient.#resolveForcedOutputFixturePath();
        let replay = { active: false, version: null };
        if (replaySource) {
            const fixture = LLMClient.#getForcedOutputFixture();
            if (fixture?.version === LLMCompletionCassette.version) {
                replay = LLMCompletionCassette.getReplayStatus(fixture);
            } else if (fixture) {
                let total = 0;
                for (const entries of fixture.groups.values()) {
                    total += entries.length;
                }
                replay = {
                    active: true,
                    version: 1,
                    sourcePath: fixture.sourcePath,
                    resolvedPath: fixture.resolvedPath,
                    strict: fixture.strict === true,
                    total,
                    consumed: Array.from(LLMClient.#forcedOutputLabelCounters.values())
                        .reduce((sum, count) => sum + count, 0),
                    allConsumed: null
                };
            }
        }
        const recordingSource = LLMCompletionCassette.resolveRecordingSource(Globals?.config);
        const recording = LLMCompletionCassette.getRecordingStatus({
            sourcePath: recordingSource,
            baseDir: Globals?.baseDir || process.cwd()
        });
        if (replay.active) {
            replay.completionActive = replay.completionActive === true || serialization.active;
            replay.completionQueued = serialization.queued;
        }
        if (recording.active) {
            recording.completionActive = recording.completionActive === true || serialization.active;
            recording.completionQueued = serialization.queued;
        }
        return { replay, recording, serialization };
    }

    static assertCompletionCassetteConsumed() {
        const status = LLMClient.getCompletionCassetteStatus().replay;
        if (!status.active) {
            throw new Error('No completion cassette replay is active.');
        }
        if (status.version !== LLMCompletionCassette.version) {
            throw new Error('Completion cassette consumption assertions require a version 2 replay.');
        }
        if (status.completionActive) {
            throw new Error('Cannot assert completion cassette consumption while a completion is active.');
        }
        if (status.completionQueued > 0) {
            throw new Error(
                `Cannot assert completion cassette consumption while ${status.completionQueued} completion request`
                + `${status.completionQueued === 1 ? ' is' : 's are'} queued.`
            );
        }
        if (status.failureCount > 0) {
            throw new Error(
                `Completion cassette replay recorded ${status.failureCount} strict failure`
                + `${status.failureCount === 1 ? '' : 's'}; last failure: `
                + `${status.lastFailure?.message || 'unknown replay failure'}`
            );
        }
        if (!status.allConsumed) {
            throw new Error(
                `Completion cassette has ${status.remaining} unused entr${status.remaining === 1 ? 'y' : 'ies'} `
                + `(consumed=${status.consumed}, total=${status.total}).`
            );
        }
        return status;
    }

    static completeCompletionCassetteRecording({ description = undefined } = {}) {
        const sourcePath = LLMCompletionCassette.resolveRecordingSource(Globals?.config);
        if (!sourcePath) {
            throw new Error('No completion cassette recording destination is configured.');
        }
        const serialization = LLMClient.#getCompletionCassetteSerializationStatus();
        if (serialization.active || serialization.queued > 0) {
            throw new Error(
                'Cannot complete a cassette while completion requests are active or queued '
                + `(active=${serialization.active}, queued=${serialization.queued}).`
            );
        }
        return LLMCompletionCassette.completeRecording({
            sourcePath,
            baseDir: Globals?.baseDir || process.cwd(),
            description
        });
    }

    static resetIncompleteCompletionCassetteRecording({ description = undefined } = {}) {
        const sourcePath = LLMCompletionCassette.resolveRecordingSource(Globals?.config);
        if (!sourcePath) {
            throw new Error('No completion cassette recording destination is configured.');
        }
        const serialization = LLMClient.#getCompletionCassetteSerializationStatus();
        if (serialization.active || serialization.queued > 0) {
            throw new Error(
                'Cannot reset a cassette while completion requests are active or queued '
                + `(active=${serialization.active}, queued=${serialization.queued}).`
            );
        }
        return LLMCompletionCassette.resetIncompleteRecording({
            sourcePath,
            baseDir: Globals?.baseDir || process.cwd(),
            description
        });
    }

    static #isPlainObject(value) {
        return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    }

    static #cloneJsonCompatibleValue(value) {
        if (Array.isArray(value)) {
            return value.map(item => LLMClient.#cloneJsonCompatibleValue(item));
        }
        if (LLMClient.#isPlainObject(value)) {
            const clone = {};
            for (const [key, entry] of Object.entries(value)) {
                clone[key] = LLMClient.#cloneJsonCompatibleValue(entry);
            }
            return clone;
        }
        return value;
    }

    // Merge override custom_args profiles while preserving null deletion markers.
    static #mergeCustomArgsForOverrideProfiles(target, source) {
        if (!LLMClient.#isPlainObject(source)) {
            throw new Error('AI model override custom_args must be an object.');
        }
        for (const [key, value] of Object.entries(source)) {
            if (value === undefined) {
                continue;
            }
            if (LLMClient.#isPlainObject(value)) {
                const existing = target[key];
                const mergedChild = LLMClient.#isPlainObject(existing)
                    ? { ...existing }
                    : {};
                LLMClient.#mergeCustomArgsForOverrideProfiles(mergedChild, value);
                target[key] = mergedChild;
                continue;
            }
            target[key] = LLMClient.#cloneJsonCompatibleValue(value);
        }
        return target;
    }

    // Merge effective custom_args onto base args; null deletes keys.
    static #mergeEffectiveCustomArgs(target, source) {
        if (!LLMClient.#isPlainObject(source)) {
            throw new Error('custom_args must be an object.');
        }
        for (const [key, value] of Object.entries(source)) {
            if (value === undefined) {
                continue;
            }
            if (value === null) {
                delete target[key];
                continue;
            }
            if (LLMClient.#isPlainObject(value)) {
                const existing = target[key];
                const mergedChild = LLMClient.#isPlainObject(existing)
                    ? { ...existing }
                    : {};
                LLMClient.#mergeEffectiveCustomArgs(mergedChild, value);
                if (Object.keys(mergedChild).length === 0) {
                    delete target[key];
                } else {
                    target[key] = mergedChild;
                }
                continue;
            }
            target[key] = LLMClient.#cloneJsonCompatibleValue(value);
        }
        return target;
    }

    // Merge override headers profiles while preserving null deletion markers.
    static #mergeHeadersForOverrideProfiles(target, source) {
        if (!LLMClient.#isPlainObject(source)) {
            throw new Error('AI model override headers must be an object.');
        }
        for (const [rawKey, rawValue] of Object.entries(source)) {
            if (rawValue === undefined) {
                continue;
            }
            const key = typeof rawKey === 'string' ? rawKey.trim() : '';
            if (!key) {
                throw new Error('AI model override headers keys must be non-empty strings.');
            }
            if (rawValue === null) {
                target[key] = null;
                continue;
            }
            if (typeof rawValue !== 'string') {
                throw new Error(`AI model override header "${key}" must be a string or null.`);
            }
            target[key] = rawValue;
        }
        return target;
    }

    // Merge effective headers onto base headers; null deletes keys.
    static #mergeEffectiveHeaders(target, source) {
        if (!LLMClient.#isPlainObject(source)) {
            throw new Error('headers must be an object.');
        }
        for (const [rawKey, rawValue] of Object.entries(source)) {
            if (rawValue === undefined) {
                continue;
            }
            const key = typeof rawKey === 'string' ? rawKey.trim() : '';
            if (!key) {
                throw new Error('headers keys must be non-empty strings.');
            }
            if (rawValue === null) {
                delete target[key];
                continue;
            }
            if (typeof rawValue !== 'string') {
                throw new Error(`header "${key}" must be a string.`);
            }
            target[key] = rawValue;
        }
        return target;
    }

    static #buildEffectiveHeaders({ baseHeaders, overrideHeaders } = {}) {
        let effective = {};
        if (baseHeaders !== undefined && baseHeaders !== null) {
            if (!LLMClient.#isPlainObject(baseHeaders)) {
                throw new Error('config.ai.headers must be an object when provided.');
            }
            for (const [rawKey, rawValue] of Object.entries(baseHeaders)) {
                const key = typeof rawKey === 'string' ? rawKey.trim() : '';
                if (!key) {
                    throw new Error('config.ai.headers keys must be non-empty strings.');
                }
                if (typeof rawValue !== 'string') {
                    throw new Error(`config.ai.headers.${key} must be a string.`);
                }
                effective[key] = rawValue;
            }
        }

        if (overrideHeaders !== undefined) {
            if (overrideHeaders === null) {
                effective = {};
            } else {
                if (!LLMClient.#isPlainObject(overrideHeaders)) {
                    throw new Error('ai_model_overrides.*.headers must be an object or null.');
                }
                LLMClient.#mergeEffectiveHeaders(effective, overrideHeaders);
            }
        }

        return effective;
    }

    static #assertCustomArgsNoReservedTopLevelKeys(customArgs) {
        if (!LLMClient.#isPlainObject(customArgs)) {
            throw new Error('custom_args must be an object.');
        }
        const reservedKeys = new Set([
            'messages',
            'model',
            'seed',
            'stream',
            'max_tokens',
            'temperature',
            'top_p',
            'frequency_penalty',
            'presence_penalty'
        ]);
        for (const key of Object.keys(customArgs)) {
            const normalized = String(key).trim().toLowerCase();
            if (reservedKeys.has(normalized)) {
                throw new Error(`ai.custom_args cannot include reserved top-level key "${key}".`);
            }
        }
    }

    static #buildEffectiveCustomArgs({ baseCustomArgs, overrideCustomArgs } = {}) {
        let effective = {};
        if (baseCustomArgs !== undefined && baseCustomArgs !== null) {
            if (!LLMClient.#isPlainObject(baseCustomArgs)) {
                throw new Error('config.ai.custom_args must be an object when provided.');
            }
            effective = LLMClient.#cloneJsonCompatibleValue(baseCustomArgs);
        }

        if (overrideCustomArgs !== undefined) {
            if (overrideCustomArgs === null) {
                effective = {};
            } else {
                if (!LLMClient.#isPlainObject(overrideCustomArgs)) {
                    throw new Error('ai_model_overrides.*.custom_args must be an object or null.');
                }
                LLMClient.#mergeEffectiveCustomArgs(effective, overrideCustomArgs);
            }
        }

        LLMClient.#assertCustomArgsNoReservedTopLevelKeys(effective);
        return effective;
    }

    static #resolveAiModelOverrides(metadataLabel, globalConfig = Globals?.config) {
        const normalizedLabel = LLMClient.#normalizePromptLabel(metadataLabel);
        if (!normalizedLabel) {
            return { overrides: null, profiles: [] };
        }

        const overrideProfiles = globalConfig?.ai_model_overrides;
        if (!overrideProfiles || typeof overrideProfiles !== 'object' || Array.isArray(overrideProfiles)) {
            return { overrides: null, profiles: [] };
        }

        const overrides = {};
        const appliedProfiles = [];
        for (const [profileName, profileConfig] of Object.entries(overrideProfiles)) {
            if (!profileConfig || typeof profileConfig !== 'object' || Array.isArray(profileConfig)) {
                continue;
            }

            const prompts = Array.isArray(profileConfig.prompts) ? profileConfig.prompts : [];
            const matchesPrompt = prompts.some((promptLabel) => (
                LLMClient.#normalizePromptLabel(promptLabel) === normalizedLabel
            ));
            if (!matchesPrompt) {
                continue;
            }

            appliedProfiles.push(profileName);
            for (const [key, value] of Object.entries(profileConfig)) {
                if (key === 'prompts' || value === undefined) {
                    continue;
                }
                if (key === 'custom_args') {
                    if (value === null) {
                        overrides.custom_args = null;
                        continue;
                    }
                    if (!LLMClient.#isPlainObject(value)) {
                        throw new Error(`ai_model_overrides.${profileName}.custom_args must be an object or null.`);
                    }
                    const existingCustomArgs = overrides.custom_args;
                    if (!LLMClient.#isPlainObject(existingCustomArgs)) {
                        overrides.custom_args = {};
                    }
                    LLMClient.#mergeCustomArgsForOverrideProfiles(overrides.custom_args, value);
                    continue;
                }
                if (key === 'headers') {
                    if (value === null) {
                        overrides.headers = null;
                        continue;
                    }
                    if (!LLMClient.#isPlainObject(value)) {
                        throw new Error(`ai_model_overrides.${profileName}.headers must be an object or null.`);
                    }
                    const existingHeaders = overrides.headers;
                    if (!LLMClient.#isPlainObject(existingHeaders)) {
                        overrides.headers = {};
                    }
                    LLMClient.#mergeHeadersForOverrideProfiles(overrides.headers, value);
                    continue;
                }
                overrides[key] = value;
            }
        }

        if (!Object.keys(overrides).length) {
            return { overrides: null, profiles: appliedProfiles };
        }
        return { overrides, profiles: appliedProfiles };
    }

    static #resolveEffectiveAiConfiguration(metadataLabel, globalConfig = Globals?.config) {
        const source = globalConfig?.ai;
        if (!source || typeof source !== 'object' || Array.isArray(source)) {
            throw new Error('Globals.config.ai is not set; AI configuration unavailable.');
        }

        let aiConfig;
        try {
            aiConfig = JSON.parse(JSON.stringify(source));
        } catch (error) {
            throw new Error(`Failed to clone AI configuration: ${error.message}`);
        }
        // Adamant releases VRAM on the root GPU regardless of which model writes the image prompt.
        if (aiConfig.image_generation_handoff?.provider === 'adamant') {
            delete aiConfig.image_generation_handoff;
        }

        const { overrides, profiles } = LLMClient.#resolveAiModelOverrides(metadataLabel, globalConfig);
        let overrideCustomArgs;
        let overrideHeaders;
        if (overrides) {
            for (const [key, value] of Object.entries(overrides)) {
                if (key === 'custom_args') {
                    overrideCustomArgs = value;
                    continue;
                }
                if (key === 'headers') {
                    overrideHeaders = value;
                    continue;
                }
                aiConfig[key] = value;
            }
        }

        return {
            aiConfig,
            overrideCustomArgs,
            overrideHeaders,
            profiles
        };
    }

    static resolveEffectiveAiConfiguration(metadataLabel, globalConfig = Globals?.config) {
        return LLMClient.#resolveEffectiveAiConfiguration(metadataLabel, globalConfig);
    }

    static async resolveOpenAICompatibleModelManagementTarget(metadataLabel = 'image_prompt_generation') {
        const resolved = LLMClient.#resolveEffectiveAiConfiguration(metadataLabel, Globals?.config);
        const aiConfig = resolved.aiConfig;
        if (aiConfig.unload_during_image_generation !== true) {
            throw new Error(
                `AI model unload lifecycle is not enabled for prompt label "${metadataLabel}".`
            );
        }
        const backend = LLMClient.resolveBackend(aiConfig);
        if (backend !== 'openai_compatible') {
            throw new Error(
                'ai.unload_during_image_generation requires the openai_compatible backend and a llama.cpp router endpoint.'
            );
        }

        const model = typeof aiConfig.model === 'string' ? aiConfig.model.trim() : '';
        if (!model) {
            throw new Error('ai.unload_during_image_generation requires a configured AI model.');
        }
        return LLMClient.#buildOpenAICompatibleRouterTarget({
            aiConfig,
            model,
            overrideHeaders: resolved.overrideHeaders
        });
    }

    static async resolveStrataVramManagementTarget(metadataLabel = 'image_prompt_generation') {
        const resolved = LLMClient.#resolveEffectiveAiConfiguration(metadataLabel, Globals?.config);
        const aiConfig = resolved.aiConfig;
        const handoff = resolveImageGenerationHandoff(aiConfig);
        if (handoff?.provider !== 'strata') throw new Error(`Strata image handoff is not enabled for prompt label "${metadataLabel}".`);
        const model = typeof aiConfig.model === 'string' ? aiConfig.model.trim() : '';
        if (!model) throw new Error('Strata image handoff requires a configured AI model.');
        const target = await LLMClient.#buildOpenAICompatibleManagementTarget({
            aiConfig, model, overrideHeaders: resolved.overrideHeaders,
            managementLabel: 'Strata VRAM management'
        });
        const cache = {};
        if (handoff.context_cache_directory) {
            const runtimeTarget = resolveStrataRuntimeConfiguration(aiConfig);
            cache.contextCacheDirectory = handoff.context_cache_directory;
            // This runs inside the image lifecycle's existing exclusive lease, never
            // through chatCompletion() or another lifecycle-gate acquisition.
            cache.ensureRuntimeReady = async ({ signal = null } = {}) => {
                if (typeof LLMClient.#managedStrataRuntimeHandler !== 'function') {
                    throw new Error('AI RPG-owned Strata is not initialized for image context caching; restart after configuring ownership.');
                }
                return LLMClient.#managedStrataRuntimeHandler({ target: runtimeTarget,
                    endpoint: target.endpoint, model, signal });
            };
        }
        return { ...target, minFreeVramMiB: handoff.min_free_vram_mib, handoffMode: handoff.mode, ...cache };
    }

    static async resolveAdamantManagementTarget(configOverride = Globals?.config) {
        const aiConfig = configOverride?.ai;
        const model = typeof aiConfig?.model === 'string' ? aiConfig.model.trim() : '';
        if (!model) throw new Error('Adamant model management requires a configured AI model.');
        return LLMClient.#buildOpenAICompatibleManagementTarget({
            aiConfig, model, managementLabel: 'Adamant model management'
        });
    }

    static async resolveRouterPreloadTarget(configOverride = Globals?.config) {
        const aiConfig = configOverride?.ai;
        if (!aiConfig || typeof aiConfig !== 'object' || Array.isArray(aiConfig)) {
            throw new Error('Router model preloading requires ai configuration.');
        }
        if (LLMClient.resolveBackend(aiConfig) !== 'openai_compatible') {
            throw new Error('Router model preloading requires the openai_compatible backend.');
        }
        return LLMClient.#buildOpenAICompatibleRouterTarget({
            aiConfig,
            model: LLMClient.resolveRouterPreloadModel(configOverride)
        });
    }

    static async #buildOpenAICompatibleRouterTarget({
        aiConfig,
        model,
        overrideHeaders = null
    } = {}) {
        const target = await LLMClient.#buildOpenAICompatibleManagementTarget({ aiConfig, model, overrideHeaders });
        return {
            ...target,
            isLocalRouter: typeof aiConfig.local_startup_script_path === 'string'
                && Boolean(aiConfig.local_startup_script_path.trim()),
            slotCacheEnabled: LLMClient.resolveRouterSlotCacheEnabled(aiConfig),
            slotCacheDirectory: LLMClient.resolveRouterSlotCacheDirectory(aiConfig)
        };
    }

    static async #buildOpenAICompatibleManagementTarget({
        aiConfig, model, overrideHeaders = null,
        managementLabel = 'llama.cpp router model management'
    } = {}) {
        const endpoint = LLMClient.resolveChatEndpoint(aiConfig.endpoint);
        const effectiveHeaders = LLMClient.#buildEffectiveHeaders({
            baseHeaders: aiConfig.headers,
            overrideHeaders
        });
        const oauthKey = LLMClient.#normalizeOAuthKey(aiConfig);
        const oauthUrl = oauthKey ? LLMClient.#normalizeOAuthUrl(aiConfig) : null;
        const oauthClientId = oauthKey ? LLMClient.#normalizeOAuthClientId(aiConfig) : null;
        if (oauthKey && !oauthUrl) {
            throw new Error('ai.oauth-url is required when ai.oauth-key is configured.');
        }
        const oauthConfig = oauthKey
            ? { refreshToken: oauthKey, tokenUrl: oauthUrl, clientId: oauthClientId }
            : null;
        const apiKey = oauthConfig
            ? await LLMClient.#resolveOAuthAccessToken(oauthConfig, effectiveHeaders)
            : aiConfig.apiKey;
        if (typeof apiKey !== 'string' || !apiKey.trim()) {
            throw new Error(`AI API key is not configured for ${managementLabel}.`);
        }

        const headers = {
            'Content-Type': 'application/json',
            ...effectiveHeaders
        };
        for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === 'authorization') {
                delete headers[key];
            }
        }
        headers.Authorization = `Bearer ${apiKey.trim()}`;

        return {
            endpoint,
            model,
            headers,
            timeoutMs: LLMClient.resolveTimeout(null, 1)
        };
    }

    static async preloadRouterModel({
        configOverride = Globals?.config,
        createRouterClient = options => new LlamaCppRouterClient(options),
        logger = console
    } = {}) {
        if (!LLMClient.shouldPreloadRouterModel(configOverride)) {
            return null;
        }
        if (typeof createRouterClient !== 'function') {
            throw new Error('Router model preloading requires createRouterClient().');
        }
        if (!logger || typeof logger.log !== 'function') {
            throw new Error('Router model preloading logger must expose log().');
        }

        const target = await LLMClient.resolveRouterPreloadTarget(configOverride);
        LLMClient.#trackRouterContextCacheTarget(target);
        return LLMClient.withExclusiveModelLifecycle(async () => {
            const router = createRouterClient(target);
            if (!router || typeof router.loadModelIfNeeded !== 'function') {
                throw new Error('Router model preloading requires a client with loadModelIfNeeded().');
            }
            const loadState = await router.loadModelIfNeeded();
            const routerBaseUrl = LlamaCppRouterClient.resolveRouterBaseUrl(target.endpoint);
            LLMClient.#lastPromptModelTarget = {
                key: `${routerBaseUrl}\n${target.model}`,
                endpoint: target.endpoint,
                model: target.model,
                headers: { ...(target.headers || {}) },
                timeoutMs: target.timeoutMs,
                isLocalRouter: target.isLocalRouter,
                slotCacheEnabled: target.slotCacheEnabled,
                slotCacheDirectory: target.slotCacheDirectory
            };
            if (loadState.loadedByClient) {
                logger.log(`🧠 Preloaded llama.cpp router model "${target.model}".`);
            } else {
                logger.log(`🧠 llama.cpp router model "${target.model}" was already active or loading.`);
            }
            return { target, ...loadState };
        });
    }

    static baseTimeoutMilliseconds() {
        const globalConfig = Globals?.config;
        const seconds = Number(globalConfig?.ai?.baseTimeoutSeconds);
        if (Number.isFinite(seconds) && seconds > 0) {
            return seconds * 1000;
        }
        return 120 * 1000;
    }

    static resolveTimeout(timeoutMs, multiplier = 1) {
        if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
            return timeoutMs;
        }
        const base = LLMClient.baseTimeoutMilliseconds();
        const factor = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
        const computed = base * factor;
        if (!Number.isFinite(computed) || computed <= 0) {
            throw new Error('Invalid timeout; cannot resolve effective timeout for LLM call.');
        }
        return Math.min(Number.MAX_SAFE_INTEGER, computed);
    }

    static resolveChatEndpoint(endpoint) {
        const candidate = typeof endpoint === 'string' && endpoint.trim()
            ? endpoint.trim()
            : null;

        if (!candidate) {
            throw new Error('LLM endpoint is not configured.');
        }

        if (/\/chat\/completions\/?$/i.test(candidate)) {
            return candidate.endsWith('/')
                ? candidate.slice(0, -1)
                : candidate;
        }

        return candidate.endsWith('/')
            ? `${candidate}chat/completions`
            : `${candidate}/chat/completions`;
    }

    static resolveTemperature(explicit, fallback) {
        if (Number.isFinite(explicit)) {
            return explicit;
        }
        if (Number.isFinite(fallback)) {
            return fallback;
        }
        return 0.7;
    }

    static resolveOutput(output, fallback = 'stdout') {
        const resolvedFallback = fallback || 'stdout';
        if (output === undefined || output === null || output === '') {
            return resolvedFallback;
        }
        if (typeof output !== 'string') {
            throw new Error('output must be "stdout", "stderr", or "silent".');
        }
        const normalized = output.trim().toLowerCase();
        if (normalized === 'stdout' || normalized === 'stderr' || normalized === 'silent') {
            return normalized;
        }
        throw new Error('output must be "stdout", "stderr", or "silent".');
    }

    static #resolveBoolean(value, fallback) {
        if (value === true) return true;
        if (value === false) return false;
        return Boolean(fallback);
    }

    static #resolveReasoningEffort({ explicit, payloadValue, configured } = {}) {
        const candidate = explicit !== undefined && explicit !== null && explicit !== ''
            ? explicit
            : (payloadValue !== undefined && payloadValue !== null && payloadValue !== ''
                ? payloadValue
                : configured);
        if (candidate === undefined || candidate === null || candidate === '') {
            return null;
        }
        if (typeof candidate !== 'string') {
            throw new Error('reasoningEffort/reasoning_effort must be a string when provided.');
        }
        const trimmed = candidate.trim();
        return trimmed || null;
    }

    static #assistantPrefillError(message) {
        const error = new Error(message);
        error.isAssistantPrefillError = true;
        return error;
    }

    static #configurationError(message) {
        const error = new Error(message);
        error.isConfigurationError = true;
        return error;
    }

    static #resolveAssistantPrefill({
        prefill,
        assistantResponseSeed,
        configured
    } = {}) {
        const hasPrefillOption = prefill !== undefined;
        const hasAssistantResponseSeedOption = assistantResponseSeed !== undefined;
        if (
            hasPrefillOption
            && hasAssistantResponseSeedOption
            && prefill !== assistantResponseSeed
        ) {
            throw LLMClient.#assistantPrefillError(
                'chatCompletion received both prefill and assistantResponseSeed with different values.'
            );
        }

        const candidate = hasAssistantResponseSeedOption
            ? assistantResponseSeed
            : (hasPrefillOption ? prefill : configured);
        if (candidate === undefined || candidate === null || candidate === '') {
            return null;
        }
        if (typeof candidate !== 'string') {
            throw LLMClient.#assistantPrefillError(
                'chatCompletion prefill/assistantResponseSeed must be a string or null when provided.'
            );
        }
        return candidate.trim() ? candidate : null;
    }

    static #payloadHasToolDefinitions(payload) {
        if (!payload || typeof payload !== 'object') {
            return false;
        }
        return (Array.isArray(payload.tools) && payload.tools.length > 0)
            || (Array.isArray(payload.functions) && payload.functions.length > 0);
    }

    static #appendAssistantPrefillMessage(messages, prefill) {
        if (!prefill) {
            return messages;
        }
        if (!Array.isArray(messages) || messages.length === 0) {
            throw LLMClient.#assistantPrefillError(
                'Assistant response prefill requires at least one request message.'
            );
        }
        return [
            ...messages,
            {
                role: 'assistant',
                content: prefill
            }
        ];
    }

    static #mergeAssistantPrefillWithResponse(prefill, responseContent) {
        if (!prefill) {
            return responseContent;
        }
        const text = typeof responseContent === 'string' ? responseContent : '';
        if (!text) {
            return prefill;
        }
        if (text.startsWith(prefill)) {
            return text;
        }
        return `${prefill}${text}`;
    }

    static #generateSeed() {
        return Math.floor(Math.random() * 1e12) + 1;
    }

    static #getSharp() {
        if (sharpModule) {
            return sharpModule;
        }
        try {
            // Lazy-load so non-image calls do not require sharp.
            sharpModule = require('sharp');
            return sharpModule;
        } catch (error) {
            throw new Error('sharp is required to convert image data URLs to WebP.');
        }
    }

    static #parseImageDataUrl(dataUrl) {
        if (typeof dataUrl !== 'string' || !dataUrl.trim()) {
            throw new Error('Image data URL is required.');
        }
        const match = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
        if (!match) {
            throw new Error('Image data URL is invalid.');
        }
        const mimeType = match[1].toLowerCase();
        const base64Payload = match[2];
        if (!base64Payload) {
            throw new Error('Image data URL payload is missing.');
        }
        const buffer = Buffer.from(base64Payload, 'base64');
        if (!buffer.length) {
            throw new Error('Image data URL payload is empty.');
        }
        return { mimeType, buffer };
    }

    static async #convertImageDataUrlToWebp(dataUrl) {
        if (/^data:image\/webp;base64,/i.test(dataUrl)) {
            return dataUrl;
        }
        const { buffer } = LLMClient.#parseImageDataUrl(dataUrl);
        const sharp = LLMClient.#getSharp();
        const converted = await sharp(buffer).webp({ quality: 90 }).toBuffer();
        if (!converted || !converted.length) {
            throw new Error('WebP conversion produced empty output.');
        }
        const base64 = converted.toString('base64');
        return `data:image/webp;base64,${base64}`;
    }

    static async #convertMessagesToWebp(messages) {
        if (!Array.isArray(messages)) {
            return messages;
        }
        let hasImages = false;
        for (const message of messages) {
            if (!message || !Array.isArray(message.content)) {
                continue;
            }
            for (const part of message.content) {
                if (part?.type === 'image_url') {
                    hasImages = true;
                    break;
                }
            }
            if (hasImages) {
                break;
            }
        }
        if (!hasImages) {
            return messages;
        }

        const convertedMessages = [];
        for (const message of messages) {
            if (!message || !Array.isArray(message.content)) {
                convertedMessages.push(message);
                continue;
            }
            const convertedContent = [];
            for (const part of message.content) {
                if (!part || part.type !== 'image_url') {
                    convertedContent.push(part);
                    continue;
                }
                const imageUrl = typeof part?.image_url?.url === 'string' ? part.image_url.url.trim() : '';
                if (!imageUrl) {
                    throw new Error('Image URL content is missing.');
                }
                if (!imageUrl.startsWith('data:image/')) {
                    throw new Error('Image URLs must be data URLs to convert to WebP.');
                }
                const webpUrl = await LLMClient.#convertImageDataUrlToWebp(imageUrl);
                convertedContent.push({
                    ...part,
                    image_url: {
                        ...part.image_url,
                        url: webpUrl
                    }
                });
            }
            convertedMessages.push({
                ...message,
                content: convertedContent
            });
        }
        return convertedMessages;
    }

    static #extractTextContent(rawContent) {
        if (typeof rawContent === 'string') {
            return rawContent;
        }
        if (Array.isArray(rawContent)) {
            return rawContent
                .map(part => {
                    if (!part || typeof part !== 'object') {
                        return '';
                    }
                    if (typeof part.text === 'string') {
                        return part.text;
                    }
                    if (typeof part.content === 'string') {
                        return part.content;
                    }
                    return '';
                })
                .join('');
        }
        return '';
    }

    static #matchesRootChatRoute(endpoint) {
        const configured = Globals?.config?.ai?.endpoint;
        return typeof configured === 'string' && Boolean(configured.trim())
            && LLMClient.resolveChatEndpoint(configured) === endpoint;
    }

    static #configureContextProgress(payload, { backend, aiConfig, endpoint, configurationSources, adamantSlotsEndpoint }) {
        if (backend !== 'openai_compatible' || payload.stream !== true) {
            delete payload.return_progress;
            return false;
        }
        if (adamantSlotsEndpoint) {
            if (payload.return_progress !== undefined && typeof payload.return_progress !== 'boolean') {
                throw new TypeError('AI custom_args.return_progress must be true or false for context progress.');
            }
            const enabled = payload.return_progress !== false;
            delete payload.return_progress;
            return enabled;
        }
        const capabilityKinds = [
            config => typeof config?.local_startup_script_path === 'string' && Boolean(config.local_startup_script_path.trim()),
            config => config?.strata_runtime !== undefined && config.strata_runtime !== null,
            config => config?.image_generation_handoff?.provider === 'strata',
            config => config?.shared_prefix_cache?.provider === 'strata',
            config => config?.unload_during_image_generation === true
        ];
        const knownRootRoute = (Globals?.config?.unload_model_on_switch === true
            || aiConfig?.local_llm_provider === 'strata') && LLMClient.#matchesRootChatRoute(endpoint);
        const managedRoute = knownRootRoute || configurationSources.some(({ config: source, endpoint: sourceEndpoint }) => {
            if (!source || typeof source !== 'object') return false;
            return capabilityKinds.some((identifies, index) => {
                if (!identifies(source) || !identifies(aiConfig)) return false;
                const configuredEndpoint = index === 3 ? source.shared_prefix_cache.endpoint : sourceEndpoint;
                return typeof configuredEndpoint === 'string' && LLMClient.resolveChatEndpoint(configuredEndpoint) === endpoint;
            });
        });
        if (payload.return_progress !== undefined && (managedRoute || payload.return_progress === true)
            && typeof payload.return_progress !== 'boolean') {
            throw new TypeError('AI custom_args.return_progress must be true or false for context progress.');
        }
        if (payload.return_progress === undefined && managedRoute) payload.return_progress = true;
        return payload.return_progress === true;
    }

    static #hasGeneratedOutput(message, prefill = '', { streaming = false } = {}) {
        const content = LLMClient.#extractTextContent(message?.content);
        const generatedContent = prefill && content.startsWith(prefill) ? content.slice(prefill.length) : content;
        if (generatedContent) return true;
        if (['reasoning_content', 'reasoning', 'reasoning_text', 'thinking'].some(
            key => LLMClient.#extractTextContent(message?.[key])
        )) return true;
        const toolCalls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
        return [...toolCalls.map(call => call?.function), message?.function_call].some(
            call => typeof call?.arguments === 'string' && call.arguments.length > 0
                || (!streaming && typeof call?.name === 'string' && call.name.length > 0)
        );
    }

    static #appendStreamToolCalls(toolCallMap, toolCallDeltas = []) {
        if (!(toolCallMap instanceof Map)) {
            throw new Error('appendStreamToolCalls requires a Map.');
        }
        if (!Array.isArray(toolCallDeltas)) {
            return;
        }

        toolCallDeltas.forEach((deltaCall, fallbackIndex) => {
            if (!deltaCall || typeof deltaCall !== 'object') {
                return;
            }
            const rawIndex = Number(deltaCall.index);
            const index = Number.isInteger(rawIndex) && rawIndex >= 0
                ? rawIndex
                : fallbackIndex;
            const existing = toolCallMap.get(index) || {
                index,
                id: '',
                type: 'function',
                function: {
                    name: '',
                    arguments: ''
                }
            };

            if (typeof deltaCall.id === 'string' && deltaCall.id.trim()) {
                existing.id = deltaCall.id.trim();
            }
            if (typeof deltaCall.type === 'string' && deltaCall.type.trim()) {
                existing.type = deltaCall.type.trim();
            }

            const functionDelta = deltaCall.function;
            if (functionDelta && typeof functionDelta === 'object') {
                if (typeof functionDelta.name === 'string' && functionDelta.name) {
                    existing.function.name += functionDelta.name;
                }
                if (typeof functionDelta.arguments === 'string' && functionDelta.arguments) {
                    existing.function.arguments += functionDelta.arguments;
                }
            }

            toolCallMap.set(index, existing);
        });
    }

    static #normalizeToolCalls(rawToolCalls, {
        sourceLabel = 'response',
        requireJsonArguments = true
    } = {}) {
        if (!Array.isArray(rawToolCalls)) {
            return [];
        }

        const normalized = [];
        for (let i = 0; i < rawToolCalls.length; i += 1) {
            const rawCall = rawToolCalls[i];
            if (!rawCall || typeof rawCall !== 'object') {
                continue;
            }
            const rawFunction = rawCall.function;
            const name = typeof rawFunction?.name === 'string' ? rawFunction.name.trim() : '';
            if (!name) {
                throw new Error(`Malformed tool call in ${sourceLabel}: function.name is required.`);
            }

            const id = typeof rawCall.id === 'string' ? rawCall.id.trim() : '';
            const type = typeof rawCall.type === 'string' && rawCall.type.trim()
                ? rawCall.type.trim()
                : 'function';
            const argumentsText = typeof rawFunction?.arguments === 'string'
                ? rawFunction.arguments
                : '';

            let parsedArguments = null;
            if (requireJsonArguments) {
                const trimmedArguments = argumentsText.trim();
                if (!trimmedArguments) {
                    throw new Error(`Malformed tool call "${name}" in ${sourceLabel}: function.arguments is empty.`);
                }
                try {
                    parsedArguments = JSON.parse(trimmedArguments);
                } catch (error) {
                    throw new Error(`Malformed tool call "${name}" in ${sourceLabel}: function.arguments is not valid JSON (${error.message}).`);
                }
            }

            normalized.push({
                id,
                type,
                function: {
                    name,
                    arguments: argumentsText,
                    parsedArguments
                }
            });
        }

        return normalized;
    }

    static #buildNormalizedResponseData({
        rawResponseData = null,
        fallbackModel = null,
        fallbackId = null,
        content = '',
        toolCalls = [],
        finishReason = null,
        usage = null
    } = {}) {
        const firstChoice = rawResponseData?.choices?.[0] || null;
        const rawMessage = firstChoice?.message || null;
        const messageRole = typeof rawMessage?.role === 'string' && rawMessage.role.trim()
            ? rawMessage.role.trim()
            : 'assistant';
        const model = typeof rawResponseData?.model === 'string' && rawResponseData.model.trim()
            ? rawResponseData.model.trim()
            : fallbackModel;
        const id = typeof rawResponseData?.id === 'string' && rawResponseData.id.trim()
            ? rawResponseData.id.trim()
            : fallbackId;
        const rawUsage = rawResponseData?.usage;
        const resolvedUsage = usage || (rawUsage && typeof rawUsage === 'object' ? { ...rawUsage } : null);

        const normalizedMessage = {
            role: messageRole,
            content: typeof content === 'string' ? content : ''
        };
        if (Array.isArray(toolCalls) && toolCalls.length) {
            normalizedMessage.tool_calls = toolCalls.map(call => ({
                id: call.id || '',
                type: call.type || 'function',
                function: {
                    name: call?.function?.name || '',
                    arguments: call?.function?.arguments || ''
                }
            }));
        }

        const normalized = {
            id: id || undefined,
            object: 'chat.completion',
            model: model || undefined,
            choices: [{
                index: 0,
                finish_reason: finishReason ?? firstChoice?.finish_reason ?? null,
                message: normalizedMessage
            }]
        };
        if (resolvedUsage) {
            normalized.usage = resolvedUsage;
        }
        return normalized;
    }

    static #resolveForcedOutput(forceOutput, {
        sourceLabel = 'forced output',
        requestedModel = null
    } = {}) {
        let content = '';
        let rawToolCalls = [];
        let usage = null;
        let finishReason = null;
        let fallbackModel = requestedModel;
        let fallbackId = null;
        let rawResponseData = null;

        if (typeof forceOutput === 'string') {
            content = forceOutput;
            finishReason = 'stop';
        } else if (forceOutput && typeof forceOutput === 'object') {
            if (Array.isArray(forceOutput.choices)) {
                rawResponseData = forceOutput;
                const firstChoice = forceOutput.choices[0] || null;
                const responseMessage = firstChoice?.message || null;
                content = LLMClient.#extractTextContent(responseMessage?.content);
                rawToolCalls = Array.isArray(responseMessage?.tool_calls)
                    ? responseMessage.tool_calls
                    : [];
                usage = forceOutput?.usage && typeof forceOutput.usage === 'object'
                    ? { ...forceOutput.usage }
                    : null;
                finishReason = typeof firstChoice?.finish_reason === 'string'
                    ? firstChoice.finish_reason
                    : null;
                if (typeof forceOutput.model === 'string' && forceOutput.model.trim()) {
                    fallbackModel = forceOutput.model.trim();
                }
                if (typeof forceOutput.id === 'string' && forceOutput.id.trim()) {
                    fallbackId = forceOutput.id.trim();
                }
            } else {
                const directMessage = forceOutput.message && typeof forceOutput.message === 'object'
                    ? forceOutput.message
                    : null;
                if (forceOutput.content !== undefined) {
                    content = LLMClient.#extractTextContent(forceOutput.content);
                } else {
                    content = LLMClient.#extractTextContent(directMessage?.content);
                }
                if (Array.isArray(forceOutput.tool_calls)) {
                    rawToolCalls = forceOutput.tool_calls;
                } else if (Array.isArray(forceOutput.toolCalls)) {
                    rawToolCalls = forceOutput.toolCalls;
                } else if (Array.isArray(directMessage?.tool_calls)) {
                    rawToolCalls = directMessage.tool_calls;
                } else {
                    rawToolCalls = [];
                }
                usage = forceOutput?.usage && typeof forceOutput.usage === 'object'
                    ? { ...forceOutput.usage }
                    : null;
                if (typeof forceOutput.finish_reason === 'string') {
                    finishReason = forceOutput.finish_reason;
                } else if (typeof forceOutput.finishReason === 'string') {
                    finishReason = forceOutput.finishReason;
                }
                if (typeof forceOutput.model === 'string' && forceOutput.model.trim()) {
                    fallbackModel = forceOutput.model.trim();
                }
                if (typeof forceOutput.id === 'string' && forceOutput.id.trim()) {
                    fallbackId = forceOutput.id.trim();
                }
            }
        } else {
            throw new Error('forceOutput must be a string or an object when provided.');
        }

        const toolCalls = LLMClient.#normalizeToolCalls(rawToolCalls, {
            sourceLabel,
            requireJsonArguments: true
        });
        const normalizedResponseData = LLMClient.#buildNormalizedResponseData({
            rawResponseData,
            fallbackModel,
            fallbackId,
            content,
            toolCalls,
            finishReason,
            usage
        });

        return {
            normalizedResponseData,
            content: LLMClient.#extractTextContent(
                normalizedResponseData?.choices?.[0]?.message?.content
            ),
            toolCalls,
            usage: normalizedResponseData?.usage && typeof normalizedResponseData.usage === 'object'
                ? { ...normalizedResponseData.usage }
                : null,
            finishReason: normalizedResponseData?.choices?.[0]?.finish_reason || null
        };
    }

    static #normalizeExpectedXmlRootTags({ expectedXmlRootTag = null, expectedXmlRootTags = null } = {}) {
        const hasSingular = expectedXmlRootTag !== null && expectedXmlRootTag !== undefined;
        const hasPlural = expectedXmlRootTags !== null && expectedXmlRootTags !== undefined;
        if (hasSingular && hasPlural) {
            throw new Error('Provide expectedXmlRootTag or expectedXmlRootTags, not both.');
        }
        const rawTags = hasPlural ? expectedXmlRootTags : (hasSingular ? [expectedXmlRootTag] : []);
        if (!Array.isArray(rawTags)) {
            throw new TypeError('expectedXmlRootTags must be a non-empty array of XML tag names when provided.');
        }
        if (hasPlural && rawTags.length === 0) {
            throw new TypeError('expectedXmlRootTags must contain at least one XML tag name.');
        }
        const normalizedTags = rawTags.map((tag) => {
            if (typeof tag !== 'string' || !tag.trim()) {
                throw new TypeError('Expected XML root tags must be non-empty strings.');
            }
            const normalized = tag.trim();
            if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(normalized)) {
                throw new Error(`Invalid expected XML root tag name: ${normalized}`);
            }
            return normalized;
        });
        return Array.from(new Set(normalizedTags));
    }

    static withXmlOutputScope(options = {}, callback) {
        const { xmlOutput = 'auto' } = options;
        if (![true, false, 'auto'].includes(xmlOutput) || typeof callback !== 'function') throw new TypeError('XML output scope requires true, false or auto and a callback.');
        LLMClient.#normalizeExpectedXmlRootTags(options);
        const parent = LLMClient.#xmlOutputContext.getStore() || {};
        const scope = { ...parent, ...options, xmlOutput };
        if (xmlOutput === false && !Object.hasOwn(options, 'xmlSchema')) scope.xmlSchema = null;
        if (Object.hasOwn(options, 'expectedXmlRootTag')) delete scope.expectedXmlRootTags;
        if (Object.hasOwn(options, 'expectedXmlRootTags')) delete scope.expectedXmlRootTag;
        if (xmlOutput === false && !Object.hasOwn(options, 'expectedXmlRootTag') && !Object.hasOwn(options, 'expectedXmlRootTags')) {
            scope.expectedXmlRootTag = null;
            scope.expectedXmlRootTags = null;
        }
        return LLMClient.#xmlOutputContext.run(scope, callback);
    }

    static async #configureXmlOutput(options) {
        const scope = LLMClient.#xmlOutputContext.getStore();
        if (!Object.hasOwn(options, 'expectedXmlRootTag') && !Object.hasOwn(options, 'expectedXmlRootTags')) {
            options = { ...options, expectedXmlRootTag: scope?.expectedXmlRootTag, expectedXmlRootTags: scope?.expectedXmlRootTags };
        }
        const expectedRootTags = LLMClient.#normalizeExpectedXmlRootTags(options);
        const schemaReference = options.xmlSchema !== undefined ? options.xmlSchema : scope?.xmlSchema;
        if (schemaReference !== undefined && schemaReference !== null && (typeof schemaReference !== 'string' || !schemaReference.trim())) {
            throw new TypeError('xmlSchema must name a schema file or be null.');
        }
        const declaredXml = Boolean(schemaReference || options.expectedXmlRootTag || options.expectedXmlRootTags?.length || options.validateXMLStrict === true || options.requiredTags?.length);
        let xmlOutput = options.xmlOutput ?? (scope?.xmlOutput === false ? false : declaredXml ? true : scope?.xmlOutput ?? 'auto');
        if (![true, false, 'auto'].includes(xmlOutput)) throw new TypeError('xmlOutput must be true, false or auto.');
        options = { ...options, xmlOutput, xmlGuardRootTags: expectedRootTags };
        if (xmlOutput === false) {
            if (schemaReference) throw new Error('xmlSchema requires XML output; it cannot be combined with xmlOutput:false.');
            return options;
        }
        const schemaDirectory = options.xmlSchemaDirectory ?? scope?.xmlSchemaDirectory;
        const withSchemaRoot = () => schemaReference ? { ...options,
            xmlGuardRootTags: [loadXmlGenerationSchemaRootName(schemaReference, { baseDirectory: schemaDirectory })] } : options;
        // Deterministic output has no sampled stream and does not require a provider profile.
        if (options.forceOutput !== undefined && options.forceOutput !== null) return withSchemaRoot();
        if (!Globals?.config?.ai && LLMClient.#resolveForcedOutputFixturePath()) return withSchemaRoot();
        let ai = LLMClient.resolveEffectiveAiConfiguration(options.metadataLabel, Globals.config).aiConfig;
        if (options.multimodal && ai.has_vision !== true && Globals.config.ai_multimodal) {
            const dedicated = Globals.config.ai_multimodal;
            ai = options.preferDedicatedMultimodalConfiguration
                ? { ...ai, ...dedicated }
                : LLMClient.resolveEffectiveAiConfiguration(options.metadataLabel,
                    { ...Globals.config, ai: { ...Globals.config.ai, ...dedicated } }).aiConfig;
        }
        if (ai.xml_closing_tag_guard !== undefined && typeof ai.xml_closing_tag_guard !== 'boolean') throw new TypeError('AI xml_closing_tag_guard must be a boolean.');
        const closingGuardEnabled = ai.xml_closing_tag_guard === true;
        const descriptionLiveDeslopEnabled = Globals.config.ai.live_deslop === true
            && Globals.config.slop_buster === true
            && Globals.config.repetition_buster === true;
        if (!closingGuardEnabled && !descriptionLiveDeslopEnabled) return withSchemaRoot();
        if (closingGuardEnabled && LLMClient.resolveBackend(ai) !== 'openai_compatible') {
            const error = new Error('xml_closing_tag_guard requires OpenAI-compatible logprobs and assistant-prefill continuation for XML output.');
            error.isConfigurationError = true;
            LLMClient.writeLogFile({ prefix: 'xmlClosingGuardError', metadataLabel: options.metadataLabel, error });
            throw error;
        }
        const extensionSource = options.xmlSchemaExtensions ?? scope?.xmlSchemaExtensions ?? {};
        const schema = schemaReference ? loadXmlGenerationSchema(schemaReference, {
            baseDirectory: schemaDirectory,
            extensions: typeof extensionSource === 'function' ? extensionSource() : extensionSource
        }) : null;
        if (schema) options.xmlGuardRootTags = [schema.name];
        if (descriptionLiveDeslopEnabled) {
            const proseTags = resolveDescriptionLiveDeslopTags({
                schema,
                expectedRootTags,
                metadataLabel: LLMClient.#normalizePromptLabel(options.metadataLabel) || ''
            });
            // Replayed cassettes still need the original request parameters to
            // verify the recorded request fingerprint. Legacy fixtures cannot
            // be combined with a live token hook.
            const forcedFixture = proseTags.length ? LLMClient.#getForcedOutputFixture() : null;
            if (proseTags.length && (!forcedFixture || forcedFixture.version === LLMCompletionCassette.version)) {
                if (LLMClient.resolveBackend(ai) !== 'openai_compatible') {
                    const error = new Error('Live entity description deslopping requires OpenAI-compatible logprobs and assistant-prefill continuation.');
                    error.isConfigurationError = true;
                    throw error;
                }
                if (typeof Globals.configureDescriptionLiveDeslopRequest !== 'function') {
                    throw new Error('The live entity description slop checker is unavailable.');
                }
                options = await Globals.configureDescriptionLiveDeslopRequest(options, { proseTags });
                xmlOutput = options.xmlOutput;
            }
        }
        if (!closingGuardEnabled) return options;
        const continuationLimit = () => Number.isInteger(options.retryAttempts) && options.retryAttempts >= 0
            ? options.retryAttempts + 1 : resolveConfiguredPromptMaxAttempts(ai, { fallbackMaxAttempts: 1 });
        const guard = new LiveDeslopController({ detectSlop: async () => null });
        const xmlEnforcementAudit = PromptAuditLog.beginXmlEnforcement({ metadataLabel: options.metadataLabel, schema: schemaReference });
        const recordXmlDecision = (state, correction, error) => {
            const scanner = guard.xmlGuard;
            const match = scanner?.detection;
            let action = 'branch-selected';
            if (error) action = state.terminalEvent ? 'terminal-rejected' : 'guard-failed';
            else if (correction.documentComplete) action = 'document-complete-selected';
            else if (correction.diagnostic.requiredOpening) action = 'forced-opening-selected';
            else if (correction.forcedStructure) action = correction.alternative.token === ']]>' ? 'forced-cdata-selected'
                : correction.alternative.token.startsWith('</') ? 'forced-closing-selected' : 'forced-opening-selected';
            const failureReason = error && (error.code === 'LIVE_TOKEN_ALTERNATIVES_EXHAUSTED' ? 'alternatives-exhausted'
                : /budget/i.test(error.message) ? 'output-budget-exhausted'
                : /limit exhausted|limit.*invalid/i.test(error.message) ? 'continuation-limit'
                : /metadata|terminal reason|classify terminal/i.test(error.message) ? 'terminal-metadata'
                : 'structural-correction-failed');
            xmlEnforcementAudit.record({ action,
                reason: failureReason || (correction?.documentComplete ? 'schema-root-complete' : state.terminalEvent ? 'premature-eos' : match?.kind || 'xml-structure'),
                offset: correction?.rewindOffset ?? match?.rewindStart ?? match?.start ?? (state.terminalEvent ? state.responseText.length : null),
                path: scanner?.stack.length ? '/' + scanner.stack.map(name => name === '![CDATA[' ? 'CDATA' : name).join('/') : '/',
                actualTag: match?.actualName, expectedTag: match?.expectedName === '![CDATA[' ? 'CDATA' : match?.expectedName,
                targetTag: correction?.diagnostic.requirement || null
            });
            if (correction?.diagnostic.closedElements?.length) xmlEnforcementAudit.record({
                action: 'eos-closure-selected', reason: 'premature-eos', offset: correction.rewindOffset,
                path: scanner?.stack.length ? '/' + scanner.stack.map(name => name === '![CDATA[' ? 'CDATA' : name).join('/') : '/',
                targetTag: correction.diagnostic.closedElements.at(-1)
            });
        };
        const originalHook = options.onStreamToken;
        const configured = {
            ...options,
            inspectOpaqueContent: true,
            inspectTerminalTokens: true,
            allowStructuralPrefixes: true,
            xmlEnforcementAudit,
            onTokenGenerationReset: () => {
                guard.beginGeneration();
                options.onTokenGenerationReset?.();
            },
            stream: options.nonStreamTokenChunkSize || options.stream === false ? false : true,
            additionalPayload: { ...(options.additionalPayload || {}), logprobs: true, top_logprobs: 20 },
            onStreamToken: async state => {
                let correction;
                try {
                    correction = state.terminalEvent
                        ? await guard.inspectXmlTerminal({ ...state, preserveTools: true, mode: xmlOutput,
                            schema, expectedRootTags, continuationLimit: continuationLimit() })
                        : await guard.inspectXml({ ...state, preserveTools: true, mode: xmlOutput,
                            schema, expectedRootTags, continuationLimit: continuationLimit() });
                }
                catch (error) {
                    error.rejectedResponse = state.responseText;
                    recordXmlDecision(state, null, error);
                    if (scope?.appendLogSection) scope.appendLogSection({ title: 'XML closing-tag guard failure', content: `${error.stack || error.message}\n\nRejected response:\n${state.responseText}` });
                    else LLMClient.writeLogFile({ prefix: 'xmlClosingGuardError', metadataLabel: options.metadataLabel, error, payload: state.responseText });
                    throw error;
                }
                if (correction) {
                    if (correction.documentComplete && originalHook) {
                        const retainedEnd = correction.syntheticPrefix ? correction.rewindOffset : correction.completionOffset;
                        const finalPrefill = (state.prefill || '').slice(0, retainedEnd);
                        const finalCorrection = await originalHook({ ...state, responseText: correction.responseText,
                            prefill: finalPrefill, generatedText: correction.responseText.slice(finalPrefill.length),
                            token: state.token?.end <= retainedEnd ? state.token : null,
                            tokenRecords: state.tokenRecords.filter(record => record.end <= retainedEnd), responseComplete: true });
                        if (finalCorrection) return finalCorrection;
                    }
                    recordXmlDecision(state, correction);
                    const content = JSON.stringify(correction.diagnostic, null, 2);
                    const title = correction.documentComplete ? 'XML schema document completion' : 'XML closing-tag branch correction';
                    if (scope?.appendLogSection) scope.appendLogSection({ title, content });
                    else LLMClient.writeLogFile({ prefix: correction.documentComplete ? 'xmlSchemaCompletion' : 'xmlClosingGuard',
                        metadataLabel: options.metadataLabel, payload: `${title}\n${content}` });
                    return correction;
                }
                return state.opaque || state.terminalEvent ? null
                    : originalHook?.(schema && state.responseComplete ? { ...state, responseComplete: false } : state);
            }
        };
        if (!options.nonStreamTokenChunkSize && options.stream === false) configured.nonStreamTokenChunkSize = 500;
        else if (!options.nonStreamTokenChunkSize && !options.liveTokenStreamFallbackChunkSize) {
            configured.liveTokenStreamFallbackChunkSize = 500;
            configured.liveTokenStreamCapabilityKey = `xml-closing::${options.endpoint || ai.endpoint}::${ai.model}`;
        }
        return configured;
    }

    static async chatCompletion(options = {}) {
        const reservation = options.queueReservation ?? LLMClient.#promptQueueReservationContext.getStore();
        const state = reservation && LLMClient.#promptQueueReservationStates.get(reservation);
        if (reservation && LLMClient.#promptQueueRequestContext.getStore() === reservation) {
            throw new Error('Cannot recursively start a completion from an active completion callback using the same prompt queue reservation. Await the completion first.');
        }
        if (state) {
            options = {
                ...options,
                signal: options.signal
                    ? AbortSignal.any([options.signal, state.cancellationController.signal])
                    : state.cancellationController.signal
            };
        }
        const complete = () => LLMClient.withProtectedStrataWorkflow(() => PromptFailureReporter.run({
            metadataLabel: options.metadataLabel || 'unknown',
            signal: options.signal
        }, async () => {
            const completionObservation = PromptAuditLog.beginCompletionObservation({
                metadataLabel: options.metadataLabel || 'unknown'
            });
            let outcome = 'no_output';
            try {
                return await LLMClient.#chatCompletion(await LLMClient.#configureXmlOutput(options), completionObservation);
            } catch (error) {
                outcome = PromptFailureReporter.isCancellation(error)
                    || (options.signal?.aborted && options.signal.reason?.name !== 'TimeoutError')
                    ? 'cancelled' : 'error';
                throw error;
            } finally {
                completionObservation.finish({ outcome });
            }
        }));
        const request = reservation
            ? LLMClient.#promptQueueRequestContext.run(reservation, complete)
            : complete();
        state?.requests.add(request);
        try {
            return await request;
        } finally {
            state?.requests.delete(request);
        }
    }

    static async #chatCompletion({
        messages,
        maxTokens,
        temperature,
        model,
        apiKey,
        endpoint,
        timeoutMs,
        timeoutScale = 1,
        metadataLabel = '',
        progressDisplayLabel = null,
        errorLogLabel = '',
        metadata,
        baseContext = null,
        materializeBaseContext = null,
        retryAttempts = null,
        headers = {},
        additionalPayload = {},
        onResponse = null,
        validateXML = true,
        validateXMLStrict = false,
        xmlOutput = 'auto',
        xmlGuardRootTags = [],
        expectedXmlRootTag = null,
        expectedXmlRootTags = null,
        requiredTags = [],
        requiredRegex = null,
        waitAfterError = null,
        waitAfterRateLimitError = null,
        waitAfterNetworkError = null,
        dumpReasoningToConsole = false,
        debug = false,
        output = 'stdout',
        frequencyPenalty = null,
        presencePenalty = null,
        topP = null,
        seed = undefined,
        stream = undefined,
        captureRequestPayload = null,
        captureResponsePayload = null,
        runInBackground = false,
        maxConcurrent = null,
        multimodal = false,
        preferDedicatedMultimodalConfiguration = false,
        forceOutput = null,
        logStreamChunksToConsole = false,
        reasoningEffort = null,
        prefill = undefined,
        assistantResponseSeed = undefined,
        queueReservation = null,
        progressGroupId = null,
        progressGroupTargetLabel = null,
        onStreamToken = null,
        inspectOpaqueContent = false,
        inspectTerminalTokens = false,
        allowStructuralPrefixes = false,
        xmlEnforcementAudit = null,
        onTokenGenerationReset = null,
        nonStreamTokenChunkSize = null,
        liveTokenStreamFallbackChunkSize = null,
        liveTokenStreamCapabilityKey = null,
        onLiveTokenStreamFallback = null,
        preserveBaseContextToolDefinitions = false,
        allowToolCalls = true,
        executionAllowedToolNames = null,
        nativeToolMutationsRequired = null,
        responseValidationRetryFeedback = false,
        responseValidator = null,
        signal = null,
        onPromptId = null,
        throwOnError = false,
    } = {}, completionObservation) {
        if (signal !== null && (typeof signal.addEventListener !== 'function' || typeof signal.aborted !== 'boolean')) throw new TypeError('signal must be an AbortSignal.');
        if (onPromptId !== null && typeof onPromptId !== 'function') throw new TypeError('onPromptId must be a function.');
        if (progressDisplayLabel !== null && (typeof progressDisplayLabel !== 'string' || !progressDisplayLabel.trim())) {
            throw new TypeError('chatCompletion progressDisplayLabel must be a non-empty string when provided.');
        }
        if (signal?.aborted) throw signal.reason;
        const thinkTagRuntimeOwner = Globals.getTurnPromptContext();
        queueReservation ??= LLMClient.#promptQueueReservationContext.getStore() || null;
        const cancelAllGeneration = LLMClient.#cancelAllGeneration;
        const resolvedOutput = LLMClient.resolveOutput(output);
        const isSilent = resolvedOutput === 'silent';
        const outputConsole = resolvedOutput === 'stderr'
            ? new Console({ stdout: process.stderr, stderr: process.stderr })
            : new Console({ stdout: process.stdout, stderr: process.stdout });
        const log = (...args) => {
            if (!isSilent) {
                outputConsole.log(...args);
            }
        };
        const warn = (...args) => {
            if (!isSilent) {
                outputConsole.warn(...args);
            }
        };
        const errorLog = (...args) => {
            console.error(...args);
        };
        const normalizedExpectedXmlRootTags = LLMClient.#normalizeExpectedXmlRootTags({ expectedXmlRootTag, expectedXmlRootTags });
        const resolvedErrorLogLabel = (() => {
            if (typeof errorLogLabel === 'string' && errorLogLabel.trim()) {
                return errorLogLabel.trim();
            }
            if (metadata && typeof metadata === 'object') {
                const promptName = typeof metadata.promptName === 'string'
                    ? metadata.promptName.trim()
                    : '';
                if (promptName) {
                    return promptName;
                }
                const promptType = typeof metadata.promptType === 'string'
                    ? metadata.promptType.trim()
                    : '';
                if (promptType) {
                    return promptType;
                }
            }
            return metadataLabel;
        })();
        const debugLog = (...args) => {
            if (!isSilent) {
                outputConsole.debug(...args);
            }
        };
        const traceLog = (...args) => {
            if (!isSilent) {
                outputConsole.trace(...args);
            }
        };

        if (debug && !isSilent) {
            log('LLMClient.chatCompletion called with parameters:');
            log({
                messages,
                maxTokens,
                temperature,
                model,
                apiKey: apiKey ? '***REDACTED***' : null,
                endpoint,
                timeoutMs,
                timeoutScale,
                metadataLabel,
                metadata,
                retryAttempts,
                headers,
                additionalPayload,
                validateXML,
                validateXMLStrict,
                expectedXmlRootTags: normalizedExpectedXmlRootTags,
                requiredTags,
                requiredRegex,
                waitAfterError,
                waitAfterRateLimitError,
                waitAfterNetworkError,
                dumpReasoningToConsole,
                seed,
                topP,
                multimodal,
                preferDedicatedMultimodalConfiguration,
                reasoningEffort,
                prefill,
                assistantResponseSeed,
                progressGroupId,
                progressGroupTargetLabel,
                preserveBaseContextToolDefinitions,
                responseValidationRetryFeedback,
                responseValidator: responseValidator === null ? null : '[provided]',
                forceOutput: forceOutput !== null && forceOutput !== undefined ? '[provided]' : null
            });
        }
        const inheritedProgressGroup = LLMClient.#promptProgressGroupContext.getStore() || null;
        const inheritedXmlRepetitionFix = LLMClient.#tinyBrainXmlRepetitionContext.getStore() || null;
        const normalizedMetadataLabel = LLMClient.#normalizePromptLabel(metadataLabel);
        const inheritedToolSchema = LLMClient.#tinyBrainToolSchemaContext.getStore();
        const activeToolSchema = inheritedToolSchema
            && inheritedToolSchema.metadataLabel === normalizedMetadataLabel
            && inheritedToolSchema.queueReservation === queueReservation
            ? inheritedToolSchema
            : null;
        const activeXmlRepetitionFix = inheritedXmlRepetitionFix
            && inheritedXmlRepetitionFix.metadataLabel === normalizedMetadataLabel
            ? inheritedXmlRepetitionFix
            : null;
        if (
            inheritedProgressGroup
            && progressGroupId !== null
            && progressGroupId !== undefined
            && (
                typeof progressGroupId !== 'string'
                || progressGroupId.trim() !== inheritedProgressGroup.progressGroupId
            )
        ) {
            throw new Error('chatCompletion progressGroupId conflicts with its inherited prompt progress group.');
        }
        if (
            inheritedProgressGroup
            && progressGroupTargetLabel !== null
            && progressGroupTargetLabel !== undefined
            && (
                typeof progressGroupTargetLabel !== 'string'
                || LLMClient.#normalizePromptLabel(progressGroupTargetLabel)
                    !== inheritedProgressGroup.progressGroupTargetLabel
            )
        ) {
            throw new Error('chatCompletion progressGroupTargetLabel conflicts with its inherited prompt progress group.');
        }
        const effectiveProgressGroupId = progressGroupId ?? inheritedProgressGroup?.progressGroupId ?? null;
        const effectiveProgressGroupTargetLabel = progressGroupTargetLabel
            ?? inheritedProgressGroup?.progressGroupTargetLabel
            ?? null;
        const resolvedProgressGroupId = (() => {
            if (effectiveProgressGroupId === null || effectiveProgressGroupId === undefined) {
                return null;
            }
            if (typeof effectiveProgressGroupId !== 'string' || !effectiveProgressGroupId.trim()) {
                throw new Error('chatCompletion progressGroupId must be a non-empty string when provided.');
            }
            return effectiveProgressGroupId.trim();
        })();
        const resolvedProgressGroupTargetLabel = (() => {
            if (effectiveProgressGroupTargetLabel === null || effectiveProgressGroupTargetLabel === undefined) {
                if (resolvedProgressGroupId) {
                    throw new Error('chatCompletion progressGroupTargetLabel is required with progressGroupId.');
                }
                return null;
            }
            if (!resolvedProgressGroupId) {
                throw new Error('chatCompletion progressGroupTargetLabel requires progressGroupId.');
            }
            if (typeof effectiveProgressGroupTargetLabel !== 'string' || !effectiveProgressGroupTargetLabel.trim()) {
                throw new Error('chatCompletion progressGroupTargetLabel must be a non-empty string when provided.');
            }
            const normalizedLabel = LLMClient.#normalizePromptLabel(effectiveProgressGroupTargetLabel);
            if (!normalizedLabel) {
                throw new Error('chatCompletion progressGroupTargetLabel must resolve to a prompt label.');
            }
            return normalizedLabel;
        })();
        const completionCassetteSerializationEnabled = Boolean(
            LLMCompletionCassette.resolveRecordingSource(Globals?.config)
            || LLMClient.#resolveForcedOutputFixturePath()
        );
        const promptQueueReservationState = await LLMClient.#beginPromptQueueReservationRequest(queueReservation, signal);
        let completionCassetteSerializationPermit = null;
        let completionCassetteReplayLease = null;
        let completionCassetteRecordingLease = null;
        let completionCassetteRequestDescriptor = null;
        let streamTrackerId = null;
        let retryingStreamId = null;
        let currentTime = Date.now();
        try {
            if (completionCassetteSerializationEnabled) {
                if (promptQueueReservationState) {
                    await LLMClient.#retainPromptQueueReservationCompletionCassettePermit(
                        promptQueueReservationState, signal
                    );
                } else {
                    completionCassetteSerializationPermit = await LLMClient.#completionCassetteSemaphore.acquire({ signal });
                }
            }
            if (signal?.aborted) throw signal.reason;
            LLMClient.#throwIfPromptCanceled(null, cancelAllGeneration);
            dumpReasoningToConsole = true;

            if (metadataLabel) {
                log(`🧠 LLMClient.chatCompletion called with metadataLabel: ${metadataLabel}`);
            } else {
                log('🧠 LLMClient.chatCompletion called without metadataLabel.');
                traceLog();
            }

            let basePayload = additionalPayload && typeof additionalPayload === 'object'
                ? { ...additionalPayload }
                : {};
            if (onStreamToken !== null && onStreamToken !== undefined && typeof onStreamToken !== 'function') {
                throw new TypeError('chatCompletion onStreamToken must be a function when provided.');
            }
            if (
                onLiveTokenStreamFallback !== null
                && onLiveTokenStreamFallback !== undefined
                && typeof onLiveTokenStreamFallback !== 'function'
            ) {
                throw new TypeError(
                    'chatCompletion onLiveTokenStreamFallback must be a function when provided.'
                );
            }
            const configuredNonStreamTokenChunkSize = (() => {
                if (nonStreamTokenChunkSize === null || nonStreamTokenChunkSize === undefined) {
                    return null;
                }
                if (!Number.isInteger(nonStreamTokenChunkSize) || nonStreamTokenChunkSize <= 0) {
                    throw new TypeError('chatCompletion nonStreamTokenChunkSize must be a positive integer when provided.');
                }
                if (typeof onStreamToken !== 'function') {
                    throw new Error('chatCompletion nonStreamTokenChunkSize requires onStreamToken.');
                }
                return nonStreamTokenChunkSize;
            })();
            const resolvedLiveTokenStreamFallbackChunkSize = (() => {
                if (
                    liveTokenStreamFallbackChunkSize === null
                    || liveTokenStreamFallbackChunkSize === undefined
                ) {
                    return null;
                }
                if (!Number.isInteger(liveTokenStreamFallbackChunkSize) || liveTokenStreamFallbackChunkSize <= 0) {
                    throw new TypeError(
                        'chatCompletion liveTokenStreamFallbackChunkSize must be a positive integer when provided.'
                    );
                }
                if (configuredNonStreamTokenChunkSize !== null) {
                    throw new Error(
                        'chatCompletion cannot combine nonStreamTokenChunkSize with liveTokenStreamFallbackChunkSize.'
                    );
                }
                if (typeof onStreamToken !== 'function') {
                    throw new Error('chatCompletion liveTokenStreamFallbackChunkSize requires onStreamToken.');
                }
                return liveTokenStreamFallbackChunkSize;
            })();
            const resolvedLiveTokenStreamCapabilityKey = (() => {
                if (resolvedLiveTokenStreamFallbackChunkSize === null) {
                    if (liveTokenStreamCapabilityKey !== null && liveTokenStreamCapabilityKey !== undefined) {
                        throw new Error(
                            'chatCompletion liveTokenStreamCapabilityKey requires liveTokenStreamFallbackChunkSize.'
                        );
                    }
                    return null;
                }
                if (
                    typeof liveTokenStreamCapabilityKey !== 'string'
                    || !liveTokenStreamCapabilityKey.trim()
                ) {
                    throw new Error(
                        'chatCompletion liveTokenStreamCapabilityKey must be a non-empty string when streaming fallback is enabled.'
                    );
                }
                return liveTokenStreamCapabilityKey.trim();
            })();
            if (
                typeof onLiveTokenStreamFallback === 'function'
                && resolvedLiveTokenStreamFallbackChunkSize === null
            ) {
                throw new Error(
                    'chatCompletion onLiveTokenStreamFallback requires liveTokenStreamFallbackChunkSize.'
                );
            }
            if (headers !== undefined && headers !== null && !LLMClient.#isPlainObject(headers)) {
                throw new Error('chatCompletion headers must be an object when provided.');
            }
            if (typeof preserveBaseContextToolDefinitions !== 'boolean') {
                throw new TypeError('chatCompletion preserveBaseContextToolDefinitions must be a boolean.');
            }
            if (typeof allowToolCalls !== 'boolean') {
                throw new TypeError('chatCompletion allowToolCalls must be a boolean.');
            }
            if (nativeToolMutationsRequired !== null && typeof nativeToolMutationsRequired !== 'boolean') {
                throw new TypeError('chatCompletion nativeToolMutationsRequired must be a boolean or null.');
            }
            if (executionAllowedToolNames !== null && (
                !Array.isArray(executionAllowedToolNames)
                || executionAllowedToolNames.some(name => typeof name !== 'string' || !name.trim())
            )) {
                throw new TypeError('chatCompletion executionAllowedToolNames must be an array of non-empty names or null.');
            }
            if (typeof responseValidationRetryFeedback !== 'boolean') {
                throw new TypeError('chatCompletion responseValidationRetryFeedback must be a boolean.');
            }
            if (responseValidator !== null && typeof responseValidator !== 'function') {
                throw new TypeError('chatCompletion responseValidator must be a function when provided.');
            }
            if (baseContext !== null && (typeof baseContext !== 'object' || Array.isArray(baseContext))) {
                throw new TypeError('chatCompletion baseContext must be an object when provided.');
            }
            if (materializeBaseContext !== null && typeof materializeBaseContext !== 'function') {
                throw new TypeError('chatCompletion materializeBaseContext must be a function when provided.');
            }
            if (typeof preferDedicatedMultimodalConfiguration !== 'boolean') {
                throw new TypeError('chatCompletion preferDedicatedMultimodalConfiguration must be a boolean.');
            }
            const hasExplicitSeed = Number.isFinite(seed);
            let resolvedSeed = hasExplicitSeed ? Math.trunc(seed) : LLMClient.#generateSeed();
            if (!Array.isArray(messages) || messages.length === 0) {
                throw new Error('LLMClient.chatCompletion requires at least one message.');
            }
            if (baseContext === null && activeToolSchema?.baseContextState?.values.length) {
                const scoped = activeToolSchema.baseContextState.values;
                baseContext = [...scoped].reverse().find(candidate =>
                    messages.some(message => message?.role === 'user'
                        && typeof message.content === 'string'
                        && message.content.startsWith(candidate.generationPrefix))
                    && messages.some(message => message?.role === 'system'
                        && message.content === candidate.systemPrompt)) || null;
            }
            const baseMaterializer = materializeBaseContext
                || (typeof Globals?.materializeBasePromptContext === 'function'
                    ? input => Globals.materializeBasePromptContext(input) : null);
            let sourceMessages = messages;
            const acquireMaterializedBase = async () => {
                if (!baseMaterializer) return null;
                const refreshed = await baseMaterializer({ messages: sourceMessages, baseContext });
                if (refreshed === null) {
                    if (baseContext) throw new Error('The current base-context materializer no longer recognizes this request.');
                    return null;
                }
                if (!refreshed || !Array.isArray(refreshed.messages)
                    || !refreshed.baseContext || typeof refreshed.baseContext !== 'object') {
                    throw new Error('Base-context materializer must return {messages, baseContext} or null.');
                }
                if (baseContext && refreshed.baseContext.runtimeGeneration !== baseContext.runtimeGeneration) {
                    throw new Error('A queued base-context request belongs to a replaced world runtime.');
                }
                if (baseContext && refreshed.baseContext.turnToken === baseContext.turnToken
                    && refreshed.baseContext.revision === baseContext.revision
                    && (refreshed.baseContext.generationPrefix !== baseContext.generationPrefix
                        || refreshed.baseContext.systemPrompt !== baseContext.systemPrompt)) {
                    throw new Error('A base-context revision changed its bytes without advancing its revision.');
                }
                return refreshed;
            };
            const initialBase = await acquireMaterializedBase();
            if (initialBase) {
                sourceMessages = initialBase.messages;
                messages = sourceMessages;
                baseContext = initialBase.baseContext;
                if (activeToolSchema?.baseContextState
                    && !activeToolSchema.baseContextState.values.some(candidate =>
                        candidate.runtimeGeneration === baseContext.runtimeGeneration
                        && candidate.turnToken === baseContext.turnToken
                        && candidate.revision === baseContext.revision)) {
                    activeToolSchema.baseContextState.values.push(baseContext);
                }
            }

            const originalExecutionToolNames = LLMClient.#payloadToolNames(basePayload);
            const originalPayloadDisablesToolCalls = LLMClient.#payloadDisablesToolCalls(basePayload);
            const nativeToolExecutionEnabled = activeToolSchema?.toolExecutionState.nativeToolExecutionEnabled === false
                ? false
                : require('./chat_tool_calls.js').isNativeToolExecutionEnabled({
                    config: Globals?.config,
                    toolNames: activeToolSchema?.toolExecutionState.executionToolNames
                        || originalExecutionToolNames.filter(name => executionAllowedToolNames === null
                            || executionAllowedToolNames.includes(name)),
                    modExtensionRegistry: Globals?.modExtensionRegistry,
                    nativeToolMutationsRequired
                });
            if (activeToolSchema) {
                if (basePayload.tools !== undefined || basePayload.functions !== undefined) {
                    LLMClient.#assertTinyBrainToolSchema(basePayload, activeToolSchema, { checkToolChoice: false });
                } else if (activeToolSchema.tools.length) {
                    basePayload = { ...basePayload, tools: activeToolSchema.tools };
                }
                basePayload = {
                    ...basePayload,
                    tool_choice: basePayload.tool_choice || (LLMClient.#payloadHasToolDefinitions(basePayload) ? 'auto' : 'none')
                };
                delete basePayload.function_call;
            }
            const baseContextToolPolicy = LLMClient.applyBaseContextToolPolicy(messages, {
                metadataLabel,
                additionalPayload: basePayload,
                preserveCallerToolDefinitions: activeToolSchema ? true : preserveBaseContextToolDefinitions,
                fixedToolSchema: Boolean(activeToolSchema)
            });
            messages = baseContextToolPolicy.messages;
            basePayload = baseContextToolPolicy.additionalPayload;
            const sharedPrefixTaskContent = baseContextToolPolicy.baseContextTaskContent || null;
            const preserveSharedToolWirePolicy = baseContextToolPolicy.sharedToolsApplied || activeToolSchema?.sharedToolsApplied === true;
            const executionScopeToolNames = activeToolSchema
                ? activeToolSchema.executionTools.map(definition => definition.function.name)
                : originalExecutionToolNames;
            const resolveExecutionAllowedToolNames = (payload, { correction = false } = {}) => {
                let allowedNames;
                if (!nativeToolExecutionEnabled || !allowToolCalls || originalPayloadDisablesToolCalls || correction
                    || baseContextToolPolicy.toolCallsForbidden === true
                    || LLMClient.#payloadDisablesToolCalls(payload)) {
                    allowedNames = [];
                } else if (executionAllowedToolNames !== null) {
                    // The tool loop supplies its already-resolved executor allowlist.
                    allowedNames = executionAllowedToolNames.map(name => name.trim())
                        .filter(name => executionScopeToolNames.includes(name));
                } else {
                    allowedNames = executionScopeToolNames;
                }
                return allowedNames;
            };
            const appendExecutionPermissionGuidance = (sourceMessages, payload, options) => {
                const allowedNames = resolveExecutionAllowedToolNames(payload, options);
                return LLMClient.#appendToolExecutionPermissionGuidance(sourceMessages, payload, allowedNames);
            };
            let stablePrefixBoundaryMessage = null;
            messages = LLMClient.expandPromptMessageBoundaries(messages, {
                onStablePrefixBoundary: message => { stablePrefixBoundaryMessage = message; }
            });
            messages = await LLMClient.#convertMessagesToWebp(messages);
            const configuredAi = Globals?.config?.ai && typeof Globals.config.ai === 'object'
                ? Globals.config.ai
                : {};
            const modelRoutingFingerprint = LLMCompletionCassette.fingerprintValue(
                LLMCompletionCassette.sanitizeRoutingConfigForFingerprint({
                    ai: {
                        backend: configuredAi.backend ?? null,
                        model: configuredAi.model ?? null,
                        endpoint: configuredAi.endpoint ?? null,
                        ...(multimodal === true
                            ? { has_vision: configuredAi.has_vision ?? null }
                            : {})
                    },
                    aiMultimodal: multimodal === true && Globals?.config?.ai_multimodal
                        ? Globals.config.ai_multimodal
                        : null,
                    aiModelOverrides: Globals?.config?.ai_model_overrides ?? null,
                    ...(preferDedicatedMultimodalConfiguration === true
                        ? { preferDedicatedMultimodalConfiguration: true }
                        : {})
                })
            );
            const normalizedRequiredRegexForCassette = (() => {
                if (requiredRegex instanceof RegExp) {
                    return requiredRegex.toString();
                }
                if (requiredRegex && typeof requiredRegex === 'object' && requiredRegex.pattern !== undefined) {
                    return `/${String(requiredRegex.pattern)}/${requiredRegex.flags ? String(requiredRegex.flags) : ''}`;
                }
                return requiredRegex;
            })();
            const cassettePayload = { ...basePayload };
            LLMClient.#restrictToolExposure(cassettePayload, resolveExecutionAllowedToolNames(cassettePayload));
            completionCassetteRequestDescriptor = LLMCompletionCassette.createRequestDescriptor({
                metadataLabel: normalizedMetadataLabel || metadataLabel,
                messages: appendExecutionPermissionGuidance(messages, basePayload),
                additionalPayload: cassettePayload,
                requestedModel: model,
                configuredModel: configuredAi.model,
                configuredBackend: configuredAi.backend,
                modelRoutingFingerprint,
                prefill: typeof prefill === 'string'
                    ? prefill
                    : (prefill === undefined && typeof configuredAi.prefill === 'string' ? configuredAi.prefill : null),
                assistantResponseSeed,
                systemPromptAppend: configuredAi.sysprompt_append,
                maxTokens,
                temperature,
                topP,
                frequencyPenalty,
                presencePenalty,
                multimodal,
                preferDedicatedMultimodalConfiguration,
                validateXML,
                validateXMLStrict,
                expectedXmlRootTags: normalizedExpectedXmlRootTags,
                requiredTags,
                requiredRegex: normalizedRequiredRegexForCassette
            });

            const recordingSource = LLMCompletionCassette.resolveRecordingSource(Globals?.config);
            const forcedFixtureSource = LLMClient.#resolveForcedOutputFixturePath();
            if (recordingSource && (
                (forceOutput !== null && forceOutput !== undefined)
                || forcedFixtureSource
            )) {
                throw new Error(
                    'Completion cassette recording cannot be combined with forceOutput or a forced-output fixture.'
                );
            }
            if (recordingSource) {
                completionCassetteRecordingLease = LLMCompletionCassette.beginRecording({
                    sourcePath: recordingSource,
                    baseDir: Globals?.baseDir || process.cwd()
                });
            }

            let resolvedForcedOutput = null;
            if (forceOutput !== null && forceOutput !== undefined) {
                resolvedForcedOutput = forceOutput;
            } else {
                const fixtureResolution = LLMClient.#resolveForcedOutputFromFixture(
                    metadataLabel,
                    completionCassetteRequestDescriptor
                );
                if (fixtureResolution?.[COMPLETION_CASSETTE_RESOLUTION] === true) {
                    resolvedForcedOutput = fixtureResolution.output;
                    completionCassetteReplayLease = fixtureResolution.lease;
                } else {
                    resolvedForcedOutput = fixtureResolution;
                }
            }
            if (
                typeof onStreamToken === 'function'
                && resolvedForcedOutput !== null
                && resolvedForcedOutput !== undefined
                && !completionCassetteReplayLease
            ) {
                throw new Error('chatCompletion onStreamToken cannot be used with forced output.');
            }

            const explicitRetryAttempts = Number.isInteger(retryAttempts) && retryAttempts >= 0
                ? retryAttempts
                : null;
            if (explicitRetryAttempts !== null) {
                retryAttempts = explicitRetryAttempts;
            } else {
                const configuredRetryAttempts = Number(Globals?.config?.ai?.retryAttempts);
                retryAttempts = Number.isInteger(configuredRetryAttempts) && configuredRetryAttempts >= 0
                    ? configuredRetryAttempts
                    : 0;
            }

            let livePrefillOverride = undefined;
            let liveDisableTools = false;
            let liveTokenRecords = [];
            let liveLogicalMaxTokens = null;
            let liveGeneratedTokensConsumed = 0;
            let liveBranchAttemptsConsumed = 0;
            let liveAttemptGeneratedStart = 0;
            const resetLiveAttemptBudget = () => {
                liveGeneratedTokensConsumed = 0;
                liveBranchAttemptsConsumed = 0;
                liveLogicalMaxTokens = null;
                if (typeof onTokenGenerationReset === 'function') onTokenGenerationReset();
            };
            const liveBudgetUsed = () => inspectTerminalTokens
                ? liveGeneratedTokensConsumed + liveBranchAttemptsConsumed : liveTokenRecords.length;
            const terminalRemainingTokens = usage => {
                const reported = usage?.completion_tokens;
                const observed = liveGeneratedTokensConsumed - liveAttemptGeneratedStart;
                if (Number.isSafeInteger(reported) && reported > observed) liveGeneratedTokensConsumed += reported - observed;
                return Number.isSafeInteger(liveLogicalMaxTokens) ? liveLogicalMaxTokens - liveBudgetUsed() : null;
            };
            let useLiveTokenStreamFallback = resolvedLiveTokenStreamCapabilityKey !== null
                && LLMClient.#failedLiveTokenStreamCapabilityKeys.has(resolvedLiveTokenStreamCapabilityKey);
            const xmlRepetitionDetector = activeXmlRepetitionFix
                ? new TinyBrainXmlRepetitionDetector()
                : null;
            let xmlContinuationPrefix = '';
            let xmlContinuationMessages = null;
            let xmlRepetitionContinuations = 0;
            let responseValidationRetryMessages = null;
            let previousFailedValidationResponse;
            const markResponseValidationError = (error) => {
                const validationError = error instanceof Error
                    ? error
                    : new Error(String(error));
                validationError.isResponseValidationError = true;
                return validationError;
            };
            const buildResponseValidationRetryMessages = ({ rejectedResponse, rawResponse, error }) => [
                ...(responseValidationRetryMessages || messages),
                {
                    role: 'assistant',
                    content: [
                        rejectedResponse,
                        ...(error.rejectedToolCalls?.length ? [
                            'The following attempted tool calls were rejected and were NOT EXECUTED:',
                            JSON.stringify(error.rejectedToolCalls)
                        ] : [])
                    ].filter(Boolean).join('\n\n') || 'The previous response contained no text.'
                },
                {
                    role: 'user',
                    content: withResponseRetryFeedback([
                        'Your previous response failed response validation.',
                        `Validation error: ${error.message}`,
                        '',
                        'Correct the previous response while preserving its story content and all resolved tool outcomes.',
                        'Change only what is needed to satisfy the response format and validation requirements.',
                        'Do not make any tool calls.'
                    ].join('\n'), {
                        error,
                        response: rawResponse,
                        previousFailedResponse: previousFailedValidationResponse,
                        expectedRootTags: normalizedExpectedXmlRootTags.length ? normalizedExpectedXmlRootTags : null
                    })
                }
            ];
            const inspectTinyBrainXmlRepetition = (currentResponseText) => {
                if (!xmlRepetitionDetector) {
                    return;
                }
                const detection = xmlRepetitionDetector.inspect(currentResponseText);
                if (!detection) {
                    return;
                }
                const correctionError = new Error(
                    `TinyBrain XML repetition detected (${detection.pattern}).`
                );
                correctionError.isTinyBrainXmlRepetitionCorrection = true;
                correctionError.xmlRepetitionDetection = detection;
                correctionError.xmlRepetitionResponseText = currentResponseText;
                throw correctionError;
            };
            if (useLiveTokenStreamFallback) {
                log(
                    `Using token-chunked non-stream live processing because streaming already failed for `
                    + `${resolvedLiveTokenStreamCapabilityKey}.`
                );
            }

            const resolveAttemptRuntime = async ({ attemptNumber = 0 } = {}) => {
                const effectiveNonStreamTokenChunkSize = useLiveTokenStreamFallback
                    ? resolvedLiveTokenStreamFallbackChunkSize
                    : configuredNonStreamTokenChunkSize;
                const aiConfig = LLMClient.#cloneAiConfig();
                const contextProgressConfigurations = [{ config: Globals?.config?.ai, endpoint: aiConfig.endpoint }];
                const { overrides, profiles: overrideProfiles } = LLMClient.#resolveAiModelOverrides(
                    metadataLabel,
                    Globals?.config
                );
                const effectiveHasVision = overrides && Object.prototype.hasOwnProperty.call(overrides, 'has_vision')
                    ? overrides.has_vision
                    : aiConfig.has_vision;
                const multimodalConfig = Globals?.config?.ai_multimodal;
                const applyDedicatedMultimodalConfiguration = () => {
                    if (!multimodalConfig || typeof multimodalConfig !== 'object') {
                        throw new Error('AI multimodal configuration is not set.');
                    }
                    if (multimodalConfig.enabled !== true) {
                        throw new Error('AI multimodal configuration is disabled.');
                    }
                    contextProgressConfigurations.push({ config: multimodalConfig, endpoint: multimodalConfig.endpoint || aiConfig.endpoint });
                    for (const [key, value] of Object.entries(multimodalConfig)) {
                        if (key === 'enabled' || value === undefined) {
                            continue;
                        }
                        aiConfig[key] = value;
                    }
                };
                if (multimodal && effectiveHasVision !== true && !preferDedicatedMultimodalConfiguration) {
                    applyDedicatedMultimodalConfiguration();
                }

                let overrideCustomArgs = undefined;
                let overrideHeaders = undefined;
                const useDedicatedMultimodalOnly = multimodal
                    && effectiveHasVision !== true
                    && preferDedicatedMultimodalConfiguration;
                if (overrides && !useDedicatedMultimodalOnly) {
                    // Keep each profile's provider hint bound to its own route,
                    // never to an endpoint supplied later by another profile.
                    for (const name of overrideProfiles) {
                        const profile = Globals.config.ai_model_overrides[name];
                        contextProgressConfigurations.push({ config: profile, endpoint: profile.endpoint || aiConfig.endpoint });
                    }
                    const profileSummary = overrideProfiles.length ? ` (profiles: ${overrideProfiles.join(', ')})` : '';
                    log(`Applying AI model overrides for ${metadataLabel}${profileSummary}`);
                    for (const [key, value] of Object.entries(overrides)) {
                        if (key === 'custom_args') {
                            overrideCustomArgs = value;
                            continue;
                        }
                        if (key === 'headers') {
                            overrideHeaders = value;
                            continue;
                        }
                        aiConfig[key] = value;
                    }
                }
                if (useDedicatedMultimodalOnly) {
                    applyDedicatedMultimodalConfiguration();
                }

                const resolvedBackend = LLMClient.resolveBackend(aiConfig);
                const bridgeClient = LLMClient.#resolveCliBridgeClient(resolvedBackend);
                const isCliBridgeBackend = Boolean(bridgeClient);
                const effectiveCustomArgs = LLMClient.#buildEffectiveCustomArgs({
                    baseCustomArgs: aiConfig.custom_args,
                    overrideCustomArgs
                });
                const effectiveHeaders = LLMClient.#buildEffectiveHeaders({
                    baseHeaders: aiConfig.headers,
                    overrideHeaders
                });
                let payload = {
                    ...effectiveCustomArgs,
                    ...basePayload
                };
                const effectiveMessages = xmlContinuationMessages || responseValidationRetryMessages || messages;
                const permissionOptions = { correction: Boolean(responseValidationRetryMessages || liveDisableTools) };
                const executionMessages = appendExecutionPermissionGuidance(effectiveMessages, payload, permissionOptions);
                LLMClient.#restrictToolExposure(payload, resolveExecutionAllowedToolNames(payload, permissionOptions));
                const resolvedPrefill = LLMClient.#resolveAssistantPrefill({
                    prefill: livePrefillOverride !== undefined ? livePrefillOverride : prefill,
                    assistantResponseSeed: livePrefillOverride !== undefined ? undefined : assistantResponseSeed,
                    configured: aiConfig.prefill
                });
                if (resolvedPrefill && isCliBridgeBackend) {
                    throw LLMClient.#assistantPrefillError(
                        'Assistant response prefill is only supported by the openai_compatible backend.'
                    );
                }
                if (
                    resolvedPrefill
                    && LLMClient.#payloadHasToolDefinitions(payload)
                    && typeof onStreamToken !== 'function'
                ) {
                    throw LLMClient.#assistantPrefillError(
                        'Assistant response prefill cannot be used with tool-call request payloads.'
                    );
                }
                const systemAppendedMessages = LLMClient.#applySystemPromptAppend(
                    executionMessages,
                    aiConfig.sysprompt_append
                );
                const requestMessages = LLMClient.#appendAssistantPrefillMessage(
                    LLMClient.#applyPromptCachebuster(
                        systemAppendedMessages,
                        LLMClient.#isPromptCachebusterEnabled(aiConfig.cachebuster)
                    ),
                    resolvedPrefill
                );
                payload.messages = requestMessages;

                if (aiConfig.frequency_penalty !== undefined && frequencyPenalty === null) {
                    payload.frequency_penalty = aiConfig.frequency_penalty;
                }

                if (aiConfig.presence_penalty !== undefined && presencePenalty === null) {
                    payload.presence_penalty = aiConfig.presence_penalty;
                }

                const resolvedTopP = (() => {
                    if (topP !== null && topP !== undefined) {
                        return topP;
                    }
                    if (payload.top_p !== undefined) {
                        return payload.top_p;
                    }
                    if (aiConfig.top_p !== undefined) {
                        return aiConfig.top_p;
                    }
                    return null;
                })();

                if (resolvedTopP !== null && resolvedTopP !== undefined) {
                    if (!Number.isFinite(resolvedTopP) || resolvedTopP < 0 || resolvedTopP > 1) {
                        throw new Error('top_p must be a number between 0 and 1.');
                    }
                    payload.top_p = resolvedTopP;
                }

                const resolvedModel = LLMClient.#isKimiBridgeBackend(resolvedBackend)
                    ? KimiBridgeClient.resolveResponseModel(aiConfig)
                    : (model || payload.model || aiConfig.model);
                if (!resolvedModel) {
                    throw new Error('AI model is not configured.');
                }
                payload.model = resolvedModel;

                if (!Globals?.config?.ai?.supress_seed) {
                    payload.seed = resolvedSeed;
                }

                const resolvedStream = LLMClient.#resolveBoolean(
                    stream,
                    payload.stream !== undefined ? payload.stream : aiConfig.stream
                );
                const explicitlyConfiguredNonStreamTokens = configuredNonStreamTokenChunkSize !== null;
                payload.stream = isCliBridgeBackend || effectiveNonStreamTokenChunkSize !== null
                    ? false
                    : resolvedStream !== false;
                if (activeXmlRepetitionFix && isCliBridgeBackend) {
                    throw LLMClient.#configurationError(
                        'AI xml_repetition_fix requires the openai_compatible backend for TinyBrain prompts.'
                    );
                }
                if (activeXmlRepetitionFix && effectiveNonStreamTokenChunkSize === null) {
                    payload.stream = true;
                }
                if (effectiveNonStreamTokenChunkSize !== null && isCliBridgeBackend) {
                    throw new Error(
                        'chatCompletion nonStreamTokenChunkSize is only supported by the openai_compatible backend.'
                    );
                }
                if (explicitlyConfiguredNonStreamTokens && resolvedStream !== false) {
                    throw new Error('chatCompletion nonStreamTokenChunkSize requires stream to be false.');
                }
                if (
                    typeof onStreamToken === 'function'
                    && !payload.stream
                    && effectiveNonStreamTokenChunkSize === null
                ) {
                    throw new Error('chatCompletion onStreamToken requires OpenAI-compatible streaming.');
                }

                if (maxTokens !== undefined) {
                    if (!Number.isFinite(maxTokens) || maxTokens <= 0) {
                        throw new Error('maxTokens must be a positive number when provided.');
                    }
                    payload.max_tokens = maxTokens;
                } else if (payload.max_tokens === undefined && Number.isFinite(aiConfig.maxTokens) && aiConfig.maxTokens > 0) {
                    payload.max_tokens = aiConfig.maxTokens;
                }
                const worldGenerationMaxTokens = resolveWorldGenerationMaxTokens(metadataLabel, Globals?.config);
                if (worldGenerationMaxTokens !== null) {
                    // Generation owns its output budget regardless of model profiles,
                    // old template caps, or tool-loop caller options. Apply before
                    // chunking so the logical completion retains this total budget.
                    delete payload.max_completion_tokens;
                    payload.max_tokens = worldGenerationMaxTokens;
                }
                if (inspectTerminalTokens && payload.max_tokens !== undefined) {
                    if (!Number.isSafeInteger(payload.max_tokens) || payload.max_tokens <= 0) throw LLMClient.#configurationError('XML EOS guard requires positive integer max_tokens.');
                    if (liveLogicalMaxTokens === null) liveLogicalMaxTokens = payload.max_tokens;
                    const remaining = liveLogicalMaxTokens - liveBudgetUsed();
                    if (remaining <= 0) {
                        const error = new Error('XML EOS/live branch continuation exhausted its logical max_tokens budget.');
                        error.isLiveStreamTokenError = true;
                        throw error;
                    }
                    payload.max_tokens = remaining;
                }
                if (effectiveNonStreamTokenChunkSize !== null) {
                    if (
                        payload.max_tokens !== undefined
                        && (!Number.isInteger(payload.max_tokens) || payload.max_tokens <= 0)
                    ) {
                        throw new Error(
                            'Token-chunked chat completion requires max_tokens to be a positive integer when provided.'
                        );
                    }
                    if (liveLogicalMaxTokens === null && Number.isInteger(payload.max_tokens)) {
                        liveLogicalMaxTokens = payload.max_tokens;
                    }
                    const remainingTokens = Number.isInteger(liveLogicalMaxTokens)
                        ? liveLogicalMaxTokens - liveBudgetUsed()
                        : effectiveNonStreamTokenChunkSize;
                    if (remainingTokens <= 0) {
                        throw new Error('Token-chunked chat completion exhausted its logical max_tokens budget.');
                    }
                    payload.max_tokens = Math.min(effectiveNonStreamTokenChunkSize, remainingTokens);
                }

                const resolvedTemperature = LLMClient.resolveTemperature(
                    temperature,
                    payload.temperature !== undefined ? payload.temperature : aiConfig.temperature
                );
                payload.temperature = resolvedTemperature;

                const resolvedReasoningEffort = LLMClient.#resolveReasoningEffort({
                    explicit: reasoningEffort,
                    payloadValue: payload.reasoning_effort,
                    configured: aiConfig.reasoning_effort
                });
                if (resolvedReasoningEffort) {
                    payload.reasoning = true;
                    payload.reasoning_effort = resolvedReasoningEffort;
                }

                const configuredMaxConcurrent = isCliBridgeBackend
                    ? bridgeClient.getMaxConcurrent(aiConfig)
                    : LLMClient.getMaxConcurrent(aiConfig);
                const effectiveMaxConcurrent = Number.isInteger(maxConcurrent) && maxConcurrent > 0
                    ? maxConcurrent
                    : configuredMaxConcurrent;
                let resolvedWaitAfterError = 10;
                if (waitAfterError !== null && waitAfterError !== undefined) {
                    const explicitWaitAfterError = Number(waitAfterError);
                    if (!Number.isFinite(explicitWaitAfterError) || explicitWaitAfterError < 0) {
                        throw new Error('waitAfterError must be a non-negative number when provided.');
                    }
                    resolvedWaitAfterError = explicitWaitAfterError;
                } else if (Object.prototype.hasOwnProperty.call(aiConfig, 'waitAfterError')) {
                    const configuredWaitAfterError = Number(aiConfig.waitAfterError);
                    if (!Number.isFinite(configuredWaitAfterError) || configuredWaitAfterError < 0) {
                        throw new Error('AI waitAfterError must be a non-negative number when configured.');
                    }
                    resolvedWaitAfterError = configuredWaitAfterError;
                }
                let resolvedWaitAfterRateLimitError = resolvedWaitAfterError;
                if (waitAfterRateLimitError !== null && waitAfterRateLimitError !== undefined) {
                    const explicitRateLimitWait = Number(waitAfterRateLimitError);
                    if (!Number.isFinite(explicitRateLimitWait) || explicitRateLimitWait < 0) {
                        throw new Error('waitAfterRateLimitError must be a non-negative number when provided.');
                    }
                    resolvedWaitAfterRateLimitError = explicitRateLimitWait;
                } else if (Object.prototype.hasOwnProperty.call(aiConfig, 'waitAfterRateLimitError')) {
                    const configuredRateLimitWait = Number(aiConfig.waitAfterRateLimitError);
                    if (!Number.isFinite(configuredRateLimitWait) || configuredRateLimitWait < 0) {
                        throw new Error('AI waitAfterRateLimitError must be a non-negative number when configured.');
                    }
                    resolvedWaitAfterRateLimitError = configuredRateLimitWait;
                }
                let resolvedWaitAfterNetworkError = 0;
                if (waitAfterNetworkError !== null && waitAfterNetworkError !== undefined) {
                    const explicitNetworkWait = Number(waitAfterNetworkError);
                    if (!Number.isFinite(explicitNetworkWait) || explicitNetworkWait < 0) {
                        throw new Error('waitAfterNetworkError must be a non-negative number when provided.');
                    }
                    resolvedWaitAfterNetworkError = explicitNetworkWait;
                } else if (Object.prototype.hasOwnProperty.call(aiConfig, 'waitAfterNetworkError')) {
                    const configuredNetworkWait = Number(aiConfig.waitAfterNetworkError);
                    if (!Number.isFinite(configuredNetworkWait) || configuredNetworkWait < 0) {
                        throw new Error('AI waitAfterNetworkError must be a non-negative number when configured.');
                    }
                    resolvedWaitAfterNetworkError = configuredNetworkWait;
                }
                const resolvedEndpoint = isCliBridgeBackend
                    ? null
                    : LLMClient.resolveChatEndpoint(endpoint || aiConfig.endpoint);
                const adamantSlotsEndpoint = resolvedBackend === 'openai_compatible'
                    && aiConfig.local_llm_provider === 'adamant' && LLMClient.#matchesRootChatRoute(resolvedEndpoint)
                    ? new URL('../../slots', resolvedEndpoint).href
                    : null;
                if (adamantSlotsEndpoint) {
                    delete payload.thinking;
                    if (aiConfig.reasoning === false) {
                        const template = payload.chat_template_kwargs;
                        if (template != null && !LLMClient.#isPlainObject(template)) {
                            throw LLMClient.#configurationError('Adamant chat_template_kwargs must be an object.');
                        }
                        payload.chat_template_kwargs = { ...template, enable_thinking: false };
                    }
                }
                const contextProgressEnabled = LLMClient.#configureContextProgress(payload, {
                    backend: resolvedBackend, aiConfig, endpoint: resolvedEndpoint,
                    configurationSources: contextProgressConfigurations, adamantSlotsEndpoint
                });
                payload = LLMClient.applySharedPrefixCachePolicy(payload, {
                    aiConfig,
                    endpoint: resolvedEndpoint,
                    boundaryMessage: stablePrefixBoundaryMessage,
                    isBaseContextPrompt: baseContextToolPolicy.isBaseContextPrompt,
                    metadataLabel,
                    baseContext
                });
                const oauthKey = isCliBridgeBackend
                    ? null
                    : LLMClient.#normalizeOAuthKey(aiConfig);
                const oauthUrl = oauthKey ? LLMClient.#normalizeOAuthUrl(aiConfig) : null;
                const oauthClientId = oauthKey ? LLMClient.#normalizeOAuthClientId(aiConfig) : null;
                if (oauthKey && !oauthUrl) {
                    throw new Error('ai.oauth-url is required when ai.oauth-key is configured.');
                }
                const oauthConfig = oauthKey
                    ? { refreshToken: oauthKey, tokenUrl: oauthUrl, clientId: oauthClientId }
                    : null;
                const configuredRequestHeaders = {
                    ...effectiveHeaders,
                    ...headers
                };
                const resolvedApiKey = isCliBridgeBackend
                    ? null
                    : (apiKey || (oauthConfig
                        ? await LLMClient.#resolveOAuthAccessToken(oauthConfig, configuredRequestHeaders)
                        : aiConfig.apiKey));
                if (!isCliBridgeBackend && !resolvedApiKey) {
                    throw new Error('AI API key is not configured.');
                }

                const semaphoreKey = isCliBridgeBackend
                    ? bridgeClient.getSemaphoreKey(aiConfig, resolvedModel)
                    : `${oauthConfig ? `oauth:${LLMClient.#getOAuthCacheKey(oauthConfig)}` : (resolvedApiKey || 'no-key')}::${resolvedModel || 'no-model'}`;
                let resolvedTimeout = LLMClient.resolveTimeout(timeoutMs, timeoutScale);
                let baseStartTimeoutMs = Number.isFinite(aiConfig.stream_start_timeout)
                    ? aiConfig.stream_start_timeout * 1000
                    : 40000;
                let baseContinueTimeoutMs = Number.isFinite(aiConfig.stream_continue_timeout)
                    ? aiConfig.stream_continue_timeout * 1000
                    : 10000;
                const incrementStartTimeoutMs = Number.isFinite(aiConfig.increment_start_timeout)
                    ? aiConfig.increment_start_timeout * 1000
                    : 0;
                const incrementContinueTimeoutMs = Number.isFinite(aiConfig.increment_continue_timeout)
                    ? aiConfig.increment_continue_timeout * 1000
                    : 0;
                if (isCliBridgeBackend) {
                    resolvedTimeout = bridgeClient.resolveBridgeIdleTimeoutMs(aiConfig);
                    baseStartTimeoutMs = resolvedTimeout;
                    baseContinueTimeoutMs = resolvedTimeout;
                }
                const effectiveIncrementStartTimeoutMs = isCliBridgeBackend
                    ? 0
                    : incrementStartTimeoutMs;
                const effectiveIncrementContinueTimeoutMs = isCliBridgeBackend
                    ? 0
                    : incrementContinueTimeoutMs;
                const streamStartTimeoutMs = baseStartTimeoutMs + (effectiveIncrementStartTimeoutMs * attemptNumber);
                const streamContinueTimeoutMs = baseContinueTimeoutMs + (effectiveIncrementContinueTimeoutMs * attemptNumber);

                if (isCliBridgeBackend) {
                    return {
                        backend: resolvedBackend,
                        aiConfig,
                        effectiveBaseContext: baseContext,
                        bridgeConfig: bridgeClient.resolveBridgeConfig(aiConfig),
                        payload,
                        requestMessages,
                        resolvedPrefill,
                        resolvedModel,
                        resolvedEndpoint,
                        resolvedApiKey,
                        resolvedTemperature,
                        resolvedTimeout,
                        effectiveMaxConcurrent,
                        resolvedWaitAfterError,
                        resolvedWaitAfterRateLimitError,
                        resolvedWaitAfterNetworkError,
                        semaphoreKey,
                        streamStartTimeoutMs,
                        streamContinueTimeoutMs,
                        oauthConfig,
                        configuredRequestHeaders,
                        effectiveNonStreamTokenChunkSize,
                        baseAxiosOptions: null
                    };
                }

                const requestHeaders = {
                    'Authorization': `Bearer ${resolvedApiKey}`,
                    'Content-Type': 'application/json',
                    ...effectiveHeaders,
                    ...headers
                };
                if (oauthConfig) {
                    for (const key of Object.keys(requestHeaders)) {
                        if (key.toLowerCase() === 'authorization') {
                            delete requestHeaders[key];
                        }
                    }
                    requestHeaders.Authorization = `Bearer ${resolvedApiKey}`;
                }
                const baseAxiosOptions = {
                    headers: requestHeaders,
                    timeout: payload.stream ? undefined : resolvedTimeout,
                    responseType: payload.stream ? 'stream' : undefined
                };

                if (metadataLabel && metadata) {
                    baseAxiosOptions.metadata = { ...metadata, aiMetricsLabel: metadataLabel };
                } else if (metadataLabel) {
                    baseAxiosOptions.metadata = { aiMetricsLabel: metadataLabel };
                } else if (metadata) {
                    baseAxiosOptions.metadata = metadata;
                }

                return {
                    backend: resolvedBackend,
                    aiConfig,
                    effectiveBaseContext: baseContext,
                    contextProgressEnabled,
                    adamantSlotsEndpoint,
                    bridgeConfig: null,
                    payload,
                    requestMessages,
                    resolvedPrefill,
                    resolvedModel,
                    resolvedEndpoint,
                    resolvedApiKey,
                    resolvedTemperature,
                    resolvedTimeout,
                    effectiveMaxConcurrent,
                    resolvedWaitAfterError,
                    resolvedWaitAfterRateLimitError,
                    resolvedWaitAfterNetworkError,
                    semaphoreKey,
                    streamStartTimeoutMs,
                    streamContinueTimeoutMs,
                    oauthConfig,
                    configuredRequestHeaders,
                    effectiveNonStreamTokenChunkSize,
                    baseAxiosOptions,
                    sharedPrefixPrimeEnabled: Boolean(sharedPrefixTaskContent
                        && LLMClient.resolveSharedPrefixCacheConfiguration(aiConfig)?.primeBaseContext
                        && !LLMClient.#isPromptCachebusterEnabled(aiConfig.cachebuster))
                };
            };

            const strataTransportRecoveryOwner = {};
            let attempt = 0;
            let responseContent = '';
            streamTrackerId = null;
            let startTimer = null;
            let lastTotalTokens = null;
            let finalResponseToolCalls = [];
            let finalNormalizedResponseData = null;
            let retainedRetryPermits = null;
            let callerThinkTagPrefill = '';
            let queueNextAttemptAtFront = false;
            const shouldLogStreamChunks = logStreamChunksToConsole === true;
            const hasForcedOutput = resolvedForcedOutput !== null && resolvedForcedOutput !== undefined;
            let oauthForcedRefreshRetries = 0;
            const resolvedRequiredRegex = (() => {
                if (!requiredRegex) {
                    return null;
                }
                if (requiredRegex instanceof RegExp) {
                    return requiredRegex;
                }
                if (typeof requiredRegex === 'string') {
                    const trimmed = requiredRegex.trim();
                    if (!trimmed) {
                        return null;
                    }
                    if (trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
                        const lastSlash = trimmed.lastIndexOf('/');
                        const pattern = trimmed.slice(1, lastSlash);
                        const flags = trimmed.slice(lastSlash + 1);
                        return new RegExp(pattern, flags);
                    }
                    return new RegExp(trimmed);
                }
                if (typeof requiredRegex === 'object' && requiredRegex.pattern) {
                    const pattern = String(requiredRegex.pattern);
                    const flags = requiredRegex.flags ? String(requiredRegex.flags) : undefined;
                    return flags ? new RegExp(pattern, flags) : new RegExp(pattern);
                }
                throw new Error('requiredRegex must be a RegExp, a string, or { pattern, flags }.');
            })();
            let manualRetries = 0;
            let receivedBeforeCompletion = null;
            while (attempt <= retryAttempts) {
                completionObservation.beginAttempt({ attempt: attempt + 1 });
                PromptFailureReporter.transportAttempt(metadataLabel || 'unknown');
                responseContent = '';
                let rawResponseBeforeValidation;
                const thinkTagPreview = new ModelThinkTagPreview();
                streamTrackerId = null;
                startTimer = null;
                let responseToolCalls = [];
                let responseUsage = null;
                let responseFinishReason = null;
                let sharedPrefixPrime = null;
                let liveSchemaCompletion = null;
                let attemptSemaphore = null;
                let attemptSemaphorePermit = null;
                let attemptAllModelsSemaphore = null;
                let attemptAllModelsSemaphorePermit = null;
                let attemptModelLifecycleRelease = null;
                let attemptRuntime = null;
                let adamantProgress = null;
                let refreshAdamantStartTimeout = null;
                let payload = null;
                const warnFilteredThinkTag = source => {
                    if (source) completionObservation.observeFilteredThinkTag({
                        source,
                        templateEnableThinking: payload?.chat_template_kwargs?.enable_thinking
                    });
                    LLMClient.#warnFilteredThinkTag(thinkTagRuntimeOwner);
                };
                const generatedPreviewText = (delta, replace, source) => {
                    const filtered = thinkTagPreview.push(delta, { replace });
                    if (filtered.hadClosingTag) warnFilteredThinkTag(source);
                    return filtered.text;
                };
                let requestMessages = messages;
                let resolvedPrefill = null;
                let resolvedBackend = null;
                let resolvedModel = null;
                let resolvedEndpoint = null;
                let resolvedTimeout = null;
                let waitAfterErrorSeconds = 10;
                let waitAfterRateLimitErrorSeconds = 10;
                let waitAfterNetworkErrorSeconds = 0;
                let streamStartTimeoutMs = 40000;
                let streamContinueTimeoutMs = 10000;
                let activeNonStreamTokenChunkSize = null;
                let retryAttemptAtFront = false;
                let attemptOutcome = 'error';
                const applySchemaCompletion = (decision, currentResponseText, { terminalEvent = false, terminal = null,
                    hasToolCalls = false, remainingTokens = null } = {}) => {
                    if (decision?.documentComplete !== true) return false;
                    LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                    const synthetic = decision.forcedStructure === true && decision.syntheticPrefix === true;
                    const cost = synthetic ? decision.syntheticActionCost ?? 1 : 0;
                    if (!allowStructuralPrefixes || hasToolCalls || typeof decision.responseText !== 'string'
                        || !Number.isSafeInteger(decision.completionOffset) || decision.completionOffset <= 0
                        || decision.responseText.length !== decision.completionOffset
                        || (!synthetic && decision.responseText !== currentResponseText.slice(0, decision.completionOffset))
                        || (!synthetic && decision.completionOffset > currentResponseText.length)
                        || (synthetic && (!terminalEvent || terminal?.reason !== 'eos_token' || decision.terminalSample !== true
                            || !Number.isSafeInteger(cost) || cost <= 0 || !Number.isSafeInteger(remainingTokens) || cost > remainingTokens
                            || !Number.isSafeInteger(decision.rewindOffset) || decision.rewindOffset < xmlContinuationPrefix.length
                            || decision.rewindOffset > currentResponseText.length
                            || decision.responseText.slice(0, decision.rewindOffset) !== currentResponseText.slice(0, decision.rewindOffset)))) {
                        const error = new Error('XML guard returned an invalid schema document completion.');
                        error.isLiveStreamTokenError = true;
                        throw error;
                    }
                    liveBranchAttemptsConsumed += cost;
                    liveTokenRecords = liveTokenRecords.filter(record => record.end <= (synthetic ? decision.rewindOffset : decision.completionOffset));
                    liveSchemaCompletion = decision;
                    return true;
                };
                const markTransportStarted = streaming => {
                    LLMClient.#markStrataTransportStarted(attemptRuntime, strataTransportRecoveryOwner);
                    xmlEnforcementAudit?.generationStarted({ attempt: attempt + 1 });
                    completionObservation.transportStarted({
                        backend: resolvedBackend,
                        streaming,
                        model: resolvedModel,
                        settingsForwardedToProvider: !LLMClient.#isCliBridgeBackend(resolvedBackend),
                        requestMaxTokens: payload?.max_tokens,
                        requestMaxCompletionTokens: payload?.max_completion_tokens,
                        requestStop: payload?.stop,
                        requestStopSequences: payload?.stop_sequences
                    });
                };
                const acquireAttemptAtFront = queueNextAttemptAtFront;
                queueNextAttemptAtFront = false;
                const controller = new AbortController();
                const waitForRetryDelay = async seconds => completionObservation.duringRetryDelay(
                    () => LLMClient.#waitForPromptRetryDelay(seconds * 1000, controller, cancelAllGeneration)
                );
                const abortOwnedRequest = () => {
                    LLMClient.#controllerAbortIntents.set(controller, 'cancel');
                    controller.ownedRequestSignal = signal;
                    controller.abort(signal.reason);
                };
                signal?.addEventListener('abort', abortOwnedRequest, { once: true });
                if (signal?.aborted) abortOwnedRequest();
                LLMClient.#activeAttemptControllers.add(controller);
                let response = null;
                try {
                    if (retainedRetryPermits) {
                        attemptSemaphore = retainedRetryPermits.semaphore;
                        attemptSemaphorePermit = retainedRetryPermits.semaphorePermit;
                        attemptAllModelsSemaphore = retainedRetryPermits.allModelsSemaphore;
                        attemptAllModelsSemaphorePermit = retainedRetryPermits.allModelsSemaphorePermit;
                        retainedRetryPermits = null;
                    }
                    LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                    if (hasForcedOutput) {
                        const forcedToolPayload = { ...basePayload };
                        LLMClient.#restrictToolExposure(forcedToolPayload, resolveExecutionAllowedToolNames(forcedToolPayload, {
                            correction: Boolean(responseValidationRetryMessages || liveDisableTools)
                        }));
                        resolvedPrefill = LLMClient.#resolveAssistantPrefill({
                            prefill,
                            assistantResponseSeed,
                            configured: Globals?.config?.ai?.prefill
                        });
                        if (resolvedPrefill && LLMClient.#payloadHasToolDefinitions(forcedToolPayload)) {
                            throw LLMClient.#assistantPrefillError(
                                'Assistant response prefill cannot be used with tool-call request payloads.'
                            );
                        }
                        const systemAppendedMessages = LLMClient.#applySystemPromptAppend(
                            appendExecutionPermissionGuidance(
                                xmlContinuationMessages || responseValidationRetryMessages || messages,
                                basePayload,
                                { correction: Boolean(responseValidationRetryMessages || liveDisableTools) }
                            ),
                            Globals?.config?.ai?.sysprompt_append
                        );
                        requestMessages = LLMClient.#appendAssistantPrefillMessage(
                            LLMClient.#applyPromptCachebuster(
                                systemAppendedMessages,
                                LLMClient.#isPromptCachebusterEnabled(Globals?.config?.ai?.cachebuster)
                            ),
                            resolvedPrefill
                        );
                        payload = {
                            forceOutput: resolvedForcedOutput,
                            messages: requestMessages,
                            stream: false
                        };
                        for (const key of ['tools', 'functions', 'tool_choice', 'function_call', 'parallel_tool_calls']) {
                            if (forcedToolPayload[key] !== undefined) payload[key] = forcedToolPayload[key];
                        }
                        LLMClient.#restrictToolExposure(payload, resolveExecutionAllowedToolNames(payload, {
                            correction: Boolean(responseValidationRetryMessages || liveDisableTools)
                        }));
                        LLMClient.#assertTinyBrainToolSchema(payload, activeToolSchema);
                        if (typeof captureRequestPayload === 'function') {
                            try {
                                captureRequestPayload(JSON.parse(JSON.stringify(payload)));
                            } catch (_) {
                                captureRequestPayload(payload);
                            }
                        }

                        const forcedResponse = LLMClient.#resolveForcedOutput(resolvedForcedOutput, {
                            sourceLabel: `forced output (${metadataLabel || 'chat'})`,
                            requestedModel: model || null
                        });
                        response = {
                            status: 200,
                            statusText: 'OK',
                            headers: {},
                            config: {},
                            data: forcedResponse.normalizedResponseData
                        };
                        if (response?.data?.usage && Number.isFinite(response.data.usage.total_tokens)) {
                            lastTotalTokens = response.data.usage.total_tokens;
                        }
                    } else {
                        liveAttemptGeneratedStart = liveGeneratedTokensConsumed;
                        attemptRuntime = await resolveAttemptRuntime({ attemptNumber: attempt });
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        payload = attemptRuntime.payload;
                        requestMessages = attemptRuntime.requestMessages;
                        resolvedBackend = attemptRuntime.backend;
                        resolvedModel = attemptRuntime.resolvedModel;
                        resolvedEndpoint = attemptRuntime.resolvedEndpoint;
                        resolvedTimeout = attemptRuntime.resolvedTimeout;
                        resolvedPrefill = attemptRuntime.resolvedPrefill;
                        waitAfterErrorSeconds = attemptRuntime.resolvedWaitAfterError;
                        waitAfterRateLimitErrorSeconds = attemptRuntime.resolvedWaitAfterRateLimitError;
                        waitAfterNetworkErrorSeconds = attemptRuntime.resolvedWaitAfterNetworkError;
                        streamStartTimeoutMs = attemptRuntime.streamStartTimeoutMs;
                        streamContinueTimeoutMs = attemptRuntime.streamContinueTimeoutMs;
                        activeNonStreamTokenChunkSize = attemptRuntime.effectiveNonStreamTokenChunkSize;

                        LLMClient.#assertTinyBrainToolSchema(payload, activeToolSchema);

                        const resolvedAttemptSemaphore = LLMClient.#ensureSemaphore(
                            attemptRuntime.semaphoreKey,
                            attemptRuntime.effectiveMaxConcurrent,
                            log
                        );
                        const resolvedAttemptAllModelsSemaphore = LLMClient.#ensureAllModelsSemaphore(log);
                        if (promptQueueReservationState) {
                            await LLMClient.#retainPromptQueueReservationPermits(
                                promptQueueReservationState,
                                {
                                    semaphore: resolvedAttemptSemaphore,
                                    semaphoreKey: attemptRuntime.semaphoreKey,
                                    allModelsSemaphore: resolvedAttemptAllModelsSemaphore,
                                    background: Boolean(runInBackground),
                                    signal: controller.signal
                                }
                            );
                            LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        } else {
                            const isBackgroundAttempt = Boolean(runInBackground);
                            const hasRetainedAttemptPermits = Boolean(attemptSemaphore);
                            const retainedModelPermitChanged = hasRetainedAttemptPermits
                                && attemptSemaphore !== resolvedAttemptSemaphore;
                            if (retainedModelPermitChanged) {
                                attemptSemaphore.release(attemptSemaphorePermit);
                                attemptSemaphore = null;
                                attemptSemaphorePermit = null;
                            }
                            const retainedAllModelsPermitChanged = hasRetainedAttemptPermits
                                && attemptAllModelsSemaphore !== resolvedAttemptAllModelsSemaphore;
                            if (retainedAllModelsPermitChanged && attemptAllModelsSemaphore) {
                                attemptAllModelsSemaphore.release(attemptAllModelsSemaphorePermit);
                                attemptAllModelsSemaphore = null;
                                attemptAllModelsSemaphorePermit = null;
                            }
                            const missingModel = !attemptSemaphore;
                            const missingGlobal = resolvedAttemptAllModelsSemaphore && !attemptAllModelsSemaphore;
                            const semaphores = [
                                ...(missingModel ? [resolvedAttemptSemaphore] : []),
                                ...(missingGlobal ? [resolvedAttemptAllModelsSemaphore] : [])
                            ];
                            const permits = await Semaphore.acquireAll(semaphores, {
                                background: isBackgroundAttempt,
                                front: acquireAttemptAtFront || retainedModelPermitChanged || retainedAllModelsPermitChanged,
                                signal: controller.signal
                            });
                            let permitIndex = 0;
                            if (missingModel) {
                                attemptSemaphore = resolvedAttemptSemaphore;
                                attemptSemaphorePermit = permits[permitIndex++];
                            }
                            if (missingGlobal) {
                                attemptAllModelsSemaphore = resolvedAttemptAllModelsSemaphore;
                                attemptAllModelsSemaphorePermit = permits[permitIndex];
                            }
                            LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        }
                        const shouldTrackPromptProgress = !isSilent;
                        streamTrackerId = shouldTrackPromptProgress
                            ? LLMClient.#trackStreamStart(metadataLabel, {
                                // Keep queued prompts visible and cancellable while an image-render
                                // lifecycle owns the local GPU, but do not spend their transport
                                // timeout before ComfyUI has yielded VRAM.
                                startTimeoutMs: null,
                                continueTimeoutMs: streamContinueTimeoutMs,
                                isBackground: Boolean(runInBackground),
                                model: resolvedModel,
                                promptText: LLMClient.formatMessagesForPromptProgress(payload.messages),
                                progressDisplayLabel,
                                progressGroupId: resolvedProgressGroupId,
                                progressGroupTargetLabel: resolvedProgressGroupTargetLabel,
                                tinyBrainStep: inheritedProgressGroup?.tinyBrainStep,
                                retryingStreamId,
                                retries: attempt + manualRetries,
                                receivedUnit: 'characters',
                                contextProgressEnabled: attemptRuntime.contextProgressEnabled === true
                            })
                            : null;
                        if (streamTrackerId) {
                            retryingStreamId = null;
                            receivedBeforeCompletion ??= LLMClient.#streamProgress.active.get(streamTrackerId).stageReceivedStartCount;
                            LLMClient.#abortControllers.set(streamTrackerId, controller);
                            if (onPromptId) {
                                try { onPromptId(streamTrackerId); }
                                catch (error) { error.isPromptLifecycleCallbackError = true; throw error; }
                            }
                        }

                        const unloadModelOnSwitch = LLMClient.resolveUnloadModelOnSwitch();
                        const managesLocalModel = attemptRuntime.aiConfig
                            ?.terminate_during_image_generation === true;
                        // Admission returns the ordinary per-attempt lease, or
                        // transfers exclusive ownership to a protected workflow.
                        // Provenance checks and dispatch share that same lease.
                        attemptModelLifecycleRelease = await LLMClient.#admitProtectedStrataAttempt(
                            attemptRuntime, controller.signal, strataTransportRecoveryOwner,
                            { requiresExclusive: unloadModelOnSwitch || managesLocalModel });
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        if (LLMClient.#managedLocalLlmGuard) {
                            await LLMClient.#managedLocalLlmGuard({ attemptRuntime, signal: controller.signal });
                        }
                        await LLMClient.#ensureManagedLocalModelBeforePrompt({
                            aiConfig: attemptRuntime.aiConfig,
                            metadataLabel,
                            signal: controller.signal
                        });
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        attemptRuntime.managedStrataOwnership = await LLMClient.#ensureManagedStrataBeforePrompt({
                            attemptRuntime,
                            metadataLabel,
                            signal: controller.signal
                        });
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        await LLMClient.#unloadComfyModelsBeforePrompt({
                            aiConfig: attemptRuntime.aiConfig,
                            metadataLabel,
                            signal: controller.signal
                        });
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        if (unloadModelOnSwitch) {
                            await LLMClient.#unloadPreviousPromptModelOnSwitch({
                                attemptRuntime,
                                metadataLabel,
                                log,
                                signal: controller.signal
                            });
                        } else {
                            LLMClient.#recordPromptModelTarget(attemptRuntime);
                        }
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);

                        const dispatchedBase = await acquireMaterializedBase();
                        if (dispatchedBase && (dispatchedBase.baseContext.runtimeGeneration !== baseContext?.runtimeGeneration
                            || dispatchedBase.baseContext.turnToken !== baseContext?.turnToken
                            || dispatchedBase.baseContext.revision !== baseContext?.revision)) {
                            if (baseContext && dispatchedBase.baseContext.runtimeGeneration !== baseContext.runtimeGeneration) {
                                throw new Error('A queued base-context request belongs to a replaced world runtime.');
                            }
                            const refreshedPolicy = LLMClient.applyBaseContextToolPolicy(dispatchedBase.messages, {
                                metadataLabel, additionalPayload: basePayload,
                                preserveCallerToolDefinitions: activeToolSchema ? true : preserveBaseContextToolDefinitions,
                                fixedToolSchema: Boolean(activeToolSchema)
                            });
                            if (refreshedPolicy.isBaseContextPrompt !== baseContextToolPolicy.isBaseContextPrompt
                                || refreshedPolicy.baseContextTaskContent !== baseContextToolPolicy.baseContextTaskContent) {
                                throw new Error('Dispatch base-context refresh changed the retained task or prompt policy.');
                            }
                            let refreshedBoundary = null;
                            const refreshedMessages = LLMClient.expandPromptMessageBoundaries(refreshedPolicy.messages, {
                                onStablePrefixBoundary: message => { refreshedBoundary = message; }
                            });
                            sourceMessages = dispatchedBase.messages;
                            messages = await LLMClient.#convertMessagesToWebp(refreshedMessages);
                            baseContext = dispatchedBase.baseContext;
                            stablePrefixBoundaryMessage = refreshedBoundary;
                            const refreshedRuntime = await resolveAttemptRuntime({ attemptNumber: attempt });
                            if (refreshedRuntime.backend !== attemptRuntime.backend
                                || refreshedRuntime.resolvedEndpoint !== attemptRuntime.resolvedEndpoint
                                || refreshedRuntime.resolvedModel !== attemptRuntime.resolvedModel
                                || refreshedRuntime.semaphoreKey !== attemptRuntime.semaphoreKey) {
                                throw new Error('Dispatch base-context refresh changed the effective target after queue admission.');
                            }
                            if (attemptRuntime.managedStrataOwnership) {
                                const originalTarget = resolveStrataRuntimeConfiguration(attemptRuntime.aiConfig);
                                const refreshedTarget = resolveStrataRuntimeConfiguration(refreshedRuntime.aiConfig);
                                const originalHandoff = resolveImageGenerationHandoff(attemptRuntime.aiConfig);
                                const refreshedHandoff = resolveImageGenerationHandoff(refreshedRuntime.aiConfig);
                                if (!originalTarget || JSON.stringify(originalTarget) !== JSON.stringify(refreshedTarget)
                                    || JSON.stringify(originalHandoff) !== JSON.stringify(refreshedHandoff)) {
                                    throw new Error('Dispatch base-context refresh changed the verified managed Strata target after queue admission.');
                                }
                                // The refreshed request retains the exact runtime owner verified
                                // before dispatch. Its journal/pin changed, not its managed target.
                                refreshedRuntime.managedStrataOwnership = attemptRuntime.managedStrataOwnership;
                            }
                            attemptRuntime = refreshedRuntime;
                            payload = attemptRuntime.payload;
                            requestMessages = attemptRuntime.requestMessages;
                            resolvedPrefill = attemptRuntime.resolvedPrefill;
                            resolvedTimeout = attemptRuntime.resolvedTimeout;
                            streamStartTimeoutMs = attemptRuntime.streamStartTimeoutMs;
                            streamContinueTimeoutMs = attemptRuntime.streamContinueTimeoutMs;
                            const progressEntry = LLMClient.#streamProgress.active.get(streamTrackerId);
                            if (progressEntry) {
                                progressEntry.promptText = LLMClient.formatMessagesForPromptProgress(payload.messages);
                            }
                        }
                        if (typeof captureRequestPayload === 'function') {
                            try { captureRequestPayload(JSON.parse(JSON.stringify(payload))); }
                            catch (_) { captureRequestPayload(payload); }
                        }

                        if (livePrefillOverride === undefined && !xmlContinuationPrefix) {
                            callerThinkTagPrefill = resolvedPrefill || '';
                        }

                        // All queue and model-lifecycle prerequisites are now complete. In
                        // particular, an exclusive image-render lifecycle has released the
                        // gate only after ComfyUI yielded VRAM and the local model reloaded.
                        if (payload.stream || LLMClient.#isCliBridgeBackend(resolvedBackend)) {
                            LLMClient.#activateStreamStartTimeout(streamTrackerId, streamStartTimeoutMs);
                        }

                        const cliBridgeClient = LLMClient.#resolveCliBridgeClient(resolvedBackend);
                        if (cliBridgeClient) {
                            markTransportStarted(true);
                            response = await cliBridgeClient.chatCompletion({
                                messages: requestMessages,
                                model: resolvedModel,
                                timeoutMs: resolvedTimeout,
                                metadataLabel,
                                additionalPayload: payload,
                                aiConfig: attemptRuntime.aiConfig,
                                signal: controller.signal,
                                onStdoutEvent: (event) => {
                                    const previewUpdate = LLMClient.#extractCodexPreviewUpdate(event);
                                    const eventType = LLMClient.#normalizeCodexEventKey(event?.type || event?.method);
                                    const reasoningDelta = new Set([
                                        'agent_reasoning_delta', 'reasoning_text_delta', 'reasoning_summary_text_delta',
                                        'item_reasoning_text_delta', 'item_reasoning_summary_text_delta'
                                    ]).has(eventType)
                                        ? LLMClient.#extractTextContent(event?.delta ?? event?.text ?? event?.content)
                                        : eventType === 'item_completed' && event?.item?.type === 'reasoning'
                                            ? LLMClient.#extractTextContent(event.item.summary || event.item.content || event.item.text)
                                            : '';
                                    if (previewUpdate?.text || reasoningDelta) {
                                        completionObservation.firstOutput({
                                            kind: (previewUpdate?.text && !previewUpdate.replace)
                                                || (reasoningDelta && eventType !== 'item_completed')
                                                ? 'first_generated_output' : 'first_response'
                                        });
                                    }
                                    if (previewUpdate) {
                                        const visibleText = generatedPreviewText(previewUpdate.text, previewUpdate.replace, 'bridge_preview');
                                        LLMClient.#applyPromptPreviewUpdate(
                                            streamTrackerId,
                                            previewUpdate,
                                            streamContinueTimeoutMs,
                                            { visibleText }
                                        );
                                        return;
                                    }
                                    const statusLine = LLMClient.#formatCodexProgressEvent(event);
                                    if (statusLine) {
                                        LLMClient.#trackStreamStatus(
                                            streamTrackerId,
                                            statusLine,
                                            streamContinueTimeoutMs
                                        );
                                    }
                                }
                            });
                            completionObservation.observeResponse(response?.data, {
                                bridgeUsage: true, rawProviderResponse: false
                            });
                            if (LLMClient.#hasGeneratedOutput(response?.data?.choices?.[0]?.message)) {
                                completionObservation.firstOutput({ kind: 'first_response' });
                            }
                            completionObservation.transportFinished();
                        } else {
                            const axiosOptions = { ...attemptRuntime.baseAxiosOptions, signal: controller.signal };
                            const resetStartTimer = () => {
                                if (!payload.stream) return;
                                if (startTimer) clearTimeout(startTimer);
                                startTimer = setTimeout(() => {
                                    controller.abort(new Error('Stream start timeout'));
                                }, streamStartTimeoutMs);
                                const progressEntry = LLMClient.#streamProgress.active.get(streamTrackerId);
                                if (progressEntry) {
                                    progressEntry.startDeadline = Date.now() + streamStartTimeoutMs;
                                    progressEntry.continueDeadline = null;
                                }
                            };
                            LLMClient.#assertTinyBrainToolSchema(payload, activeToolSchema);
                            sharedPrefixPrime = attemptRuntime.sharedPrefixPrimeEnabled
                                ? LLMClient.buildSharedPrefixPrimeRequest(payload, sharedPrefixTaskContent)
                                : null;
                            if (LLMClient.shouldSendSharedPrefixPrime(sharedPrefixPrime)) {
                                // Same semaphore permit as the prompt itself, so nothing runs in between.
                                if (sharedPrefixPrime.payload.stream) {
                                    resetStartTimer();
                                } else {
                                    const progressEntry = LLMClient.#streamProgress.active.get(streamTrackerId);
                                    if (progressEntry) progressEntry.startDeadline = null;
                                }
                                LLMClient.#markStrataTransportStarted(attemptRuntime, strataTransportRecoveryOwner);
                                const primeResponse = await axios.post(resolvedEndpoint, sharedPrefixPrime.payload,
                                    { ...attemptRuntime.baseAxiosOptions, signal: controller.signal,
                                        responseType: sharedPrefixPrime.payload.stream ? 'stream' : undefined,
                                        timeout: sharedPrefixPrime.payload.stream ? undefined : resolvedTimeout });
                                if (primeResponse?.status !== undefined && primeResponse.status >= 400) {
                                    const error = new Error(`Shared-prefix checkpoint priming failed: HTTP ${primeResponse.status}.`);
                                    error.response = primeResponse;
                                    throw error;
                                }
                                const primeUsage = sharedPrefixPrime.payload.stream
                                    ? await LLMClient.#consumeSharedPrefixPrimeStream(primeResponse.data, {
                                        signal: controller.signal,
                                        onContextProgress: progress => {
                                            LLMClient.#trackStreamContextProgress(streamTrackerId, progress);
                                            resetStartTimer();
                                        }
                                    })
                                    : primeResponse?.data?.usage;
                                LLMClient.recordSharedPrefixPrime(sharedPrefixPrime, primeUsage);
                                LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                                const progressEntry = LLMClient.#streamProgress.active.get(streamTrackerId);
                                if (progressEntry) {
                                    progressEntry.contextProgress = null;
                                    progressEntry.contextProgressFraction = null;
                                    LLMClient.#broadcastProgress(false, { force: true });
                                }
                            }
                            if (attemptRuntime.adamantSlotsEndpoint) {
                                refreshAdamantStartTimeout = resetStartTimer;
                                adamantProgress = trackAdamantPromptProgress({
                                    endpoint: attemptRuntime.adamantSlotsEndpoint,
                                    model: resolvedModel,
                                    headers: axiosOptions.headers,
                                    signal: controller.signal,
                                    enabled: attemptRuntime.contextProgressEnabled,
                                    onProgress: progress => {
                                        LLMClient.#trackStreamContextProgress(streamTrackerId, progress);
                                        if (progress.processed > 0) refreshAdamantStartTimeout();
                                    },
                                    onUnavailable: () => {
                                        const entry = LLMClient.#streamProgress.active.get(streamTrackerId);
                                        if (entry?.contextProgress) {
                                            entry.contextProgress = null;
                                            entry.contextProgressFraction = null;
                                            LLMClient.#renderStreamProgress();
                                        }
                                    },
                                    onError: error => console.warn('Adamant prefill progress unavailable:', error.stack)
                                });
                                await adamantProgress.prepare();
                                LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                            }
                            resetStartTimer();
                            // Any request on this endpoint replaces Strata's live session.
                            LLMClient.recordSharedPrefixRequestSent(sharedPrefixPrime);
                            markTransportStarted(Boolean(payload.stream));
                            const pendingResponse = axios.post(resolvedEndpoint, payload, axiosOptions);
                            adamantProgress?.start();
                            response = await pendingResponse;
                            if (!payload.stream) {
                                adamantProgress?.finish();
                                completionObservation.observeResponse(response?.data);
                                if ((response.status === undefined || response.status < 400)
                                    && LLMClient.#hasGeneratedOutput(response?.data?.choices?.[0]?.message, resolvedPrefill)) {
                                    completionObservation.firstOutput({
                                        kind: activeNonStreamTokenChunkSize !== null ? 'first_chunk' : 'first_response'
                                    });
                                }
                                completionObservation.transportFinished();
                            }
                            if (startTimer) {
                                clearTimeout(startTimer);
                                startTimer = null;
                            }
                        }
                        if (response?.data?.usage && Number.isFinite(response.data.usage.total_tokens)) {
                            lastTotalTokens = response.data.usage.total_tokens;
                        }

                        // On any 5xx response, wait waitAfterError seconds and then retry
                        if (!LLMClient.#isCliBridgeBackend(resolvedBackend)
                            && (response.status == 429 || (response.status >= 500 && response.status < 600))) {
                            adamantProgress?.finish();
                            errorLog(`Server error from LLM (status ${response.status}) on attempt ${attempt + 1}.`);
                            const retryWaitSeconds = response.status == 429
                                ? waitAfterRateLimitErrorSeconds
                                : waitAfterErrorSeconds;
                            if (retryWaitSeconds > 0) {
                                log(`Waiting ${retryWaitSeconds} seconds before retrying...`);
                                await waitForRetryDelay(retryWaitSeconds);
                            }
                            throw new Error(`Server error from LLM (status ${response.status}).`);
                        }
                    }

                    const handleStream = (streamId) => new Promise((resolve, reject) => {
                        let buffer = '';
                        const decoder = new StringDecoder('utf8');
                        let assembled = '';
                        const streamPrefill = resolvedPrefill || '';
                        const generatedThinkTags = new ModelThinkTagPreview();
                        let echoedPrefillLength = streamPrefill ? 0 : -1;
                        const observeGeneratedText = delta => {
                            if (echoedPrefillLength !== -1) {
                                const compared = Math.min(delta.length, streamPrefill.length - echoedPrefillLength);
                                if (delta.slice(0, compared) === streamPrefill.slice(echoedPrefillLength, echoedPrefillLength + compared)) {
                                    echoedPrefillLength += compared;
                                    if (echoedPrefillLength < streamPrefill.length) return;
                                    // An echoed assistant seed was supplied by the caller or an
                                    // earlier attempt. It is not new model output.
                                    echoedPrefillLength = -1;
                                    delta = delta.slice(compared);
                                } else {
                                    delta = streamPrefill.slice(0, echoedPrefillLength) + delta;
                                    echoedPrefillLength = -1;
                                }
                            }
                            if (generatedThinkTags.push(delta).hadClosingTag) warnFilteredThinkTag('provider_content');
                        };
                        if (typeof onStreamToken === 'function') {
                            const logicalPrefillLength = xmlContinuationPrefix.length + streamPrefill.length;
                            liveTokenRecords = liveTokenRecords.filter(record => record.end <= logicalPrefillLength);
                        }
                        const streamToolCallMap = new Map();
                        let streamFinishReason = null;
                        let streamUsage = null;
                        let streamContextCachedTokens = null;
                        let timer = null;
                        let settled = false;
                        let streamCompletionNotified = false;
                        let streamTerminal = null;
                        let streamTerminalInspected = false;
                        let streamGeneratedOutputStarted = false;

                        const rejectWithPartial = (err) => {
                            const error = err instanceof Error ? err : new Error(String(err));
                            error.partialResponse = assembled;
                            reject(error);
                        };

                        const clear = () => {
                            if (timer) {
                                clearTimeout(timer);
                                timer = null;
                            }
                        };

                        const logStreamChunk = (payloadStr) => {
                            if (!shouldLogStreamChunks) {
                                return;
                            }
                            const label = metadataLabel || 'unknown';
                            console.log(`========== LLM STREAM CHUNK [${label}] ==========`);
                            console.log(payloadStr);
                            console.log('===============================================');
                        };

                        const removeStreamListeners = () => {
                            response.data.removeListener('data', handleData);
                            response.data.removeListener('end', handleEnd);
                            response.data.removeListener('error', handleError);
                            controller.signal.removeEventListener('abort', handleAbort);
                        };

                        const finishStream = async () => {
                            if (settled) return;
                            adamantProgress?.stop();
                            clear();
                            if (inspectTerminalTokens && !streamTerminalInspected && !liveSchemaCompletion) {
                                streamTerminalInspected = true;
                                try {
                                    if (streamTerminal?.reason === 'eos_token') liveGeneratedTokensConsumed += 1;
                                    if (await processLiveTokenDecision({ tokenRecord: null, terminalEvent: true,
                                        terminal: streamTerminal, finishReason: streamFinishReason,
                                        hasToolCalls: streamToolCallMap.size > 0,
                                        remainingTokens: terminalRemainingTokens(streamUsage) })) return;
                                } catch (error) {
                                    failStream(error);
                                    return;
                                }
                            }
                            settled = true;
                            adamantProgress?.finish();
                            clear();
                            removeStreamListeners();
                            const pendingPreview = thinkTagPreview.finish();
                            if (pendingPreview) LLMClient.#trackStreamCharacters(streamId, 0, streamContinueTimeoutMs, pendingPreview);
                            LLMClient.#trackStreamEnd(streamId);
                            responseContent = liveSchemaCompletion?.responseText ?? assembled;
                            try {
                                const toolCalls = LLMClient.#normalizeToolCalls(
                                    Array.from(streamToolCallMap.values()).sort((a, b) => a.index - b.index),
                                    { sourceLabel: 'streamed response', requireJsonArguments: true }
                                );
                                resolve({
                                    content: liveSchemaCompletion?.responseText ?? assembled,
                                    toolCalls,
                                    usage: streamUsage,
                                    contextCachedTokens: streamContextCachedTokens,
                                    finishReason: streamFinishReason
                                });
                            } catch (error) {
                                rejectWithPartial(error);
                            }

                        };

                        const failStream = (error) => {
                            if (settled) {
                                return;
                            }
                            settled = true;
                            adamantProgress?.finish();
                            clear();
                            removeStreamListeners();
                            if (LLMClient.#controllerAbortIntents.get(controller) !== 'retry') {
                                LLMClient.#trackStreamEnd(streamId);
                            }
                            rejectWithPartial(error);
                        };

                        const resetTimer = (ms) => {
                            clear();
                            timer = setTimeout(() => {
                                failStream(new Error('Stream timeout'));
                            }, ms);
                            const entry = streamId ? LLMClient.#streamProgress.active.get(streamId) : null;
                            if (entry) {
                                const deadlineTs = Date.now() + ms;
                                if (entry.firstByteTs) {
                                    entry.continueDeadline = deadlineTs;
                                } else {
                                    entry.startDeadline = deadlineTs;
                                }
                            }
                        };

                        const processLiveTokenDecision = async ({ tokenRecord, responseComplete = false, opaque = false,
                            terminalEvent = false, terminal = null, finishReason = null, hasToolCalls = false, remainingTokens = null }) => {
                            let decision = null;
                            try {
                                decision = await onStreamToken({
                                    responseText: `${xmlContinuationPrefix}${streamPrefill}${assembled}`,
                                    generatedText: assembled,
                                    prefill: `${xmlContinuationPrefix}${streamPrefill}`,
                                    token: tokenRecord,
                                    tokenRecords: liveTokenRecords,
                                    opaque,
                                    terminalEvent, terminal, finishReason, hasToolCalls: hasToolCalls || streamToolCallMap.size > 0,
                                    allowToolCalls: LLMClient.#payloadHasToolDefinitions(payload) && !LLMClient.#payloadDisablesToolCalls(payload),
                                    canStopEarly: terminalEvent || LLMClient.#payloadToolNames(payload).length === 0
                                        || payload.tool_choice === 'none' || payload.function_call === 'none',
                                    remainingTokens: remainingTokens ?? (Number.isSafeInteger(liveLogicalMaxTokens) ? liveLogicalMaxTokens - liveBudgetUsed() : null),
                                    responseComplete
                                });
                            } catch (error) {
                                error.isLiveStreamTokenError = true;
                                throw error;
                            }
                            LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                            if (!decision) {
                                return;
                            }
                            const currentResponseText = `${xmlContinuationPrefix}${streamPrefill}${assembled}`;
                            if (applySchemaCompletion(decision, currentResponseText, { terminalEvent, terminal,
                                hasToolCalls: hasToolCalls || streamToolCallMap.size > 0,
                                remainingTokens: remainingTokens ?? (Number.isSafeInteger(liveLogicalMaxTokens) ? liveLogicalMaxTokens - liveBudgetUsed() : null) })) {
                                streamTerminalInspected = true;
                                await finishStream();
                                response.data.destroy();
                                return true;
                            }
                            const forcedStructure = allowStructuralPrefixes && decision.forcedStructure === true && decision.syntheticPrefix === true;
                            if (
                                !Number.isInteger(decision.rewindOffset)
                                || decision.rewindOffset < 0
                                || decision.rewindOffset > currentResponseText.length
                                || (decision.rewindOffset === currentResponseText.length
                                    && !forcedStructure && !(terminalEvent && terminal?.reason === 'eos_token' && decision.allowAppend === true && decision.terminalSample === true))
                                || !decision.alternative
                                || typeof decision.alternative.token !== 'string'
                                || !decision.alternative.token
                            ) {
                                const error = new Error('Live stream token handler returned an invalid branch correction.');
                                error.isLiveStreamTokenError = true;
                                throw error;
                            }
                            const correctionError = new Error('Live stream branch correction requested.');
                            correctionError.isLiveStreamBranchCorrection = true;
                            correctionError.liveStreamDecision = decision;
                            correctionError.liveStreamResponseText = currentResponseText;
                            throw correctionError;
                        };

                        const processData = async (chunk, atEnd = false) => {
                            if (settled) {
                                return;
                            }
                            buffer += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
                            if (atEnd) buffer += decoder.end();
                            const lines = buffer.split('\n');
                            buffer = lines.pop() || '';
                            // EOF can terminate the final data line without a newline.
                            // Process it through the same content/tool/usage handling.
                            if (atEnd && buffer) {
                                lines.push(buffer);
                                buffer = '';
                            }
                            for (const line of lines) {
                                const trimmed = line.trim();
                                if (!trimmed || !trimmed.startsWith('data:')) continue;
                                const payloadStr = trimmed.slice(5).trim();
                                logStreamChunk(payloadStr);
                                if (payloadStr === '[DONE]') {
                                    continue;
                                }
                                let parsed = null;
                                try {
                                    parsed = JSON.parse(payloadStr);
                                } catch (parseError) {
                                    // ignore malformed chunks, but log for visibility
                                    warn('Failed to parse stream chunk:', parseError?.message || parseError);
                                    continue;
                                }

                                if (attemptRuntime.contextProgressEnabled && !attemptRuntime.adamantSlotsEndpoint
                                    && !streamGeneratedOutputStarted
                                    && Object.prototype.hasOwnProperty.call(parsed || {}, 'prompt_progress')) {
                                    LLMClient.#trackStreamContextProgress(streamId, parsed.prompt_progress);
                                    if (parsed.prompt_progress.cache !== undefined) {
                                        streamContextCachedTokens = parsed.prompt_progress.cache;
                                    }
                                    resetTimer(streamStartTimeoutMs);
                                }
                                const firstChoice = parsed?.choices?.[0] || null;
                                if (firstChoice?.logprobs && Object.hasOwn(firstChoice.logprobs, 'terminal')) streamTerminal = firstChoice.logprobs.terminal;
                                completionObservation.observeResponse(parsed);
                                const deltaPayload = firstChoice?.delta || firstChoice?.message || null;
                                const delta = LLMClient.#extractTextContent(deltaPayload?.content);
                                if (delta) observeGeneratedText(delta);
                                if ((delta || deltaPayload?.tool_calls?.length) && !Object.hasOwn(firstChoice?.logprobs || {}, 'terminal')) streamTerminal = null;
                                if (LLMClient.#hasGeneratedOutput(deltaPayload, '', { streaming: true })) {
                                    if (!streamGeneratedOutputStarted) adamantProgress?.stop();
                                    streamGeneratedOutputStarted = true;
                                    LLMClient.#trackStreamGeneratedOutput(streamId, streamContinueTimeoutMs);
                                    resetTimer(streamContinueTimeoutMs);
                                    completionObservation.firstOutput({ kind: 'first_generated_output' });
                                }
                                if (parsed?.usage && typeof parsed.usage === 'object') {
                                    streamUsage = { ...parsed.usage };
                                }
                                if (firstChoice && typeof firstChoice.finish_reason === 'string') {
                                    streamFinishReason = firstChoice.finish_reason;
                                }
                                if (Array.isArray(deltaPayload?.tool_calls)) {
                                    LLMClient.#appendStreamToolCalls(streamToolCallMap, deltaPayload.tool_calls);
                                }
                                if (!delta) {
                                    const responseComplete = !streamCompletionNotified
                                        && typeof onStreamToken === 'function'
                                        && typeof firstChoice?.finish_reason === 'string'
                                        && firstChoice.finish_reason !== 'length'
                                        && streamToolCallMap.size === 0;
                                    const lastTokenRecord = liveTokenRecords[liveTokenRecords.length - 1] || null;
                                    if (responseComplete && lastTokenRecord) {
                                        if (await processLiveTokenDecision({
                                            tokenRecord: lastTokenRecord,
                                            responseComplete: true
                                        })) return;
                                        streamCompletionNotified = true;
                                    }
                                    continue;
                                }

                                resetTimer(streamContinueTimeoutMs);
                                if (typeof onStreamToken !== 'function') {
                                    assembled += delta;
                                    responseContent = assembled;
                                    inspectTinyBrainXmlRepetition(`${xmlContinuationPrefix}${streamPrefill}${assembled}`);
                                    const deltaCharacters = LLMClient.#countTextCharacters(delta);
                                    LLMClient.#trackStreamCharacters(streamId, deltaCharacters, streamContinueTimeoutMs, thinkTagPreview.push(delta).text);
                                    continue;
                                }

                                const logprobTokens = firstChoice?.logprobs?.content;
                                if (!Array.isArray(logprobTokens) || !logprobTokens.length) {
                                    // Some llama.cpp builds omit logprobs for ordinary content tokens such as
                                    // pieces of XML opening tags. Preserve those bytes in the response, but do
                                    // not expose them to live deslop because they have no alternatives to use
                                    // for a branch correction. Structured tool calls are accumulated separately
                                    // from delta.tool_calls above.
                                    assembled += delta;
                                    responseContent = assembled;
                                    inspectTinyBrainXmlRepetition(`${xmlContinuationPrefix}${streamPrefill}${assembled}`);
                                    if (inspectOpaqueContent && await processLiveTokenDecision({ tokenRecord: null, opaque: true })) return;
                                    const deltaCharacters = LLMClient.#countTextCharacters(delta);
                                    LLMClient.#trackStreamCharacters(
                                        streamId,
                                        deltaCharacters,
                                        streamContinueTimeoutMs,
                                        thinkTagPreview.push(delta).text
                                    );
                                    continue;
                                }
                                const tokenDelta = logprobTokens.map(entry => entry?.token || '').join('');
                                if (tokenDelta !== delta) {
                                    const error = new Error(
                                        `Live stream token metadata did not align with the text delta (${JSON.stringify(tokenDelta)} !== ${JSON.stringify(delta)}).`
                                    );
                                    error.isLiveStreamTokenError = true;
                                    error.isLiveStreamCompatibilityError = true;
                                    throw error;
                                }

                                for (let tokenIndex = 0; tokenIndex < logprobTokens.length; tokenIndex += 1) {
                                    const tokenEntry = logprobTokens[tokenIndex];
                                    if (!tokenEntry || typeof tokenEntry.token !== 'string' || !tokenEntry.token) {
                                        const error = new Error('Live stream token metadata included an invalid token.');
                                        error.isLiveStreamTokenError = true;
                                        error.isLiveStreamCompatibilityError = true;
                                        throw error;
                                    }
                                    const tokenStart = xmlContinuationPrefix.length
                                        + streamPrefill.length
                                        + assembled.length;
                                    assembled += tokenEntry.token;
                                    responseContent = assembled;
                                    const tokenRecord = {
                                        id: tokenEntry.id ?? null,
                                        token: tokenEntry.token,
                                        bytes: Array.isArray(tokenEntry.bytes) ? [...tokenEntry.bytes] : null,
                                        logprob: Number.isFinite(tokenEntry.logprob) ? tokenEntry.logprob : null,
                                        top_logprobs: Array.isArray(tokenEntry.top_logprobs)
                                            ? tokenEntry.top_logprobs.map(entry => ({ ...entry }))
                                            : [],
                                        start: tokenStart,
                                        end: tokenStart + tokenEntry.token.length
                                    };
                                    liveTokenRecords.push(tokenRecord);
                                    if (inspectTerminalTokens) liveGeneratedTokensConsumed += 1;
                                    inspectTinyBrainXmlRepetition(`${xmlContinuationPrefix}${streamPrefill}${assembled}`);
                                    const responseComplete = tokenIndex === logprobTokens.length - 1
                                        && typeof firstChoice?.finish_reason === 'string'
                                        && firstChoice.finish_reason !== 'length'
                                        && streamToolCallMap.size === 0;
                                    if (await processLiveTokenDecision({ tokenRecord, responseComplete })) return;
                                    if (responseComplete) {
                                        streamCompletionNotified = true;
                                    }

                                    const tokenCharacters = LLMClient.#countTextCharacters(tokenEntry.token);
                                    LLMClient.#trackStreamCharacters(
                                        streamId,
                                        tokenCharacters,
                                        streamContinueTimeoutMs,
                                        thinkTagPreview.push(tokenEntry.token).text
                                    );
                                }
                            }
                        };
                        let processing = Promise.resolve();
                        const handleData = (chunk) => {
                            processing = processing
                                .then(() => processData(chunk))
                                .catch((error) => {
                                    if (
                                        (
                                            error?.isLiveStreamBranchCorrection
                                            || error?.isTinyBrainXmlRepetitionCorrection
                                        )
                                        && typeof response.data?.destroy === 'function'
                                    ) {
                                        response.data.destroy();
                                    }
                                    failStream(error);
                                });
                        };
                        const handleEnd = () => {
                            processing.then(() => processData('', true)).then(finishStream, failStream);
                        };
                        const handleError = error => failStream(error);
                        const handleAbort = () => {
                            failStream(controller.signal.reason);
                            response.data.destroy();
                        };

                        response.data.on('data', handleData);
                        response.data.on('end', handleEnd);
                        response.data.on('error', handleError);
                        controller.signal.addEventListener('abort', handleAbort, { once: true });
                        if (controller.signal.aborted) {
                            handleAbort();
                            return;
                        }
                        if (adamantProgress) {
                            refreshAdamantStartTimeout = () => resetTimer(streamStartTimeoutMs);
                        }
                        if (!settled) {
                            resetTimer(streamStartTimeoutMs);
                        }
                    });

                    if (payload.stream) {
                        const streamResult = await handleStream(streamTrackerId);
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        completionObservation.transportFinished();
                        responseContent = streamResult.content || '';
                        responseToolCalls = Array.isArray(streamResult.toolCalls) ? streamResult.toolCalls : [];
                        responseUsage = streamResult.usage && typeof streamResult.usage === 'object'
                            ? { ...streamResult.usage }
                            : null;
                        responseFinishReason = streamResult.finishReason || null;
                        if (sharedPrefixPrime) LLMClient.recordSharedPrefixPrimedResult(sharedPrefixPrime, responseUsage, {
                            contextCachedTokens: streamResult.contextCachedTokens
                        });
                        if (responseUsage && Number.isFinite(responseUsage.total_tokens)) {
                            lastTotalTokens = responseUsage.total_tokens;
                        }
                    } else {
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        const firstChoice = response.data?.choices?.[0] || null;
                        const responseMessage = firstChoice?.message || null;
                        responseContent = LLMClient.#extractTextContent(responseMessage?.content);
                        responseToolCalls = LLMClient.#normalizeToolCalls(
                            responseMessage?.tool_calls || [],
                            { sourceLabel: 'non-stream response', requireJsonArguments: true }
                        );
                        responseUsage = response?.data?.usage && typeof response.data.usage === 'object'
                            ? { ...response.data.usage }
                            : null;
                        responseFinishReason = firstChoice?.finish_reason || null;
                        if (sharedPrefixPrime) LLMClient.recordSharedPrefixPrimedResult(sharedPrefixPrime, responseUsage);

                        if (!hasForcedOutput && !LLMClient.#isCliBridgeBackend(resolvedBackend) && responseContent) {
                            const generatedContent = resolvedPrefill && responseContent.startsWith(resolvedPrefill)
                                ? responseContent.slice(resolvedPrefill.length)
                                : responseContent;
                            LLMClient.#applyPromptPreviewUpdate(streamTrackerId, {
                                text: generatedContent,
                                replace: true
                            }, null, {
                                trackTimeout: false,
                                visibleText: generatedPreviewText(generatedContent, true, 'provider_content') + thinkTagPreview.finish()
                            });
                        }

                        if (activeNonStreamTokenChunkSize !== null && responseContent) {
                            const chunkPrefill = resolvedPrefill || '';
                            const generatedContent = chunkPrefill && responseContent.startsWith(chunkPrefill)
                                ? responseContent.slice(chunkPrefill.length)
                                : responseContent;
                            const logprobTokens = firstChoice?.logprobs?.content;
                            if (!Array.isArray(logprobTokens) || !logprobTokens.length) {
                                const error = new Error(
                                    'Token-chunked live processing requires logprobs.content metadata for every response.'
                                );
                                error.isLiveStreamTokenError = true;
                                throw error;
                            }
                            const terminalTokenIndex = logprobTokens.length - 1;
                            const terminalTokenEntry = logprobTokens[terminalTokenIndex];
                            const hasTerminalControlToken = responseFinishReason === 'stop'
                                && responseToolCalls.length === 0
                                && terminalTokenEntry
                                && terminalTokenEntry.token === ''
                                && Array.isArray(terminalTokenEntry.bytes)
                                && terminalTokenEntry.bytes.length === 0;
                            for (let tokenIndex = 0; tokenIndex < logprobTokens.length; tokenIndex += 1) {
                                const tokenEntry = logprobTokens[tokenIndex];
                                const isTerminalControlToken = hasTerminalControlToken
                                    && tokenIndex === terminalTokenIndex;
                                if (
                                    !tokenEntry
                                    || typeof tokenEntry.token !== 'string'
                                    || (!tokenEntry.token && !isTerminalControlToken)
                                ) {
                                    const error = new Error('Token-chunked live metadata included an invalid token.');
                                    error.isLiveStreamTokenError = true;
                                    throw error;
                                }
                            }
                            const contentLogprobTokens = hasTerminalControlToken
                                ? logprobTokens.slice(0, terminalTokenIndex)
                                : logprobTokens;
                            const tokenContent = contentLogprobTokens.map(entry => entry.token).join('');
                            if (tokenContent !== generatedContent) {
                                const error = new Error(
                                    'Token-chunked live metadata did not align with the generated response '
                                    + `(${JSON.stringify(tokenContent)} !== ${JSON.stringify(generatedContent)}).`
                                );
                                error.isLiveStreamTokenError = true;
                                throw error;
                            }

                            const logicalChunkPrefillLength = xmlContinuationPrefix.length
                                + chunkPrefill.length;
                            liveTokenRecords = liveTokenRecords.filter(
                                record => record.end <= logicalChunkPrefillLength
                            );
                            let assembledChunk = '';
                            for (let tokenIndex = 0; tokenIndex < contentLogprobTokens.length; tokenIndex += 1) {
                                const tokenEntry = contentLogprobTokens[tokenIndex];
                                const tokenStart = logicalChunkPrefillLength + assembledChunk.length;
                                assembledChunk += tokenEntry.token;
                                const tokenRecord = {
                                    id: tokenEntry.id ?? null,
                                    token: tokenEntry.token,
                                    bytes: Array.isArray(tokenEntry.bytes) ? [...tokenEntry.bytes] : null,
                                    logprob: Number.isFinite(tokenEntry.logprob) ? tokenEntry.logprob : null,
                                    top_logprobs: Array.isArray(tokenEntry.top_logprobs)
                                        ? tokenEntry.top_logprobs.map(entry => ({ ...entry }))
                                        : [],
                                    start: tokenStart,
                                    end: tokenStart + tokenEntry.token.length
                                };
                                liveTokenRecords.push(tokenRecord);
                                if (inspectTerminalTokens) liveGeneratedTokensConsumed += 1;
                                inspectTinyBrainXmlRepetition(
                                    `${xmlContinuationPrefix}${chunkPrefill}${assembledChunk}`
                                );

                                let decision = null;
                                try {
                                    decision = await onStreamToken({
                                        responseText: `${xmlContinuationPrefix}${chunkPrefill}${assembledChunk}`,
                                        generatedText: assembledChunk,
                                        prefill: `${xmlContinuationPrefix}${chunkPrefill}`,
                                        token: tokenRecord,
                                        tokenRecords: liveTokenRecords,
                                        hasToolCalls: responseToolCalls.length > 0, canStopEarly: responseToolCalls.length === 0,
                                        allowToolCalls: LLMClient.#payloadHasToolDefinitions(payload) && !LLMClient.#payloadDisablesToolCalls(payload),
                                        remainingTokens: Number.isSafeInteger(liveLogicalMaxTokens) ? liveLogicalMaxTokens - liveBudgetUsed() : null,
                                        responseComplete: tokenIndex === contentLogprobTokens.length - 1
                                            && responseFinishReason !== 'length'
                                            && responseToolCalls.length === 0
                                    });
                                } catch (error) {
                                    error.isLiveStreamTokenError = true;
                                    throw error;
                                }
                                LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                                if (decision) {
                                    const currentResponseText = `${xmlContinuationPrefix}${chunkPrefill}${assembledChunk}`;
                                    if (applySchemaCompletion(decision, currentResponseText, { hasToolCalls: responseToolCalls.length > 0 })) break;
                                    const forcedStructure = allowStructuralPrefixes && decision.forcedStructure === true && decision.syntheticPrefix === true;
                                    if (
                                        !Number.isInteger(decision.rewindOffset)
                                        || decision.rewindOffset < 0
                                        || decision.rewindOffset > currentResponseText.length
                                        || (decision.rewindOffset === currentResponseText.length && !forcedStructure)
                                        || !decision.alternative
                                        || typeof decision.alternative.token !== 'string'
                                        || !decision.alternative.token
                                    ) {
                                        const error = new Error(
                                            'Token-chunked live handler returned an invalid branch correction.'
                                        );
                                        error.isLiveStreamTokenError = true;
                                        throw error;
                                    }
                                    const correctionError = new Error('Token-chunked live branch correction requested.');
                                    correctionError.isLiveStreamBranchCorrection = true;
                                    correctionError.liveStreamDecision = decision;
                                    correctionError.liveStreamResponseText = currentResponseText;
                                    throw correctionError;
                                }
                            }
                            responseContent = liveSchemaCompletion?.responseText ?? `${chunkPrefill}${assembledChunk}`;
                        }
                    }

                    if (
                        resolvedPrefill
                        && responseToolCalls.length > 0
                        && typeof onStreamToken !== 'function'
                    ) {
                        throw LLMClient.#assistantPrefillError(
                            'Assistant response prefill cannot be applied to a tool-call response.'
                        );
                    }
                    if (liveSchemaCompletion) responseContent = liveSchemaCompletion.responseText;
                    else {
                        responseContent = LLMClient.#mergeAssistantPrefillWithResponse(resolvedPrefill, responseContent);
                        responseContent = `${xmlContinuationPrefix}${responseContent}`;
                    }
                    rawResponseBeforeValidation = responseContent;

                    if (inspectTerminalTokens && !liveSchemaCompletion && !payload.stream && (resolvedForcedOutput === null || resolvedForcedOutput === undefined)) {
                        const terminal = response.data?.choices?.[0]?.logprobs?.terminal ?? null;
                        if (terminal?.reason === 'eos_token') liveGeneratedTokensConsumed += 1;
                        let decision;
                        try {
                            decision = await onStreamToken({ responseText: responseContent, tokenRecords: liveTokenRecords,
                                token: null, terminalEvent: true, terminal, finishReason: responseFinishReason,
                                hasToolCalls: responseToolCalls.length > 0,
                                allowToolCalls: LLMClient.#payloadHasToolDefinitions(payload) && !LLMClient.#payloadDisablesToolCalls(payload),
                                remainingTokens: terminalRemainingTokens(responseUsage) });
                        } catch (error) { error.isLiveStreamTokenError = true; throw error; }
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        if (decision) {
                            LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                            if (applySchemaCompletion(decision, responseContent, { terminalEvent: true, terminal,
                                hasToolCalls: responseToolCalls.length > 0, remainingTokens: terminalRemainingTokens(responseUsage) })) {
                                responseContent = liveSchemaCompletion.responseText;
                                rawResponseBeforeValidation = responseContent;
                            } else {
                                const forcedStructure = allowStructuralPrefixes && decision.forcedStructure === true && decision.syntheticPrefix === true;
                                if (terminal?.reason !== 'eos_token' || !Number.isInteger(decision.rewindOffset) || decision.rewindOffset < 0
                                    || decision.rewindOffset > responseContent.length || !decision.alternative?.token
                                    || (!forcedStructure && (decision.allowAppend !== true || decision.terminalSample !== true || decision.rewindOffset !== responseContent.length))) {
                                    const error = new Error('XML terminal hook returned an invalid EOS append branch.');
                                    error.isLiveStreamTokenError = true;
                                    throw error;
                                }
                                const error = new Error('XML EOS branch continuation requested.');
                                error.isLiveStreamBranchCorrection = true;
                                error.liveStreamDecision = decision;
                                error.liveStreamResponseText = responseContent;
                                throw error;
                            }
                        }
                    }

                    if (streamTrackerId && payload.stream === false
                        && !LLMClient.#isCliBridgeBackend(resolvedBackend)) {
                        // Transport and token inspection are complete. Like SSE end,
                        // release this stage before callbacks can launch a nested prompt.
                        LLMClient.#trackStreamEnd(streamTrackerId);
                        streamTrackerId = null;
                    }

                    if (
                        !liveSchemaCompletion && activeNonStreamTokenChunkSize !== null
                        && responseFinishReason === 'length'
                        && responseToolCalls.length === 0
                    ) {
                        const remainingTokens = Number.isInteger(liveLogicalMaxTokens)
                            ? liveLogicalMaxTokens - liveBudgetUsed()
                            : activeNonStreamTokenChunkSize;
                        if (remainingTokens > 0) {
                            livePrefillOverride = responseContent.slice(xmlContinuationPrefix.length);
                            log(
                                `Token-chunked live completion accepted ${liveTokenRecords.length} tokens; `
                                + 'continuing from assistant prefill.'
                            );
                            LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                            LLMClient.#markStrataControlledContinuation(strataTransportRecoveryOwner);
                            attemptOutcome = 'continuation';
                            continue;
                        }
                    }

                    if (LLMClient.#isCodexBridgeBackend(resolvedBackend) && responseUsage) {
                        await LLMClient.#reportCodexUsage({
                            metadataLabel,
                            model: resolvedModel,
                            usage: responseUsage,
                            aiConfig: attemptRuntime?.aiConfig,
                            attemptNumber: attempt + 1,
                            clientId: typeof metadata?.clientId === 'string' ? metadata.clientId : null,
                            metadata
                        });
                    }

                    if (debug) log('Raw LLM response content:', responseContent);
                    const filteredThinkTags = filterModelThinkTags(responseContent);
                    const thinkTags = filteredThinkTags.pairedBlocks;
                    if (!hasForcedOutput && filteredThinkTags.hadClosingTag) {
                        const seedLength = responseContent.startsWith(callerThinkTagPrefill) ? callerThinkTagPrefill.length : 0;
                        if (/<\/think>/i.test(responseContent.slice(seedLength))) {
                            // HTTP detections are recorded from fresh content above, before any continuation text is stitched.
                            warnFilteredThinkTag(LLMClient.#isCliBridgeBackend(resolvedBackend) ? 'bridge_response' : null);
                        }
                    }
                    if (thinkTags.length) warn('⚠️ Response content contains <think></think> tags');
                    responseContent = filteredThinkTags.text;

                    if (responseToolCalls.length && (
                        !nativeToolExecutionEnabled || !allowToolCalls
                        || responseToolCalls.some(call => !LLMClient.#payloadToolNames(payload).includes(call.function?.name))
                        || baseContextToolPolicy.toolCallsForbidden === true
                        || (activeToolSchema?.sharedToolsApplied && activeToolSchema.executionTools.length === 0)
                        || (preserveSharedToolWirePolicy && (responseValidationRetryMessages || liveDisableTools))
                        || (activeToolSchema && (
                            activeToolSchema.toolChoice === 'none'
                            || (typeof additionalPayload?.tool_choice === 'string'
                                && additionalPayload.tool_choice.trim().toLowerCase() === 'none')
                            || (typeof additionalPayload?.function_call === 'string'
                                && additionalPayload.function_call.trim().toLowerCase() === 'none')
                            || responseValidationRetryMessages
                            || liveDisableTools
                        ))
                    )) {
                        const error = new Error('Tool calls are forbidden for this completion checkpoint or correction.');
                        error.isToolCallPolicyError = true;
                        error.rejectedToolCalls = JSON.parse(JSON.stringify(responseToolCalls));
                        PromptFailureReporter.tools(metadataLabel || 'unknown', {
                            attempted: responseToolCalls.length,
                            denied: responseToolCalls.length
                        });
                        throw error;
                    }

                    if (xmlOutput !== false && !responseToolCalls.length
                        && (!LLMClient.#payloadHasToolDefinitions(payload) || LLMClient.#payloadDisablesToolCalls(payload))) {
                        // Honor the same declared-root boundary before callbacks or
                        // extraction; final validators still own XML/domain correctness.
                        const violation = new XmlClosingTagGuard({ mode: xmlOutput, expectedRootTags: xmlGuardRootTags, allowToolCalls: false, checkStructure: false }).inspect(responseContent);
                        if (violation) {
                            const error = new Error(violation.message);
                            error.isToolCallPolicyError = true;
                            error.xmlPath = violation.path;
                            throw markResponseValidationError(error);
                        }
                    }

                    const normalizedResponseData = LLMClient.#buildNormalizedResponseData({
                        rawResponseData: payload.stream ? null : response.data,
                        fallbackModel: resolvedModel,
                        fallbackId: null,
                        content: responseContent,
                        toolCalls: responseToolCalls,
                        finishReason: responseFinishReason,
                        usage: responseUsage
                    });
                    finalNormalizedResponseData = normalizedResponseData;

                    if (typeof captureResponsePayload === 'function') {
                        try {
                            captureResponsePayload(JSON.parse(JSON.stringify(normalizedResponseData)));
                        } catch (_) {
                            captureResponsePayload(normalizedResponseData);
                        }
                    }

                    LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                    if (typeof onResponse === 'function') {
                        onResponse({
                            ...response,
                            data: normalizedResponseData
                        });
                    }
                    responseContent = responseContent.trim();

                    const hasToolCalls = responseToolCalls.length > 0;
                    finalResponseToolCalls = responseToolCalls;

                    if (responseContent.trim() === '' && !hasToolCalls) {
                        errorLog(`Empty response content received (attempt ${attempt + 1}).`);
                        if (thinkTags.length > 0) {
                            warn('⚠️ Contents of <think></think> tags:', thinkTags);
                        }
                        throw new Error('Received empty response content from LLM.');
                    }

                    if (!isSilent && dumpReasoningToConsole && thinkTags.length > 0) {
                        log('💡 Dumping reasoning from <think></think> tags to console:');
                        thinkTags.forEach(tag => log(` - ${tag}`));
                    }

                    if (resolvedRequiredRegex && !hasToolCalls) {
                        if (resolvedRequiredRegex.global || resolvedRequiredRegex.sticky) {
                            resolvedRequiredRegex.lastIndex = 0;
                        }
                        if (!resolvedRequiredRegex.test(responseContent)) {
                            const errorMsg = `Required regex ${resolvedRequiredRegex} did not match response (attempt ${attempt + 1}).`;
                            const filePath = LLMClient.writeLogFile({
                                prefix: 'missingRegex',
                                metadataLabel: resolvedErrorLogLabel,
                                error: errorMsg,
                                payload: responseContent || '',
                                onFailureMessage: 'Failed to write missing regex log file'
                            });
                            if (filePath) {
                                warn(`Missing regex response logged to ${filePath}`);
                            }
                            errorLog(errorMsg);
                            throw markResponseValidationError(new Error(errorMsg));
                        }
                    }

                    if (debug) {
                        try {
                            const fs = require('fs');
                            const path = require('path');
                            const logDir = Globals.getLogDirectory();
                            if (!fs.existsSync(logDir)) {
                                fs.mkdirSync(logDir, { recursive: true });
                            }
                            const safeLabel = metadataLabel
                                ? metadataLabel.replace(/[^a-z0-9_-]/gi, '_')
                                : 'unknown';
                            const timestamp = Date.now();
                            const filePath = path.join(logDir, `debug_${safeLabel}_${timestamp}.log`);

                            const logPayload = {
                                timestamp,
                                metadataLabel,
                                parameters: {
                                    maxTokens,
                                    temperature: attemptRuntime?.resolvedTemperature,
                                    model: payload.model,
                                    endpoint: resolvedEndpoint,
                                    timeoutMs: resolvedTimeout,
                                    frequencyPenalty,
                                    presencePenalty,
                                    timeoutScale,
                                    retryAttempts,
                                    waitAfterError: waitAfterErrorSeconds,
                                    waitAfterRateLimitError: waitAfterRateLimitErrorSeconds,
                                    waitAfterNetworkError: waitAfterNetworkErrorSeconds,
                                    validateXML,
                                    validateXMLStrict,
                                    expectedXmlRootTags: normalizedExpectedXmlRootTags,
                                    requiredTags,
                                    requiredRegex: resolvedRequiredRegex ? resolvedRequiredRegex.toString() : requiredRegex,
                                    dumpReasoningToConsole
                                },
                                aiConfigOverride: attemptRuntime?.aiConfig,
                                requestPayload: payload,
                                rawResponse: response.data,
                                messages: payload.messages
                            };

                            fs.writeFileSync(filePath, JSON.stringify(logPayload, null, 2), 'utf8');
                            log(`Debug log written to ${filePath}`);
                        } catch (debugError) {
                            warn('Failed to write debug log file:', debugError.message);
                        }
                    }

                    if ((validateXML || normalizedExpectedXmlRootTags.length > 0) && !hasToolCalls) {
                        const responseXmlContent = normalizedExpectedXmlRootTags.length > 0
                            ? Utils.extractFinalXmlRootBlock(
                                responseContent,
                                normalizedExpectedXmlRootTags,
                                { requireComplete: true }
                            )
                            : (Utils.extractFinalXmlBlockFromResponse(responseContent) || responseContent);
                        try {
                            if (normalizedExpectedXmlRootTags.length > 0 && !responseXmlContent) {
                                const expectedRootDescription = normalizedExpectedXmlRootTags
                                    .map((tag) => `<${tag}>...</${tag}>`)
                                    .join(' or ');
                                throw new Error(
                                    `Expected one complete ${expectedRootDescription} XML root block.`,
                                );
                            }
                            let parsedXmlDocument = null;
                            if (validateXML && validateXMLStrict) {
                                parsedXmlDocument = Utils.parseXmlDocumentStrict(responseXmlContent);
                            } else if (validateXML) {
                                parsedXmlDocument = Utils.parseXmlDocument(responseXmlContent);
                            }
                            if (
                                validateXML
                                && normalizedExpectedXmlRootTags.length > 0
                                && !normalizedExpectedXmlRootTags.includes(parsedXmlDocument?.documentElement?.nodeName)
                            ) {
                                throw new Error(
                                    `Expected XML root ${normalizedExpectedXmlRootTags.map((tag) => `<${tag}>`).join(' or ')} but received <${parsedXmlDocument?.documentElement?.nodeName || 'unknown'}>.`,
                                );
                            }
                        } catch (xmlError) {
                            errorLog(`XML validation failed (attempt ${attempt + 1}):`, xmlError);
                            const filePath = LLMClient.writeLogFile({
                                prefix: 'invalidXML',
                                metadataLabel: resolvedErrorLogLabel,
                                error: xmlError,
                                payload: `${LLMClient.formatMessagesForErrorLog(payload?.messages || requestMessages || messages)}\n\nResponse:\n\n${responseContent || ''}`,
                                onFailureMessage: 'Failed to write invalid XML log file'
                            });
                            if (filePath) {
                                warn(`Invalid XML response logged to ${filePath}`);
                            }
                            throw markResponseValidationError(xmlError);
                        }

                        // The XML envelope is valid; missing independent required
                        // tags can share one correction without running domain
                        // validators against an incomplete structure.
                        const requiredTagIssues = new ValidationIssueCollector();
                        for (const tag of validateXML ? requiredTags : []) {
                            if (requiredTagIssues.full) break;
                            const tagPattern = new RegExp(String.raw`<${tag}(?:\s[^>]*)?>[\s\S]*?<\/${tag}\s*>`, 'i');
                            if (!tagPattern.test(responseXmlContent)) {
                                const errorMsg = `Required XML tag <${tag}> is missing in the response (attempt ${attempt + 1}).`;
                                const filePath = LLMClient.writeLogFile({
                                    prefix: 'missingTag',
                                    metadataLabel: resolvedErrorLogLabel,
                                    error: errorMsg,
                                    payload: responseContent || '',
                                    onFailureMessage: 'Failed to write missing tag log file'
                                });
                                if (filePath) {
                                    warn(`Invalid XML response logged to ${filePath}`);
                                }
                                errorLog(errorMsg);
                                requiredTagIssues.add(new Error(errorMsg));
                            }
                        }
                        try {
                            requiredTagIssues.throwIfAny();
                        } catch (validationError) {
                            throw markResponseValidationError(validationError);
                        }
                    }
                    if (responseValidator && !hasToolCalls) {
                        try {
                            await responseValidator(responseContent);
                        } catch (validationError) {
                            throw markResponseValidationError(validationError);
                        }
                    }
                    LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                    if (LLMClient.#isCliBridgeBackend(resolvedBackend) && streamTrackerId) {
                        LLMClient.#trackStreamEnd(streamTrackerId);
                        streamTrackerId = null;
                    }
                    attemptOutcome = 'completed';
                    LLMClient.#markStrataTransportCompleted(attemptRuntime, metadataLabel);
                    break;

                } catch (error) {
                    adamantProgress?.finish();
                    completionObservation.transportFinished();
                    if (!LLMClient.#isCliBridgeBackend(resolvedBackend)) {
                        completionObservation.observeResponse(error?.response?.data);
                    }
                    if (!responseContent && typeof error?.partialResponse === 'string') {
                        responseContent = error.partialResponse;
                    }
                    const errorStatus = Number(error?.status ?? error?.response?.status);
                    let responseBody = null;
                    if (errorStatus === 400 || errorStatus === 413) {
                        try {
                            responseBody = await LLMClient.#readHttpErrorBody(error, controller.signal);
                        } catch (bodyError) {
                            error.responseBodyReadError = bodyError.message;
                            error.message = `${error.message}; failed to read HTTP error response: ${bodyError.message}`;
                        }
                    }
                    const abortIntent = LLMClient.#controllerAbortIntents.get(controller);
                    if (abortIntent === 'cancel') {
                        if (streamTrackerId) LLMClient.#trackStreamEnd(streamTrackerId);
                        attemptOutcome = 'cancelled';
                        warn(`Prompt '${metadataLabel || 'unknown'}' canceled by user.`);
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        throw LLMClient.#createPromptCancellationError(controller.signal.reason?.message);
                    }
                    if (abortIntent === 'retry') {
                        LLMClient.#throwIfPromptCanceled(null, cancelAllGeneration);
                        retryingStreamId = streamTrackerId;
                        streamTrackerId = null;
                        manualRetries += 1;
                        if (retryingStreamId) LLMClient.#trackStreamRetry(retryingStreamId, receivedBeforeCompletion);
                        if (!hasExplicitSeed) resolvedSeed = LLMClient.#generateSeed();
                        livePrefillOverride = undefined;
                        liveDisableTools = false;
                        liveTokenRecords = [];
                        xmlContinuationPrefix = '';
                        xmlContinuationMessages = null;
                        xmlRepetitionContinuations = 0;
                        xmlRepetitionDetector?.reset();
                        resetLiveAttemptBudget();
                        warn(`Prompt '${metadataLabel || 'unknown'}' retry requested by user.`);
                        retryAttemptAtFront = true;
                        attemptOutcome = 'retry';
                        continue;
                    }
                    if (error?.isTinyBrainXmlRepetitionCorrection) {
                        const detection = error.xmlRepetitionDetection;
                        const branchResponse = error.xmlRepetitionResponseText;
                        if (
                            !activeXmlRepetitionFix
                            || !detection
                            || typeof branchResponse !== 'string'
                            || !Number.isInteger(detection.truncateOffset)
                            || detection.truncateOffset <= 0
                            || detection.truncateOffset >= branchResponse.length
                        ) {
                            const invalidCorrectionError = new Error(
                                'TinyBrain XML repetition recovery received an invalid correction boundary.'
                            );
                            invalidCorrectionError.isTinyBrainXmlRepetitionError = true;
                            throw invalidCorrectionError;
                        }
                        if (xmlRepetitionContinuations >= activeXmlRepetitionFix.maxContinuations) {
                            const exhaustedError = new Error(
                                `TinyBrain XML repetition recovery exhausted its `
                                + `${activeXmlRepetitionFix.maxContinuations} continuation attempt(s) `
                                + `for prompt "${normalizedMetadataLabel}".`
                            );
                            exhaustedError.isTinyBrainXmlRepetitionError = true;
                            throw exhaustedError;
                        }

                        const acceptedPrefix = branchResponse
                            .slice(0, detection.truncateOffset)
                            .trimEnd();
                        if (!acceptedPrefix || acceptedPrefix.length >= branchResponse.length) {
                            const emptyCorrectionError = new Error(
                                'TinyBrain XML repetition recovery could not preserve a valid response prefix.'
                            );
                            emptyCorrectionError.isTinyBrainXmlRepetitionError = true;
                            throw emptyCorrectionError;
                        }

                        xmlRepetitionContinuations += 1;
                        xmlContinuationPrefix = acceptedPrefix;
                        xmlContinuationMessages = [
                            ...messages,
                            { role: 'assistant', content: acceptedPrefix },
                            { role: 'user', content: activeXmlRepetitionFix.continuationPrompt }
                        ];
                        xmlRepetitionDetector.reset();
                        livePrefillOverride = '';
                        liveTokenRecords = liveTokenRecords.filter(
                            record => record.end <= acceptedPrefix.length
                        );
                        responseContent = acceptedPrefix;
                        if (typeof activeXmlRepetitionFix.onCorrection === 'function') {
                            try {
                                await activeXmlRepetitionFix.onCorrection(Object.freeze({
                                    metadataLabel: normalizedMetadataLabel,
                                    pattern: detection.pattern,
                                    continuationAttempt: xmlRepetitionContinuations,
                                    maxContinuations: activeXmlRepetitionFix.maxContinuations,
                                    acceptedPrefix,
                                    continuationPrompt: activeXmlRepetitionFix.continuationPrompt,
                                    truncateOffset: detection.truncateOffset,
                                    duplicateEndOffset: detection.duplicateEndOffset
                                }));
                            } catch (loggingError) {
                                warn(
                                    `TinyBrain XML repetition prompt logging warning: `
                                    + `${loggingError?.message || String(loggingError)}`
                                );
                            }
                        }
                        retryAttemptAtFront = true;
                        attemptOutcome = 'retry';
                        warn(
                            `TinyBrain XML repetition fix removed a duplicated ${detection.pattern} suffix `
                            + `from prompt "${normalizedMetadataLabel}" and requested "continue" `
                            + `(${xmlRepetitionContinuations}/${activeXmlRepetitionFix.maxContinuations}).`
                        );
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        LLMClient.#markStrataControlledContinuation(strataTransportRecoveryOwner);
                        continue;
                    }
                    if (error?.isLiveStreamBranchCorrection) {
                        const decision = error.liveStreamDecision;
                        const branchResponse = error.liveStreamResponseText;
                        if (inspectTerminalTokens) liveBranchAttemptsConsumed += decision.syntheticActionCost ?? 1;
                        const continuationOffset = xmlContinuationPrefix.length;
                        if (decision.rewindOffset < continuationOffset) {
                            const correctionBoundaryError = new Error(
                                'Live stream branch correction cannot rewind into an accepted XML continuation prefix.'
                            );
                            correctionBoundaryError.isLiveStreamTokenError = true;
                            throw correctionBoundaryError;
                        }
                        const currentContinuation = branchResponse.slice(continuationOffset);
                        const nextPrefill = `${branchResponse.slice(continuationOffset, decision.rewindOffset)}`
                            + decision.alternative.token;
                        if (nextPrefill === currentContinuation) {
                            throw new Error('Live stream branch correction did not change the response prefix.');
                        }
                        liveTokenRecords = liveTokenRecords.filter(record => record.end <= decision.rewindOffset);
                        if (!(allowStructuralPrefixes && decision.forcedStructure === true && decision.syntheticPrefix === true)) liveTokenRecords.push({
                            id: decision.alternative.id ?? null,
                            token: decision.alternative.token,
                            bytes: Array.isArray(decision.alternative.bytes)
                                ? [...decision.alternative.bytes]
                                : null,
                            logprob: Number.isFinite(decision.alternative.logprob)
                                ? decision.alternative.logprob
                                : null,
                            top_logprobs: Array.isArray(decision.alternative.top_logprobs)
                                ? decision.alternative.top_logprobs.map(entry => ({ ...entry }))
                                : [],
                            start: decision.rewindOffset,
                            end: decision.rewindOffset + decision.alternative.token.length
                        });
                        livePrefillOverride = nextPrefill;
                        liveDisableTools = decision.disableTools === true || liveDisableTools;
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        LLMClient.#markStrataControlledContinuation(strataTransportRecoveryOwner);
                        attemptOutcome = 'retry';
                        log(
                            `Live stream correction rewound to response offset ${decision.rewindOffset} `
                            + `and selected token ${JSON.stringify(decision.alternative.token)}.`
                        );
                        continue;
                    }
                    if (errorStatus === 400 || errorStatus === 413) {
                        if (LLMClient.#markContextLimitError(error, responseBody, errorStatus)) {
                            PromptAuditLog.recordFailure(error, { phase: 'transport', attempt: attempt + 1, source: 'completion' });
                            error.attemptNumber = attempt + 1;
                            error.maxAttempts = retryAttempts + 1;
                            error.willRetry = false;
                            errorLog(`LLM context limit exceeded: ${error.providerErrorMessage || error.message}`);
                            const filePath = LLMClient.writeLogFile({
                                prefix: 'chatCompletionError',
                                metadataLabel: resolvedErrorLogLabel,
                                error: {
                                    name: error.name,
                                    message: error.message,
                                    stack: error.stack,
                                    code: error.code,
                                    originalCode: error.originalCode,
                                    status: errorStatus,
                                    isContextLimitError: true,
                                    nonRetryable: true,
                                    providerErrorMessage: error.providerErrorMessage,
                                    responseBodyTruncated: error.responseBodyTruncated === true,
                                    attemptNumber: error.attemptNumber,
                                    maxAttempts: error.maxAttempts,
                                    willRetry: false
                                },
                                payload: responseBody || '',
                                onFailureMessage: 'Failed to write context-limit error log file'
                            });
                            if (filePath) warn(`LLM context-limit error logged to ${filePath}`);
                            throw error;
                        }
                    }
                    if (!PromptFailureReporter.isCancellation(error)
                        && !(signal?.aborted && signal.reason?.name !== 'TimeoutError')) {
                        PromptAuditLog.recordFailure(error, {
                            phase: error?.isXmlGuardResponseError ? 'completion_guard'
                                : error?.isResponseValidationError || error?.isToolCallPolicyError ? 'validation' : 'transport',
                            attempt: attempt + 1,
                            source: 'completion'
                        });
                    }
                    if (
                        resolvedLiveTokenStreamFallbackChunkSize !== null
                        && resolvedLiveTokenStreamCapabilityKey !== null
                        && !useLiveTokenStreamFallback
                        && payload?.stream === true
                        && !PromptFailureReporter.isCancellation(error)
                        && !signal?.aborted
                        && (error?.isLiveStreamCompatibilityError
                            || LLMClient.#isExplicitStreamingUnsupported(error, errorStatus))
                    ) {
                        LLMClient.#failedLiveTokenStreamCapabilityKeys.add(
                            resolvedLiveTokenStreamCapabilityKey
                        );
                        useLiveTokenStreamFallback = true;
                        liveLogicalMaxTokens = null;
                        if (streamTrackerId) {
                            LLMClient.#trackStreamEnd(streamTrackerId);
                            streamTrackerId = null;
                        }
                        if (startTimer) {
                            clearTimeout(startTimer);
                            startTimer = null;
                        }
                        const statusNote = Number.isFinite(errorStatus) ? ` (HTTP ${errorStatus})` : '';
                        const fallbackMessage =
                            `Live token streaming failed for ${resolvedLiveTokenStreamCapabilityKey}${statusNote}: `
                            + `${error?.message || String(error)} `
                            + `Falling back to ${resolvedLiveTokenStreamFallbackChunkSize}-token non-stream batches `
                            + 'until the game server or llama.cpp process restarts.';
                        warn(fallbackMessage);
                        if (typeof onLiveTokenStreamFallback === 'function') {
                            const rawResponseBody = error?.response?.data;
                            let responseBody = null;
                            if (rawResponseBody !== undefined && rawResponseBody !== null) {
                                try {
                                    responseBody = typeof rawResponseBody === 'string'
                                        ? rawResponseBody
                                        : JSON.stringify(rawResponseBody, null, 2);
                                } catch (_) {
                                    responseBody = String(rawResponseBody);
                                }
                            }
                            await onLiveTokenStreamFallback(Object.freeze({
                                timestamp: new Date().toISOString(),
                                metadataLabel: typeof metadataLabel === 'string' ? metadataLabel : '',
                                capabilityKey: resolvedLiveTokenStreamCapabilityKey,
                                failureType: 'stream_compatibility_error',
                                httpStatus: Number.isFinite(errorStatus) ? errorStatus : null,
                                errorName: typeof error?.name === 'string' ? error.name : null,
                                errorCode: error?.code !== undefined && error?.code !== null
                                    ? String(error.code)
                                    : null,
                                errorMessage: error?.message || String(error),
                                responseBody,
                                stack: typeof error?.stack === 'string' ? error.stack : null,
                                fallbackChunkSize: resolvedLiveTokenStreamFallbackChunkSize,
                                message: fallbackMessage
                            }));
                        }
                        LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                        LLMClient.#markStrataControlledContinuation(strataTransportRecoveryOwner);
                        retryAttemptAtFront = true;
                        attemptOutcome = 'retry';
                        continue;
                    }
                    if (
                        error?.isPromptLifecycleCallbackError
                        || error?.isAssistantPrefillError
                        || error?.isConfigurationError
                        || error?.isPrePromptCleanupError
                        || error?.isModelSwitchError
                        || (error?.isLiveStreamTokenError && !error?.isXmlMissingRootError)
                        || error?.isTinyBrainXmlRepetitionError
                    ) {
                        if (streamTrackerId) {
                            LLMClient.#trackStreamEnd(streamTrackerId);
                            streamTrackerId = null;
                        }
                        throw error;
                    }
                    errorLog(`Error occurred during chat completion (attempt ${attempt + 1}): `, error.message);
                    //console.debug(error);

                    if (streamTrackerId) {
                        LLMClient.#trackStreamEnd(streamTrackerId);
                    }
                    if (startTimer) {
                        clearTimeout(startTimer);
                        startTimer = null;
                    }

                    if (errorStatus === 429) {
                        log('Rate limit exceeded. Waiting before retrying...');
                        if (waitAfterRateLimitErrorSeconds > 0) {
                            log(`Waiting ${waitAfterRateLimitErrorSeconds} seconds before retrying...`);
                            await waitForRetryDelay(waitAfterRateLimitErrorSeconds);
                        }
                    } else if (LLMClient.#isRetryableNetworkError(error, errorStatus)
                        && attempt < retryAttempts
                        && waitAfterNetworkErrorSeconds > 0) {
                        log(`Network error from LLM transport. Waiting ${waitAfterNetworkErrorSeconds} seconds before retrying...`);
                        await waitForRetryDelay(waitAfterNetworkErrorSeconds);
                    }

                    const shouldForceOAuthRefresh = errorStatus === 401
                        && attemptRuntime?.oauthConfig
                        && oauthForcedRefreshRetries < 1;
                    if (shouldForceOAuthRefresh) {
                        oauthForcedRefreshRetries += 1;
                        warn('OAuth access token was rejected; refreshing and retrying once.');
                        LLMClient.#invalidateOAuthAccessToken(attemptRuntime.oauthConfig);
                        if (attempt === retryAttempts) {
                            retryAttempts += 1;
                        }
                    } else {
                        const promptAppend = LLMClient.formatMessagesForErrorLog(payload?.messages || requestMessages || messages);
                        const willRetry = attempt < retryAttempts;
                        let errorForLog = error;
                        if (errorForLog && typeof errorForLog === 'object') {
                            errorForLog.message = typeof errorForLog.message === 'string'
                                ? errorForLog.message
                                : String(errorForLog);
                            if (Number.isFinite(errorStatus) && errorForLog.status === undefined) {
                                errorForLog.status = errorStatus;
                            }
                            errorForLog.attemptNumber = attempt + 1;
                            errorForLog.maxAttempts = retryAttempts + 1;
                            errorForLog.willRetry = willRetry;
                            if (error.isResponseValidationError) {
                                errorForLog.finish_reason = responseFinishReason;
                                errorForLog.transport_streaming = typeof payload?.stream === 'boolean' ? payload.stream : null;
                                errorForLog.usage = Object.fromEntries(
                                    ['prompt_tokens', 'completion_tokens', 'total_tokens'].map(key =>
                                        [key, Number.isFinite(responseUsage?.[key]) ? responseUsage[key] : null])
                                );
                            }
                        } else {
                            errorForLog = {
                                message: String(errorForLog),
                                attemptNumber: attempt + 1,
                                maxAttempts: retryAttempts + 1,
                                willRetry
                            };
                            if (Number.isFinite(errorStatus)) {
                                errorForLog.status = errorStatus;
                            }
                        }
                        const filePath = LLMClient.writeLogFile({
                            prefix: 'chatCompletionError',
                            metadataLabel: resolvedErrorLogLabel,
                            error: errorForLog,
                            payload: responseContent || '',
                            append: promptAppend,
                            onFailureMessage: 'Failed to write chat completion error log file'
                        });
                        if (filePath) {
                            warn(`Chat completion error response logged to ${filePath}`);
                        }
                    }

                    const willRetryAttempt = shouldForceOAuthRefresh || attempt < retryAttempts;
                    const needsUnclosedXmlCorrection = error?.isResponseValidationError === true
                        && isUnclosedXmlResponse({
                            error,
                            response: responseContent,
                            expectedRootTags: normalizedExpectedXmlRootTags.length ? normalizedExpectedXmlRootTags : null
                        });
                    if (
                        willRetryAttempt
                        && (responseValidationRetryFeedback || needsUnclosedXmlCorrection || error?.isXmlMissingRootError)
                        && (error?.isResponseValidationError === true || error?.isToolCallPolicyError === true)
                    ) {
                        responseValidationRetryMessages = buildResponseValidationRetryMessages({
                            rejectedResponse: responseContent,
                            rawResponse: rawResponseBeforeValidation,
                            error
                        });
                        previousFailedValidationResponse = rawResponseBeforeValidation;
                        xmlContinuationMessages = null;
                        xmlContinuationPrefix = '';
                        livePrefillOverride = undefined;
                    } else if (error?.isResponseValidationError === true || error?.isToolCallPolicyError === true) {
                        // A later validation failure must not resend a previous
                        // unclosed-XML correction when this error has no feedback.
                        responseValidationRetryMessages = null;
                        previousFailedValidationResponse = undefined;
                    }
                    if (willRetryAttempt) {
                        if (error?.isResponseValidationError === true || error?.isToolCallPolicyError === true) {
                            LLMClient.#throwIfPromptCanceled(controller, cancelAllGeneration);
                            LLMClient.#markStrataControlledContinuation(strataTransportRecoveryOwner);
                        }
                        resetLiveAttemptBudget();
                        retryAttemptAtFront = true;
                        attemptOutcome = 'retry';
                    }
                    if (!willRetryAttempt) {
                        errorLog('Max retry attempts reached. Failing the chat completion request.');
                        debugLog(error);
                        // Owners spanning multiple completions must receive the original
                        // terminal failure even when the legacy direct-call API returns ''.
                        if (PromptFailureReporter.current(metadataLabel || 'unknown')?.kind !== 'completion') throw error;
                        PromptFailureReporter.report(error);
                        if (throwOnError || error?.isToolCallPolicyError) throw error;
                        return '';
                    }
                } finally {
                    adamantProgress?.finish();
                    completionObservation.finishAttempt({ outcome: attemptOutcome });
                    if (streamTrackerId && payload?.stream === false
                        && !LLMClient.#isCliBridgeBackend(resolvedBackend)
                        && attemptOutcome !== 'completed') {
                        LLMClient.#trackStreamEnd(streamTrackerId);
                        streamTrackerId = null;
                    }
                    signal?.removeEventListener('abort', abortOwnedRequest);
                    LLMClient.#activeAttemptControllers.delete(controller);
                    LLMClient.#controllerAbortIntents.delete(controller);
                    if (startTimer) {
                        clearTimeout(startTimer);
                        startTimer = null;
                    }
                    if (attemptModelLifecycleRelease) {
                        attemptModelLifecycleRelease();
                        attemptModelLifecycleRelease = null;
                    }
                    if (attemptSemaphore && attemptSemaphorePermit) {
                        const foregroundWaitingForBackgroundRetry = Boolean(runInBackground) && (
                            attemptSemaphore.hasQueuedForeground()
                            || Boolean(attemptAllModelsSemaphore?.hasQueuedForeground())
                        );
                        if (retryAttemptAtFront && !foregroundWaitingForBackgroundRetry) {
                            retainedRetryPermits = {
                                semaphore: attemptSemaphore,
                                semaphorePermit: attemptSemaphorePermit,
                                allModelsSemaphore: attemptAllModelsSemaphore,
                                allModelsSemaphorePermit: attemptAllModelsSemaphorePermit
                            };
                            attemptSemaphore = null;
                            attemptSemaphorePermit = null;
                            attemptAllModelsSemaphore = null;
                            attemptAllModelsSemaphorePermit = null;
                        } else {
                            if (attemptAllModelsSemaphore && attemptAllModelsSemaphorePermit) {
                                attemptAllModelsSemaphore.release(attemptAllModelsSemaphorePermit);
                            }
                            attemptSemaphore.release(attemptSemaphorePermit);
                            if (retryAttemptAtFront) {
                                queueNextAttemptAtFront = true;
                            }
                        }
                    }
                }

                errorLog(`Retrying chat completion (attempt ${attempt + 2} of ${retryAttempts + 1})...`);
                attempt++;
            }

            let totalTime = Date.now() - currentTime;
            const finalProgressEntry = streamTrackerId && LLMClient.#streamProgress.active.has(streamTrackerId)
                ? LLMClient.#streamProgress.active.get(streamTrackerId)
                : null;
            const finalCumulativeReceivedCount = finalProgressEntry
                ? (Number.isFinite(finalProgressEntry.receivedCount) ? finalProgressEntry.receivedCount : finalProgressEntry.bytes)
                : null;
            const finalStageReceivedStartCount = Number.isFinite(finalProgressEntry?.stageReceivedStartCount)
                ? finalProgressEntry.stageReceivedStartCount
                : 0;
            const finalReceivedCount = Number.isFinite(finalCumulativeReceivedCount)
                ? finalCumulativeReceivedCount - finalStageReceivedStartCount
                : null;
            const finalReceivedKey = finalProgressEntry?.receivedUnit === 'characters' ? 'received' : 'bytes';
            const receivedNote = Number.isFinite(finalReceivedCount) ? ` | ${finalReceivedKey}=${finalReceivedCount}` : '';
            const tokensNote = Number.isFinite(lastTotalTokens) ? ` | tokens=${lastTotalTokens}` : '';
            const label = metadataLabel || 'unknown';
            log(`Prompt '${label}' completed after ${attempt + manualRetries} retries in ${totalTime / 1000} seconds.${receivedNote}${tokensNote}`);
            if (!resolvedProgressGroupId) {
                LLMClient.#recordSuccessfulCompletionOutputCharacters(metadataLabel, responseContent, {
                    toolCalls: finalResponseToolCalls
                });
            }
            if (completionCassetteRecordingLease) {
                if (!finalNormalizedResponseData) {
                    throw new Error('Completion cassette recording is missing the normalized final response.');
                }
                LLMCompletionCassette.recordCompletion(completionCassetteRecordingLease, {
                    descriptor: completionCassetteRequestDescriptor,
                    response: finalNormalizedResponseData
                });
            }
            return responseContent;
        } finally {
            if (retryingStreamId) LLMClient.#trackStreamEnd(retryingStreamId);
            if (streamTrackerId) {
                // Every grouped request must release active-stage ownership before a
                // tool-launched prompt can inherit and resume the same group. Stream
                // transports normally release this on their end event; this finalizer
                // also covers nonstandard/error completion paths.
                LLMClient.#trackStreamEnd(streamTrackerId);
                streamTrackerId = null;
            }
            LLMCompletionCassette.endReplay(completionCassetteReplayLease);
            LLMCompletionCassette.endRecording(completionCassetteRecordingLease);
            LLMClient.#endPromptQueueReservationRequest(promptQueueReservationState);
            if (completionCassetteSerializationPermit) {
                LLMClient.#completionCassetteSemaphore.release(completionCassetteSerializationPermit);
            }
            // Non-reserved per-attempt resources are released inside the retry loop.
        }
    }
}

module.exports = LLMClient;
