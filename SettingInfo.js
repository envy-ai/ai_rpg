const crypto = require('crypto');
const yaml = require('js-yaml');
const fs = require('fs');
const path = require('path');
const Globals = require('./Globals.js');
const IdGenerator = require('./IdGenerator.js');
const { normalizeUnifiedTonalScaleSelections } = require('./UnifiedTonalScale.js');

/**
 * SettingInfo class for AI RPG
 * Represents custom game settings and world configurations
 * Uses ES13 syntax with private fields and modern JavaScript features
 */
class SettingInfo {
  // Private fields - encapsulated state
  #id;
  #name;
  #description;
  #theme;
  #genre;
  #startingLocationType;
  #magicLevel;
  #techLevel;
  #tone;
  #difficulty;
  #currencyName;
  #currencyNamePlural;
  #currencyValueNotes;
  #writingStyleNotes;
  #baseContextPreamble;
  #characterGenInstructions;
  #npcNamingGuidance;
  #locationItemGenerationNotes;
  #imagePromptPrefixCharacter;
  #imagePromptPrefixLocation;
  #imagePromptPrefixItem;
  #imagePromptPrefixScenery;
  #imagePromptPrefixFaction;
  #imagePromptPrefixAbility;
  #imagePromptPrefixTechnique;
  #imagePromptPrefixDiscipline;
  #imagePromptPrefixFavor;
  #imagePromptInstructionsCharacter;
  #imagePromptInstructionsLocation;
  #imagePromptInstructionsItem;
  #imagePromptInstructionsScenery;
  #imagePromptInstructionsFaction;
  #imagePromptInstructionsAbility;
  #imagePromptInstructionsTechnique;
  #imagePromptInstructionsDiscipline;
  #imagePromptInstructionsFavor;
  #useGlobalImageGenerationSettings;
  #useGlobalImageEditSettings;
  #imageGenerationSettings;
  #imageEditSettings;
  #playerStartingLevel;
  #levelUpRestoresHealth;
  #defaultStartingCurrency;
  #defaultPlayerName;
  #defaultPlayerDescription;
  #defaultStartingLocation;
  #defaultStartMonth;
  #defaultStartDay;
  #defaultStartTime;
  #defaultExistingSkills;
  #hidingAttribute;
  #hidingSkill;
  #perceptionAttribute;
  #perceptionSkill;
  #defaultFactionCount;
  #defaultFactions;
  #techniqueDisciplines;
  #calendarDefinition;
  #unifiedTonalScale;
  #createdAt;
  #lastUpdated;
  #availableClasses;
  #availableRaces;
  #customSlopWords;
  #modSettings;

  // Static indexing maps
  static #indexByID = new Map();
  static #indexByName = new Map();
  static #validFactionRelationStatuses = new Set(['allied', 'neutral', 'hostile', 'rival']);

