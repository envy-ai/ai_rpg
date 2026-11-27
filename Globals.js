const fs = require('fs');
const os = require('os');
const path = require('path');
const { AsyncLocalStorage } = require('node:async_hooks');
const IdGenerator = require('./IdGenerator.js');
const TurnPromptContext = require('./TurnPromptContext.js');
const {
  normalizeFactionHousekeepingState, retainFactionHousekeepingRecords, FactionHousekeepingPublicationError
} = require('./FactionHousekeepingState.js');

class Globals {
  static config;

  static baseDir;
  static gameLoaded = false;
  static _processedMove = false;
  static _playerArrivalVisitStates = new Map();
  static inCombat = false;
  static #currentPlayerOverride = null;
  static realtimeHub = null;
  static travelHistory = [];
  static slopWords = [];
  static slopTrigrams = [];
  static currentSaveVersion = '1.2';
  static saveFileSaveVersion = '0';
  static sceneSummaries = null;
  static saveMetadata = null;
  static currentSaveInfo = null;
  static gameConfigOverrideYaml = '';
  static worldTime = null;
  static calendarDefinition = null;
  static plotAnalysis = null;
  static factionHousekeepingState = normalizeFactionHousekeepingState();

  static #testLogDirectory = null;
  static #turnPromptContext = null;
  static #contextUpdateStage = new AsyncLocalStorage();
  static #pendingStagedContextUpdates = new Map();
  static #pendingFactionContextCommit = null;
  static #worldTimeContextVersion = 0;
  static #pendingWorldTimeNotification = null;
  // Hydration/new-world construction has no coherent ordinary base projection yet.
  // The server enables this only after its native projection adapter is installed.
  static contextPublicationReady = false;

  /** Replace all transient prompt ownership when the authoritative world changes. */
  static rotateContextRuntime(runtimeGeneration, { projectChange, schemas = {} } = {}) {
    Globals.contextPublicationReady = false;
    Globals.#pendingFactionContextCommit = null;
    Globals.#worldTimeContextVersion = 0;
    Globals.#pendingWorldTimeNotification = null;
    Globals.#pendingStagedContextUpdates.clear();
    Globals.#turnPromptContext = new TurnPromptContext({ runtimeGeneration, projectChange, schemas });
    return Globals.#turnPromptContext;
  }

  /** Capture a new admitted turn while retaining same-runtime native receipts. */
  static installTurnPromptContext({ turnToken, core, baselineCoverage }) {
    if (!Globals.#turnPromptContext) {
      throw new Error('Globals.installTurnPromptContext requires an installed context runtime.');
    }
    return Globals.#turnPromptContext.installEpoch({ turnToken, core, baselineCoverage });
  }

  static getTurnPromptContext() {
    return Globals.#turnPromptContext;
  }

  /** Finalize a source change whose concise native wording became available later. */
  static notifyContextSummaryFinalized(projection, id) {
    if (!Globals.contextPublicationReady) return false;
    if (typeof Globals.finalizeContextSummary !== 'function') {
      throw new Error('Native compact-summary finalization is unavailable.');
    }
    return Globals.deferUntilContextCommit(() => Globals.finalizeContextSummary(projection, id));
  }

  /** The single synchronous native publication API. */
  static appendContextUpdate(input) {
    if (!Globals.#turnPromptContext) {
      throw new Error('Globals.appendContextUpdate requires an installed context runtime.');
    }
    return Globals.#turnPromptContext.append(input);
  }

  /** Internal native-commit notification path; callers do not receive a publication result. */
  static queueContextUpdate(input) {
    if (!Globals.#turnPromptContext) throw new Error('Globals.queueContextUpdate requires an installed context runtime.');
    if (!Globals.contextPublicationReady) throw new Error('Context publication cannot run before native base projection is coherent.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Context update notification must be an object.');
    if (input.runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
      throw new Error('Context update notification belongs to a replaced world runtime.');
    }
    if (typeof input.operationId !== 'string' || !input.operationId.trim()
      || typeof input.operationVersion !== 'string' || !input.operationVersion.trim()
      || !Array.isArray(input.changes)) {
      throw new TypeError('Context update notification needs operationId, operationVersion and a changes list.');
    }
    Globals.#turnPromptContext.validateCandidate(input, { allowPendingReady: true });
    const changes = typeof Globals.holdPendingContextUpdate === 'function'
      ? Globals.holdPendingContextUpdate(input)
      : input.changes;
    if (!Array.isArray(changes)) throw new TypeError('Native pending-context holder must return a changes list.');
    if (!changes.length) return;
    const remaining = changes === input.changes ? input : { ...input, changes };
    const stage = Globals.#contextUpdateStage.getStore();
    if (stage?.active) {
      stage.changes.push(...remaining.changes);
      return;
    }
    Globals.appendContextUpdate(remaining);
  }

  /** Capture only affected native components before a committed model mutation. */
  static captureContextBeforeChange(input) {
    if (!Globals.contextPublicationReady) return null;
    if (!Globals.#turnPromptContext || input?.runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
      throw new Error('Native context before-capture belongs to a replaced or missing world runtime.');
    }
    if (typeof Globals.captureContextBefore !== 'function' || typeof Globals.releaseContextBefore !== 'function') {
      throw new Error('Native context projection before-capture is unavailable.');
    }
    Globals.#turnPromptContext.validateCandidate(input, { allowPendingReady: true });
    const stage = Globals.#contextUpdateStage.getStore();
    const operationId = stage?.active ? stage.operationId : input.operationId;
    const operationVersion = stage?.active ? stage.operationVersion : input.operationVersion;
    Globals.captureContextBefore({ operationId, operationVersion, changes: input.changes });
    if (stage?.active) stage.captured = true;
    return { operationId, operationVersion, staged: Boolean(stage?.active) };
  }

  static releaseContextBeforeChange(capture) {
    if (capture && !capture.staged) {
      Globals.releaseContextBefore({ operationId: capture.operationId,
        operationVersion: capture.operationVersion });
    }
  }

  /** Retire a native owner's receipt only after its last replay path has settled. */
  static releaseSettledContextOperationReceipt(input) {
    const stage = Globals.#contextUpdateStage.getStore();
    if (stage?.active || (stage && stage.runtimeGeneration === input?.runtimeGeneration
      && stage.operationId === input?.operationId)) return false;
    if (!Globals.#turnPromptContext || input?.runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
      throw new Error('Settled context receipt belongs to a replaced or missing world runtime.');
    }
    if (typeof input.operationId !== 'string' || !input.operationId.trim()) {
      throw new TypeError('Settled context receipt requires its native operationId.');
    }
    Globals.#turnPromptContext.releaseOperationReceipts([input.operationId]);
    return true;
  }

  /** Descriptor for the current vehicle's native shared-condition component. */
  static currentVehicleContextChange() {
    return Globals.currentPlayer?.currentVehicle
      ? { type: 'entity', projection: 'world', id: 'world',
        set: [{ path: 'vehicle', value: { present: true } }] }
      : { type: 'entity', projection: 'world', id: 'world', set: [], remove: ['vehicle'] };
  }

  /** Native migration only: identify its own final removals inside a possible outer stage. */
  static captureMigrationContextStageSlice() {
    const stage = Globals.#contextUpdateStage.getStore();
    if (!stage?.active) throw new Error('Item-family migration context finalization requires its active native stage.');
    return Object.freeze({ stage, start: stage.changes.length });
  }

  /** Drop every unpublished update for Things retired by this atomic stage. */
  static finalizeMigrationSourceRetirements(slice, sourceIds) {
    const stage = Globals.#contextUpdateStage.getStore();
    if (!stage?.active || slice?.stage !== stage || !Number.isSafeInteger(slice.start)
      || slice.start < 0 || slice.start > stage.changes.length) {
      throw new Error('Item-family migration context finalization has no matching active stage slice.');
    }
    if (!Array.isArray(sourceIds) || sourceIds.some(id => typeof id !== 'string' || !id.trim())) {
      throw new TypeError('Item-family migration retired sources need canonical Thing IDs.');
    }
    const retired = new Set(sourceIds);
    if (!retired.size) return;
    const local = stage.changes.slice(slice.start);
    for (const id of retired) {
      if (!local.some(change => change.type === 'remove' && change.projection === 'item' && change.id === id)) {
        throw new Error(`Item-family migration retired Thing ${id} without its final native remove notification.`);
      }
    }
    stage.changes.splice(0, stage.changes.length, ...stage.changes.filter(change =>
      !(change.type === 'entity' && change.projection === 'item' && retired.has(change.id))));
  }

  static retryWorldTimeContextNotification() {
    const pending = Globals.#pendingWorldTimeNotification;
    if (!pending) return false;
    try {
      Globals.queueContextUpdate(pending.input);
      Globals.releaseContextBeforeChange(pending.capture);
      Globals.releaseSettledContextOperationReceipt(pending.input);
      Globals.#pendingWorldTimeNotification = null;
    } catch (cause) {
      const error = new Error(`World time ${pending.input.operationVersion} committed, but its context notification failed: ${cause.message}`, { cause });
      error.committedOperationId = pending.input.operationId;
      throw error;
    }
    return true;
  }

  static #commitWorldConditions(mutator) {
    if (!Globals.contextPublicationReady) return mutator();
    Globals.retryWorldTimeContextNotification();
    const before = JSON.stringify({ worldTime: Globals.worldTime,
      calendarDefinition: Globals.calendarDefinition });
    const input = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: 'world_time', operationVersion: String(Globals.#worldTimeContextVersion + 1),
      changes: [{ type: 'entity', projection: 'world', id: 'current', set: [
        { path: 'time', value: 'changed' }, { path: 'date', value: 'changed' },
        { path: 'season', value: 'changed' }, { path: 'weather', value: 'changed' }
      ] }, Globals.currentVehicleContextChange()] };
    if (Globals.currentPlayer?.id) input.changes.push({ type: 'entity', projection: 'rights',
      id: Globals.currentPlayer.id, set: [{ path: 'repeatableFavors', value: [] }] });
    const capture = Globals.captureContextBeforeChange(input);
    let result;
    let mutationError = null;
    try { result = mutator(); }
    catch (error) { mutationError = error; }
    const changed = JSON.stringify({ worldTime: Globals.worldTime,
      calendarDefinition: Globals.calendarDefinition }) !== before;
    if (changed) {
      try { input.changes[1] = Globals.currentVehicleContextChange(); }
      catch (error) {
        input.changes.splice(1, 1);
        mutationError = mutationError
          ? new AggregateError([mutationError, error], 'World conditions committed, but final vehicle state was invalid.', { cause: mutationError })
          : error;
      }
      Globals.#worldTimeContextVersion++;
      Globals.#pendingWorldTimeNotification = { input, capture };
      try { Globals.retryWorldTimeContextNotification(); }
      catch (error) { mutationError = mutationError
        ? new AggregateError([mutationError, error], 'World conditions changed, but mutation and context publication failed.', { cause: mutationError })
        : error; }
    } else Globals.releaseContextBeforeChange(capture);
    if (mutationError) throw mutationError;
    return result;
  }

