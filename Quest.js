const yaml = require('js-yaml');
const fs = require('fs');
const SanitizedStringMap = require('./SanitizedStringMap.js');
const { findPackageJSON } = require('module');
const Globals = require('./Globals.js');
const IdGenerator = require('./IdGenerator.js');
const { questRewardBenefitRegistry } = require('./QuestRewardBenefitRegistry.js');
const QuestRewardResults = require('./QuestRewardResults.js');


class QuestObjective {
  #id = null;
  description = '';
  completed = false;
  optional = false;

  constructor(description, optional = false, id = null) {
    if (typeof description !== 'string' || !description.trim()) {
      throw new Error('QuestObjective description must be a non-empty string');
    }
    this.description = description;
    this.optional = Boolean(optional);
    this.#id = (typeof id === 'string' && id.trim()) ? id.trim() : QuestObjective.generateId(description);
    IdGenerator.register('objective', this.#id);
  }

  static generateId(description) {
    return IdGenerator.next('objective', description);
  }

  toJSON() {
    return {
      id: this.#id,
      description: this.description,
      completed: this.completed,
      optional: this.optional
    };
  }

  static fromJSON(data) {
    const obj = new QuestObjective(data.description, data.optional, data.id || null);
    obj.completed = Boolean(data.completed);
    return obj;
  }

  get id() {
    return this.#id;
  }
}

class Quest {
  #id = null;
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
      const error = new Error(`Quest ${this.#id} committed, but its context notification failed: ${cause.message}`, { cause });
      error.committedOperationId = pending.input.operationId;
      throw error;
    }
  }

  #commitObjectiveChange({ remove = false, paths = ['objectives'] } = {}, mutator) {
    this.#retryContextNotification();
    if (!paths.length || !Globals.contextPublicationReady || !Globals.currentPlayer?.currentQuests?.includes(this)) return mutator();
    const version = this.#contextMutationVersion + 1;
    const input = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: `quest:${this.#id}`, operationVersion: String(version),
      changes: [remove ? { type: 'remove', projection: 'quest', id: this.#id }
        : { type: 'entity', projection: 'quest', id: this.#id,
          set: paths.map(path => ({ path, value: ['objectives', 'rewards', 'rewardNotes'].includes(path) ? []
            : ['level', 'rewardXp'].includes(path) ? 0 : 'changed' })) },
        ...(remove ? [{ type: 'entity', projection: 'actor', id: Globals.currentPlayer.id,
          set: [{ path: 'activeQuestCount', value: 0 }] }] : [])] };
    const capture = Globals.captureContextBeforeChange(input);
    let result;
    try { result = mutator(); }
    catch (error) { Globals.releaseContextBeforeChange(capture); throw error; }
    this.#contextMutationVersion = version;
    this.#pendingContextNotification = { input, capture };
    this.#retryContextNotification();
    return result;
  }
  #originLocationLevel = null;
  #relativeLevel = null;
  objectives = [];
  description = '';
  name = '';
  rewardItems = [];
  rewardCurrency = 0;
  rewardXp = 0;
  rewardFactionReputation = {};
  rewardNpcDispositions = [];
  rewardBenefits = [];
  rewardNotes = [];
  appliedRewardBenefitIds = [];
  rewardBenefitResults = {};
  rewardLargeItems = [];
  largeItemDeliveries = {};
  rewardNotesPresented = false;
  rewardClaimed = false;
  secretNotes = '';
  giverId = null;
  giverName = '';
  secretNotes = '';
  paused = false;

  static #indexByName = new SanitizedStringMap();
  static #indexById = new Map();

  static normalizeInteger(value, field, { required = false, minimum = null } = {}) {
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
      if (required) throw new Error(`${field} is required.`);
      return null;
    }
    const text = typeof value === 'string' ? value.trim() : null;
    const numeric = text === null ? value : Number(text);
    if ((text !== null && !/^[+-]?\d+$/.test(text)) || !Number.isSafeInteger(numeric)
        || (minimum !== null && numeric < minimum)) {
      throw new Error(`${field} must be ${minimum === null ? 'an integer' : `an integer greater than or equal to ${minimum}`}; provide a whole number without units or decimal fractions.`);
    }
    return numeric;
  }

  static normalizeLevelData({ originLocationLevel, relativeLevel } = {}, { required = false } = {}) {
    const origin = Quest.normalizeInteger(originLocationLevel, 'quest.originLocationLevel', { required, minimum: 1 });
    const relative = Quest.normalizeInteger(relativeLevel, 'quest.relativeLevel');
    if (origin === null) {
      if (relative !== null) {
        throw new Error('quest.relativeLevel requires quest.originLocationLevel; preserve an existing origin level or supply both fields when creating a leveled quest.');
      }
      return { originLocationLevel: null, relativeLevel: null, level: null };
    }
    if (relative === null) throw new Error('quest.relativeLevel is required for a quest with an originLocationLevel.');
    const level = origin + relative;
    if (!Number.isSafeInteger(level) || level <= 0) {
      throw new Error(`quest.relativeLevel (${relative}) plus quest.originLocationLevel (${origin}) must produce a positive integer quest.level; use relativeLevel greater than ${-origin}.`);
    }
    return { originLocationLevel: origin, relativeLevel: relative, level };
  }

  static normalizeSavedLevelData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Saved quest level normalization requires a quest object.');
    }
    const levels = Quest.normalizeLevelData(data);
    if (levels.level !== null) return { ...levels, rewardXp: data.rewardXp };
    const storedXp = Quest.normalizeInteger(data.rewardXp, 'quest.rewardXp', { minimum: 0 });
    const requiredObjectives = Array.isArray(data.objectives)
      ? data.objectives.filter(objective => objective && !objective.optional).length : 0;
    return {
      originLocationLevel: 1,
      relativeLevel: 0,
      level: 1,
      rewardXp: storedXp > 0 ? storedXp : 25 * (requiredObjectives || 1),
    };
  }

  get originLocationLevel() { return this.#originLocationLevel; }
  get relativeLevel() { return this.#relativeLevel; }
  set relativeLevel(value) {
    const levels = Quest.normalizeLevelData({ originLocationLevel: this.#originLocationLevel, relativeLevel: value });
    this.#relativeLevel = levels.relativeLevel;
  }
  get level() {
    return this.#originLocationLevel + this.#relativeLevel;
  }

  static #normalizeRewardFactionReputation(value) {
    if (value === null || value === undefined) {
      return {};
    }

    let entries = null;
    if (value instanceof Map) {
      entries = Array.from(value.entries());
    } else if (Array.isArray(value)) {
      entries = value
        .map((entry) => {
          if (!entry || typeof entry !== 'object') {
            return null;
          }
          const rawFactionId = typeof entry.factionId === 'string'
            ? entry.factionId
            : (typeof entry.name === 'string' ? entry.name : '');
          const rawDelta = entry.delta ?? entry.amount ?? entry.value;
          return [rawFactionId, rawDelta];
        })
        .filter(Boolean);
    } else if (typeof value === 'object') {
      entries = Object.entries(value);
    } else {
      throw new Error('rewardFactionReputation must be an object, array, or Map.');
    }

    const normalized = {};
    for (const [rawFactionId, rawDelta] of entries) {
      if (typeof rawFactionId !== 'string') {
        throw new Error('rewardFactionReputation keys must be strings.');
      }
      const factionId = rawFactionId.trim();
      if (!factionId) {
        throw new Error('rewardFactionReputation keys must be non-empty strings.');
      }
      const delta = Number(rawDelta);
      if (!Number.isFinite(delta) || !Number.isInteger(delta)) {
        throw new Error(`rewardFactionReputation["${factionId}"] must be a finite integer.`);
      }
      if (delta === 0) {
        continue;
      }
      normalized[factionId] = delta;
    }

    return normalized;
  }

  static normalizeRewardNpcDispositions(value) {
    if (value === null || value === undefined || value === '') {
      return [];
    }
    if (!Array.isArray(value)) {
      throw new Error('rewardNpcDispositions must be an array.');
    }

    const normalizeDispositionEntries = (rawDispositions, npcLabel) => {
      let dispositionEntries = null;
      if (Array.isArray(rawDispositions)) {
        dispositionEntries = rawDispositions;
      } else if (rawDispositions && typeof rawDispositions === 'object') {
        dispositionEntries = Object.entries(rawDispositions).map(([type, intensity]) => ({
          type,
          intensity
        }));
      } else {
        throw new Error(`rewardNpcDispositions for "${npcLabel}" must include dispositions.`);
      }

      return dispositionEntries
        .map((entry) => {
          if (!entry || typeof entry !== 'object') {
            throw new Error(`rewardNpcDispositions for "${npcLabel}" contains a non-object disposition.`);
          }
          const type = typeof entry.type === 'string' ? entry.type.trim() : '';
          if (!type) {
            throw new Error(`rewardNpcDispositions for "${npcLabel}" contains a disposition without a type.`);
          }

          const intensity = Number(entry.intensity ?? entry.amount ?? entry.delta ?? entry.value);
          if (!Number.isFinite(intensity) || !Number.isInteger(intensity)) {
            throw new Error(`rewardNpcDispositions for "${npcLabel}" ${type} intensity must be an integer.`);
          }
          if (intensity === 0) {
            return null;
          }

          const reason = typeof entry.reason === 'string' && entry.reason.trim()
            ? entry.reason.trim()
            : null;

          return {
            type,
            intensity,
            reason
          };
        })
        .filter(Boolean);
    };

    return value
      .map((entry) => {
        if (!entry || typeof entry !== 'object') {
          throw new Error('rewardNpcDispositions entries must be objects.');
        }

        const npcId = typeof entry.npcId === 'string' && entry.npcId.trim()
          ? entry.npcId.trim()
          : (typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null);
        const npcName = typeof entry.npcName === 'string' && entry.npcName.trim()
          ? entry.npcName.trim()
          : (typeof entry.name === 'string' && entry.name.trim()
            ? entry.name.trim()
            : (typeof entry.npc === 'string' && entry.npc.trim() ? entry.npc.trim() : null));

        if (!npcId && !npcName) {
          throw new Error('rewardNpcDispositions entries must include npcId or npcName.');
        }

        const npcLabel = npcName || npcId;
        const dispositions = normalizeDispositionEntries(entry.dispositions, npcLabel);
        if (!dispositions.length) {
          return null;
        }

        return {
          npcId,
          npcName,
          dispositions
        };
      })
      .filter(Boolean);
  }

  static normalizeRewardItems(value) {
    if (value === null || value === undefined || value === '') {
      return [];
    }

    const entries = Array.isArray(value) ? value : [value];
    return entries.map((entry, index) => {
      if (typeof entry === 'string') {
        const name = entry.trim();
        if (!name) {
          return null;
        }
        return { name, description: '' };
      }
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error('rewardItems entries must be strings or objects.');
      }

      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (!name) {
        throw new Error('rewardItems entries must have a non-empty name.');
      }
      const description = typeof entry.description === 'string'
        ? entry.description.trim()
        : '';
      const rarityValue = entry.rarity;
      if (rarityValue == null || (typeof rarityValue === 'string' && !rarityValue.trim())) {
        return { name, description };
      }
      const rarity = typeof rarityValue === 'string'
        ? require('./Thing.js').getRarityDefinition(rarityValue)?.key
        : null;
      if (!rarity) {
        throw new Error(`quest.rewardItems[${index}].rarity must be a configured item rarity. Use a configured rarity key or omit rarity to let item generation choose.`);
      }
      return { name, description, rarity };
    }).filter(Boolean);
  }

  static normalizeRewardBenefits(value, context = {}) {
    return questRewardBenefitRegistry.normalizeAll(value, context);
  }

  static normalizeRewardNotes(value) {
    if (value === null || value === undefined || value === '') {
      return [];
    }
    if (!Array.isArray(value)) {
      throw new Error('rewardNotes must be an array.');
    }
    const seen = new Set();
    return value.map((entry) => {
      if (typeof entry !== 'string' || !entry.trim()) {
        throw new Error('rewardNotes entries must be non-empty strings.');
      }
      return entry.trim();
    }).filter((entry) => {
      if (seen.has(entry)) {
        return false;
      }
      seen.add(entry);
      return true;
    });
  }

  static normalizeRewardLargeItems(value, context = {}) {
    return require('./QuestLargeItemRewardService.js').normalizeRewardLargeItems(value, context);
  }

  static normalizeLargeItemDeliveries(value, context = {}) {
    return require('./QuestLargeItemRewardService.js').normalizeDeliveries(value, context);
  }

  static normalizeRewardBenefitResults(value, context = {}) {
    return QuestRewardResults.normalizeMap(value, context);
  }

  static normalizeAppliedRewardBenefitIds(value) {
    if (value === null || value === undefined || value === '') {
      return [];
    }
    if (!Array.isArray(value)) {
      throw new Error('appliedRewardBenefitIds must be an array.');
    }
    return Array.from(new Set(value.map((entry) => {
      if (typeof entry !== 'string' || !entry.trim()) {
        throw new Error('appliedRewardBenefitIds entries must be non-empty strings.');
      }
      return entry.trim();
    })));
  }

  constructor(options = {}) {
    const providedId = typeof options.id === 'string' && options.id.trim() ? options.id.trim() : null;
    this.#id = providedId || IdGenerator.next('quest', options.name);
    IdGenerator.register('quest', this.#id);

    const rawObjectives = Array.isArray(options.objectives) ? options.objectives : [];
    this.objectives = rawObjectives
      .map(entry => {
        if (!entry) {
          return null;
        }
        if (entry instanceof QuestObjective) {
          return entry;
        }
        if (typeof entry === 'string') {
          return new QuestObjective(entry, false);
        }
        if (entry && typeof entry.description === 'string') {
          const objective = new QuestObjective(entry.description, Boolean(entry.optional), entry.id);
          if (typeof entry.completed === 'boolean') {
            objective.completed = entry.completed;
          }
          return objective;
        }
        return null;
      })
      .filter(Boolean);

    this.name = typeof options.name === 'string' ? options.name.trim() : '';
    if (!this.name) {
      throw new Error('Quest name must be a non-empty string');
    }
    this.description = typeof options.description === 'string' ? options.description : '';
    this.secretNotes = typeof options.secretNotes === 'string' ? options.secretNotes : '';
    const levels = Quest.normalizeLevelData(options, { required: true });
    this.#originLocationLevel = levels.originLocationLevel;
    this.#relativeLevel = levels.relativeLevel;

    this.rewardItems = Quest.normalizeRewardItems(options.rewardItems);

    const currencyValue = Number(options.rewardCurrency);
    this.rewardCurrency = Number.isFinite(currencyValue) ? Math.max(0, Math.floor(currencyValue)) : 0;

    this.rewardXp = Quest.normalizeInteger(options.rewardXp, 'quest.rewardXp', { minimum: 0 }) ?? 0;
    this.rewardFactionReputation = Quest.#normalizeRewardFactionReputation(
      options.rewardFactionReputation,
    );
    this.rewardNpcDispositions = Quest.normalizeRewardNpcDispositions(
      options.rewardNpcDispositions,
    );
    this.rewardBenefits = Quest.normalizeRewardBenefits(options.rewardBenefits);
    this.rewardNotes = Quest.normalizeRewardNotes(options.rewardNotes);
    this.appliedRewardBenefitIds = Quest.normalizeAppliedRewardBenefitIds(
      options.appliedRewardBenefitIds,
    );
    this.rewardBenefitResults = Quest.normalizeRewardBenefitResults(options.rewardBenefitResults, { questId: this.#id, benefits: this.rewardBenefits });
    this.rewardLargeItems = Quest.normalizeRewardLargeItems(options.rewardLargeItems);
    this.largeItemDeliveries = Quest.normalizeLargeItemDeliveries(options.largeItemDeliveries, { questId: this.#id, rewardLargeItems: this.rewardLargeItems });
    this.rewardNotesPresented = Boolean(options.rewardNotesPresented);

    this.rewardClaimed = Boolean(options.rewardClaimed);
    this.paused = Boolean(options.paused);
    const questLineId = typeof options.questLineId === 'string' ? options.questLineId.trim() : '';
    const stageId = typeof options.stageId === 'string' ? options.stageId.trim() : '';
    const substageId = typeof options.substageId === 'string' ? options.substageId.trim() : '';
    if (Boolean(questLineId) !== Boolean(stageId)) {
      throw new Error(`Quest "${this.name}" must set both questLineId and stageId (a main quest stage) or neither.`);
    }
    this.questLineId = questLineId || null;
    this.stageId = stageId || null;
    if (substageId && !stageId) {
      throw new Error(`Quest "${this.name}" must set questLineId and stageId when it sets substageId.`);
    }
    this.substageId = substageId || null;

    this.giverName = typeof options.giverName === 'string' ? options.giverName.trim() : '';

    if (options.giver && typeof options.giver === 'object') {
      this.giverId = options.giver.id || null;
      if (typeof options.giver.name === 'string' && options.giver.name.trim()) {
        this.giverName = options.giver.name.trim();
      }
    } else {
      this.giverId = options.giverId || null;
    }

    if (this.giverId && typeof this.giverId === 'string') {
      this.giverId = this.giverId.trim() || null;
    }

    Quest.#indexByName.set(this.name, this);
    Quest.#indexById.set(this.#id, this);
  }

  get id() {
    return this.#id;
  }

  static getByName(name) {
    if (typeof name !== 'string' || !name.trim()) {
      return null;
    }
    return Quest.#indexByName.get(name.trim()) || null;
  }

  static getById(id) {
    if (typeof id !== 'string' || !id.trim()) {
      return null;
    }
    return Quest.#indexById.get(id.trim()) || null;
  }

  static clear() {
    Quest.#indexByName.clear();
    Quest.#indexById.clear();
  }

  static unregister(quest) {
    if (!(quest instanceof Quest)) throw new Error('Quest.unregister requires a canonical Quest instance.');
    if (Quest.#indexById.get(quest.id) === quest) Quest.#indexById.delete(quest.id);
    for (const [name, indexedQuest] of Quest.#indexByName) {
      if (indexedQuest === quest) Quest.#indexByName.delete(name);
    }
  }

  get giver() {
    if (this.giverId) {
      const Player = require('./Player.js');
      return Player.getById(this.giverId) || null;
    }
    return null;
  }

  set giver(player) {
    if (player && typeof player === 'object') {
      this.giverId = player.id || null;
      if (typeof player.name === 'string' && player.name.trim()) {
        this.giverName = player.name.trim();
      }
    } else {
      this.giverId = null;
      this.giverName = '';
    }
  }

  get completed() {
    return this.objectives.every(obj => obj.completed || obj.optional);
  }

  addObjective(description, optional = false) {
    const objective = new QuestObjective(description, optional);
    this.#commitObjectiveChange({}, () => this.objectives.push(objective));
  }

  replaceObjectives(objectives) {
    const prepared = this.#prepareObjectiveList(objectives);
    const completed = prepared.every(objective => objective.completed || objective.optional);
    return this.#commitObjectiveChange({ remove: completed }, () => { this.objectives = prepared; });
  }

  #prepareObjectiveList(objectives) {
    if (!Array.isArray(objectives)) throw new TypeError('Quest objectives must be an array.');
    return objectives.map((entry, index) => {
      if (entry instanceof QuestObjective) return entry;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new TypeError(`Quest objectives[${index}] must be an objective record.`);
      }
      const objective = new QuestObjective(entry.description, entry.optional, entry.id ?? null);
      if (entry.completed !== undefined && typeof entry.completed !== 'boolean') {
        throw new TypeError(`Quest objectives[${index}].completed must be a boolean.`);
      }
      objective.completed = entry.completed === true;
      return objective;
    });
  }

  commitEditableFields(fields, { giver = undefined } = {}) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      throw new TypeError('Quest editable fields must be an object.');
    }
    const allowed = new Set(['name', 'description', 'secretNotes', 'rewardCurrency', 'rewardXp',
      'relativeLevel', 'rewardItems', 'rewardFactionReputation', 'rewardNpcDispositions',
      'rewardBenefits', 'rewardLargeItems', 'rewardNotes', 'objectives', 'rewardClaimed',
      'paused', 'giverName']);
    for (const key of Object.keys(fields)) if (!allowed.has(key)) {
      throw new TypeError(`Quest editable field ${key} is unsupported; supply only validated quest editor fields.`);
    }
    if (giver !== undefined && (!giver || typeof giver.id !== 'string' || !giver.id.trim()
      || typeof giver.name !== 'string' || !giver.name.trim()
      || require('./Player.js').getById(giver.id) !== giver)) {
      throw new TypeError('Quest editable giver must be the exact installed canonical character; supply a resolved character or omit giver.');
    }
    const prepared = { ...fields };
    if (Object.hasOwn(prepared, 'objectives')) prepared.objectives = this.#prepareObjectiveList(prepared.objectives);
    if (Object.hasOwn(prepared, 'relativeLevel')) {
      Quest.normalizeLevelData({ originLocationLevel: this.#originLocationLevel,
        relativeLevel: prepared.relativeLevel });
    }
    const projected = new Set();
    const mapping = { name: 'name', description: 'description', secretNotes: 'secretNotes',
      rewardXp: 'rewardXp', relativeLevel: 'level', rewardItems: 'rewards', rewardCurrency: 'rewards',
      rewardFactionReputation: 'rewards', rewardNpcDispositions: 'rewards',
      rewardBenefits: 'rewards', rewardLargeItems: 'rewards', rewardNotes: 'rewardNotes',
      objectives: 'objectives', giverName: 'giver' };
    for (const key of Object.keys(prepared)) if (mapping[key]) projected.add(mapping[key]);
    const finalObjectives = prepared.objectives || this.objectives;
    const completed = finalObjectives.every(objective => objective.completed || objective.optional);
    const snapshot = Object.fromEntries(Object.keys(prepared).map(key => [key, this[key]]));
    const previousGiverId = this.giverId;
    return this.#commitObjectiveChange({ remove: completed, paths: [...projected] }, () => {
      try {
        Object.assign(this, prepared);
        if (giver) this.giver = giver;
      }
      catch (error) {
        for (const [key, value] of Object.entries(snapshot)) {
          if (key === 'relativeLevel') this.#relativeLevel = value;
          else this[key] = value;
        }
        this.giverId = previousGiverId;
        throw error;
      }
      return this;
    });
  }

  completeObjective(index) {
    if (index >= 0 && index < this.objectives.length) {
      if (this.objectives[index].completed) return;
      const completed = this.objectives.every((objective, objectiveIndex) =>
        objectiveIndex === index || objective.completed || objective.optional);
      this.#commitObjectiveChange({ remove: completed }, () => { this.objectives[index].completed = true; });
    } else {
      throw new Error('Invalid objective index');
    }
  }

  toJSON() {
    return {
      id: this.#id,
      name: this.name,
      description: this.description,
      originLocationLevel: this.originLocationLevel,
      relativeLevel: this.relativeLevel,
      level: this.level,
      objectives: this.objectives.map(obj => (obj.toJSON())),
      rewardItems: Quest.normalizeRewardItems(this.rewardItems),
      rewardCurrency: this.rewardCurrency,
      rewardXp: this.rewardXp,
      rewardFactionReputation: { ...this.rewardFactionReputation },
      rewardNpcDispositions: Quest.normalizeRewardNpcDispositions(this.rewardNpcDispositions),
      rewardBenefits: structuredClone(this.rewardBenefits),
      rewardNotes: Quest.normalizeRewardNotes(this.rewardNotes),
      appliedRewardBenefitIds: Quest.normalizeAppliedRewardBenefitIds(this.appliedRewardBenefitIds),
      rewardBenefitResults: structuredClone(this.rewardBenefitResults),
      rewardLargeItems: structuredClone(this.rewardLargeItems),
      largeItemDeliveries: structuredClone(this.largeItemDeliveries),
      rewardNotesPresented: Boolean(this.rewardNotesPresented),
      secretNotes: this.secretNotes || null,
      rewardClaimed: Boolean(this.rewardClaimed),
      paused: Boolean(this.paused),
      questLineId: this.questLineId || null,
      stageId: this.stageId || null,
      ...(this.substageId && { substageId: this.substageId }),
      giverId: this.giverId || null,
      giverName: this.giverName || null,
      giver: this.giverName || null,
      completed: this.completed,
      secretNotes: this.secretNotes || null
    };
  }

  static fromJSON(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('Quest.fromJSON requires quest data.');
    }

    const savedLevelData = Quest.normalizeSavedLevelData(data);
    const rewardItems = Array.isArray(data.rewardItems)
      ? data.rewardItems
      : (typeof data.rewardItems === 'string' && data.rewardItems.trim() ? [data.rewardItems.trim()] : []);

    const rawGiver = data.giver;
    const giverId = typeof data.giverId === 'string'
      ? data.giverId.trim()
      : (rawGiver && typeof rawGiver === 'object' && typeof rawGiver.id === 'string'
        ? rawGiver.id.trim()
        : null);

    const giverName = typeof data.giverName === 'string'
      ? data.giverName.trim()
      : (rawGiver && typeof rawGiver === 'object' && typeof rawGiver.name === 'string'
        ? rawGiver.name.trim()
        : (typeof rawGiver === 'string' ? rawGiver.trim() : ''));

    const quest = new Quest({
      id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : null,
      name: data.name,
      description: data.description,
      originLocationLevel: savedLevelData.originLocationLevel,
      relativeLevel: savedLevelData.relativeLevel,
      rewardItems,
      rewardCurrency: data.rewardCurrency,
      rewardXp: savedLevelData.rewardXp,
      rewardFactionReputation: data.rewardFactionReputation,
      rewardNpcDispositions: data.rewardNpcDispositions,
      rewardBenefits: data.rewardBenefits,
      rewardNotes: data.rewardNotes,
      appliedRewardBenefitIds: data.appliedRewardBenefitIds,
      rewardBenefitResults: data.rewardBenefitResults,
      rewardLargeItems: data.rewardLargeItems,
      largeItemDeliveries: data.largeItemDeliveries,
      rewardNotesPresented: Boolean(data.rewardNotesPresented),
      secretNotes: typeof data.secretNotes === 'string' ? data.secretNotes : '',
      giverId,
      giverName,
      rewardClaimed: Boolean(data.rewardClaimed),
      paused: Boolean(data.paused),
      questLineId: data.questLineId || null,
      stageId: data.stageId || null,
      substageId: data.substageId,
      objectives: [],
      secretNotes: data.secretNotes || null
    });

    quest.objectives = [];
    if (Array.isArray(data.objectives)) {
      data.objectives.forEach(objData => {
        try {
          const objective = QuestObjective.fromJSON(objData);
          quest.objectives.push(objective);
        } catch (error) {
          console.warn('Failed to deserialize quest objective:', error?.message || error);
        }
      });
    }
    return quest;
  }

  static filterActiveQuests(quests = [], { includePaused = false } = {}) {
    if (!Array.isArray(quests)) {
      throw new TypeError('Quest.filterActiveQuests requires an array of quests.');
    }
    return quests.filter(quest => {
      if (!quest) {
        return false;
      }
      const isCompleted = Boolean(quest.completed);
      const isPaused = Boolean(quest.paused);
      if (isCompleted) {
        return false;
      }
      if (!includePaused && isPaused) {
        return false;
      }
      return true;
    });
  }

}

Quest.QuestObjective = QuestObjective;
module.exports = Quest;
