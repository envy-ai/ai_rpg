'use strict';

const BASE_END = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
const OMIT = Symbol('omitted optional scalar');
const KINDS = new Set(['npc', 'location', 'region', 'thing', 'ability', 'technique', 'status', 'quest', 'faction']);
const SCOPE_BY_KIND = Object.freeze({
  npc: new Set(['local', 'party', 'remote']),
  location: new Set(['current', 'remote']),
  region: new Set(['current', 'remote']),
  thing: new Set(['holder', 'current', 'local', 'party', 'remote', 'unprojected']),
  ability: new Set(['player', 'local', 'party', 'remote', 'unprojected']),
  technique: new Set(['player', 'local', 'party', 'remote', 'unprojected']),
  status: new Set(['player', 'local', 'party', 'remote', 'current', 'unprojected']),
  quest: new Set(['player', 'current', 'unprojected']),
  faction: new Set(['global', 'current', 'remote'])
});
const PROJECTIONS = new Set(['actor', 'location', 'region', 'item', 'quest', 'mystery', 'tracker', 'faction', 'rights', 'world', 'continuity']);
const REMOVABLE = new Set([...PROJECTIONS].filter(value => value !== 'world'));
const EVIDENCE = new Set(['published-passage', 'hidden-story-note', 'native-receipt', 'offscreen-report']);
const GUIDANCE = new Set(['plot-summary', 'plot-expander', 'tonal-evaluation', 'faction-plan', 'main-quest']);
const { validateItemFamilyIds } = require('./ActionItemDetails.js');
const FIELD_TYPES = Object.freeze({
  actor: { name: 'text', description: 'text', shortDescription: 'text', class: 'text', race: 'text', disposition: 'text', isDead: 'boolean', hiddenFromPlayer: 'boolean', personality: 'object', goals: 'list', aiNotes: 'text', relationships: 'list', dispositionsTowardsPlayer: 'list', selectedImportantMemories: 'list', skills: 'list', abilities: 'list', techniques: 'list', statusEffects: 'list', inventory: 'list', needs: 'list', playerGuidance: 'text', currency: 'number', activeQuestCount: 'integer', modStatusSections: 'list' },
  location: { name: 'text', description: 'text', statusEffects: 'list', exits: 'list', items: 'list', npcs: 'list' },
  region: { name: 'text', description: 'text', secrets: 'list', locations: 'list', connectedRegions: 'list' },
  item: { name: 'text', shortDescription: 'text', description: 'text', quantity: 'number', holderId: 'text', rarity: 'text', level: 'number', value: 'number', weight: 'number', equippedSlot: 'text', isScenery: 'boolean', isVehicle: 'boolean', isContainer: 'boolean', requiresCheckToOpen: 'boolean', hiddenFromPlayer: 'boolean', discoveryDifficulty: 'text', containerContents: 'list', statusEffects: 'list', properties: 'text', charge: 'object', ammoType: 'text', installedModuleIds: 'list', modPromptXml: 'text' },
  quest: { name: 'text', description: 'text', level: 'number', rewardXp: 'number', secretNotes: 'text', objectives: 'list', rewards: 'list', rewardNotes: 'list', giver: 'text' },
  mystery: { name: 'text', status: 'text', summary: 'text', constraints: 'list', boxes: 'list', capacity: 'number' },
  tracker: { name: 'text', type: 'text', value: 'scalar', hidden: 'boolean', guidance: 'text', note: 'text' },
  faction: { name: 'text', description: 'text', shortDescription: 'text', tags: 'list', goals: 'list', homeRegionName: 'text' },
  rights: { owners: 'list', recipients: 'list', entitlements: 'list', providers: 'list', repeatableFavors: 'list' },
  world: { time: 'text', date: 'text', weather: 'text', season: 'text', vehicle: 'object' },
  continuity: { plotSummary: 'text', plotExpander: 'text', tonalEvaluation: 'text', mainQuest: 'text', factionPlan: 'text' }
});