  /** Replay a committed native stage after publication or capture cleanup failed. */
  static retryStagedContextUpdates({ runtimeGeneration, operationId, operationVersion } = {}) {
    if (!Globals.#turnPromptContext || runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
      throw new Error('Staged context replay belongs to a replaced or missing world runtime.');
    }
    const key = JSON.stringify([runtimeGeneration, operationId, operationVersion]);
    const pending = Globals.#pendingStagedContextUpdates.get(key);
    if (!pending) return null;
    if (!pending.published && pending.changes.length) {
      try {
        Globals.appendContextUpdate({ runtimeGeneration, operationId, operationVersion,
          changes: pending.changes });
        pending.published = true;
      } catch (cause) {
        const error = new Error(`Native operation ${operationId} committed, but its context publication retry failed: ${cause.message}`, { cause });
        error.committedOperationId = operationId;
        error.operationVersion = operationVersion;
        throw error;
      }
    }
    try {
      if (pending.captured && !pending.released) {
        Globals.releaseContextBefore({ operationId, operationVersion });
        pending.released = true;
      }
    } catch (cause) {
      const error = new Error(`Native operation ${operationId} committed, but its context before-capture cleanup failed: ${cause.message}`, { cause });
      error.committedOperationId = operationId;
      error.operationVersion = operationVersion;
      throw error;
    }
    try {
      Globals.#runStagedContextCommitCallbacks(pending);
    } catch (cause) {
      const error = new Error(`Native operation ${operationId} committed, but its postcommit callback failed: ${cause.message}`, { cause });
      error.committedOperationId = operationId;
      error.operationVersion = operationVersion;
      throw error;
    }
    Globals.#turnPromptContext.releaseOperationReceipts([operationId]);
    Globals.#pendingStagedContextUpdates.delete(key);
    return pending.result;
  }