  static #normalizeExistingSkills(value) {
    return SettingInfo.#normalizeStringList(value);
  }

  static #normalizeSelectorValue(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  static #normalizeLevelUpRestoresHealth(value = true) {
    if (typeof value !== 'boolean') {
      throw new TypeError('levelUpRestoresHealth must be a boolean. Use true to restore health or false to preserve the HP percentage when leveling up.');
    }
    return value;
  }

  static #normalizeStringList(value) {
    const entries = Array.isArray(value)
      ? value
      : (typeof value === 'string' ? value.split(/\r?\n/) : []);

    return entries
      .map(entry => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(entry => entry.length > 0);
  }

  static #cloneJsonObject(value, fieldName) {
    if (value === null || value === undefined) {
      return {};
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`${fieldName} must be an object.`);
    }
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (error) {
      throw new Error(`${fieldName} must be JSON-serializable: ${error.message}`);
    }
  }

  static #normalizeModSettings(value) {
    const normalized = SettingInfo.#cloneJsonObject(value || {}, 'modSettings');
    for (const [namespace, namespaceSettings] of Object.entries(normalized)) {
      if (!namespace || typeof namespace !== 'string') {
        throw new Error('modSettings namespaces must be non-empty strings.');
      }
      if (namespaceSettings === null || typeof namespaceSettings !== 'object' || Array.isArray(namespaceSettings)) {
        throw new Error(`modSettings.${namespace} must be an object.`);
      }
    }
    return normalized;
  }

  static #normalizeFactionCount(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error('defaultFactionCount must be a non-negative integer or null.');
    }
    return parsed;
  }

  static #normalizeFactionViolenceLevel(value, indexLabel = '') {
    if (value === null || value === undefined || value === '') {
      return 1;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
      throw new Error(`defaultFactions${indexLabel}.violenceLevel must be an integer from 1 to 5.`);
    }
    return parsed;
  }

  static #normalizeDefaultStartInteger(value, fieldName, fallback, minimum, maximum = null) {
    if (value === null || value === undefined || value === '') {
      return fallback;
    }
    const parsed = Number(value);
    const exceedsMaximum = maximum !== null && parsed > maximum;
    if (!Number.isInteger(parsed) || parsed < minimum || exceedsMaximum) {
      const range = maximum === null ? `at least ${minimum}` : `between ${minimum} and ${maximum}`;
      throw new Error(`${fieldName} must be an integer ${range}.`);
    }
    return parsed;
  }

  static #generateSettingFactionId() {
    const random = crypto.randomBytes(6).toString('hex');
    return `setting_faction_${Date.now()}_${random}`;
  }

  static #normalizeFactionAssets(value, indexLabel = '') {
    if (value === null || value === undefined) {
      return [];
    }
    if (!Array.isArray(value)) {
      throw new Error(`defaultFactions${indexLabel}.assets must be an array.`);
    }

    return value.map((asset, assetIndex) => {
      if (!asset || typeof asset !== 'object' || Array.isArray(asset)) {
        throw new Error(`defaultFactions${indexLabel}.assets[${assetIndex}] must be an object.`);
      }
      const name = typeof asset.name === 'string' ? asset.name.trim() : '';
      if (!name) {
        throw new Error(`defaultFactions${indexLabel}.assets[${assetIndex}].name is required.`);
      }
      const type = typeof asset.type === 'string' ? asset.type.trim() : '';
      const description = typeof asset.description === 'string' ? asset.description.trim() : '';
      const normalized = { name };
      if (type) normalized.type = type;
      if (description) normalized.description = description;
      return normalized;
    });
  }

  static #normalizeFactionTiers(value, indexLabel = '') {
    if (value === null || value === undefined) {
      return [];
    }
    if (!Array.isArray(value)) {
      throw new Error(`defaultFactions${indexLabel}.reputationTiers must be an array.`);
    }

    const normalized = value.map((tier, tierIndex) => {
      if (!tier || typeof tier !== 'object' || Array.isArray(tier)) {
        throw new Error(`defaultFactions${indexLabel}.reputationTiers[${tierIndex}] must be an object.`);
      }
      const threshold = Number(tier.threshold);
      if (!Number.isFinite(threshold)) {
        throw new Error(`defaultFactions${indexLabel}.reputationTiers[${tierIndex}].threshold must be numeric.`);
      }
      const label = typeof tier.label === 'string' ? tier.label.trim() : '';
      const perks = SettingInfo.#normalizeStringList(tier.perks || []);
      const penalties = SettingInfo.#normalizeStringList(tier.penalties || []);
      return {
        threshold,
        label,
        perks,
        penalties
      };
    });

    normalized.sort((a, b) => a.threshold - b.threshold);
    return normalized;
  }

  static #normalizeFactionRelations(value, { validFactionIds = null, currentFactionId = null, indexLabel = '' } = {}) {
    if (value === null || value === undefined) {
      return {};
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`defaultFactions${indexLabel}.relations must be an object keyed by faction id.`);
    }

    const normalized = {};
    for (const [rawTargetId, relation] of Object.entries(value)) {
      const targetId = typeof rawTargetId === 'string' ? rawTargetId.trim() : '';
      if (!targetId) {
        throw new Error(`defaultFactions${indexLabel}.relations contains an empty target id.`);
      }
      if (currentFactionId && targetId === currentFactionId) {
        throw new Error(`defaultFactions${indexLabel}.relations cannot target itself (${currentFactionId}).`);
      }
      if (validFactionIds instanceof Set && !validFactionIds.has(targetId)) {
        throw new Error(`defaultFactions${indexLabel}.relations references unknown faction id "${targetId}".`);
      }
      if (!relation || typeof relation !== 'object' || Array.isArray(relation)) {
        throw new Error(`defaultFactions${indexLabel}.relations["${targetId}"] must be an object.`);
      }
      const status = typeof relation.status === 'string' ? relation.status.trim().toLowerCase() : '';
      if (!status) {
        throw new Error(`defaultFactions${indexLabel}.relations["${targetId}"].status is required.`);
      }
      if (!SettingInfo.#validFactionRelationStatuses.has(status)) {
        throw new Error(`defaultFactions${indexLabel}.relations["${targetId}"].status must be allied, neutral, hostile, or rival.`);
      }
      const notes = typeof relation.notes === 'string' ? relation.notes.trim() : '';
      if (!notes) {
        throw new Error(`defaultFactions${indexLabel}.relations["${targetId}"].notes is required.`);
      }
      normalized[targetId] = { status, notes };
    }

    return normalized;
  }

  static #normalizeSingleFaction(value, index) {
    const indexLabel = `[${index}]`;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`defaultFactions${indexLabel} must be an object.`);
    }

    const idSource = typeof value.id === 'string' ? value.id.trim() : '';
    const id = idSource || SettingInfo.#generateSettingFactionId();
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    if (!name) {
      throw new Error(`defaultFactions${indexLabel}.name is required.`);
    }
    if (name.toLowerCase() === 'none') {
      throw new Error(`defaultFactions${indexLabel}.name cannot be "None".`);
    }

    const shortDescription = typeof value.shortDescription === 'string' && value.shortDescription.trim()
      ? value.shortDescription.trim()
      : null;
    const description = typeof value.description === 'string' && value.description.trim()
      ? value.description.trim()
      : null;
    const homeRegionName = typeof value.homeRegionName === 'string' && value.homeRegionName.trim()
      ? value.homeRegionName.trim()
      : null;

    return {
      id,
      name,
      shortDescription,
      description,
      homeRegionName,
      violenceLevel: SettingInfo.#normalizeFactionViolenceLevel(value.violenceLevel, indexLabel),
      tags: SettingInfo.#normalizeStringList(value.tags || []),
      goals: SettingInfo.#normalizeStringList(value.goals || []),
      assets: SettingInfo.#normalizeFactionAssets(value.assets, indexLabel),
      relations: SettingInfo.#normalizeFactionRelations(value.relations || {}, { indexLabel }),
      reputationTiers: SettingInfo.#normalizeFactionTiers(value.reputationTiers || [], indexLabel)
    };
  }

  static #normalizeFactions(value) {
    if (value === null || value === undefined || value === '') {
      return [];
    }

    let entries = value;
    if (typeof entries === 'string') {
      const trimmed = entries.trim();
      if (!trimmed) {
        return [];
      }
      try {
        entries = JSON.parse(trimmed);
      } catch (error) {
        throw new Error(`defaultFactions must be valid JSON when passed as a string: ${error.message}`);
      }
    }

    if (!Array.isArray(entries)) {
      throw new Error('defaultFactions must be an array.');
    }

    const normalized = entries.map((entry, index) => SettingInfo.#normalizeSingleFaction(entry, index));
    const idSet = new Set();
    const nameSet = new Set();
    for (const faction of normalized) {
      if (idSet.has(faction.id)) {
        throw new Error(`defaultFactions contains duplicate id "${faction.id}".`);
      }
      idSet.add(faction.id);
      const nameKey = faction.name.toLowerCase();
      if (nameSet.has(nameKey)) {
        throw new Error(`defaultFactions contains duplicate name "${faction.name}".`);
      }
      nameSet.add(nameKey);
    }

    return normalized.map((faction, index) => ({
      ...faction,
      relations: SettingInfo.#normalizeFactionRelations(faction.relations || {}, {
        validFactionIds: idSet,
        currentFactionId: faction.id,
        indexLabel: `[${index}]`
      })
    }));
  }

  static normalizeTechniqueDisciplines(value) {
    if (value === null || value === undefined) {
      return null;
    }
    if (!Array.isArray(value)) {
      throw new Error('techniqueDisciplines must be an array. Use [] for an empty list or null to leave the list unspecified.');
    }

    const nameIndexes = new Map();
    return Array.from(value, (entry, index) => {
      const field = `techniqueDisciplines[${index}]`;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error(`${field} must be an object with name and description fields.`);
      }
      const unknownKey = Object.keys(entry).find(key => !['name', 'description', 'publicAccess'].includes(key));
      if (unknownKey) {
        throw new Error(`${field}.${unknownKey} is unsupported. Use name, description, and optional publicAccess.`);
      }
      const name = SettingInfo.#normalizeSelectorValue(entry.name);
      const description = SettingInfo.#normalizeSelectorValue(entry.description);
      if (!name) {
        throw new Error(`${field}.name is required.`);
      }
      if (!description) {
        throw new Error(`${field}.description is required.`);
      }

      let nameKey;
      try {
        nameKey = IdGenerator.normalizeName(name);
      } catch (error) {
        throw new Error(`${field}.name is invalid. ${error.message}`, { cause: error });
      }
      if (nameKey === 'miscellaneous') {
        throw new Error(`${field}.name is reserved for the built-in Miscellaneous discipline. Choose a different name.`);
      }
      if (nameIndexes.has(nameKey)) {
        throw new Error(`${field}.name duplicates techniqueDisciplines[${nameIndexes.get(nameKey)}].name. Choose a unique name.`);
      }
      nameIndexes.set(nameKey, index);

      const { publicAccess = false } = entry;
      if (typeof publicAccess !== 'boolean') {
        throw new Error(`${field}.publicAccess must be true or false. Omit it to default to false.`);
      }
      return { name, description, publicAccess };
    });
  }

  static #normalizeCalendarDefinition(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }

    let source = value;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) {
        return null;
      }
      try {
        source = JSON.parse(trimmed);
      } catch (error) {
        throw new Error(`calendarDefinition must be valid JSON: ${error.message}`);
      }
    }

    try {
      return Globals.normalizeCalendarDefinition(source);
    } catch (error) {
      throw new Error(`calendarDefinition is invalid: ${error.message}`);
    }
  }

  // Static private method for generating unique IDs
  static #generateId() {
    const timestamp = Date.now();
    const random = crypto.randomBytes(6).toString('hex');
    return `setting_${timestamp}_${random}`;
  }

  /**
   * Creates a new SettingInfo instance
   * @param {Object} options - Setting configuration
   * @param {string} options.name - Name of the setting
   * @param {string} [options.description] - Description of the setting
   * @param {string} [options.theme] - Theme of the world
   * @param {string} [options.genre] - Genre of gameplay
   * @param {string} [options.startingLocationType] - Type of starting location
   * @param {string} [options.magicLevel] - Level of magic prevalence
   * @param {string} [options.techLevel] - Technological advancement level
   * @param {string} [options.tone] - Emotional tone and atmosphere
   * @param {string} [options.difficulty] - Challenge level
   * @param {string} [options.id] - Custom ID (if not provided, one will be generated)
   */
  constructor(options = {}) {
    // Validate required parameters
    if (!options.name || typeof options.name !== 'string') {
      throw new Error('Setting name is required and must be a string');
    }

    // Initialize private fields
    this.#id = options.id || SettingInfo.#generateId();
    this.#name = options.name;
    this.#description = options.description || '';

    // Initialize setting properties from options
    this.#theme = options.theme || '';
    this.#genre = options.genre || '';
    this.#startingLocationType = options.startingLocationType || '';
    this.#magicLevel = options.magicLevel || '';
    this.#techLevel = options.techLevel || '';
    this.#tone = options.tone || '';
    this.#difficulty = options.difficulty || '';
    this.#currencyName = typeof options.currencyName === 'string' ? options.currencyName : '';
    this.#currencyNamePlural = typeof options.currencyNamePlural === 'string' ? options.currencyNamePlural : '';
    this.#currencyValueNotes = typeof options.currencyValueNotes === 'string'
      ? options.currencyValueNotes.replace(/\r\n/g, '\n')
      : '';
    const writingStyleSource = options.writingStyleNotes ?? options.styleNotes;
    this.#writingStyleNotes = typeof writingStyleSource === 'string'
      ? writingStyleSource.replace(/\r\n/g, '\n')
      : '';
    this.#baseContextPreamble = typeof options.baseContextPreamble === 'string'
      ? options.baseContextPreamble.replace(/\r\n/g, '\n')
      : '';
    this.#characterGenInstructions = typeof options.characterGenInstructions === 'string'
      ? options.characterGenInstructions.replace(/\r\n/g, '\n')
      : '';
    this.#npcNamingGuidance = typeof options.npcNamingGuidance === 'string'
      ? options.npcNamingGuidance.replace(/\r\n/g, '\n')
      : '';
    this.#locationItemGenerationNotes = typeof options.locationItemGenerationNotes === 'string'
      ? options.locationItemGenerationNotes.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixCharacter = typeof options.imagePromptPrefixCharacter === 'string'
      ? options.imagePromptPrefixCharacter.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixLocation = typeof options.imagePromptPrefixLocation === 'string'
      ? options.imagePromptPrefixLocation.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixItem = typeof options.imagePromptPrefixItem === 'string'
      ? options.imagePromptPrefixItem.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixScenery = typeof options.imagePromptPrefixScenery === 'string'
      ? options.imagePromptPrefixScenery.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixFaction = typeof options.imagePromptPrefixFaction === 'string'
      ? options.imagePromptPrefixFaction.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixAbility = typeof options.imagePromptPrefixAbility === 'string'
      ? options.imagePromptPrefixAbility.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixTechnique = typeof options.imagePromptPrefixTechnique === 'string'
      ? options.imagePromptPrefixTechnique.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixDiscipline = typeof options.imagePromptPrefixDiscipline === 'string'
      ? options.imagePromptPrefixDiscipline.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptPrefixFavor = typeof options.imagePromptPrefixFavor === 'string'
      ? options.imagePromptPrefixFavor.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsCharacter = typeof options.imagePromptInstructionsCharacter === 'string'
      ? options.imagePromptInstructionsCharacter.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsLocation = typeof options.imagePromptInstructionsLocation === 'string'
      ? options.imagePromptInstructionsLocation.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsItem = typeof options.imagePromptInstructionsItem === 'string'
      ? options.imagePromptInstructionsItem.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsScenery = typeof options.imagePromptInstructionsScenery === 'string'
      ? options.imagePromptInstructionsScenery.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsFaction = typeof options.imagePromptInstructionsFaction === 'string'
      ? options.imagePromptInstructionsFaction.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsAbility = typeof options.imagePromptInstructionsAbility === 'string'
      ? options.imagePromptInstructionsAbility.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsTechnique = typeof options.imagePromptInstructionsTechnique === 'string'
      ? options.imagePromptInstructionsTechnique.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsDiscipline = typeof options.imagePromptInstructionsDiscipline === 'string'
      ? options.imagePromptInstructionsDiscipline.replace(/\r\n/g, '\n')
      : '';
    this.#imagePromptInstructionsFavor = typeof options.imagePromptInstructionsFavor === 'string'
      ? options.imagePromptInstructionsFavor.replace(/\r\n/g, '\n')
      : '';
    this.#useGlobalImageGenerationSettings = options.useGlobalImageGenerationSettings !== false;
    this.#useGlobalImageEditSettings = options.useGlobalImageEditSettings !== false;
    this.#imageGenerationSettings = SettingInfo.#cloneJsonObject(options.imageGenerationSettings || {}, 'imageGenerationSettings');
    this.#imageEditSettings = SettingInfo.#cloneJsonObject(options.imageEditSettings || {}, 'imageEditSettings');

    // Additional properties
    this.#playerStartingLevel = Math.max(1, options.playerStartingLevel || 1);
    this.#levelUpRestoresHealth = SettingInfo.#normalizeLevelUpRestoresHealth(options.levelUpRestoresHealth);
    const parsedDefaultCurrency = Number.parseInt(options.defaultStartingCurrency, 10);
    this.#defaultStartingCurrency = Number.isFinite(parsedDefaultCurrency)
      ? Math.max(0, parsedDefaultCurrency)
      : 0;
    this.#defaultPlayerName = typeof options.defaultPlayerName === 'string' ? options.defaultPlayerName : '';
    this.#defaultPlayerDescription = typeof options.defaultPlayerDescription === 'string' ? options.defaultPlayerDescription : '';
    this.#defaultStartingLocation = typeof options.defaultStartingLocation === 'string' ? options.defaultStartingLocation : '';
    this.#defaultStartMonth = SettingInfo.#normalizeDefaultStartInteger(
      options.defaultStartMonth,
      'defaultStartMonth',
      1,
      1
    );
    this.#defaultStartDay = SettingInfo.#normalizeDefaultStartInteger(
      options.defaultStartDay,
      'defaultStartDay',
      1,
      1
    );
    this.#defaultStartTime = SettingInfo.#normalizeDefaultStartInteger(
      options.defaultStartTime,
      'defaultStartTime',
      9,
      0,
      23
    );
    this.#defaultExistingSkills = SettingInfo.#normalizeExistingSkills(options.defaultExistingSkills);
    this.#hidingAttribute = SettingInfo.#normalizeSelectorValue(options.hidingAttribute);
    this.#hidingSkill = SettingInfo.#normalizeSelectorValue(options.hidingSkill);
    this.#perceptionAttribute = SettingInfo.#normalizeSelectorValue(options.perceptionAttribute);
    this.#perceptionSkill = SettingInfo.#normalizeSelectorValue(options.perceptionSkill);
    this.#defaultFactionCount = SettingInfo.#normalizeFactionCount(options.defaultFactionCount);
    this.#defaultFactions = SettingInfo.#normalizeFactions(options.defaultFactions);
    this.#techniqueDisciplines = SettingInfo.normalizeTechniqueDisciplines(options.techniqueDisciplines);
    this.#calendarDefinition = SettingInfo.#normalizeCalendarDefinition(options.calendarDefinition);
    this.#unifiedTonalScale = normalizeUnifiedTonalScaleSelections(options.unifiedTonalScale);
    this.#availableClasses = SettingInfo.#normalizeStringList(options.availableClasses);
    this.#availableRaces = SettingInfo.#normalizeStringList(options.availableRaces);
    this.#customSlopWords = SettingInfo.#normalizeStringList(options.customSlopWords);
    this.#modSettings = SettingInfo.#normalizeModSettings(options.modSettings);

    // Timestamps
    this.#createdAt = new Date().toISOString();
    this.#lastUpdated = this.#createdAt;

    // Add to static indexes
    SettingInfo.#indexByID.set(this.#id, this);
    SettingInfo.#indexByName.set(this.#name.toLowerCase(), this);
  }

  // Update last modified timestamp
  #updateTimestamp() {
    this.#lastUpdated = new Date().toISOString();
  }

  // Getters for all properties
  get id() { return this.#id; }
  get name() { return this.#name; }
  get description() { return this.#description; }
  get theme() { return this.#theme; }
  get genre() { return this.#genre; }
  get startingLocationType() { return this.#startingLocationType; }
  get magicLevel() { return this.#magicLevel; }
  get techLevel() { return this.#techLevel; }
  get tone() { return this.#tone; }
  get difficulty() { return this.#difficulty; }
  get currencyName() { return this.#currencyName; }
  get currencyNamePlural() { return this.#currencyNamePlural; }
  get currencyValueNotes() { return this.#currencyValueNotes; }
  get writingStyleNotes() { return this.#writingStyleNotes; }
  get baseContextPreamble() { return this.#baseContextPreamble; }
  get characterGenInstructions() { return this.#characterGenInstructions; }
  get npcNamingGuidance() { return this.#npcNamingGuidance; }
  get locationItemGenerationNotes() { return this.#locationItemGenerationNotes; }
  get imagePromptPrefixCharacter() { return this.#imagePromptPrefixCharacter; }
  get imagePromptPrefixLocation() { return this.#imagePromptPrefixLocation; }
  get imagePromptPrefixItem() { return this.#imagePromptPrefixItem; }
  get imagePromptPrefixScenery() { return this.#imagePromptPrefixScenery; }
  get imagePromptPrefixFaction() { return this.#imagePromptPrefixFaction; }
  get imagePromptPrefixAbility() { return this.#imagePromptPrefixAbility; }
  get imagePromptPrefixTechnique() { return this.#imagePromptPrefixTechnique; }
  get imagePromptPrefixDiscipline() { return this.#imagePromptPrefixDiscipline; }
  get imagePromptPrefixFavor() { return this.#imagePromptPrefixFavor; }
  get imagePromptInstructionsCharacter() { return this.#imagePromptInstructionsCharacter; }
  get imagePromptInstructionsLocation() { return this.#imagePromptInstructionsLocation; }
  get imagePromptInstructionsItem() { return this.#imagePromptInstructionsItem; }
  get imagePromptInstructionsScenery() { return this.#imagePromptInstructionsScenery; }
  get imagePromptInstructionsFaction() { return this.#imagePromptInstructionsFaction; }
  get imagePromptInstructionsAbility() { return this.#imagePromptInstructionsAbility; }
  get imagePromptInstructionsTechnique() { return this.#imagePromptInstructionsTechnique; }
  get imagePromptInstructionsDiscipline() { return this.#imagePromptInstructionsDiscipline; }
  get imagePromptInstructionsFavor() { return this.#imagePromptInstructionsFavor; }
  get useGlobalImageGenerationSettings() { return this.#useGlobalImageGenerationSettings; }
  get useGlobalImageEditSettings() { return this.#useGlobalImageEditSettings; }
  get imageGenerationSettings() { return SettingInfo.#cloneJsonObject(this.#imageGenerationSettings, 'imageGenerationSettings'); }
  get imageEditSettings() { return SettingInfo.#cloneJsonObject(this.#imageEditSettings, 'imageEditSettings'); }
  get playerStartingLevel() { return this.#playerStartingLevel; }
  get levelUpRestoresHealth() { return this.#levelUpRestoresHealth; }
  get defaultStartingCurrency() { return this.#defaultStartingCurrency; }
  get defaultPlayerName() { return this.#defaultPlayerName; }
  get defaultPlayerDescription() { return this.#defaultPlayerDescription; }
  get defaultStartingLocation() { return this.#defaultStartingLocation; }
  get defaultStartMonth() { return this.#defaultStartMonth; }
  get defaultStartDay() { return this.#defaultStartDay; }
  get defaultStartTime() { return this.#defaultStartTime; }
  get defaultExistingSkills() { return [...this.#defaultExistingSkills]; }
  get hidingAttribute() { return this.#hidingAttribute; }
  get hidingSkill() { return this.#hidingSkill; }
  get perceptionAttribute() { return this.#perceptionAttribute; }
  get perceptionSkill() { return this.#perceptionSkill; }
  get defaultFactionCount() { return this.#defaultFactionCount; }
  get defaultFactions() { return this.#defaultFactions.map(faction => JSON.parse(JSON.stringify(faction))); }
  get techniqueDisciplines() {
    return this.#techniqueDisciplines?.map(discipline => ({ ...discipline })) ?? null;
  }
  get calendarDefinition() {
    return this.#calendarDefinition
      ? JSON.parse(JSON.stringify(this.#calendarDefinition))
      : null;
  }
  get unifiedTonalScale() { return JSON.parse(JSON.stringify(this.#unifiedTonalScale)); }
  get createdAt() { return this.#createdAt; }
  get lastUpdated() { return this.#lastUpdated; }


  /** Restore persisted audit times after explicit runtime snapshot reconstruction. */
  restoreSavedTimestamps({ createdAt, lastUpdated }) {
    const validate = (value, field) => {
      if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) {
        throw new Error(`setting.${this.#id}.${field} must be a valid saved timestamp before restoring an ID migration snapshot.`);
      }
      return value;
    };
    const savedCreatedAt = validate(createdAt, 'createdAt');
    const savedLastUpdated = validate(lastUpdated, 'lastUpdated');
    this.#createdAt = savedCreatedAt;
    this.#lastUpdated = savedLastUpdated;
  }
  get availableClasses() { return [...this.#availableClasses]; }
  get availableRaces() { return [...this.#availableRaces]; }
  get customSlopWords() { return [...this.#customSlopWords]; }
  get modSettings() { return SettingInfo.#cloneJsonObject(this.#modSettings, 'modSettings'); }

  set modSettings(value) {
    this.#modSettings = SettingInfo.#normalizeModSettings(value);
    this.#updateTimestamp();
  }

  getModSettings(namespace) {
    const normalizedNamespace = typeof namespace === 'string' ? namespace.trim() : '';
    if (!normalizedNamespace) {
      throw new Error('Mod settings namespace is required.');
    }
    const settings = this.#modSettings[normalizedNamespace];
    return settings ? SettingInfo.#cloneJsonObject(settings, `modSettings.${normalizedNamespace}`) : {};
  }

  getModSetting(namespace, key, defaultValue = undefined) {
    const normalizedKey = typeof key === 'string' ? key.trim() : '';
    if (!normalizedKey) {
      throw new Error('Mod setting key is required.');
    }
    const settings = this.getModSettings(namespace);
    return Object.prototype.hasOwnProperty.call(settings, normalizedKey)
      ? settings[normalizedKey]
      : defaultValue;
  }

  setModSetting(namespace, key, value, { suppressTimestamp = false } = {}) {
    const normalizedNamespace = typeof namespace === 'string' ? namespace.trim() : '';
    const normalizedKey = typeof key === 'string' ? key.trim() : '';
    if (!normalizedNamespace) {
      throw new Error('Mod settings namespace is required.');
    }
    if (!normalizedKey) {
      throw new Error('Mod setting key is required.');
    }
    const namespaceSettings = this.getModSettings(normalizedNamespace);
    namespaceSettings[normalizedKey] = value;
    this.#modSettings = {
      ...this.#modSettings,
      [normalizedNamespace]: SettingInfo.#cloneJsonObject(namespaceSettings, `modSettings.${normalizedNamespace}`)
    };
    if (!suppressTimestamp) {
      this.#updateTimestamp();
    }
    return this.getModSetting(normalizedNamespace, normalizedKey);
  }

  updateModSettings(namespace, updates, options = {}) {
    const normalizedNamespace = typeof namespace === 'string' ? namespace.trim() : '';
    if (!normalizedNamespace) {
      throw new Error('Mod settings namespace is required.');
    }
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      throw new Error(`modSettings.${normalizedNamespace} updates must be an object.`);
    }
    const namespaceSettings = {
      ...this.getModSettings(normalizedNamespace),
      ...SettingInfo.#cloneJsonObject(updates, `modSettings.${normalizedNamespace}`)
    };
    this.#modSettings = {
      ...this.#modSettings,
      [normalizedNamespace]: namespaceSettings
    };
    if (!options.suppressTimestamp) {
      this.#updateTimestamp();
    }
    return this.getModSettings(normalizedNamespace);
  }

  // Setters with validation
  set name(value) {
    if (!value || typeof value !== 'string') {
      throw new Error('Setting name must be a non-empty string');
    }

    // Remove from old name index
    SettingInfo.#indexByName.delete(this.#name.toLowerCase());

    this.#name = value;
    this.#updateTimestamp();

    // Add to new name index
    SettingInfo.#indexByName.set(this.#name.toLowerCase(), this);
  }

  set description(value) {
    this.#description = value || '';
    this.#updateTimestamp();
  }

  set theme(value) {
    this.#theme = value;
    this.#updateTimestamp();
  }

  set genre(value) {
    this.#genre = value;
    this.#updateTimestamp();
  }

  set startingLocationType(value) {
    this.#startingLocationType = value;
    this.#updateTimestamp();
  }

  set magicLevel(value) {
    this.#magicLevel = value;
    this.#updateTimestamp();
  }

  set techLevel(value) {
    this.#techLevel = value;
    this.#updateTimestamp();
  }

  set tone(value) {
    this.#tone = value;
    this.#updateTimestamp();
  }

  set difficulty(value) {
    this.#difficulty = value;
    this.#updateTimestamp();
  }

  set currencyName(value) {
    this.#currencyName = typeof value === 'string' ? value : '';
    this.#updateTimestamp();
  }

  set currencyNamePlural(value) {
    this.#currencyNamePlural = typeof value === 'string' ? value : '';
    this.#updateTimestamp();
  }

  set currencyValueNotes(value) {
    this.#currencyValueNotes = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set writingStyleNotes(value) {
    this.#writingStyleNotes = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set baseContextPreamble(value) {
    this.#baseContextPreamble = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set characterGenInstructions(value) {
    this.#characterGenInstructions = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set npcNamingGuidance(value) {
    this.#npcNamingGuidance = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set locationItemGenerationNotes(value) {
    this.#locationItemGenerationNotes = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixCharacter(value) {
    this.#imagePromptPrefixCharacter = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixLocation(value) {
    this.#imagePromptPrefixLocation = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixItem(value) {
    this.#imagePromptPrefixItem = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixScenery(value) {
    this.#imagePromptPrefixScenery = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set playerStartingLevel(value) {
    this.#playerStartingLevel = Math.max(1, parseInt(value) || 1);
    this.#updateTimestamp();
  }

  set levelUpRestoresHealth(value) {
    this.#levelUpRestoresHealth = SettingInfo.#normalizeLevelUpRestoresHealth(value);
    this.#updateTimestamp();
  }

  set imagePromptPrefixFaction(value) {
    this.#imagePromptPrefixFaction = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixAbility(value) {
    this.#imagePromptPrefixAbility = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixTechnique(value) {
    this.#imagePromptPrefixTechnique = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixDiscipline(value) {
    this.#imagePromptPrefixDiscipline = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptPrefixFavor(value) {
    this.#imagePromptPrefixFavor = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsCharacter(value) {
    this.#imagePromptInstructionsCharacter = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsLocation(value) {
    this.#imagePromptInstructionsLocation = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsItem(value) {
    this.#imagePromptInstructionsItem = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsScenery(value) {
    this.#imagePromptInstructionsScenery = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsFaction(value) {
    this.#imagePromptInstructionsFaction = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsAbility(value) {
    this.#imagePromptInstructionsAbility = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsTechnique(value) {
    this.#imagePromptInstructionsTechnique = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsDiscipline(value) {
    this.#imagePromptInstructionsDiscipline = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set imagePromptInstructionsFavor(value) {
    this.#imagePromptInstructionsFavor = typeof value === 'string'
      ? value.replace(/\r\n/g, '\n')
      : '';
    this.#updateTimestamp();
  }

  set useGlobalImageGenerationSettings(value) {
    this.#useGlobalImageGenerationSettings = value !== false;
    this.#updateTimestamp();
  }

  set useGlobalImageEditSettings(value) {
    this.#useGlobalImageEditSettings = value !== false;
    this.#updateTimestamp();
  }

  set imageGenerationSettings(value) {
    this.#imageGenerationSettings = SettingInfo.#cloneJsonObject(value || {}, 'imageGenerationSettings');
    this.#updateTimestamp();
  }

  set imageEditSettings(value) {
    this.#imageEditSettings = SettingInfo.#cloneJsonObject(value || {}, 'imageEditSettings');
    this.#updateTimestamp();
  }

  set defaultStartingCurrency(value) {
    const parsed = Number.parseInt(value, 10);
    this.#defaultStartingCurrency = Number.isFinite(parsed)
      ? Math.max(0, parsed)
      : 0;
    this.#updateTimestamp();
  }

  set defaultPlayerName(value) {
    this.#defaultPlayerName = typeof value === 'string' ? value : '';
    this.#updateTimestamp();
  }

  set defaultPlayerDescription(value) {
    this.#defaultPlayerDescription = typeof value === 'string' ? value : '';
    this.#updateTimestamp();
  }

  set defaultStartingLocation(value) {
    this.#defaultStartingLocation = typeof value === 'string' ? value : '';
    this.#updateTimestamp();
  }

  set defaultStartMonth(value) {
    this.#defaultStartMonth = SettingInfo.#normalizeDefaultStartInteger(value, 'defaultStartMonth', 1, 1);
    this.#updateTimestamp();
  }

  set defaultStartDay(value) {
    this.#defaultStartDay = SettingInfo.#normalizeDefaultStartInteger(value, 'defaultStartDay', 1, 1);
    this.#updateTimestamp();
  }

  set defaultStartTime(value) {
    this.#defaultStartTime = SettingInfo.#normalizeDefaultStartInteger(value, 'defaultStartTime', 9, 0, 23);
    this.#updateTimestamp();
  }

  set defaultExistingSkills(value) {
    this.#defaultExistingSkills = SettingInfo.#normalizeExistingSkills(value);
    this.#updateTimestamp();
  }

  set hidingAttribute(value) {
    this.#hidingAttribute = SettingInfo.#normalizeSelectorValue(value);
    this.#updateTimestamp();
  }

  set hidingSkill(value) {
    this.#hidingSkill = SettingInfo.#normalizeSelectorValue(value);
    this.#updateTimestamp();
  }

  set perceptionAttribute(value) {
    this.#perceptionAttribute = SettingInfo.#normalizeSelectorValue(value);
    this.#updateTimestamp();
  }

  set perceptionSkill(value) {
    this.#perceptionSkill = SettingInfo.#normalizeSelectorValue(value);
    this.#updateTimestamp();
  }

  set defaultFactionCount(value) {
    this.#defaultFactionCount = SettingInfo.#normalizeFactionCount(value);
    this.#updateTimestamp();
  }

  set defaultFactions(value) {
    this.#defaultFactions = SettingInfo.#normalizeFactions(value);
    this.#updateTimestamp();
  }

  set techniqueDisciplines(value) {
    this.#techniqueDisciplines = SettingInfo.normalizeTechniqueDisciplines(value);
    this.#updateTimestamp();
  }

  set calendarDefinition(value) {
    this.#calendarDefinition = SettingInfo.#normalizeCalendarDefinition(value);
    this.#updateTimestamp();
  }

  set unifiedTonalScale(value) {
    this.#unifiedTonalScale = normalizeUnifiedTonalScaleSelections(value);
    this.#updateTimestamp();
  }

  set availableClasses(value) {
    this.#availableClasses = SettingInfo.#normalizeStringList(value);
    this.#updateTimestamp();
  }

  set availableRaces(value) {
    this.#availableRaces = SettingInfo.#normalizeStringList(value);
    this.#updateTimestamp();
  }

  set customSlopWords(value) {
    this.#customSlopWords = SettingInfo.#normalizeStringList(value);
    this.#updateTimestamp();
  }

  // Static methods for CRUD operations
  static create(options) {
    return new SettingInfo(options);
  }

  static getById(id) {
    return SettingInfo.#indexByID.get(id) || null;
  }

  static getByName(name) {
    return SettingInfo.#indexByName.get(name.toLowerCase()) || null;
  }

  static getAll() {
    return Array.from(SettingInfo.#indexByID.values());
  }

  static exists(id) {
    return SettingInfo.#indexByID.has(id);
  }

  static delete(id) {
    const setting = SettingInfo.#indexByID.get(id);
    if (setting) {
      SettingInfo.#indexByID.delete(id);
      SettingInfo.#indexByName.delete(setting.name.toLowerCase());
      return true;
    }
    return false;
  }

  static count() {
    return SettingInfo.#indexByID.size;
  }

  static clear() {
    SettingInfo.#indexByID.clear();
    SettingInfo.#indexByName.clear();
  }


  // Instance methods
  update({ techniqueDisciplines, levelUpRestoresHealth, ...updates } = {}) {
    const normalizedDisciplines = techniqueDisciplines === undefined
      ? undefined
      : SettingInfo.normalizeTechniqueDisciplines(techniqueDisciplines);
    if (levelUpRestoresHealth !== undefined) this.levelUpRestoresHealth = levelUpRestoresHealth;

    // Update properties safely using defined setters
    Object.entries(updates).forEach(([key, value]) => {
      if (key === 'id' || key === 'createdAt' || key === 'lastUpdated') {
        return;
      }

      if (typeof value === 'undefined') {
        return;
      }

      if (key in this) {
        if (key === 'unifiedTonalScale'
          || key === 'calendarDefinition'
          || key === 'modSettings'
          || key === 'defaultStartMonth'
          || key === 'defaultStartDay'
          || key === 'defaultStartTime') {
          this[key] = value;
          return;
        }
        try {
          this[key] = value;
        } catch (error) {
          console.warn(`Failed to update ${key}:`, error.message);
        }
      }
    });

    if (normalizedDisciplines !== undefined) {
      this.#techniqueDisciplines = normalizedDisciplines;
      this.#updateTimestamp();
    }
    return this;
  }

  // Get all properties as a plain object
  getStatus() {
    return {
      id: this.#id,
      name: this.#name,
      description: this.#description,
      theme: this.#theme,
      genre: this.#genre,
      startingLocationType: this.#startingLocationType,
      magicLevel: this.#magicLevel,
      techLevel: this.#techLevel,
      tone: this.#tone,
      difficulty: this.#difficulty,
      currencyName: this.#currencyName,
      currencyNamePlural: this.#currencyNamePlural,
      currencyValueNotes: this.#currencyValueNotes,
      writingStyleNotes: this.#writingStyleNotes,
      baseContextPreamble: this.#baseContextPreamble,
      characterGenInstructions: this.#characterGenInstructions,
      npcNamingGuidance: this.#npcNamingGuidance,
      locationItemGenerationNotes: this.#locationItemGenerationNotes,
      imagePromptPrefixCharacter: this.#imagePromptPrefixCharacter,
      imagePromptPrefixLocation: this.#imagePromptPrefixLocation,
      imagePromptPrefixItem: this.#imagePromptPrefixItem,
      imagePromptPrefixScenery: this.#imagePromptPrefixScenery,
      imagePromptPrefixFaction: this.#imagePromptPrefixFaction,
      imagePromptPrefixAbility: this.#imagePromptPrefixAbility,
      imagePromptPrefixTechnique: this.#imagePromptPrefixTechnique,
      imagePromptPrefixDiscipline: this.#imagePromptPrefixDiscipline,
      imagePromptPrefixFavor: this.#imagePromptPrefixFavor,
      imagePromptInstructionsCharacter: this.#imagePromptInstructionsCharacter,
      imagePromptInstructionsLocation: this.#imagePromptInstructionsLocation,
      imagePromptInstructionsItem: this.#imagePromptInstructionsItem,
      imagePromptInstructionsScenery: this.#imagePromptInstructionsScenery,
      imagePromptInstructionsFaction: this.#imagePromptInstructionsFaction,
      imagePromptInstructionsAbility: this.#imagePromptInstructionsAbility,
      imagePromptInstructionsTechnique: this.#imagePromptInstructionsTechnique,
      imagePromptInstructionsDiscipline: this.#imagePromptInstructionsDiscipline,
      imagePromptInstructionsFavor: this.#imagePromptInstructionsFavor,
      useGlobalImageGenerationSettings: this.#useGlobalImageGenerationSettings,
      useGlobalImageEditSettings: this.#useGlobalImageEditSettings,
      imageGenerationSettings: SettingInfo.#cloneJsonObject(this.#imageGenerationSettings, 'imageGenerationSettings'),
      imageEditSettings: SettingInfo.#cloneJsonObject(this.#imageEditSettings, 'imageEditSettings'),
      playerStartingLevel: this.#playerStartingLevel,
      levelUpRestoresHealth: this.#levelUpRestoresHealth,
      defaultStartingCurrency: this.#defaultStartingCurrency,
      defaultPlayerName: this.#defaultPlayerName,
      defaultPlayerDescription: this.#defaultPlayerDescription,
      defaultStartingLocation: this.#defaultStartingLocation,
      defaultStartMonth: this.#defaultStartMonth,
      defaultStartDay: this.#defaultStartDay,
      defaultStartTime: this.#defaultStartTime,
      defaultExistingSkills: [...this.#defaultExistingSkills],
      hidingAttribute: this.#hidingAttribute,
      hidingSkill: this.#hidingSkill,
      perceptionAttribute: this.#perceptionAttribute,
      perceptionSkill: this.#perceptionSkill,
      defaultFactionCount: this.#defaultFactionCount,
      defaultFactions: this.#defaultFactions.map(faction => JSON.parse(JSON.stringify(faction))),
      techniqueDisciplines: this.techniqueDisciplines,
      calendarDefinition: this.#calendarDefinition
        ? JSON.parse(JSON.stringify(this.#calendarDefinition))
        : null,
      unifiedTonalScale: JSON.parse(JSON.stringify(this.#unifiedTonalScale)),
      availableClasses: [...this.#availableClasses],
      availableRaces: [...this.#availableRaces],
      customSlopWords: [...this.#customSlopWords],
      modSettings: this.modSettings,
      createdAt: this.#createdAt,
      lastUpdated: this.#lastUpdated
    };
  }

  // Serialize for JSON storage
  toJSON() {
    return this.getStatus();
  }

  // Create from JSON data
  static fromJSON(data) {
    return new SettingInfo(data);
  }

  // Clone the setting
  clone(newName = null) {
    const data = { ...this.getStatus() };
    delete data.id;
    delete data.createdAt;
    delete data.lastUpdated;

    if (newName) {
      data.name = newName;
    } else {
      data.name = `${data.name} (Copy)`;
    }

    return new SettingInfo(data);
  }

  // Generate prompt variables for template system
  getPromptVariables() {
    return {
      theme: this.#theme,
      genre: this.#genre,
      startingLocationType: this.#startingLocationType,
      magicLevel: this.#magicLevel,
      techLevel: this.#techLevel,
      tone: this.#tone,
      difficulty: this.#difficulty,
      currencyName: this.#currencyName,
      currencyNamePlural: this.#currencyNamePlural,
      currencyValueNotes: this.#currencyValueNotes,
      writingStyleNotes: this.#writingStyleNotes,
      baseContextPreamble: this.#baseContextPreamble,
      characterGenInstructions: this.#characterGenInstructions,
      npcNamingGuidance: this.#npcNamingGuidance,
      locationItemGenerationNotes: this.#locationItemGenerationNotes,
      imagePromptPrefixCharacter: this.#imagePromptPrefixCharacter,
      imagePromptPrefixLocation: this.#imagePromptPrefixLocation,
      imagePromptPrefixItem: this.#imagePromptPrefixItem,
      imagePromptPrefixScenery: this.#imagePromptPrefixScenery,
      imagePromptPrefixFaction: this.#imagePromptPrefixFaction,
      imagePromptPrefixAbility: this.#imagePromptPrefixAbility,
      imagePromptPrefixTechnique: this.#imagePromptPrefixTechnique,
      imagePromptPrefixDiscipline: this.#imagePromptPrefixDiscipline,
      imagePromptPrefixFavor: this.#imagePromptPrefixFavor,
      imagePromptInstructionsCharacter: this.#imagePromptInstructionsCharacter,
      imagePromptInstructionsLocation: this.#imagePromptInstructionsLocation,
      imagePromptInstructionsItem: this.#imagePromptInstructionsItem,
      imagePromptInstructionsScenery: this.#imagePromptInstructionsScenery,
      imagePromptInstructionsFaction: this.#imagePromptInstructionsFaction,
      imagePromptInstructionsAbility: this.#imagePromptInstructionsAbility,
      imagePromptInstructionsTechnique: this.#imagePromptInstructionsTechnique,
      imagePromptInstructionsDiscipline: this.#imagePromptInstructionsDiscipline,
      imagePromptInstructionsFavor: this.#imagePromptInstructionsFavor,
      useGlobalImageGenerationSettings: this.#useGlobalImageGenerationSettings,
      useGlobalImageEditSettings: this.#useGlobalImageEditSettings,
      imageGenerationSettings: SettingInfo.#cloneJsonObject(this.#imageGenerationSettings, 'imageGenerationSettings'),
      imageEditSettings: SettingInfo.#cloneJsonObject(this.#imageEditSettings, 'imageEditSettings'),
      playerStartingLevel: this.#playerStartingLevel,
      levelUpRestoresHealth: this.#levelUpRestoresHealth,
      defaultStartingCurrency: this.#defaultStartingCurrency,
      hidingAttribute: this.#hidingAttribute,
      hidingSkill: this.#hidingSkill,
      perceptionAttribute: this.#perceptionAttribute,
      perceptionSkill: this.#perceptionSkill,
      techniqueDisciplines: this.techniqueDisciplines,
      calendarDefinition: this.#calendarDefinition
        ? JSON.parse(JSON.stringify(this.#calendarDefinition))
        : null,
      unifiedTonalScale: JSON.parse(JSON.stringify(this.#unifiedTonalScale)),
      settingName: this.#name,
      settingDescription: this.#description,
      availableClasses: [...this.#availableClasses],
      availableRaces: [...this.#availableRaces],
      customSlopWords: [...this.#customSlopWords],
      modSettings: this.modSettings
    };
  }

  // String representation
  toString() {
    return `${this.#name} (${this.#theme}/${this.#genre})`;
  }

  // ==================== FILE PERSISTENCE METHODS ====================

  // Save setting to file
  save(saveDir = null) {
    try {
      const dir = saveDir || path.join(__dirname, 'saves', 'settings');

      // Create directory if it doesn't exist
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const filename = `${this.#name.replace(/[^a-zA-Z0-9]/g, '_')}_${this.#id}.json`;
      const filepath = path.join(dir, filename);

      fs.writeFileSync(filepath, JSON.stringify(this.toJSON(), null, 2));
      return filepath;
    } catch (error) {
      throw new Error(`Failed to save setting: ${error.message}`);
    }
  }

  // Load setting from file
  static load(filepath) {
    try {
      const data = JSON.parse(fs.readFileSync(filepath, 'utf8'));
      return SettingInfo.fromJSON(data);
    } catch (error) {
      throw new Error(`Failed to load setting from ${filepath}: ${error.message}`);
    }
  }

  // Save all settings to directory
  static saveAll(saveDir = null) {
    try {
      const dir = saveDir || path.join(__dirname, 'saves', 'settings');

      // Create directory if it doesn't exist
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const allSettings = SettingInfo.getAll();
      const savedFiles = [];

      // Save individual setting files
      for (const setting of allSettings) {
        const filepath = setting.save(dir);
        savedFiles.push(filepath);
      }

      return {
        count: allSettings.length,
        files: savedFiles,
        directory: dir
      };
    } catch (error) {
      throw new Error(`Failed to save all settings: ${error.message}`);
    }
  }

  // Load all settings from directory
  static loadAll(saveDir = null) {
    try {
      const dir = saveDir || path.join(__dirname, 'saves', 'settings');

      if (!fs.existsSync(dir)) {
        return { count: 0, settings: [] };
      }

      // Scan directory for individual setting files
      const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'settings_index.json');

      // Clear existing settings
      SettingInfo.clear();

      const loadedSettings = [];
      for (const filename of files) {
        try {
          const filepath = path.join(dir, filename);
          const setting = SettingInfo.load(filepath);
          loadedSettings.push(setting);
        } catch (error) {
          console.warn(`Failed to load setting from ${filename}:`, error.message);
        }
      }

      return {
        count: loadedSettings.length,
        settings: loadedSettings,
        directory: dir,
        files: files.map(filename => path.join(dir, filename))
      };
    } catch (error) {
      throw new Error(`Failed to load all settings: ${error.message}`);
    }
  }

  // List available setting files
  static listSavedSettings(saveDir = null) {
    try {
      const dir = saveDir || path.join(__dirname, 'saves', 'settings');

      if (!fs.existsSync(dir)) {
        return [];
      }

      const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'settings_index.json');
      return files.map(filename => {
        const filepath = path.join(dir, filename);
        const stats = fs.statSync(filepath);

        // Try to read basic info without fully loading
        try {
          const data = JSON.parse(fs.readFileSync(filepath, 'utf8'));
          return {
            filename,
            filepath,
            name: data.name || 'Unknown',
            theme: data.theme || 'Unknown',
            genre: data.genre || 'Unknown',
            lastModified: stats.mtime,
            size: stats.size
          };
        } catch (error) {
          return {
            filename,
            filepath,
            name: 'Corrupted File',
            theme: 'Unknown',
            genre: 'Unknown',
            lastModified: stats.mtime,
            size: stats.size,
            error: error.message
          };
        }
      });
    } catch (error) {
      throw new Error(`Failed to list saved settings: ${error.message}`);
    }
  }

  static deleteSavedFilesById(id, saveDir = null) {
    const normalizedId = typeof id === 'string' ? id.trim() : '';
    if (!normalizedId) {
      throw new Error('Setting id is required to delete saved setting files');
    }

    const dir = saveDir || path.join(__dirname, 'saves', 'settings');
    if (!fs.existsSync(dir)) {
      return { count: 0, files: [] };
    }

    const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const idSuffixPattern = new RegExp(`_${escapeRegex(normalizedId)}\\.json$`);
    const matchingFiles = fs.readdirSync(dir)
      .filter(filename => filename.endsWith('.json') && idSuffixPattern.test(filename));

    const deletedFiles = [];
    for (const filename of matchingFiles) {
      const filepath = path.join(dir, filename);
      fs.unlinkSync(filepath);
      deletedFiles.push(filepath);
    }

    return { count: deletedFiles.length, files: deletedFiles };
  }

  // Delete setting file
  deleteSavedFile(saveDir = null) {
    try {
      const result = SettingInfo.deleteSavedFilesById(this.#id, saveDir);
      return result.count > 0;
    } catch (error) {
      throw new Error(`Failed to delete setting file: ${error.message}`);
    }
  }
}

module.exports = SettingInfo;