function fail(path, explanation, fix) {
  throw new TypeError(`${path}: ${explanation}${fix ? `; ${fix}` : ''}`);
}
function object(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    fail(path, 'must be a plain object', 'supply named fields in an ordinary object');
  }
  return value;
}
function keys(value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      fail(`${path}.${key}`, 'is not supported', `use only ${allowed.join(', ')}`);
    }
  }
}
function nonempty(value, path) {
  if (typeof value !== 'string' || !value.trim()) fail(path, 'must be a nonempty string');
  return value;
}
function runtimeToken(value, path) {
  if ((typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) || (typeof value === 'string' && value.trim())) return value;
  fail(path, 'must be a nonnegative safe integer or nonempty runtime token string');
}
function nativeScope(value, entityKind, path) {
  object(value, path);
  keys(value, ['kind', 'id', 'holderId', 'mode'], path);
  enumValue(value.kind, SCOPE_BY_KIND[entityKind], `${path}.kind`);
  if (value.id !== undefined) nonempty(value.id, `${path}.id`);
  if (value.holderId !== undefined) nonempty(value.holderId, `${path}.holderId`);
  if (value.mode !== undefined) enumValue(value.mode, new Set(['compact', 'full']), `${path}.mode`);
  if (value.kind === 'holder' && !value.holderId && !value.id) fail(path, 'holder scope requires holderId or id');
  return cloneValue(value, path);
}
function enumValue(value, allowed, path) {
  if (!allowed.has(value)) fail(path, `must be one of ${[...allowed].join(', ')}`);
  return value;
}
function cloneValue(value, path) {
  if (value === null || value === undefined) fail(path, 'null and undefined are invalid', 'omit an optional scalar or use remove for deletion');
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail(path, 'must be a finite number');
    return value;
  }
  if (Array.isArray(value)) return value.map((entry, index) => cloneValue(entry, `${path}[${index}]`));
  object(value, path);
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) fail(`${path}.${key}`, 'is an unsafe key');
    result[key] = cloneValue(entry, `${path}.${key}`);
  }
  return result;
}
function normalizeField(value, type, path) {
  if (value === null || value === undefined) fail(path, 'null and undefined are invalid', 'omit an optional scalar or use remove for deletion');
  if (typeof value === 'string' && !value.trim()) return OMIT;
  if (type === 'text' && typeof value !== 'string') fail(path, 'must be text');
  if (type === 'boolean' && typeof value !== 'boolean') fail(path, 'must be true or false');
  if (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) fail(path, 'must be a finite number');
  if (type === 'integer' && (typeof value !== 'number' || !Number.isSafeInteger(value))) fail(path, 'must be a safe integer');
  if (type === 'scalar' && !['string', 'number', 'boolean'].includes(typeof value)) fail(path, 'must be text, a finite number, or a boolean');
  if (type === 'list' && !Array.isArray(value)) fail(path, 'must be a list', 'use [] for a meaningful empty list');
  if (type === 'object') object(value, path);
  if (!['text', 'boolean', 'number', 'integer', 'scalar', 'list', 'object'].includes(type)) fail(path, `has an unsupported schema type ${type}`);
  return cloneValue(value, path);
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function xml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function protectJournalControls(value) {
  return value.replace(/\[\[\[AI_RPG_INTERNAL_[A-Z0-9_]+\]\]\]/g, match => `&#91;${match.slice(1)}`)
    .replace(/<(?=\/?contextUpdate\b)/g, '&lt;');
}
function firstDifference(left, right, path = 'contextUpdate.changes') {
  if (stable(left) === stable(right)) return null;
  if (Array.isArray(left) && Array.isArray(right)) {
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
      const found = firstDifference(left[index], right[index], `${path}[${index}]`);
      if (found) return found;
    }
  } else if (left && right && typeof left === 'object' && typeof right === 'object') {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const found = firstDifference(left[key], right[key], `${path}.${key}`);
      if (found) return found;
    }
  }
  return path;
}

/** Transient runtime owner. Native services own the authoritative data and commits. */
class TurnPromptContext {
  #runtimeGeneration;
  #projectChange;
  #schemas;
  #epoch = null;
  #receipts = new Map();
  #receiptKeysByOperation = new Map();
  #handles = new WeakMap();
  #nextHandle = 1;

  constructor({ runtimeGeneration, projectChange, schemas = {} }) {
    this.#runtimeGeneration = runtimeToken(runtimeGeneration, 'runtimeGeneration');
    if (typeof projectChange !== 'function') fail('projectChange', 'must be a synchronous native projector');
    this.#projectChange = projectChange;
    object(schemas, 'schemas');
    this.#schemas = {};
    for (const [projection, fields] of Object.entries(FIELD_TYPES)) this.#schemas[projection] = { ...fields };
    for (const [projection, fields] of Object.entries(schemas)) {
      enumValue(projection, PROJECTIONS, `schemas.${projection}`);
      object(fields, `schemas.${projection}`);
      for (const [path, type] of Object.entries(fields)) {
        if (!/^[A-Za-z][A-Za-z0-9_.]*$/.test(path)) fail(`schemas.${projection}.${path}`, 'must be a named native projection path');
        if (!['text', 'boolean', 'number', 'integer', 'scalar', 'list', 'object'].includes(type)) fail(`schemas.${projection}.${path}`, 'has an unsupported field type');
        this.#schemas[projection][path] = type;
      }
    }
  }