  /** Flush only native stages whose world mutation already committed. */
  static retryPendingContextStages() {
    if (!Globals.#turnPromptContext) throw new Error('Pending context stages require an installed world runtime.');
    let retried = 0;
    for (const key of [...Globals.#pendingStagedContextUpdates.keys()]) {
      const [runtimeGeneration, operationId, operationVersion] = JSON.parse(key);
      Globals.retryStagedContextUpdates({ runtimeGeneration, operationId, operationVersion });
      retried++;
    }
    return retried;
  }

  /** Launch a native continuation only after the surrounding context stage commits. */
  static deferUntilContextCommit(callback) {
    if (typeof callback !== 'function') throw new TypeError('Context postcommit continuation must be a function.');
    const stage = Globals.#contextUpdateStage.getStore();
    if (stage?.active) {
      if (!Globals.#turnPromptContext || stage.runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
        throw new Error('Context postcommit continuation belongs to a replaced world runtime.');
      }
      stage.postCommitCallbacks.push(callback);
      return;
    }
    const result = callback();
    if (result && typeof result.then === 'function') {
      throw new TypeError('Context postcommit continuation must be synchronous; launch and handle asynchronous work inside it.');
    }
    return result;
  }

  /** Undo transient notification bookkeeping if its existing native stage rolls back. */
  static registerContextRollback(callback) {
    if (typeof callback !== 'function') throw new TypeError('Context rollback continuation must be a function.');
    const stage = Globals.#contextUpdateStage.getStore();
    if (!stage?.active) return false;
    if (!Globals.#turnPromptContext || stage.runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
      throw new Error('Context rollback continuation belongs to a replaced world runtime.');
    }
    stage.rollbackCallbacks.push(callback);
    return true;
  }

  static #runContextRollbackCallbacks(stage, start = 0) {
    const errors = [];
    for (const callback of stage.rollbackCallbacks.splice(start).reverse()) {
      try {
        const result = callback();
        if (result && typeof result.then === 'function') throw new TypeError('Context rollback continuation must be synchronous.');
      } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Context rollback bookkeeping failed.', { cause: errors[0] });
  }

  static #runStagedContextCommitCallbacks(pending) {
    const callbacks = pending.postCommitCallbacks || [];
    while (pending.nextPostCommitCallback < callbacks.length) {
      const callback = callbacks[pending.nextPostCommitCallback++];
      const result = callback();
      if (result && typeof result.then === 'function') {
        throw new TypeError('Context postcommit continuation must be synchronous; launch and handle asynchronous work inside it.');
      }
    }
  }

  /** Stage notifications only within an existing native atomic rollback boundary. */
  static withStagedContextUpdates({ runtimeGeneration, operationId, operationVersion, changes = [] } = {}, callback) {
    if (typeof callback !== 'function') throw new TypeError('withStagedContextUpdates requires a callback.');
    if (!Globals.#turnPromptContext || runtimeGeneration !== Globals.#turnPromptContext.runtimeGeneration) {
      throw new Error('Context update staging belongs to a replaced or missing world runtime.');
    }
    if (!Globals.contextPublicationReady) throw new Error('Context update staging cannot run before native base projection is coherent.');
    if (typeof operationId !== 'string' || !operationId.trim()
      || typeof operationVersion !== 'string' || !operationVersion.trim()) {
      throw new TypeError('Context update staging needs a stable native operationId and operationVersion.');
    }
    if (!Array.isArray(changes)) throw new TypeError('Context update staging before-changes must be a list.');
    const pendingKey = JSON.stringify([runtimeGeneration, operationId, operationVersion]);
    if (Globals.#pendingStagedContextUpdates.has(pendingKey)) {
      return Globals.retryStagedContextUpdates({ runtimeGeneration, operationId, operationVersion });
    }
    for (const pending of Globals.#pendingStagedContextUpdates.values()) {
      if (pending.operationId === operationId) {
        throw new Error(`Native operation ${operationId} has a committed context notification awaiting replay; retry its exact version before another mutation.`);
      }
    }
    const parent = Globals.#contextUpdateStage.getStore();
    if (parent?.active) {
      if (parent.runtimeGeneration !== runtimeGeneration) throw new Error('Nested context update staging belongs to another runtime.');
      if (changes.length) {
        Globals.captureContextBefore({ operationId: parent.operationId,
          operationVersion: parent.operationVersion, changes });
        parent.captured = true;
      }
      const start = parent.changes.length;
      const callbackStart = parent.postCommitCallbacks.length;
      const rollbackStart = parent.rollbackCallbacks.length;
      const rollback = error => {
        parent.changes.length = start;
        parent.postCommitCallbacks.length = callbackStart;
        try { Globals.#runContextRollbackCallbacks(parent, rollbackStart); }
        catch (undoError) { throw new AggregateError([error, undoError], 'Native mutation and context rollback bookkeeping failed.', { cause: error }); }
        throw error;
      };
      try {
        const result = callback();
        return result && typeof result.then === 'function'
          ? Promise.resolve(result).catch(rollback)
          : result;
      } catch (error) { return rollback(error); }
    }
    const stage = { active: true, runtimeGeneration, operationId, operationVersion,
      changes: [], captured: false, released: false, postCommitCallbacks: [], rollbackCallbacks: [] };
    if (changes.length) {
      if (typeof Globals.captureContextBefore !== 'function'
        || typeof Globals.releaseContextBefore !== 'function') {
        throw new Error('Native context projection before-capture is unavailable.');
      }
      Globals.captureContextBefore({ operationId, operationVersion, changes });
      stage.captured = true;
    }
    const releaseBefore = () => {
      if (stage.captured && !stage.released) {
        Globals.releaseContextBefore({ operationId, operationVersion });
        stage.released = true;
      }
    };
    const finish = result => {
      stage.active = false;
      stage.rollbackCallbacks.length = 0;
      const pending = { runtimeGeneration, operationId, operationVersion,
        changes: [...stage.changes], captured: stage.captured, published: false,
        released: !stage.captured, postCommitCallbacks: [...stage.postCommitCallbacks],
        nextPostCommitCallback: 0, result };
      try {
        if (stage.changes.length) {
          Globals.appendContextUpdate({ runtimeGeneration, operationId, operationVersion, changes: stage.changes });
        }
        pending.published = true;
        releaseBefore();
        pending.released = true;
        Globals.#runStagedContextCommitCallbacks(pending);
        Globals.#turnPromptContext.releaseOperationReceipts([operationId]);
      } catch (cause) {
        Globals.#pendingStagedContextUpdates.set(pendingKey, pending);
        const error = new Error(`Native operation ${operationId} committed, but its context publication, cleanup or postcommit continuation failed: ${cause.message}`, { cause });
        error.committedOperationId = operationId;
        error.operationVersion = operationVersion;
        throw error;
      }
      return result;
    };
    const fail = error => {
      stage.active = false;
      stage.changes.length = 0;
      stage.postCommitCallbacks.length = 0;
      const errors = [error];
      try { Globals.#runContextRollbackCallbacks(stage); } catch (undoError) { errors.push(undoError); }
      try { releaseBefore(); } catch (releaseError) { errors.push(releaseError); }
      if (errors.length > 1) throw new AggregateError(errors, 'Native mutation failed and context rollback bookkeeping or cleanup failed.', { cause: error });
      throw error;
    };
    return Globals.#contextUpdateStage.run(stage, () => {
      let result;
      try {
        result = callback();
      } catch (error) { return fail(error); }
      return result && typeof result.then === 'function'
        ? Promise.resolve(result).then(finish, fail)
        : finish(result);
    });
  }

  /**
   * Directory for prompt logs, error logs and timing/stat files.
   * Normally <baseDir>/logs. Under the Node test runner, when baseDir still
   * points at the real install (or is unset), a private per-process temp
   * directory is used so tests never write to, rotate or delete real game logs.
   * Tests that set their own baseDir keep using <baseDir>/logs.
   */
  static getLogDirectory() {
    const baseDir = path.resolve(Globals.baseDir || process.cwd());
    if (process.env.NODE_TEST_CONTEXT && baseDir === path.resolve(__dirname)) {
      if (!Globals.#testLogDirectory) {
        Globals.#testLogDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-rpg-test-logs-'));
        process.once('exit', () => {
          try { fs.rmSync(Globals.#testLogDirectory, { recursive: true, force: true }); } catch (_) { /* best effort */ }
        });
      }
      return Globals.#testLogDirectory;
    }
    return path.join(baseDir, 'logs');
  }

  static retryPendingFactionHousekeepingContext() {
    if (!Globals.#pendingFactionContextCommit) return;
    Globals.#pendingFactionContextCommit();
    Globals.#pendingFactionContextCommit = null;
  }

  static setFactionHousekeepingState(value) {
    const next = normalizeFactionHousekeepingState(value);
    Globals.retryPendingFactionHousekeepingContext();
    let commit = null;
    if (Globals.contextPublicationReady) {
      if (typeof Globals.prepareFactionHousekeepingContext !== 'function') {
        throw new Error('Faction housekeeping publication requires its native context adapter.');
      }
      commit = Globals.prepareFactionHousekeepingContext(Globals.factionHousekeepingState, next);
    }
    Globals.factionHousekeepingState = next;
    if (commit) {
      Globals.#pendingFactionContextCommit = commit;
      try {
        Globals.retryPendingFactionHousekeepingContext();
      } catch (cause) {
        throw new FactionHousekeepingPublicationError(cause);
      }
    }
  }

  static getFactionHousekeepingState() {
    return normalizeFactionHousekeepingState(Globals.factionHousekeepingState);
  }

  /** The canonical faction deletion owner captures and publishes the plan removal alongside entity removal. */
  static retireFactionHousekeepingRecords(factionId) {
    Globals.factionHousekeepingState = retainFactionHousekeepingRecords(
      Globals.getFactionHousekeepingState(), id => id !== factionId
    );
  }

  static #hashString(value) {
    const source = typeof value === 'string' ? value : String(value ?? '');
    let hash = 0;
    for (let i = 0; i < source.length; i += 1) {
      hash = ((hash << 5) - hash) + source.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  static #deepClone(value) {
    if (value === undefined) {
      return undefined;
    }
    return JSON.parse(JSON.stringify(value));
  }

  static #normalizePlotAnalysisText(value, label) {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value !== 'string') {
      throw new Error(`Plot analysis ${label} must be a string when provided.`);
    }
    return value;
  }

  static #normalizePlotAnalysisThreads(value) {
    if (value === null || value === undefined) {
      return undefined;
    }
    if (!Array.isArray(value)) {
      throw new Error('Plot analysis plotThreads must be an array when provided.');
    }
    return value
      .map((entry, index) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new Error(`Plot analysis plotThreads[${index}] must be an object.`);
        }
        const description = Globals.#normalizePlotAnalysisText(entry.description, `plotThreads[${index}].description`);
        if (!description || !description.trim()) {
          return null;
        }
        return {
          description: description.trim(),
          isCurrentFocus: entry.isCurrentFocus === true,
          ...(entry.pinned === true ? { pinned: true } : {}),
          ...(entry.source === 'main-quest' ? { source: 'main-quest' } : {})
        };
      })
      .filter(Boolean);
  }

  static #normalizePlotAnalysisComplications(value) {
    if (value === null || value === undefined) {
      return undefined;
    }
    if (!Array.isArray(value)) {
      throw new Error('Plot analysis currentPlotComplications must be an array when provided.');
    }
    return value
      .map((entry, index) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new Error(`Plot analysis currentPlotComplications[${index}] must be an object.`);
        }
        const description = Globals.#normalizePlotAnalysisText(entry.description, `currentPlotComplications[${index}].description`);
        if (!description || !description.trim()) {
          return null;
        }
        return {
          description: description.trim()
        };
      })
      .filter(Boolean);
  }

  static #normalizePlotAnalysis(value) {
    if (value === null || value === undefined) {
      return null;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Plot analysis must be an object or null.');
    }

    const normalized = {};
    const stringFields = [
      'raw',
      'updatedAt',
      'startedAt',
      'completedAt',
      'sourceRequestId',
      'locationId',
      'parseError'
    ];
    for (const field of stringFields) {
      if (!Object.prototype.hasOwnProperty.call(value, field)) {
        continue;
      }
      const text = Globals.#normalizePlotAnalysisText(value[field], field);
      if (text !== null) {
        normalized[field] = text;
      }
    }

    if (Object.prototype.hasOwnProperty.call(value, 'sequence')) {
      const sequence = Number(value.sequence);
      if (!Number.isFinite(sequence) || !Number.isInteger(sequence) || sequence < 0) {
        throw new Error('Plot analysis sequence must be a non-negative integer when provided.');
      }
      normalized.sequence = sequence;
    }

    const plotThreads = Globals.#normalizePlotAnalysisThreads(value.plotThreads);
    if (plotThreads !== undefined) {
      normalized.plotThreads = plotThreads;
    }

    const complications = Globals.#normalizePlotAnalysisComplications(value.currentPlotComplications);
    if (complications !== undefined) {
      normalized.currentPlotComplications = complications;
    }

    return normalized;
  }

  static getTimeConfig() {
    const source = Globals.config?.time;
    if (source !== undefined && source !== null && typeof source !== 'object') {
      throw new Error('time config must be an object when provided.');
    }

    const cycleLengthMinutesRaw = source?.cycleLengthMinutes ?? 1440;
    const cycleLengthMinutes = Number(cycleLengthMinutesRaw);
    if (!Number.isFinite(cycleLengthMinutes) || cycleLengthMinutes <= 0) {
      throw new Error('time.cycleLengthMinutes must be a positive number.');
    }

    const tickMinutesRaw = source?.tickMinutes ?? 15;
    const tickMinutes = Number(tickMinutesRaw);
    if (!Number.isFinite(tickMinutes) || tickMinutes <= 0) {
      throw new Error('time.tickMinutes must be a positive number.');
    }

    const defaultBoundaries = {
      dawn: 360,
      day: 480,
      dusk: 1080,
      night: 1200
    };
    const boundarySource = source?.segmentBoundaries ?? defaultBoundaries;
    if (!boundarySource || typeof boundarySource !== 'object' || Array.isArray(boundarySource)) {
      throw new Error('time.segmentBoundaries must be an object mapping segment names to minute offsets.');
    }

    const boundaries = [];
    const seen = new Set();
    for (const [rawName, rawMinute] of Object.entries(boundarySource)) {
      if (typeof rawName !== 'string' || !rawName.trim()) {
        throw new Error('time.segmentBoundaries contains an empty segment name.');
      }
      const name = rawName.trim();
      const key = name.toLowerCase();
      if (seen.has(key)) {
        throw new Error(`time.segmentBoundaries contains duplicate segment name "${name}".`);
      }
      seen.add(key);

      const minuteValue = Number(rawMinute);
      if (!Number.isFinite(minuteValue) || minuteValue < 0 || minuteValue >= cycleLengthMinutes) {
        throw new Error(`time.segmentBoundaries.${name} must be a number between 0 and cycleLengthMinutes - 1.`);
      }

      boundaries.push({
        name,
        startMinute: minuteValue,
        startHour: minuteValue / 60
      });
    }

    if (!boundaries.length) {
      throw new Error('time.segmentBoundaries must define at least one segment.');
    }

    boundaries.sort((a, b) => a.startMinute - b.startMinute);

    return {
      cycleLengthMinutes,
      cycleLengthHours: cycleLengthMinutes / 60,
      tickMinutes,
      tickHours: tickMinutes / 60,
      segmentBoundaries: boundaries
    };
  }

  static #normalizeSeasonTimeDescriptions(timeDescriptions, { seasonName = null, seasonIndex = null } = {}) {
    if (timeDescriptions === null || timeDescriptions === undefined) {
      return [];
    }
    if (!Array.isArray(timeDescriptions)) {
      const label = seasonName || `#${Number(seasonIndex) + 1}`;
      throw new Error(`Calendar season ${label} timeDescriptions must be an array.`);
    }

    const normalized = [];
    const seenTimes = new Set();
    for (let index = 0; index < timeDescriptions.length; index += 1) {
      const entry = timeDescriptions[index];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        const label = seasonName || `#${Number(seasonIndex) + 1}`;
        throw new Error(`Calendar season ${label} timeDescription ${index + 1} must be an object.`);
      }
      const rawTimeOfDay = Number(entry.timeOfDay);
      if (!Number.isFinite(rawTimeOfDay) || rawTimeOfDay < 0) {
        const label = seasonName || `#${Number(seasonIndex) + 1}`;
        throw new Error(`Calendar season ${label} timeDescription ${index + 1} has invalid timeOfDay.`);
      }
      const description = typeof entry.description === 'string' ? entry.description.trim() : '';
      if (!description) {
        const label = seasonName || `#${Number(seasonIndex) + 1}`;
        throw new Error(`Calendar season ${label} timeDescription ${index + 1} is missing a description.`);
      }

      const timeOfDay = Number(rawTimeOfDay.toFixed(4));
      const dedupeKey = String(timeOfDay);
      if (seenTimes.has(dedupeKey)) {
        const label = seasonName || `#${Number(seasonIndex) + 1}`;
        throw new Error(`Calendar season ${label} has duplicate timeDescriptions for timeOfDay ${timeOfDay}.`);
      }
      seenTimes.add(dedupeKey);
      normalized.push({ timeOfDay, description });
    }

    normalized.sort((a, b) => a.timeOfDay - b.timeOfDay);
    return normalized;
  }

  static #normalizeCalendarDefinition(definition) {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      throw new Error('Calendar definition must be an object.');
    }

    const yearName = typeof definition.yearName === 'string' && definition.yearName.trim()
      ? definition.yearName.trim()
      : 'Common Reckoning';

    if (!Array.isArray(definition.months) || !definition.months.length) {
      throw new Error('Calendar definition must include at least one month.');
    }
    const months = definition.months.map((month, index) => {
      if (!month || typeof month !== 'object' || Array.isArray(month)) {
        throw new Error(`Calendar month ${index + 1} must be an object.`);
      }
      const name = typeof month.name === 'string' && month.name.trim()
        ? month.name.trim()
        : null;
      if (!name) {
        throw new Error(`Calendar month ${index + 1} is missing a name.`);
      }
      const lengthDays = Number(month.lengthDays);
      if (!Number.isFinite(lengthDays) || lengthDays <= 0 || !Number.isInteger(lengthDays)) {
        throw new Error(`Calendar month "${name}" must have a positive integer lengthDays.`);
      }
      const seasonName = typeof month.seasonName === 'string' && month.seasonName.trim()
        ? month.seasonName.trim()
        : null;
      return { name, lengthDays, seasonName };
    });

    if (!Array.isArray(definition.weekdays) || !definition.weekdays.length) {
      throw new Error('Calendar definition must include at least one weekday.');
    }
    const weekdays = definition.weekdays.map((weekday, index) => {
      if (typeof weekday !== 'string' || !weekday.trim()) {
        throw new Error(`Calendar weekday ${index + 1} must be a non-empty string.`);
      }
      return weekday.trim();
    });

    let seasons = [];
    if (Array.isArray(definition.seasons) && definition.seasons.length) {
      seasons = definition.seasons.map((season, index) => {
        if (!season || typeof season !== 'object' || Array.isArray(season)) {
          throw new Error(`Calendar season ${index + 1} must be an object.`);
        }
        const name = typeof season.name === 'string' && season.name.trim()
          ? season.name.trim()
          : null;
        if (!name) {
          throw new Error(`Calendar season ${index + 1} is missing a name.`);
        }
        const startMonth = typeof season.startMonth === 'string' && season.startMonth.trim()
          ? season.startMonth.trim()
          : null;
        const startDay = Number.isFinite(Number(season.startDay))
          ? Number(season.startDay)
          : 1;
        const dayLengthMinutes = Number.isFinite(Number(season.dayLengthMinutes))
          ? Number(season.dayLengthMinutes)
          : null;
        const description = typeof season.description === 'string' && season.description.trim()
          ? season.description.trim()
          : null;
        const vegetationDescription = typeof season.vegetationDescription === 'string' && season.vegetationDescription.trim()
          ? season.vegetationDescription.trim()
          : null;
        const interiorDescription = typeof season.interiorDescription === 'string' && season.interiorDescription.trim()
          ? season.interiorDescription.trim()
          : null;
        const timeDescriptions = Globals.#normalizeSeasonTimeDescriptions(season.timeDescriptions, {
          seasonName: name,
          seasonIndex: index
        });
        return {
          name,
          description,
          vegetationDescription,
          interiorDescription,
          startMonth,
          startDay,
          dayLengthMinutes,
          timeDescriptions
        };
      });
    } else {
      const seasonNames = Array.from(new Set(months.map(month => month.seasonName).filter(Boolean)));
      seasons = seasonNames.map(name => ({
        name,
        description: null,
        vegetationDescription: null,
        interiorDescription: null,
        startMonth: months.find(month => month.seasonName === name)?.name || null,
        startDay: 1,
        dayLengthMinutes: null,
        timeDescriptions: []
      }));
    }

    const holidays = Array.isArray(definition.holidays)
      ? definition.holidays
        .map((holiday) => {
          if (!holiday || typeof holiday !== 'object' || Array.isArray(holiday)) {
            return null;
          }
          const name = typeof holiday.name === 'string' && holiday.name.trim()
            ? holiday.name.trim()
            : null;
          if (!name) {
            return null;
          }
          const month = typeof holiday.month === 'string' && holiday.month.trim()
            ? holiday.month.trim()
            : null;
          const day = Number.isFinite(Number(holiday.day)) ? Number(holiday.day) : null;
          const description = typeof holiday.description === 'string' && holiday.description.trim()
            ? holiday.description.trim()
            : null;
          return {
            name,
            description,
            month,
            day
          };
        })
        .filter(Boolean)
      : [];

    return {
      yearName,
      months,
      weekdays,
      seasons,
      holidays
    };
  }

  static normalizeCalendarDefinition(definition) {
    return Globals.#normalizeCalendarDefinition(Globals.#deepClone(definition));
  }

  static generateCalendarDefinition({ settingName = null } = {}) {
    const monthNames = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December'
    ];
    const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const monthSeasons = [
      'Winter', 'Winter', 'Spring',
      'Spring', 'Spring', 'Summer',
      'Summer', 'Summer', 'Autumn',
      'Autumn', 'Autumn', 'Winter'
    ];

    const months = monthNames.map((name, index) => ({
      name,
      lengthDays: monthLengths[index],
      seasonName: monthSeasons[index]
    }));

    const calendar = {
      yearName: 'Common Era',
      months,
      weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      seasons: [
        {
          name: 'Winter',
          description: 'Cold weather, long nights, and quieter roads as people stay close to shelter and heat.',
          vegetationDescription: 'Small plants die back or lie dormant, and deciduous trees stand bare against the landscape. Evergreens keep their dark foliage, while snow or frost exposes the structure of hedges and branches.',
          interiorDescription: 'Use warm artificial light, heavier textiles, closed shutters, and active hearths or heaters where they already fit the room. Show cold only through existing windows, entrances, winter clothing, or plausible tracked-in residue without opening the interior to the outdoors.',
          startMonth: 'December',
          startDay: 1,
          dayLengthMinutes: null,
          timeDescriptions: [
            { timeOfDay: 0, description: 'Deep night with minimal natural light.' },
            { timeOfDay: 7, description: 'Muted dawn light begins to lift the darkness.' },
            { timeOfDay: 9, description: 'Cold daylight with clear visibility.' },
            { timeOfDay: 17, description: 'Late afternoon light fades quickly.' },
            { timeOfDay: 19, description: 'Night returns with poor visibility.' }
          ]
        },
        {
          name: 'Spring',
          description: 'Mild rain, fresh growth, and renewed travel as markets and communities become busier.',
          vegetationDescription: 'Fresh shoots and wildflowers return as grass, shrubs, and deciduous trees leaf out. Damp ground supports new growth, making verges and fields look greener and fuller each week.',
          interiorDescription: 'Use clearer daylight through existing openings, lighter fabrics, and signs of airing or spring cleaning that fit the established room. Keep rain and new growth outside unless an existing window, doorway, or indoor planting already makes them visible.',
          startMonth: 'March',
          startDay: 1,
          dayLengthMinutes: null,
          timeDescriptions: [
            { timeOfDay: 0, description: 'Nighttime conditions with limited natural light.' },
            { timeOfDay: 6, description: 'Early dawn as the sky brightens.' },
            { timeOfDay: 8, description: 'Bright daytime light with good visibility.' },
            { timeOfDay: 18, description: 'Evening light is fading toward dusk.' },
            { timeOfDay: 20, description: 'Night settles in and visibility drops.' }
          ]
        },
        {
          name: 'Summer',
          description: 'Warm to hot days, high activity, and long daylight hours favorable to travel and work.',
          vegetationDescription: 'Trees and grasses are fully leafed and dense, with flowering plants or ripening crops at their height. Prolonged heat may dry exposed ground, but shaded growth remains lush.',
          interiorDescription: 'Use strong daylight through existing openings, lighter textiles, ventilation, and a warmer interior color balance where appropriate. Keep the space enclosed and do not add outdoor vegetation, sky, or weather that the source does not already show.',
          startMonth: 'June',
          startDay: 1,
          dayLengthMinutes: null,
          timeDescriptions: [
            { timeOfDay: 0, description: 'Short midsummer night with low visibility.' },
            { timeOfDay: 5, description: 'Early dawn light spreads across the horizon.' },
            { timeOfDay: 7, description: 'Strong daylight with excellent visibility.' },
            { timeOfDay: 19, description: 'Long evening light starts to soften.' },
            { timeOfDay: 21, description: 'Late twilight transitions into night.' }
          ]
        },
        {
          name: 'Autumn',
          description: 'Cooling air, harvest routines, and shorter days as settlements prepare for winter.',
          vegetationDescription: 'Deciduous foliage turns color and thins, while seed heads, fallen leaves, and harvested fields become more visible. Late flowers fade and groundcover loses some of its summer fullness.',
          interiorDescription: 'Use softer shortening daylight, warmer lamps, thicker textiles, and setting-appropriate stored goods or autumn decor without changing the room layout. Keep fallen leaves, bare trees, sky, and outdoor weather outside unless the source already provides a visible opening.',
          startMonth: 'September',
          startDay: 1,
          dayLengthMinutes: null,
          timeDescriptions: [
            { timeOfDay: 0, description: 'Dark overnight conditions with low visibility.' },
            { timeOfDay: 6.5, description: 'Cool dawn light grows across the landscape.' },
            { timeOfDay: 8.5, description: 'Clear daytime light suitable for travel and work.' },
            { timeOfDay: 17.5, description: 'Dusk arrives as daylight recedes.' },
            { timeOfDay: 19.5, description: 'Nightfall with reduced natural visibility.' }
          ]
        }
      ],
      holidays: [
        {
          name: 'New Year\'s Day',
          description: 'The first day of the year, marked by resolutions, public gatherings, and ceremonial toasts.',
          month: 'January',
          day: 1
        },
        {
          name: 'Deep Winter Vigil',
          description: 'A night of lanterns and shared fires held to endure the harshest stretch of winter.',
          month: 'January',
          day: 20
        },
        {
          name: 'Vernal Eve',
          description: 'A celebration of spring\'s arrival with planting rites and bright decorations.',
          month: 'March',
          day: 20
        },
        {
          name: 'Founders\' Day',
          description: 'Communities honor their origins with speeches, local histories, and civic festivals.',
          month: 'April',
          day: 15
        },
        {
          name: 'Midspring Fair',
          description: 'Trade stalls, games, and performances draw crowds for a week of commerce and leisure.',
          month: 'May',
          day: 1
        },
        {
          name: 'High Sun Festival',
          description: 'The longest-day celebration features outdoor feasts, competitions, and music.',
          month: 'June',
          day: 21
        },
        {
          name: 'Harvest Oath',
          description: 'Farmers and merchants mark the main harvest with vows, contracts, and gratitude rites.',
          month: 'September',
          day: 22
        },
        {
          name: 'Remembering Night',
          description: 'People honor the dead and absent with quiet offerings, stories, and candlelit walks.',
          month: 'October',
          day: 31
        },
        {
          name: 'First Frost Market',
          description: 'A seasonal market opens as cold weather settles in, focusing on storage goods and winter wares.',
          month: 'November',
          day: 15
        },
        {
          name: 'Year\'s End',
          description: 'The final day of the year is kept with reflection, debts settled, and midnight celebrations.',
          month: 'December',
          day: 31
        }
      ]
    };

    return Globals.#normalizeCalendarDefinition(calendar);
  }

  static #resolveDefaultStartMinute() {
    const timeConfig = Globals.getTimeConfig();
    const daySegment = timeConfig.segmentBoundaries.find(
      segment => segment.name.trim().toLowerCase() === 'day'
    );
    return daySegment ? daySegment.startMinute : timeConfig.segmentBoundaries[0].startMinute;
  }

  static #normalizeWorldTime(value, { allowNull = false } = {}) {
    if (value === null || value === undefined) {
      if (allowNull) {
        return null;
      }
      throw new Error('World time must be provided.');
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('World time must be an object.');
    }

    const rawDayIndex = Number(value.dayIndex);
    if (!Number.isFinite(rawDayIndex) || rawDayIndex < 0) {
      throw new Error('worldTime.dayIndex must be a non-negative number.');
    }

    const hasTimeMinutes = Object.prototype.hasOwnProperty.call(value, 'timeMinutes');
    const hasTimeHours = Object.prototype.hasOwnProperty.call(value, 'timeHours');
    if (!hasTimeMinutes && !hasTimeHours) {
      throw new Error('worldTime must include timeMinutes.');
    }

    let rawTimeMinutes = null;
    if (hasTimeMinutes) {
      rawTimeMinutes = Number(value.timeMinutes);
      if (!Number.isFinite(rawTimeMinutes) || rawTimeMinutes < 0) {
        throw new Error('worldTime.timeMinutes must be a non-negative number.');
      }
    } else {
      const rawTimeHours = Number(value.timeHours);
      if (!Number.isFinite(rawTimeHours) || rawTimeHours < 0) {
        throw new Error('worldTime.timeHours must be a non-negative number.');
      }
      rawTimeMinutes = Math.round(rawTimeHours * 60);
    }

    const timeConfig = Globals.getTimeConfig();
    const cycleLengthMinutes = timeConfig.cycleLengthMinutes;
    const totalMinutes = Math.round((rawDayIndex * cycleLengthMinutes) + rawTimeMinutes);
    const normalizedDayIndex = Math.floor(totalMinutes / cycleLengthMinutes);
    const normalizedTimeMinutes = totalMinutes - (normalizedDayIndex * cycleLengthMinutes);

    return {
      dayIndex: normalizedDayIndex,
      timeMinutes: normalizedTimeMinutes
    };
  }

  static ensureWorldTimeInitialized({ settingName = null } = {}) {
    if (!Globals.calendarDefinition) {
      Globals.calendarDefinition = Globals.generateCalendarDefinition({ settingName });
    } else {
      Globals.calendarDefinition = Globals.#normalizeCalendarDefinition(Globals.calendarDefinition);
    }

    if (!Globals.worldTime) {
      Globals.worldTime = {
        dayIndex: 0,
        timeMinutes: Globals.#resolveDefaultStartMinute()
      };
    } else {
      Globals.worldTime = Globals.#normalizeWorldTime(Globals.worldTime);
    }

    return Globals.getWorldTimeContext({ skipEnsure: true });
  }

  static resetWorldTime({ settingName = null, calendarDefinition = null } = {}) {
    const normalizedCalendar = calendarDefinition !== null && calendarDefinition !== undefined
      ? Globals.#normalizeCalendarDefinition(calendarDefinition)
      : Globals.generateCalendarDefinition({ settingName });
    return Globals.#commitWorldConditions(() => {
      Globals.calendarDefinition = normalizedCalendar;
      Globals.worldTime = {
        dayIndex: 0,
        timeMinutes: Globals.#resolveDefaultStartMinute()
      };
      Globals.syncWorldTimeToPlayer();
      return Globals.getWorldTimeContext();
    });
  }

  static hydrateWorldTime({
    worldTime = null,
    calendarDefinition = null,
    settingName = null
  } = {}) {
    if (calendarDefinition !== null && calendarDefinition !== undefined) {
      Globals.calendarDefinition = Globals.#normalizeCalendarDefinition(calendarDefinition);
    } else if (!Globals.calendarDefinition) {
      Globals.calendarDefinition = Globals.generateCalendarDefinition({ settingName });
    } else {
      Globals.calendarDefinition = Globals.#normalizeCalendarDefinition(Globals.calendarDefinition);
    }

    if (worldTime !== null && worldTime !== undefined) {
      Globals.worldTime = Globals.#normalizeWorldTime(worldTime);
    } else if (!Globals.worldTime) {
      Globals.worldTime = {
        dayIndex: 0,
        timeMinutes: Globals.#resolveDefaultStartMinute()
      };
    } else {
      Globals.worldTime = Globals.#normalizeWorldTime(Globals.worldTime);
    }

    Globals.syncWorldTimeToPlayer();
    return Globals.getWorldTimeContext();
  }

  static setCalendarDefinition(calendarDefinition) {
    const normalizedCalendarDefinition = Globals.#normalizeCalendarDefinition(calendarDefinition);
    const normalizedWorldTime = Globals.worldTime
      ? Globals.#normalizeWorldTime(Globals.worldTime)
      : {
        dayIndex: 0,
        timeMinutes: Globals.#resolveDefaultStartMinute()
      };

    return Globals.#commitWorldConditions(() => {
      Globals.calendarDefinition = normalizedCalendarDefinition;
      Globals.worldTime = normalizedWorldTime;
      Globals.syncWorldTimeToPlayer();
      return Globals.getSerializedCalendarDefinition();
    });
  }

  static getSerializedWorldTime() {
    Globals.ensureWorldTimeInitialized();
    return Globals.#deepClone(Globals.worldTime);
  }

  static getSerializedCalendarDefinition() {
    Globals.ensureWorldTimeInitialized();
    return Globals.#deepClone(Globals.calendarDefinition);
  }

  static getTotalWorldMinutes() {
    Globals.ensureWorldTimeInitialized();
    const timeConfig = Globals.getTimeConfig();
    return Globals.worldTime.dayIndex * timeConfig.cycleLengthMinutes + Globals.worldTime.timeMinutes;
  }

  static getTotalWorldHours() {
    return Globals.getTotalWorldMinutes() / 60;
  }

  static syncWorldTimeToPlayer(player = Globals.currentPlayer) {
    if (!player || typeof player !== 'object') {
      return;
    }
    if (typeof player.isNPC === 'boolean' && player.isNPC) {
      return;
    }
    if (typeof player.elapsedTime === 'number' || typeof player.elapsedTime === 'undefined') {
      player.elapsedTime = Globals.getTotalWorldMinutes();
    }
  }

  static getCalendarDayIndex({
    monthNumber,
    dayOfMonth,
    calendarDefinition = null
  } = {}) {
    let calendar = null;
    if (calendarDefinition === null || calendarDefinition === undefined) {
      Globals.ensureWorldTimeInitialized();
      calendar = Globals.calendarDefinition;
    } else {
      calendar = Globals.#normalizeCalendarDefinition(calendarDefinition);
    }
    const parsedMonthNumber = Number(monthNumber);
    if (!Number.isInteger(parsedMonthNumber) || parsedMonthNumber < 1) {
      throw new Error('monthNumber must be a positive integer.');
    }
    if (parsedMonthNumber > calendar.months.length) {
      throw new Error(`monthNumber must be between 1 and ${calendar.months.length}.`);
    }

    const parsedDayOfMonth = Number(dayOfMonth);
    if (!Number.isInteger(parsedDayOfMonth) || parsedDayOfMonth < 1) {
      throw new Error('dayOfMonth must be a positive integer.');
    }
    const selectedMonth = calendar.months[parsedMonthNumber - 1];
    if (parsedDayOfMonth > selectedMonth.lengthDays) {
      throw new Error(
        `dayOfMonth must be between 1 and ${selectedMonth.lengthDays} for ${selectedMonth.name}.`
      );
    }

    return calendar.months
      .slice(0, parsedMonthNumber - 1)
      .reduce((total, month) => total + month.lengthDays, 0)
      + parsedDayOfMonth
      - 1;
  }

  static getCalendarDate(worldTime = Globals.worldTime, { skipEnsure = false } = {}) {
    if (!skipEnsure) {
      Globals.ensureWorldTimeInitialized();
    }
    const normalizedWorldTime = Globals.#normalizeWorldTime(worldTime);
    const calendar = Globals.calendarDefinition;

    const totalDaysInYear = calendar.months.reduce((total, month) => total + month.lengthDays, 0);
    if (!Number.isFinite(totalDaysInYear) || totalDaysInYear <= 0) {
      throw new Error('Calendar months define an invalid total day count.');
    }

    const year = Math.floor(normalizedWorldTime.dayIndex / totalDaysInYear) + 1;
    let dayOfYear = normalizedWorldTime.dayIndex % totalDaysInYear;
    let month = calendar.months[0];
    for (const candidate of calendar.months) {
      if (dayOfYear < candidate.lengthDays) {
        month = candidate;
        break;
      }
      dayOfYear -= candidate.lengthDays;
    }

    const weekdayIndex = normalizedWorldTime.dayIndex % calendar.weekdays.length;
    const weekday = calendar.weekdays[weekdayIndex];
    const dayOfMonth = dayOfYear + 1;
    const seasonName = month.seasonName
      || calendar.seasons.find(season => season.startMonth === month.name)?.name
      || 'Unknown Season';
    const seasonDefinition = calendar.seasons.find((season) => {
      if (!season || typeof season.name !== 'string') {
        return false;
      }
      return season.name.trim().toLowerCase() === seasonName.trim().toLowerCase();
    }) || null;
    const seasonDescription = seasonDefinition?.description || null;
    const seasonVegetationDescription = seasonDefinition?.vegetationDescription || null;
    const seasonInteriorDescription = seasonDefinition?.interiorDescription || null;
    const seasonTimeDescriptions = Array.isArray(seasonDefinition?.timeDescriptions)
      ? seasonDefinition.timeDescriptions.map(entry => ({
        timeOfDay: Number(entry.timeOfDay),
        description: entry.description
      }))
      : [];
    const holidayDefinition = calendar.holidays.find((holiday) => {
      if (!holiday || typeof holiday !== 'object') {
        return false;
      }
      const holidayMonth = typeof holiday.month === 'string' ? holiday.month.trim() : '';
      const holidayDay = Number(holiday.day);
      if (!holidayMonth || !Number.isFinite(holidayDay)) {
        return false;
      }
      return holidayMonth.toLowerCase() === month.name.trim().toLowerCase()
        && holidayDay === dayOfMonth;
    }) || null;
    const holiday = holidayDefinition
      ? {
        name: holidayDefinition.name,
        description: holidayDefinition.description || null,
        month: holidayDefinition.month || month.name,
        day: Number.isFinite(Number(holidayDefinition.day)) ? Number(holidayDefinition.day) : dayOfMonth
      }
      : null;

    return {
      year,
      monthName: month.name,
      dayOfMonth,
      weekday,
      seasonName,
      seasonDescription,
      seasonVegetationDescription,
      seasonInteriorDescription,
      seasonTimeDescriptions,
      holiday
    };
  }

  static getTimeSegment(worldTime = Globals.worldTime, { skipEnsure = false } = {}) {
    if (!skipEnsure) {
      Globals.ensureWorldTimeInitialized();
    }
    const normalizedWorldTime = Globals.#normalizeWorldTime(worldTime);
    const timeConfig = Globals.getTimeConfig();
    const minute = normalizedWorldTime.timeMinutes;

    let currentSegment = timeConfig.segmentBoundaries[timeConfig.segmentBoundaries.length - 1];
    for (const segment of timeConfig.segmentBoundaries) {
      if (minute >= segment.startMinute) {
        currentSegment = segment;
      } else {
        break;
      }
    }

    return currentSegment.name;
  }

  static getSeason(worldTime = Globals.worldTime) {
    return Globals.getCalendarDate(worldTime).seasonName;
  }

  static formatTime(worldTime = Globals.worldTime, { skipEnsure = false } = {}) {
    if (!skipEnsure) {
      Globals.ensureWorldTimeInitialized();
    }
    const normalizedWorldTime = Globals.#normalizeWorldTime(worldTime);
    const totalMinutes = normalizedWorldTime.timeMinutes;
    const hour = Math.floor(totalMinutes / 60) % 24;
    const minute = ((totalMinutes % 60) + 60) % 60;
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 || 12;
    const paddedMinute = String(minute).padStart(2, '0');
    return `${hour12}:${paddedMinute} ${period}`;
  }

  static formatDate(worldTime = Globals.worldTime, { skipEnsure = false } = {}) {
    if (!skipEnsure) {
      Globals.ensureWorldTimeInitialized();
    }
    const date = Globals.getCalendarDate(worldTime, { skipEnsure: true });
    return `${date.weekday}, ${date.monthName} ${date.dayOfMonth}, ${Globals.calendarDefinition.yearName} ${date.year}`;
  }

  static getLightingDescription(segmentName = '') {
    const normalized = typeof segmentName === 'string' ? segmentName.trim().toLowerCase() : '';
    switch (normalized) {
      case 'dawn':
        return 'Low dawn light with long shadows';
      case 'day':
        return 'Bright daylight';
      case 'dusk':
        return 'Fading evening light';
      case 'night':
        return 'Dark nighttime conditions';
      default:
        return `Ambient light associated with ${segmentName || 'the current time segment'}.`;
    }
  }

  static getLightLevelDescription(worldTime = Globals.worldTime, { skipEnsure = false } = {}) {
    if (!skipEnsure) {
      Globals.ensureWorldTimeInitialized();
    }
    const normalizedWorldTime = Globals.#normalizeWorldTime(worldTime);
    const date = Globals.getCalendarDate(normalizedWorldTime, { skipEnsure: true });
    const segment = Globals.getTimeSegment(normalizedWorldTime, { skipEnsure: true });

    const seasonTimeDescriptions = Array.isArray(date.seasonTimeDescriptions)
      ? date.seasonTimeDescriptions
      : [];
    if (seasonTimeDescriptions.length) {
      const timeOfDayHours = normalizedWorldTime.timeMinutes / 60;
      let selected = seasonTimeDescriptions[0];
      for (const entry of seasonTimeDescriptions) {
        if (!entry || !Number.isFinite(Number(entry.timeOfDay))) {
          continue;
        }
        if (timeOfDayHours >= Number(entry.timeOfDay)) {
          selected = entry;
        } else {
          break;
        }
      }
      const description = typeof selected?.description === 'string' ? selected.description.trim() : '';
      if (description) {
        return description;
      }
    }

    return Globals.getLightingDescription(segment);
  }

  static getWorldTimeContext({ transitions = [], skipEnsure = false } = {}) {
    if (!skipEnsure) {
      Globals.ensureWorldTimeInitialized();
    }
    const worldTime = Globals.#normalizeWorldTime(Globals.worldTime);
    const segment = Globals.getTimeSegment(worldTime, { skipEnsure: true });
    const date = Globals.getCalendarDate(worldTime, { skipEnsure: true });
    const lightLevelDescription = Globals.getLightLevelDescription(worldTime, { skipEnsure: true });
    const context = {
      dayIndex: worldTime.dayIndex,
      timeMinutes: worldTime.timeMinutes,
      segment,
      season: date.seasonName,
      seasonDescription: date.seasonDescription || null,
      seasonVegetationDescription: date.seasonVegetationDescription || null,
      seasonInteriorDescription: date.seasonInteriorDescription || null,
      timeLabel: Globals.formatTime(worldTime, { skipEnsure: true }),
      dateLabel: Globals.formatDate(worldTime, { skipEnsure: true }),
      lighting: lightLevelDescription,
      lightLevelDescription,
      holiday: date.holiday ? { ...date.holiday } : null,
      holidayName: date.holiday?.name || null,
      holidayDescription: date.holiday?.description || null,
      date
    };

    if (Array.isArray(transitions) && transitions.length) {
      context.transitions = transitions.map((entry) => ({ ...entry }));
    }

    return context;
  }

  static advanceTime(minutes, { source = 'turn' } = {}) {
    const amount = Number(minutes);
    if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(amount)) {
      throw new Error('Globals.advanceTime requires a non-negative integer minute amount.');
    }
    if (Globals.contextPublicationReady) Globals.retryWorldTimeContextNotification();

    Globals.ensureWorldTimeInitialized();

    const before = Globals.getWorldTimeContext();
    if (amount === 0) {
      return {
        source,
        advancedMinutes: 0,
        transitions: [],
        previous: before,
        current: before
      };
    }

    const timeConfig = Globals.getTimeConfig();
    const totalMinutes = Globals.getTotalWorldMinutes() + amount;
    const dayIndex = Math.floor(totalMinutes / timeConfig.cycleLengthMinutes);
    const timeMinutes = totalMinutes - (dayIndex * timeConfig.cycleLengthMinutes);
    const contextInput = Globals.contextPublicationReady ? {
      runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: 'world_time', operationVersion: String(Globals.#worldTimeContextVersion + 1),
      changes: [{ type: 'entity', projection: 'world', id: 'current', set: [
        { path: 'time', value: 'changed' }, { path: 'date', value: 'changed' },
        { path: 'season', value: 'changed' }, { path: 'weather', value: 'changed' }
      ] }, Globals.currentVehicleContextChange()]
    } : null;
    if (contextInput && Globals.currentPlayer?.id) contextInput.changes.push({
      type: 'entity', projection: 'rights', id: Globals.currentPlayer.id,
      set: [{ path: 'repeatableFavors', value: [] }]
    });
    const capture = contextInput && Globals.captureContextBeforeChange(contextInput);
    let mutationError = null;
    try {
      Globals.worldTime = Globals.#normalizeWorldTime({ dayIndex, timeMinutes });
      Globals.syncWorldTimeToPlayer();
    } catch (error) { mutationError = error; }
    const timeCommitted = Globals.worldTime?.dayIndex === dayIndex
      && Globals.worldTime?.timeMinutes === timeMinutes;
    if (timeCommitted && contextInput) {
      try { contextInput.changes[1] = Globals.currentVehicleContextChange(); }
      catch (error) {
        contextInput.changes.splice(1, 1);
        mutationError = mutationError
          ? new AggregateError([mutationError, error], 'World time committed, but final vehicle state was invalid.', { cause: mutationError })
          : error;
      }
      Globals.#worldTimeContextVersion++;
      Globals.#pendingWorldTimeNotification = { input: contextInput, capture };
      try { Globals.retryWorldTimeContextNotification(); }
      catch (error) { mutationError = mutationError
        ? new AggregateError([mutationError, error], 'World time changed, but sync and context notification failed.', { cause: mutationError })
        : error; }
    } else Globals.releaseContextBeforeChange(capture);
    if (timeCommitted) {
      try { require('./TechniqueUtilityEffects.js').expireDue(totalMinutes); }
      catch (error) { mutationError = mutationError
        ? new AggregateError([mutationError, error], 'World time changed, but follow-up work failed.', { cause: mutationError })
        : error; }
    }
    if (mutationError) throw mutationError;

    const after = Globals.getWorldTimeContext();
    const transitions = [];
    if (before.segment !== after.segment) {
      transitions.push({
        type: 'segment',
        from: before.segment,
        to: after.segment,
        atDayIndex: after.dayIndex,
        atTimeMinutes: after.timeMinutes
      });
    }
    if (before.season !== after.season) {
      transitions.push({
        type: 'season',
        from: before.season,
        to: after.season,
        atDayIndex: after.dayIndex,
        atTimeMinutes: after.timeMinutes
      });
    }

    return {
      source,
      advancedMinutes: amount,
      transitions,
      previous: before,
      current: after
    };
  }

  static setSaveMetadata(metadata) {
    if (metadata === null || metadata === undefined) {
      Globals.saveMetadata = null;
      return;
    }
    if (typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new Error('Globals.setSaveMetadata requires a metadata object or null.');
    }
    Globals.saveMetadata = metadata;
  }

  static getSaveMetadata() {
    return Globals.saveMetadata;
  }

  static setPlotAnalysis(value) {
    Globals.plotAnalysis = Globals.#normalizePlotAnalysis(value);
  }

  static getPlotAnalysis() {
    return Globals.plotAnalysis ? Globals.#deepClone(Globals.plotAnalysis) : null;
  }

  static setCurrentSaveInfo(info) {
    if (info === null || info === undefined) {
      Globals.currentSaveInfo = null;
      return;
    }
    if (typeof info !== 'object' || Array.isArray(info)) {
      throw new Error('Globals.setCurrentSaveInfo requires an info object or null.');
    }
    Globals.currentSaveInfo = info;
  }

  static getCurrentSaveInfo() {
    return Globals.currentSaveInfo;
  }

  static setGameConfigOverrideYaml(value) {
    if (value === null || value === undefined) {
      Globals.gameConfigOverrideYaml = '';
      return;
    }
    if (typeof value !== 'string') {
      throw new Error('Globals.setGameConfigOverrideYaml requires a string or null.');
    }
    const normalized = value.replace(/\r\n/g, '\n');
    Globals.gameConfigOverrideYaml = normalized.trim() ? normalized : '';
  }

  static getGameConfigOverrideYaml() {
    return Globals.gameConfigOverrideYaml || '';
  }

  static getBasePromptContext = function () {
    throw new Error('Globals.getBasePromptContext called before being set.');
  }

  static getPromptEnv = function () {
    throw new Error('Globals.getPromptEnv called before being set.');
  }

  static parseXMLTemplate = function () {
    throw new Error('Globals.parseXMLTemplate called before being set.');
  }

  static appendChatEntry = function () {
    throw new Error('Globals.appendChatEntry called before being set.');
  }

  static getSceneSummaries() {
    if (!Globals.sceneSummaries) {
      throw new Error('Globals.sceneSummaries accessed before being initialized.');
    }
    return Globals.sceneSummaries;
  }

  static get currentPlayer() {
    const Player = require('./Player.js');
    if (Globals.#currentPlayerOverride) {
      return Globals.#currentPlayerOverride;
    }
    return typeof Player.getCurrentPlayer === 'function'
      ? Player.getCurrentPlayer()
      : null;
  }

  static set currentPlayer(player) {
    const Player = require('./Player.js');
    Globals.#currentPlayerOverride = player || null;
    if (typeof Player.setCurrentPlayerResolver === 'function') {
      Player.setCurrentPlayerResolver(() => Globals.#currentPlayerOverride);
    }
  }

  static set processedMove(value) {
    //console.log(`Globals.processedMove set to ${value}`);
    //console.trace();
    Globals._processedMove = value;
  }

  static get processedMove() {
    //console.log(`Globals.processedMove accessed, value is ${Globals._processedMove}`);
    return Globals._processedMove;
  }

  static clearPlayerArrivalVisitStates() {
    Globals._playerArrivalVisitStates = new Map();
  }

  static snapshotPlayerArrivalVisitStates() {
    return new Map([...Globals._playerArrivalVisitStates].map(([locationId, state]) => [locationId, structuredClone(state)]));
  }

  static restorePlayerArrivalVisitStates(snapshot) {
    if (!(snapshot instanceof Map)) throw new TypeError('Player arrival visit snapshot must be a Map.');
    Globals._playerArrivalVisitStates = new Map([...snapshot].map(([locationId, state]) => [locationId, structuredClone(state)]));
  }

  static recordPlayerArrivalVisitState(locationOrId, wasVisited = undefined) {
    const locationId = typeof locationOrId === 'string'
      ? locationOrId.trim()
      : (typeof locationOrId?.id === 'string' ? locationOrId.id.trim() : '');
    if (!locationId) {
      throw new Error('recordPlayerArrivalVisitState requires a location id or Location object.');
    }

    const resolvedWasVisited = wasVisited === undefined
      ? Boolean(locationOrId && typeof locationOrId === 'object' && locationOrId.visited)
      : Boolean(wasVisited);
    const lastVisitedTimeSource = typeof locationOrId === 'object' && locationOrId !== null
      ? locationOrId.lastVisitedTime
      : undefined;
    const rawLastVisitedTime = typeof lastVisitedTimeSource === 'number'
      ? lastVisitedTimeSource
      : (
        typeof lastVisitedTimeSource === 'string' && lastVisitedTimeSource.trim()
          ? Number(lastVisitedTimeSource)
          : NaN
      );
    const lastVisitedTime = Number.isFinite(rawLastVisitedTime)
      ? rawLastVisitedTime
      : null;
    if (!Globals._playerArrivalVisitStates.has(locationId)) {
      Globals._playerArrivalVisitStates.set(locationId, {
        arrivalId: IdGenerator.nextSequential('arrival'),
        wasVisited: resolvedWasVisited,
        lastVisitedTime
      });
    }
    const recordedState = Globals._playerArrivalVisitStates.get(locationId);
    return typeof recordedState === 'object' && recordedState !== null
      ? recordedState.wasVisited
      : recordedState;
  }

  static getPlayerArrivalId(locationOrId) {
    const locationId = typeof locationOrId === 'string'
      ? locationOrId.trim()
      : (typeof locationOrId?.id === 'string' ? locationOrId.id.trim() : '');
    if (!locationId || !Globals._playerArrivalVisitStates.has(locationId)) return undefined;
    const recordedState = Globals._playerArrivalVisitStates.get(locationId);
    return typeof recordedState?.arrivalId === 'string' && recordedState.arrivalId.trim()
      ? recordedState.arrivalId.trim()
      : undefined;
  }

  static getPlayerArrivalWasVisitedBeforeMove(locationOrId) {
    const locationId = typeof locationOrId === 'string'
      ? locationOrId.trim()
      : (typeof locationOrId?.id === 'string' ? locationOrId.id.trim() : '');
    if (!locationId) {
      return undefined;
    }
    if (!Globals._playerArrivalVisitStates.has(locationId)) {
      return undefined;
    }
    const recordedState = Globals._playerArrivalVisitStates.get(locationId);
    return typeof recordedState === 'object' && recordedState !== null
      ? recordedState.wasVisited
      : recordedState;
  }

  static getPlayerArrivalLastVisitedTimeBeforeMove(locationOrId) {
    const locationId = typeof locationOrId === 'string'
      ? locationOrId.trim()
      : (typeof locationOrId?.id === 'string' ? locationOrId.id.trim() : '');
    if (!locationId || !Globals._playerArrivalVisitStates.has(locationId)) {
      return undefined;
    }
    const recordedState = Globals._playerArrivalVisitStates.get(locationId);
    if (typeof recordedState !== 'object' || recordedState === null) {
      return undefined;
    }
    return Number.isFinite(recordedState.lastVisitedTime)
      ? recordedState.lastVisitedTime
      : null;
  }

  static setInCombat(value) {
    //console.log(`Globals.setInCombat(${value}) called.`);
    const normalized = Boolean(value);
    Globals.inCombat = normalized;
    const currentPlayer = Globals.currentPlayer;
    if (currentPlayer && currentPlayer.inCombat !== normalized) {
      currentPlayer.inCombat = normalized;
    }
  }

  static isInCombat() {
    //console.log(`Globals.isInCombat() => ${Globals.inCombat}`);
    return Globals.inCombat;
  }

  static get location() {
    const player = Globals.currentPlayer;
    return player?.location || null;
  }

  static get region() {
    const player = Globals.currentPlayer;
    return player?.location?.region || null;
  }

  static get elapsedTime() {
    const player = Globals.currentPlayer;
    if (player) {
      return player.elapsedTime ?? 0;
    }
    return Globals.getTotalWorldMinutes();
  }

  static set elapsedTime(value) {
    if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      throw new Error('Globals.elapsedTime must be set to a non-negative integer minute value.');
    }
    Globals.#commitWorldConditions(() => {
      const player = Globals.currentPlayer;
      if (player) player.elapsedTime = value;
      Globals.ensureWorldTimeInitialized();
      const timeConfig = Globals.getTimeConfig();
      const dayIndex = Math.floor(value / timeConfig.cycleLengthMinutes);
      const timeMinutes = value - (dayIndex * timeConfig.cycleLengthMinutes);
      Globals.worldTime = Globals.#normalizeWorldTime({ dayIndex, timeMinutes });
    });
  }

  static locationById(id) {
    if (!Globals.config) {
      console.warn('Globals.locationById accessed before config was set.');
      console.trace();
      return null;
    }
    const Location = require('./Location.js');
    return Location.get(id);
  }

  static regionsById(id) {
    if (!Globals.config) {
      console.warn('Globals.regionsById accessed before config was set.');
      console.trace();
      return null;
    }
    const Region = require('./Region.js');
    return Region.get(id);
  }

  static #indexedLookupMap(getterName, modulePath, indexProperty) {
    if (!Globals.config) {
      console.warn(`Globals.${getterName} accessed before config was set.`);
      console.trace();
      return new Map();
    }

    return require(modulePath)[indexProperty];
  }

  static get locationsById() {
    return Globals.#indexedLookupMap('locationsById', './Location.js', 'indexById');
  }

  static get regionsById() {
    return Globals.#indexedLookupMap('regionsById', './Region.js', 'indexById');
  }

  static get locationsByName() {
    return Globals.#indexedLookupMap('locationsByName', './Location.js', 'indexByName');
  }

  static get regionsByName() {
    return Globals.#indexedLookupMap('regionsByName', './Region.js', 'indexByName');
  }

  static get playersById() {
    return Globals.#indexedLookupMap('playersById', './Player.js', 'indexById');
  }

  static get playersByName() {
    return Globals.#indexedLookupMap('playersByName', './Player.js', 'indexByName');
  }

  static emitToClient(clientId, type, payload = {}, options = {}) {
    const hub = Globals.realtimeHub;
    if (!hub || typeof hub.emit !== 'function') {
      throw new Error('Globals.emitToClient called before realtimeHub was initialized.');
    }

    const normalizedType = typeof type === 'string' ? type.trim() : '';
    if (!normalizedType) {
      throw new Error('Globals.emitToClient requires a non-empty event type.');
    }

    const hasClientId = clientId !== undefined && clientId !== null;
    let normalizedClientId = null;
    if (hasClientId) {
      if (typeof clientId !== 'string') {
        throw new TypeError('Globals.emitToClient expects clientId to be a string when provided.');
      }
      normalizedClientId = clientId.trim();
      if (!normalizedClientId) {
        throw new Error('Globals.emitToClient received an empty clientId string.');
      }
    }

    const includeServerTime = options?.includeServerTime !== false;
    const requestId = typeof options?.requestId === 'string' ? options.requestId.trim() : null;

    let payloadEnvelope;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      payloadEnvelope = { ...payload };
    } else {
      payloadEnvelope = { value: payload };
    }

    if (includeServerTime && !Object.prototype.hasOwnProperty.call(payloadEnvelope, 'serverTime')) {
      payloadEnvelope.serverTime = new Date().toISOString();
    }

    if (requestId && !Object.prototype.hasOwnProperty.call(payloadEnvelope, 'requestId')) {
      payloadEnvelope.requestId = requestId;
    }

    return Boolean(hub.emit(normalizedClientId, normalizedType, payloadEnvelope));
  }

  static updateSpinnerText({
    clientId = null,
    message = 'Loading...',
    scope = 'chat',
    requestId = null,
    includeServerTime = true
  } = {}) {
    const normalizedMessage = typeof message === 'string' && message.trim()
      ? message.trim()
      : 'Loading...';

    const payload = {
      stage: 'spinner:update',
      message: normalizedMessage,
      scope
    };

    if (requestId && typeof requestId === 'string' && requestId.trim()) {
      payload.requestId = requestId.trim();
    }

    return Globals.emitToClient(clientId, 'chat_status', payload, {
      includeServerTime
    });
  }
}

module.exports = Globals;
