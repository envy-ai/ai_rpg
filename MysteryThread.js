const IdGenerator = require('./IdGenerator.js');
const Globals = require('./Globals.js');

const VALID_STATUSES = new Set(['active', 'inactive', 'concluded']);

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeKey(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeStringList(values, label) {
  if (values === null || values === undefined) {
    return [];
  }
  if (!Array.isArray(values)) {
    throw new Error(`MysteryThread ${label} must be an array.`);
  }

  const normalized = [];
  const seen = new Set();
  for (const value of values) {
    const text = normalizeText(value);
    if (!text || seen.has(text)) {
      continue;
    }
    seen.add(text);
    normalized.push(text);
  }
  return normalized;
}

function requireStringList(values, label) {
  if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) {
    throw new TypeError(`MysteryThread ${label} must be an array of strings; remove non-text entries.`);
  }
  return values;
}

function normalizeKeys(values) {
  const keys = [];
  const seen = new Set();
  for (const value of values) {
    const text = normalizeText(value);
    const key = normalizeKey(text);
    if (!text || !key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    keys.push(text);
  }
  return keys;
}

function normalizeStatus(value) {
  const status = normalizeText(value) || 'inactive';
  if (!VALID_STATUSES.has(status)) {
    throw new Error(`MysteryThread status must be one of: ${Array.from(VALID_STATUSES).join(', ')}.`);
  }
  return status;
}

class MysteryThread {
  static #instances = new Map();
  static #indexByKey = new Map();
  #contextMutationVersion = 0;
  #pendingContextNotification = null;

  #retryContextNotification() {
    const pending = this.#pendingContextNotification;
    if (!pending) return;
    try {
      Globals.queueContextUpdate(pending.input);
      Globals.releaseContextBeforeChange(pending.capture);
      Globals.releaseSettledContextOperationReceipt(pending.input);
      this.#pendingContextNotification = null;
    } catch (cause) {
      const error = new Error(`Mystery thread ${this.id} committed, but its context notification failed: ${cause.message}`, { cause });
      error.committedOperationId = pending.input.operationId;
      throw error;
    }
  }

  #commitContextChange(mutator) {
    this.#retryContextNotification();
    if (!Globals.contextPublicationReady || MysteryThread.getById(this.id) !== this) return mutator();
    const version = this.#contextMutationVersion + 1;
    const input = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: `mystery_thread:${this.id}`, operationVersion: String(version),
      changes: [{ type: 'entity', projection: 'mystery', id: this.id,
        set: [
          { path: 'name', value: 'changed' }, { path: 'status', value: 'changed' },
          { path: 'summary', value: 'changed' }, { path: 'constraints', value: [] },
          { path: 'boxes', value: [] }, { path: 'capacity', value: 0 }
        ] }] };
    const capture = Globals.captureContextBeforeChange(input);
    let result;
    try { result = mutator(); }
    catch (error) { Globals.releaseContextBeforeChange(capture); throw error; }
    this.#contextMutationVersion = version;
    this.#pendingContextNotification = { input, capture };
    this.#retryContextNotification();
    return result;
  }

  constructor(options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Error('MysteryThread constructor requires an options object.');
    }

    const name = normalizeText(options.name);
    if (!name) {
      throw new Error('MysteryThread requires a non-empty name.');
    }

    const id = normalizeText(options.id) || IdGenerator.next('mysteryThread', name);
    this.id = id;
    this.name = name;
    this.status = normalizeStatus(options.status);
    this.keys = normalizeKeys([name, ...(Array.isArray(options.keys) ? options.keys : [])]);
    this.summary = normalizeText(options.summary);
    this.constraints = normalizeStringList(options.constraints, 'constraints');
    this.boxIds = normalizeStringList(options.boxIds, 'boxIds');
    this.createdAt = normalizeText(options.createdAt) || new Date().toISOString();
    this.updatedAt = normalizeText(options.updatedAt) || this.createdAt;

    IdGenerator.register('mysteryThread', id);
    MysteryThread.#register(this);
  }

  static clear() {
    MysteryThread.#instances.clear();
    MysteryThread.#indexByKey.clear();
  }

  static getAll() {
    return Array.from(MysteryThread.#instances.values());
  }

  static getById(id) {
    const normalizedId = normalizeText(id);
    return normalizedId ? MysteryThread.#instances.get(normalizedId) || null : null;
  }

  static getByKey(key) {
    const normalized = normalizeKey(key);
    if (!normalized) {
      return null;
    }
    const id = MysteryThread.#indexByKey.get(normalized);
    return id ? MysteryThread.getById(id) : null;
  }

  static getContainingBox(boxId) {
    const normalizedId = normalizeText(boxId);
    if (!normalizedId) {
      return null;
    }
    return MysteryThread.getAll().find(thread => thread.boxIds.includes(normalizedId)) || null;
  }

  /** Notify the one existing thread whose rendered box component is affected. */
  static withBoxContextMutation(boxId, mutator) {
    if (typeof mutator !== 'function') throw new TypeError('Box context mutation needs a callback.');
    const thread = MysteryThread.getContainingBox(boxId);
    return thread ? thread.#commitContextChange(mutator) : mutator();
  }

  static getActive({ max = Infinity } = {}) {
    const active = MysteryThread.getAll().filter(thread => thread.status === 'active');
    if (max === Infinity) {
      return active;
    }
    const numericMax = Number(max);
    if (!Number.isInteger(numericMax) || numericMax < 0) {
      throw new Error('MysteryThread.getActive max must be an integer greater than or equal to 0.');
    }
    return active.slice(0, numericMax);
  }

  static findByNameOrKey(query) {
    const normalizedQuery = normalizeKey(query);
    if (!normalizedQuery) {
      return [];
    }
    const queryTerms = normalizedQuery.split(' ').filter(Boolean);
    return MysteryThread.getAll().filter((thread) => {
      const values = [thread.id, thread.name, ...thread.keys]
        .map((value) => normalizeKey(value))
        .filter(Boolean);
      return values.some((value) => (
        value === normalizedQuery
        || value.includes(normalizedQuery)
        || queryTerms.every((term) => value.includes(term))
      ));
    });
  }

  static listBySearchPhrase(query = '') {
    const normalizedQuery = normalizeKey(query);
    const threads = MysteryThread.getAll();
    if (!normalizedQuery) {
      return threads;
    }
    return threads.filter((thread) => {
      const values = [
        thread.id,
        thread.name,
        thread.status,
        ...thread.keys,
        thread.summary,
        ...thread.constraints,
        ...thread.boxIds
      ].map((value) => normalizeKey(value)).filter(Boolean);
      return values.some((value) => value.includes(normalizedQuery));
    });
  }

  static fromJSON(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('MysteryThread.fromJSON requires an object payload.');
    }
    return new MysteryThread(payload);
  }

  static serializeAll() {
    return Object.fromEntries(
      MysteryThread.getAll().map((thread) => [thread.id, thread.toJSON()])
    );
  }

  static loadAll(payload = {}) {
    MysteryThread.clear();
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('MysteryThread.loadAll requires an object map.');
    }
    for (const entry of Object.values(payload)) {
      MysteryThread.fromJSON(entry);
    }
  }

  static ensureLegacyThreadForBoxes(boxes = []) {
    const boxIds = boxes
      .map(box => normalizeText(typeof box === 'string' ? box : box?.id))
      .filter(Boolean);
    if (!boxIds.length || MysteryThread.getAll().length > 0) {
      return null;
    }
    return new MysteryThread({
      name: 'Legacy Mystery Boxes',
      status: 'inactive',
      summary: 'Mystery boxes loaded from an older save before mystery threads existed.',
      constraints: [],
      boxIds
    });
  }

  applyUpdate({
    name = null,
    keys = [],
    status = null,
    summary = null,
    constraints = null,
    boxId = null,
    boxIds = null
  } = {}) {
    for (const [field, value] of Object.entries({ name, status, summary })) {
      if (value !== null && typeof value !== 'string') {
        throw new TypeError(`MysteryThread ${field} must be a string or null; supply text or omit it.`);
      }
    }
    requireStringList(keys, 'keys');
    if (boxIds !== null) requireStringList(boxIds, 'boxIds');
    if (constraints !== null) requireStringList(constraints, 'constraints');
    if (boxId !== null && typeof boxId !== 'string') {
      throw new TypeError('MysteryThread boxId must be a string or null; use an exact box ID.');
    }
    const normalizedName = normalizeText(name);
    const nextName = normalizedName || this.name;
    const nextStatus = status !== null && status !== undefined ? normalizeStatus(status) : this.status;
    const nextKeys = normalizeKeys([
      nextName,
      ...this.keys,
      ...keys
    ]);
    const normalizedSummary = typeof summary === 'string' ? normalizeText(summary) : '';
    const nextSummary = normalizedSummary || this.summary;
    const nextConstraints = constraints !== null && constraints !== undefined
      ? normalizeStringList(constraints, 'constraints') : this.constraints;

    const nextBoxIds = [...this.boxIds];
    if (boxIds !== null) {
      nextBoxIds.push(...boxIds);
    }
    const singleBoxId = normalizeText(boxId);
    if (singleBoxId) {
      nextBoxIds.push(singleBoxId);
    }
    const normalizedBoxIds = normalizeStringList(nextBoxIds, 'boxIds');
    return this.#commitContextChange(() => {
      this.name = nextName;
      this.status = nextStatus;
      this.keys = nextKeys;
      this.summary = nextSummary;
      this.constraints = nextConstraints;
      this.boxIds = normalizedBoxIds;
      this.updatedAt = new Date().toISOString();
      MysteryThread.#register(this);
      return this;
    });
  }

  applyManualEdit({
    name,
    keys = [],
    status,
    summary = '',
    constraints = [],
    boxIds = []
  } = {}) {
    if (status !== undefined && typeof status !== 'string') {
      throw new TypeError('MysteryThread status must be a string; use active, inactive, or concluded.');
    }
    if (summary !== null && typeof summary !== 'string') {
      throw new TypeError('MysteryThread summary must be a string or null; supply text or omit it.');
    }
    const normalizedName = normalizeText(name);
    if (!normalizedName) {
      throw new Error('MysteryThread manual edit requires a non-empty name.');
    }
    if (!Array.isArray(keys)) {
      throw new Error('MysteryThread manual edit keys must be an array.');
    }
    requireStringList(keys, 'keys');
    requireStringList(constraints, 'constraints');
    requireStringList(boxIds, 'boxIds');

    const nextStatus = normalizeStatus(status);
    const nextKeys = normalizeKeys([normalizedName, ...keys]);
    const nextSummary = normalizeText(summary);
    const nextConstraints = normalizeStringList(constraints, 'constraints');
    const nextBoxIds = normalizeStringList(boxIds, 'boxIds');
    return this.#commitContextChange(() => {
      this.name = normalizedName;
      this.status = nextStatus;
      this.keys = nextKeys;
      this.summary = nextSummary;
      this.constraints = nextConstraints;
      this.boxIds = nextBoxIds;
      this.updatedAt = new Date().toISOString();
      MysteryThread.#register(this);
      return this;
    });
  }

  replaceBoxIds(boxIds = []) {
    requireStringList(boxIds, 'boxIds');
    const normalized = normalizeStringList(boxIds, 'boxIds');
    return this.#commitContextChange(() => {
      this.boxIds = normalized;
      this.updatedAt = new Date().toISOString();
      MysteryThread.#register(this);
      return this;
    });
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      status: this.status,
      keys: [...this.keys],
      summary: this.summary,
      constraints: [...this.constraints],
      boxIds: [...this.boxIds],
      createdAt: this.createdAt,
      updatedAt: this.updatedAt
    };
  }

  static #register(thread) {
    for (const [key, id] of MysteryThread.#indexByKey.entries()) {
      if (id === thread.id) {
        MysteryThread.#indexByKey.delete(key);
      }
    }
    MysteryThread.#instances.set(thread.id, thread);
    for (const key of thread.keys) {
      const normalized = normalizeKey(key);
      if (normalized) {
        MysteryThread.#indexByKey.set(normalized, thread.id);
      }
    }
  }
}

module.exports = MysteryThread;