  get runtimeGeneration() { return this.#runtimeGeneration; }
  get turnToken() { return this.#epoch?.turnToken ?? null; }
  get revision() { return this.#epoch?.revision ?? null; }

  installEpoch({ turnToken, core, baselineCoverage }) {
    nonempty(turnToken, 'turnToken');
    if (this.#epoch?.turnToken === turnToken) throw new Error(`Turn ${turnToken} already has a frozen base; reuse the installed epoch.`);
    object(core, 'core');
    keys(core, ['systemPrompt', 'generationPrefix'], 'core');
    if (typeof core.systemPrompt !== 'string' || typeof core.generationPrefix !== 'string') fail('core', 'systemPrompt and generationPrefix must be strings');
    if (core.generationPrefix.includes(BASE_END) || /<\/?contextUpdate(?=[\s/>])/.test(core.generationPrefix)) {
      fail('core.generationPrefix', 'must end before the base marker and contain no update envelope');
    }
    if (!(baselineCoverage instanceof Map)) fail('baselineCoverage', 'must be a Map of actual native component keys to semantic values');
    const coverage = new Map();
    for (const [key, value] of baselineCoverage) coverage.set(nonempty(key, 'baselineCoverage key'), stable(cloneValue(value, `baselineCoverage[${key}]`)));
    this.#epoch = { turnToken, core: Object.freeze({ ...core }), coverage, entries: [], revision: 0, composed: null };
    return this.compose();
  }

  createCompletionHandle({ entityKind, id, scope }, { knownAbsentBefore = false } = {}) {
    enumValue(entityKind, KINDS, 'completion.entityKind');
    nonempty(id, 'completion.id');
    if (typeof knownAbsentBefore !== 'boolean') fail('completion.knownAbsentBefore', 'must be true or false');
    const isolatedScope = nativeScope(scope, entityKind, 'completion.scope');
    const handle = Object.freeze({});
    this.#handles.set(handle, { number: this.#nextHandle++, entityKind, id, scope: stable(isolatedScope),
      knownAbsentBefore, state: 'pending', staged: [] });
    return handle;
  }

  stageForCompletion(handle, change) {
    const record = this.#handles.get(handle);
    if (!record || record.state !== 'pending') fail('completion', 'is not a pending handle for this runtime');
    record.staged.push(this.#normalizeChange(change, `completion.staged[${record.staged.length}]`).change);
  }

  completeCompletionHandle(handle) {
    const record = this.#handles.get(handle);
    if (!record || record.state !== 'pending') fail('completion', 'is not a pending handle for this runtime');
    record.state = 'complete';
    return handle;
  }

  isCompletionPublished(handle) {
    const record = this.#handles.get(handle);
    if (!record) fail('completion', 'is not a native handle for this runtime');
    return record.state === 'published';
  }

  discardCompletionHandle(handle) {
    const record = this.#handles.get(handle);
    if (!record || record.state !== 'pending') fail('completion', 'is not a pending handle for this runtime');
    record.state = 'discarded';
    record.staged.length = 0;
  }

  /** Called by the native operation owner only after retries/callbacks can no longer replay these receipts. */
  releaseOperationReceipts(operationIds) {
    if (!Array.isArray(operationIds)) fail('operationIds', 'must be a list of settled native operation IDs');
    for (const [index, id] of operationIds.entries()) {
      nonempty(id, `operationIds[${index}]`);
      const keys = this.#receiptKeysByOperation.get(id);
      if (!keys) continue;
      for (const key of keys) this.#receipts.delete(key);
      this.#receiptKeysByOperation.delete(id);
    }
  }

  #normalizeChange(input, path, { allowPendingReady = false } = {}) {
    object(input, path);
    nonempty(input.type, `${path}.type`);
    const type = input.type;
    if (type === 'entity-ready') {
      keys(input, ['type', 'entityKind', 'id', 'scope', 'completion'], path);
      enumValue(input.entityKind, KINDS, `${path}.entityKind`);
      nonempty(input.id, `${path}.id`);
      const scope = nativeScope(input.scope, input.entityKind, `${path}.scope`);
      const record = this.#handles.get(input.completion);
      if (!record || (record.state !== 'complete' && record.state !== 'published' && !(allowPendingReady && record.state === 'pending'))) fail(`${path}.completion`, 'must be a completed native handle for this runtime', 'await requested finalizers and complete its handle');
      if (record.entityKind !== input.entityKind || record.id !== input.id || record.scope !== stable(scope)) fail(`${path}.completion`, 'does not match entityKind, id, and scope');
      return { change: { type, entityKind: input.entityKind, id: input.id, scope, completion: input.completion }, identity: { type, entityKind: input.entityKind, id: input.id, scope, completion: record.number }, staged: record.staged };
    }
    if (type === 'party-membership') {
      keys(input, ['type', 'actorId', 'playerId', 'membership'], path);
      nonempty(input.actorId, `${path}.actorId`); nonempty(input.playerId, `${path}.playerId`);
      enumValue(input.membership, new Set(['joined', 'left']), `${path}.membership`);
      return { change: { ...input }, identity: { ...input } };
    }
    if (type === 'entity') {
      keys(input, ['type', 'projection', 'id', 'set', 'remove'], path);
      enumValue(input.projection, PROJECTIONS, `${path}.projection`);
      nonempty(input.id, `${path}.id`);
      if (!Array.isArray(input.set)) fail(`${path}.set`, 'must be a list of native projected field changes');
      const set = input.set.map((entry, index) => {
        const itemPath = `${path}.set[${index}]`;
        object(entry, itemPath); keys(entry, ['path', 'value'], itemPath);
        const field = nonempty(entry.path, `${itemPath}.path`);
        const schema = this.#schemas[input.projection][field];
        if (!schema) fail(`${itemPath}.path`, `"${field}" is not an ordinary ${input.projection} projection field`, 'keep nonprojected mechanics in native task context or register an approved native projection schema');
        const value = normalizeField(entry.value, schema, `${itemPath}.value`);
        return value === OMIT ? null : { path: field, value };
      }).filter(Boolean);
      const remove = input.remove === undefined ? [] : input.remove;
      if (!Array.isArray(remove)) fail(`${path}.remove`, 'must be a list of native projected field paths');
      const validatedRemove = remove.map((field, index) => {
        nonempty(field, `${path}.remove[${index}]`);
        if (!this.#schemas[input.projection][field]) fail(`${path}.remove[${index}]`, `"${field}" is not an ordinary ${input.projection} projection field`);
        return field;
      });
      const all = [...set.map(entry => entry.path), ...validatedRemove];
      if (new Set(all).size !== all.length) fail(path, 'sets or removes the same projected path more than once', 'supply one final value per path in this operation');
      const change = { type, projection: input.projection, id: input.id, set, remove: validatedRemove };
      return { change, identity: change };
    }
    if (type === 'remove') {
      keys(input, ['type', 'projection', 'id'], path);
      enumValue(input.projection, REMOVABLE, `${path}.projection`); nonempty(input.id, `${path}.id`);
      return { change: { ...input }, identity: { ...input } };
    }
    if (type === 'evidence') {
      keys(input, ['type', 'evidenceId', 'evidenceKind', 'text', 'sourceIds'], path);
      nonempty(input.evidenceId, `${path}.evidenceId`);
      enumValue(input.evidenceKind, EVIDENCE, `${path}.evidenceKind`);
      nonempty(input.text, `${path}.text`);
      if (!Array.isArray(input.sourceIds)) fail(`${path}.sourceIds`, 'must be a list of native source IDs');
      const sourceIds = input.sourceIds.map((value, index) => nonempty(value, `${path}.sourceIds[${index}]`));
      const change = { type, evidenceId: input.evidenceId, evidenceKind: input.evidenceKind, text: input.text, sourceIds };
      return { change, identity: change };
    }
    if (type === 'guidance') {
      keys(input, ['type', 'guidanceKind', 'sourceId', 'text'], path);
      enumValue(input.guidanceKind, GUIDANCE, `${path}.guidanceKind`);
      nonempty(input.sourceId, `${path}.sourceId`); nonempty(input.text, `${path}.text`);
      return { change: { ...input }, identity: { ...input } };
    }
    if (type === 'item-details') {
      keys(input, ['type', 'familyIds'], path);
      const familyIds = [...validateItemFamilyIds(input.familyIds)];
      const change = { type, familyIds };
      return { change, identity: change };
    }
    fail(`${path}.type`, `"${type}" is unsupported`, 'use entity-ready, party-membership, entity, remove, evidence, guidance, or item-details');
  }

  #prepareInput(input, { allowPendingReady = false } = {}) {
    object(input, 'contextUpdate');
    keys(input, ['runtimeGeneration', 'operationId', 'operationVersion', 'changes'], 'contextUpdate');
    runtimeToken(input.runtimeGeneration, 'contextUpdate.runtimeGeneration');
    if (input.runtimeGeneration !== this.#runtimeGeneration) fail('contextUpdate.runtimeGeneration', 'belongs to another world runtime');
    const operationId = nonempty(input.operationId, 'contextUpdate.operationId');
    const operationVersion = nonempty(input.operationVersion, 'contextUpdate.operationVersion');
    if (!Array.isArray(input.changes)) fail('contextUpdate.changes', 'must be a list');
    const normalized = input.changes.map((change, index) => this.#normalizeChange(change, `contextUpdate.changes[${index}]`, { allowPendingReady }));
    return { operationId, operationVersion, normalized };
  }

  validateCandidate(input, { allowPendingReady = false } = {}) {
    if (typeof allowPendingReady !== 'boolean') fail('allowPendingReady', 'must be true or false');
    this.#prepareInput(input, { allowPendingReady });
    return true;
  }

  append(input) {
    const { operationId, operationVersion, normalized } = this.#prepareInput(input);
    const identityValue = normalized.map(entry => entry.identity);
    const identity = stable(identityValue);
    const receiptKey = stable([operationId, operationVersion]);
    const prior = this.#receipts.get(receiptKey);
    if (prior) {
      if (prior.identity !== identity) fail(firstDifference(prior.identityValue, identityValue), `collides with operation ${operationId} version ${operationVersion}`, 'retry with the identical accepted native result or allocate a distinct native operation version');
      return Object.freeze({ disposition: 'duplicate', revision: null });
    }
    for (const entry of normalized) {
      if (entry.change.type !== 'entity-ready') continue;
      const handle = this.#handles.get(entry.change.completion);
      if (handle.state === 'published') fail('contextUpdate.changes', 'reuses a completion handle for another native operation', 'create a new handle for a distinct finalization');
    }
    const changes = normalized.flatMap(entry => [...(entry.staged || []), entry.change]);
    const epoch = this.#epoch;
    const nextCoverage = epoch ? new Map() : null;
    const fragments = [];
    const projectionEffects = [];
    const projectionState = new Map();
    for (const change of changes) {
      const result = this.#projectChange(change, {
        runtimeGeneration: this.#runtimeGeneration,
        turnToken: epoch?.turnToken ?? null,
        operationId,
        operationVersion,
        knownAbsentBefore: change.type === 'entity-ready' && this.#handles.get(change.completion).knownAbsentBefore,
        isCovered: key => Boolean(epoch && (nextCoverage.has(key)
          ? nextCoverage.get(key) !== null
          : epoch.coverage.has(key))),
        getCoveredValue: key => epoch
          ? (nextCoverage.has(key) ? nextCoverage.get(key) : epoch.coverage.get(key))
          : undefined,
        projectionState,
        stageProjectionEffect: effect => {
          if (typeof effect !== 'function') fail('projection effect', 'must be a function');
          projectionEffects.push(effect);
        }
      });
      object(result, `projection(${change.type})`);
      keys(result, ['components', 'occurrences', 'membershipName'], `projection(${change.type})`);
      const components = result.components ?? [];
      const occurrences = result.occurrences ?? [];
      if (!Array.isArray(components) || !Array.isArray(occurrences)) fail(`projection(${change.type})`, 'components and occurrences must be lists');
      if (change.type === 'party-membership') {
        if (components.length || occurrences.length) fail('projection(party-membership)', 'must return only the canonical actor name', 'use membershipName; party transitions are a single short line');
        const name = nonempty(result.membershipName, 'projection(party-membership).membershipName');
        fragments.push(`${xml(name)} ${change.membership === 'joined' ? 'joined' : 'left'} the party.`);
        continue;
      }
      if (result.membershipName !== undefined) fail(`projection(${change.type}).membershipName`, 'is only valid for party membership');
      for (const [index, component] of components.entries()) {
        const path = `projection(${change.type}).components[${index}]`;
        object(component, path); keys(component, ['key', 'value', 'removed', 'coveredOnly', 'beforeValue', 'beforeCovered', 'text'], path);
        const key = nonempty(component.key, `${path}.key`);
        if (component.coveredOnly !== undefined && component.coveredOnly !== true) fail(`${path}.coveredOnly`, 'must be true when supplied');
        if (component.coveredOnly === true && Object.hasOwn(component, 'text')) fail(`${path}.text`, 'cannot accompany coveredOnly:true');
        const text = component.coveredOnly === true ? null : nonempty(component.text, `${path}.text`);
        if (component.removed !== undefined && component.removed !== true) fail(`${path}.removed`, 'must be true when supplied');
        if (component.removed === true && Object.hasOwn(component, 'value')) fail(`${path}.value`, 'cannot accompany removed:true');
        const after = component.removed === true ? null : stable(cloneValue(component.value, `${path}.value`));
        let changed;
        if (epoch) {
          const covered = nextCoverage.has(key) || epoch.coverage.has(key);
          const current = nextCoverage.has(key) ? nextCoverage.get(key) : epoch.coverage.get(key);
          changed = component.removed === true ? covered && current !== null : !covered || current !== after;
        }
        else {
          if (typeof component.beforeCovered !== 'boolean') fail(`${path}.beforeCovered`, 'is required without an installed turn');
          changed = component.removed === true ? component.beforeCovered : !component.beforeCovered || stable(cloneValue(component.beforeValue, `${path}.beforeValue`)) !== after;
        }
        if (changed) {
          if (text) fragments.push(protectJournalControls(text));
          if (epoch) nextCoverage.set(key, after);
        }
      }
      for (const [index, occurrence] of occurrences.entries()) {
        const path = `projection(${change.type}).occurrences[${index}]`;
        object(occurrence, path); keys(occurrence, ['id', 'text'], path);
        const id = nonempty(occurrence.id, `${path}.id`);
        const rendered = protectJournalControls(nonempty(occurrence.text, `${path}.text`));
        const occurrenceKey = `occurrence:${id}`;
        const after = stable(rendered);
        const current = nextCoverage?.has(occurrenceKey)
          ? nextCoverage.get(occurrenceKey) : epoch?.coverage.get(occurrenceKey);
        if (current === after) continue;
        fragments.push(rendered);
        if (epoch) nextCoverage.set(occurrenceKey, after);
      }
    }
    const disposition = fragments.length ? (epoch ? 'appended' : 'included-in-next-base') : 'unchanged';
    if (epoch) {
      if (fragments.length) epoch.entries.push(fragments.join('\n'));
      for (const [key, value] of nextCoverage) {
        if (value === null) epoch.coverage.delete(key);
        else epoch.coverage.set(key, value);
      }
      if (fragments.length) {
        epoch.revision += 1;
        epoch.composed = null;
      }
    }
    this.#receipts.set(receiptKey, { operationId, identity, identityValue, disposition });
    if (!this.#receiptKeysByOperation.has(operationId)) this.#receiptKeysByOperation.set(operationId, new Set());
    this.#receiptKeysByOperation.get(operationId).add(receiptKey);
    for (const entry of normalized) if (entry.change.type === 'entity-ready') {
      const handle = this.#handles.get(entry.change.completion);
      handle.staged.length = 0;
      handle.state = 'published';
    }
    for (const effect of projectionEffects) effect();
    return Object.freeze({ disposition, revision: disposition === 'appended' ? epoch.revision : null });
  }

  compose() {
    const epoch = this.#epoch;
    if (!epoch) throw new Error('No turn prompt context is installed for this runtime.');
    if (epoch.composed) return epoch.composed;
    const journal = epoch.entries.length ? `${epoch.entries.join('\n')}\n` : '';
    epoch.composed = Object.freeze({
      runtimeGeneration: this.#runtimeGeneration,
      turnToken: epoch.turnToken,
      revision: epoch.revision,
      systemPrompt: epoch.core.systemPrompt,
      generationPrefix: `${epoch.core.generationPrefix}<contextUpdate>\n${journal}</contextUpdate>\n${BASE_END}`
    });
    return epoch.composed;
  }
}

module.exports = TurnPromptContext;
