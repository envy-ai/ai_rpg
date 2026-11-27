const ItemCatalogue = require('./ItemCatalogue.js');
const Utils = require('./Utils.js');
const Globals = require('./Globals.js');
const SanitizedStringMap = require('./SanitizedStringMap.js');
const SanitizedStringSet = require('./SanitizedStringSet.js');
const StatusEffect = require('./StatusEffect.js');
const StatusEffectList = require('./status_effect_list.js');
const { createExtensionFieldAccess } = require('./extension_field_access.js');
const { loadMergedDefinitionFile } = require('./DefinitionLoader.js');
const IdGenerator = require('./IdGenerator.js');
const Technique = require('./Technique.js');
const ItemChargePool = require('./ItemChargePool.js');
const { validateHiddenDiscoveryPair } = require('./HiddenDiscovery.js');

const thingExtensionFields = createExtensionFieldAccess({ entityType: 'thing', label: 'Thing' });

/**
 * Thing class for AI RPG
 * Represents items and scenery objects in the game world
 * Uses ES13 syntax with private fields and modern JavaScript features
 */
class Thing {
  // Private fields - encapsulated state
  #id;
  #name;
  #description;
  #thingType;
  #imageId;
  #imagePrompt;
  #createdAt;
  #lastUpdated;
  #rarity;
  #itemTypeDetail;
  #metadata;
  #statusEffects;
  #techniqueGrants = [];
  #slot;
  #attributeBonuses;
  #unscaledAttributeBonuses;
  #causeStatusEffect; // array of normalized cause status effect entries
  #enableStatusEffectEnrichment = true;
  #level;
  #relativeLevel;
  #previouslyHarvestedItems;
  #lastHarvested;
  #containedThingIds;
  #containerContents;
  #flags = new SanitizedStringSet();
  #isEnrichingStatusEffects = false;
  #shortDescription;
  #count;
  #chargePool;
  #ammoType;
  #extensionFields;
  #registered = false;
  #contextExtensionVersion = 0;
  #pendingContextExtensionNotification = null;
  #hiddenFromPlayer = false;
  #discoveryDifficulty = null;
  static #booleanFlagMap = Object.freeze({
    isVehicle: 'vehicle',
    isCraftingStation: 'crafting_station',
    isProcessingStation: 'processing_station',
    isHarvestable: 'harvestable',
    isSalvageable: 'salvageable',
    isContainer: 'container',
    requiresCheckToOpen: 'requires_check_to_open'
  });
  static #checksumExcludedTopLevelKeys = new Set([
    'id',
    'count',
    'imageId',
    'imagePrompt',
    'createdAt',
    'lastUpdated'
  ]);
  static #checksumExcludedMetadataKeys = new Set([
    'location',
    'locationid',
    'location_id',
    'owner',
    'ownerid',
    'owner_id',
    'playerid',
    'player_id',
    'containerid',
    'container_id',
    'count',
    'imageid',
    'image_id',
    'imageprompt',
    'image_prompt',
    'unscaledattributebonuses',
    'inventoryownerid',
    'inventory_owner_id',
    'itemreusefamilyname',
    'itemreusefingerprint'
  ]);
  static get booleanFlagMap() {
    return this.#booleanFlagMap;
  }
  static get booleanFlagKeys() {
    return Object.keys(this.#booleanFlagMap);
  }

  // Static indexing maps
  static #indexByID = new Map();
  static #indexByName = new SanitizedStringMap();
  static #runtimeRegistries = new Set();

  // Rarity definitions loaded from defs/rarities.yaml
  static #rarityDefinitions = new Map();
  static #defaultRarityKey = null;

  // Valid thing types
  static #validTypes = ['scenery', 'item'];

  static #getLocationIdForThing(thing) {
    if (!thing) {
      return null;
    }
    const meta = thing.#metadata && typeof thing.#metadata === 'object' ? thing.#metadata : {};
    const candidates = [
      meta.locationId,
      meta.locationID,
      meta.location?.id,
      meta.location?.locationId,
      meta.location?.locationID
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        if (trimmed) {
          return trimmed;
        }
      }
    }

    return null;
  }

  static #getPlayerIdForThing(thing) {
    if (!thing) {
      return null;
    }
    const meta = thing.#metadata && typeof thing.#metadata === 'object' ? thing.#metadata : {};
    const candidates = [
      meta.ownerId,
      meta.ownerID,
      meta.owner_id,
      meta.owner?.id,
      meta.owner?.ownerId,
      meta.playerId,
      meta.inventoryOwnerId
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        if (trimmed) {
          return trimmed;
        }
      }
    }

    return null;
  }

  static #normalizeBooleanFlag(value) {
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number') {
      if (value === 1) {
        return true;
      }
      if (value === 0) {
        return false;
      }
    }
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (!normalized) {
        return null;
      }
      if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'y' || normalized === 'on') {
        return true;
      }
      if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'n' || normalized === 'off') {
        return false;
      }
    }
    return Boolean(value);
  }

  static #normalizeNameIndexEntry(entry, name, index) {
    if (!entry) {
      throw new Error(`Invalid entry in Thing name index for "${name}" at position ${index}: entry is falsy`);
    }

    if (Array.isArray(entry)) {
      throw new Error(`Legacy entry detected in Thing name index for "${name}" at position ${index}`);
    }

    if (typeof entry !== 'object') {
      throw new Error(`Invalid entry in Thing name index for "${name}" at position ${index}: expected object`);
    }

    const { item } = entry;
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid Thing reference in name index for "${name}" at position ${index}`);
    }

    const normalizeId = (value, field) => {
      if (value === null || value === undefined) {
        return null;
      }
      if (typeof value !== 'string') {
        throw new Error(`Invalid ${field} in Thing name index for "${name}" at position ${index}: expected string`);
      }
      const trimmed = value.trim();
      return trimmed ? trimmed : null;
    };

    const normalizedLocationId = normalizeId(entry.locationId, 'locationId');
    const normalizedPlayerId = normalizeId(entry.playerId, 'playerId');

    return {
      ...entry,
      locationId: normalizedLocationId,
      playerId: normalizedPlayerId,
      item
    };
  }

  static #getNameBucket(name) {
    if (!name || typeof name !== 'string') {
      return null;
    }
    let bucket;
    try {
      bucket = Thing.#indexByName.get(name);
    } catch (_) {
      return null;
    }
    if (bucket === undefined) {
      return null;
    }
    if (!Array.isArray(bucket)) {
      throw new Error(`Thing name index for "${name}" is corrupted: expected array bucket`);
    }

    for (let index = bucket.length - 1; index >= 0; index -= 1) {
      const normalized = Thing.#normalizeNameIndexEntry(bucket[index], name, index);
      bucket[index] = normalized;
    }

    return bucket;
  }

  static #removeThingFromNameIndex(thing, nameOverride = null) {
    if (!thing) {
      return;
    }
    const key = typeof nameOverride === 'string' && nameOverride ? nameOverride : thing.#name;
    if (!key) {
      return;
    }
    const bucket = Thing.#getNameBucket(key);
    if (!bucket || !bucket.length) {
      return;
    }
    let removed = false;
    for (let index = bucket.length - 1; index >= 0; index -= 1) {
      const entry = bucket[index];
      if (entry && typeof entry === 'object' && entry.item === thing) {
        bucket.splice(index, 1);
        removed = true;
      }
    }
    if (removed && bucket.length === 0) {
      Thing.#indexByName.delete(key);
    }
  }

  static #addThingToNameIndex(thing) {
    if (!thing || !thing.#name) {
      return;
    }
    const key = thing.#name;
    const entry = {
      locationId: Thing.#getLocationIdForThing(thing),
      playerId: Thing.#getPlayerIdForThing(thing),
      item: thing
    };
    const bucket = Thing.#getNameBucket(key);
    if (bucket) {
      // Avoid duplicate references to the same thing
      if (!bucket.some(existing => existing && typeof existing === 'object' && existing.item === thing)) {
        bucket.push(entry);
      }
    } else {
      Thing.#indexByName.set(key, [entry]);
    }
  }

  static #normalizeRarityKey(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value).trim().toLowerCase();
  }

  static #titleCase(value) {
    if (!value) {
      return '';
    }
    return String(value)
      .split(/[\s_-]+/)
      .filter(Boolean)
      .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ');
  }

  static #getDefaultRarityDefinition() {
    if (this.#defaultRarityKey && this.#rarityDefinitions.has(this.#defaultRarityKey)) {
      return this.#rarityDefinitions.get(this.#defaultRarityKey);
    }
    const firstEntry = this.#rarityDefinitions.values().next();
    return firstEntry && !firstEntry.done ? firstEntry.value : null;
  }

  static #cloneRarityDefinition(definition) {
    if (!definition) {
      return null;
    }
    return {
      key: definition.key,
      label: definition.label,
      color: definition.color,
      damageMultiplier: definition.damageMultiplier,
      valueMultiplier: definition.valueMultiplier,
      attributeMultiplier: definition.attributeMultiplier,
      attributeBonus: definition.attributeBonus,
      prevalence: definition.prevalence,
      description: definition.description,
      order: definition.order
    };
  }

  static getMaxAttributeBonus(rarity, level) {
    const effectiveLevel = Number.isFinite(level) && level > 0 ? level : 1;
    const rarityMultiplier = Thing.getRarityAttributeMultiplier(rarity);
    const rarityBonus = Thing.getRarityAttributeBonus(rarity);
    const effectiveMultiplier = Number.isFinite(rarityMultiplier) && rarityMultiplier > 0 ? rarityMultiplier : 1;
    const factor = 0.5 * effectiveMultiplier;
    const scaled = (4 + effectiveLevel) * factor + rarityBonus;
    const rounded = Utils.roundAwayFromZero(scaled);

    return rounded;
  }

  static loadRarityDefinitions({ forceReload = false } = {}) {
    if (!forceReload && this.#rarityDefinitions.size > 0) {
      return this.getAllRarityDefinitions();
    }

    const parsedEntries = [];

    try {
      const { value } = loadMergedDefinitionFile({
        baseDir: Globals.baseDir || __dirname,
        filename: 'rarities.yaml'
      });
      const parsedYaml = value || {};
      const entries = parsedYaml && typeof parsedYaml === 'object' ? parsedYaml.rarities : null;
      if (entries && typeof entries === 'object') {
        let order = 0;
        for (const [rawKey, rawDefinition] of Object.entries(entries)) {
          if (!rawKey || !rawDefinition || typeof rawDefinition !== 'object') {
            continue;
          }

          const key = this.#normalizeRarityKey(rawKey);
          if (!key) {
            continue;
          }

          const labelSource = typeof rawDefinition.label === 'string' && rawDefinition.label.trim()
            ? rawDefinition.label.trim()
            : rawKey;

          const safeNumber = (value, fallback) => {
            const numeric = Number(value);
            return Number.isFinite(numeric) ? numeric : fallback;
          };

          parsedEntries.push({
            key,
            label: this.#titleCase(labelSource),
            color: typeof rawDefinition.color === 'string' && rawDefinition.color.trim() ? rawDefinition.color.trim() : null,
            damageMultiplier: safeNumber(rawDefinition.damage_multiplier, 1),
            valueMultiplier: safeNumber(rawDefinition.value_multiplier, 1),
            attributeMultiplier: safeNumber(rawDefinition.attribute_multiplier, 1),
            attributeBonus: safeNumber(rawDefinition.attribute_bonus, 0),
            prevalence: safeNumber(rawDefinition.prevalence, 0),
            description: typeof rawDefinition.description === 'string' ? rawDefinition.description.trim() : '',
            order: order++
          });
        }
      }
    } catch (error) {
      console.warn(`Failed to load rarity definitions from defs/rarities.yaml: ${error.message}`);
    }

    this.#rarityDefinitions.clear();

    if (parsedEntries.length === 0) {
      // Minimal fallback to keep game functional if file is missing or invalid
      const fallback = {
        key: 'common',
        label: 'Common',
        color: null,
        damageMultiplier: 1,
        valueMultiplier: 1,
        attributeMultiplier: 1,
        attributeBonus: 0,
        prevalence: 0,
        description: '',
        order: 0
      };
      this.#rarityDefinitions.set(fallback.key, fallback);
      this.#defaultRarityKey = fallback.key;
      return [this.#cloneRarityDefinition(fallback)];
    }

    parsedEntries.forEach(entry => {
      this.#rarityDefinitions.set(entry.key, entry);
    });

    this.#defaultRarityKey = this.#rarityDefinitions.has('common') ? 'common' : parsedEntries[0].key;

    return this.getAllRarityDefinitions();
  }

  static getAllRarityDefinitions() {
    if (this.#rarityDefinitions.size === 0) {
      this.loadRarityDefinitions({ forceReload: false });
    }
    return Array.from(this.#rarityDefinitions.values())
      .sort((a, b) => a.order - b.order)
      .map(entry => this.#cloneRarityDefinition(entry));
  }

  static generateRandomRarityDefinition() {
    const definitions = this.getAllRarityDefinitions();
    if (!definitions.length) {
      return null;
    }

    const weighted = [];
    let totalWeight = 0;
    for (const entry of definitions) {
      const prevalence = Number(entry?.prevalence);
      const weight = Number.isFinite(prevalence) && prevalence > 0 ? prevalence : 0;
      totalWeight += weight;
      weighted.push({ entry, weight });
    }

    if (totalWeight <= 0) {
      const fallback = definitions[0];
      return fallback ? { ...fallback } : null;
    }

    let roll = Math.random() * totalWeight;
    for (const { entry, weight } of weighted) {
      if (weight <= 0) {
        continue;
      }
      if (roll < weight) {
        return { ...entry };
      }
      roll -= weight;
    }

    const last = weighted[weighted.length - 1]?.entry;
    return last ? { ...last } : { ...definitions[0] };
  }

  static getRarityDefinition(rarity, { fallbackToDefault = false } = {}) {
    if (this.#rarityDefinitions.size === 0) {
      this.loadRarityDefinitions({ forceReload: false });
    }
    const normalized = this.#normalizeRarityKey(rarity);
    if (normalized && this.#rarityDefinitions.has(normalized)) {
      return this.#cloneRarityDefinition(this.#rarityDefinitions.get(normalized));
    }
    if (!fallbackToDefault) {
      return null;
    }
    return this.#cloneRarityDefinition(this.#getDefaultRarityDefinition());
  }

  static getDefaultRarityKey() {
    if (this.#rarityDefinitions.size === 0) {
      this.loadRarityDefinitions({ forceReload: false });
    }
    if (this.#defaultRarityKey) {
      return this.#defaultRarityKey;
    }
    const fallback = this.#getDefaultRarityDefinition();
    return fallback ? fallback.key : 'common';
  }

  static getDefaultRarityLabel() {
    const definition = this.getRarityDefinition(this.getDefaultRarityKey(), { fallbackToDefault: true });
    return definition?.label || 'Common';
  }

  static getRarityDamageMultiplier(rarity) {
    const definition = this.getRarityDefinition(rarity, { fallbackToDefault: true });
    return Number.isFinite(definition?.damageMultiplier) ? definition.damageMultiplier : 1;
  }

  static getRarityValueMultiplier(rarity) {
    const definition = this.getRarityDefinition(rarity, { fallbackToDefault: true });
    return Number.isFinite(definition?.valueMultiplier) ? definition.valueMultiplier : 1;
  }

  static getRarityAttributeMultiplier(rarity) {
    const definition = this.getRarityDefinition(rarity, { fallbackToDefault: true });
    return Number.isFinite(definition?.attributeMultiplier) ? definition.attributeMultiplier : 1;
  }

  static getRarityAttributeBonus(rarity) {
    const definition = this.getRarityDefinition(rarity, { fallbackToDefault: true });
    return Number.isFinite(definition?.attributeBonus) ? definition.attributeBonus : 0;
  }

  static getRarityColor(rarity) {
    const definition = this.getRarityDefinition(rarity, { fallbackToDefault: false });
    return definition?.color || null;
  }

  static normalizeRarityKey(value) {
    return this.#normalizeRarityKey(value);
  }

  static get allThingNames() {
    return Array.from(Thing.#indexByName.keys());
  }

  static thingNameExists(name) {
    if (!name || typeof name !== 'string') {
      return false;
    }

    const bucket = Thing.#getNameBucket(name);
    return Array.isArray(bucket) && bucket.length > 0;
  }

  // Static private method for generating unique IDs
  static #generateId(name) {
    return IdGenerator.next('thing', name);
  }

  /**
   * Creates a new Thing instance
   * @param {Object} options - Thing configuration
   * @param {string} options.name - Name of the thing
   * @param {string} options.description - Description of the thing
   * @param {string} options.thingType - Type of thing ('scenery' or 'item')
   * @param {string} [options.id] - Custom ID (if not provided, one will be generated)
   * @param {string} [options.imageId] - Image ID for generated thing visual (defaults to null)
   * @param {string} [options.imagePrompt] - Stored final image prompt (defaults to blank)
   */
  constructor({
    name,
    description,
    shortDescription = null,
    thingType,
    id = null,
    imageId = null,
    imagePrompt = '',
    rarity = null,
    itemTypeDetail = null,
    metadata = null,
    statusEffects = [],
    techniqueGrants = [],
    slot = null,
    attributeBonuses = null,
    unscaledAttributeBonuses = undefined,
    causeStatusEffect = null,
    count = undefined,
    chargePool = undefined,
    ammoType = undefined,
    level = null,
    relativeLevel = null,
    previouslyHarvestedItems = null,
    lastHarvested = null,
    isVehicle = null,
    isCraftingStation = null,
    isProcessingStation = null,
    isHarvestable = null,
    isSalvageable = null,
    isContainer = null,
    requiresCheckToOpen = null,
    hiddenFromPlayer = false,
    discoveryDifficulty = null,
    containerContents = [],
    containedThingIds = [],
    flags = new SanitizedStringSet(),
    enrichStatusEffects = true,
    repriceItemValue = true,
    register = true,
    ...extensionFieldInputs
  } = {}) {
    if (typeof register !== 'boolean') {
      throw new TypeError('Thing register option must be a boolean.');
    }
    // Validate required parameters
    if (!name || typeof name !== 'string') {
      throw new Error('Thing name is required and must be a string');
    }

    if (!description || typeof description !== 'string') {
      throw new Error('Thing description is required and must be a string');
    }

    if (!thingType || typeof thingType !== 'string') {
      throw new Error('Thing type is required and must be a string');
    }

    if (!Thing.#validTypes.includes(thingType)) {
      throw new Error(`Thing type must be one of: ${Thing.#validTypes.join(', ')}`);
    }

    if (shortDescription !== null && shortDescription !== undefined && typeof shortDescription !== 'string') {
      throw new Error('Thing shortDescription must be a string or null');
    }

    if (imagePrompt !== null && imagePrompt !== undefined && typeof imagePrompt !== 'string') {
      throw new Error('Thing imagePrompt must be a string');
    }

    // Initialize private fields
    this.#id = id || (register ? Thing.#generateId(name) : null);
    if (register) {
      IdGenerator.register('thing', this.#id);
    }
    this.#name = Utils.capitalizeProperNoun(name.trim());
    this.#description = description.trim();
    this.#thingType = thingType.toLowerCase();
    this.#imageId = imageId;
    this.#imagePrompt = typeof imagePrompt === 'string' ? imagePrompt.trim() : '';
    this.#rarity = typeof rarity === 'string' ? rarity.trim() : null;
    this.#itemTypeDetail = typeof itemTypeDetail === 'string' ? itemTypeDetail.trim() : null;
    this.#metadata = metadata && typeof metadata === 'object' ? { ...metadata } : {};
    const normalizedShortDescription = typeof shortDescription === 'string' ? shortDescription.trim() : null;
    const metadataShortDescription = normalizedShortDescription === null && typeof this.#metadata.shortDescription === 'string'
      ? this.#metadata.shortDescription.trim()
      : null;
    this.#shortDescription = normalizedShortDescription ?? metadataShortDescription ?? '';
    this.#createdAt = new Date().toISOString();
    this.#lastUpdated = this.#createdAt;
    const hiddenDiscovery = validateHiddenDiscoveryPair({ hiddenFromPlayer, discoveryDifficulty }, {
      targetLabel: `Thing "${this.#name}"`
    });
    this.#hiddenFromPlayer = hiddenDiscovery.hiddenFromPlayer;
    this.#discoveryDifficulty = hiddenDiscovery.discoveryDifficulty;
    this.#statusEffects = this.#normalizeStatusEffects(statusEffects);
    this.#techniqueGrants = Technique.normalizeGrants(techniqueGrants, this.#id, { allowUnbound: !register });
    this.#validateTechniqueGrants(this.#techniqueGrants, { checkUnique: register });
    this.#slot = null;
    this.#attributeBonuses = [];
    this.#unscaledAttributeBonuses = [];
    this.#causeStatusEffect = [];
    this.#enableStatusEffectEnrichment = enrichStatusEffects !== false;
    this.#count = count !== null && count !== undefined
      ? Thing.#normalizeCount(count)
      : undefined;
    this.#level = Number.isFinite(level) ? Math.max(1, Math.round(level)) : null;
    this.#relativeLevel = Number.isFinite(relativeLevel) ? Math.max(-20, Math.min(20, Math.round(relativeLevel))) : null;
    this.#previouslyHarvestedItems = [];
    this.#lastHarvested = null;
    this.#containedThingIds = new Set();
    this.#containerContents = [];
    this.#flags = flags instanceof SanitizedStringSet ? flags : new SanitizedStringSet(flags);
    this.#extensionFields = {};
    this.#installExtensionFieldAccessors();
    this.isVehicle = isVehicle;
    this.isCraftingStation = isCraftingStation;
    this.isProcessingStation = isProcessingStation;
    this.isHarvestable = isHarvestable;
    this.isSalvageable = isSalvageable;
    this.isContainer = isContainer;
    this.requiresCheckToOpen = requiresCheckToOpen;
    this.containerContents = containerContents;
    this.#containedThingIds = new Set(this.#normalizeContainedThingIds(containedThingIds));

    this.#applyMetadataFieldsFromMetadata();
    this.#chargePool = ItemChargePool.normalizePool(chargePool, { count: this.#count });
    this.#ammoType = ItemChargePool.normalizeAmmoType(ammoType);
    if (this.#ammoType && !Number.isSafeInteger(this.#count)) throw new Error('Thing.count must be a safe integer for loose ammunition.');
    if (this.#chargePool && this.#ammoType) throw new Error('Thing.ammoType identifies loose ammunition; omit it on charged equipment and use chargePool.ammoType.');
    const initialUnscaledAttributeBonuses = unscaledAttributeBonuses !== undefined
      ? unscaledAttributeBonuses
      : this.#metadata.unscaledAttributeBonuses;

    if (slot !== null && slot !== undefined) {
      this.slot = slot;
    }
    if (attributeBonuses !== null && attributeBonuses !== undefined) {
      this.attributeBonuses = attributeBonuses;
    }
    if (initialUnscaledAttributeBonuses !== undefined) {
      this.unscaledAttributeBonuses = initialUnscaledAttributeBonuses;
    }
    if (causeStatusEffect !== null && causeStatusEffect !== undefined) {
      this.#ingestCauseStatusEffects(causeStatusEffect);
    }
    if (Number.isFinite(level)) {
      this.level = level;
    }
    if (Number.isFinite(relativeLevel)) {
      this.relativeLevel = relativeLevel;
    }
    if (previouslyHarvestedItems !== null && previouslyHarvestedItems !== undefined) {
      this.previouslyHarvestedItems = previouslyHarvestedItems;
    }
    if (lastHarvested !== null && lastHarvested !== undefined) {
      this.lastHarvested = lastHarvested;
    }
    this.#applyExtensionFieldInputs(extensionFieldInputs);
    this.#syncFieldsToMetadata();
    if (repriceItemValue) this.refreshItemValue();
    this.#triggerStatusEffectEnrichment();

    // Add to static indexes
    if (register) {
      ItemCatalogue.remember(this);
      Thing.#indexByID.set(this.#id, this);
      Thing.#addThingToNameIndex(this);
      this.#registered = true;
      for (const grant of this.#techniqueGrants) IdGenerator.register('techniqueGrant', grant.id);
    }
  }

  // Getter methods
  get id() {
    return this.#id;
  }

  get name() {
    return this.#name;
  }

  get description() {
    return this.#description;
  }

  get shortDescription() {
    return this.#shortDescription;
  }

  get thingType() {
    return this.#thingType;
  }

  get imageId() {
    return this.#imageId;
  }

  get imagePrompt() {
    return this.#imagePrompt;
  }

  get createdAt() {
    return this.#createdAt;
  }

  get lastUpdated() {
    return this.#lastUpdated;
  }

  get checksum() {
    const normalized = Thing.#normalizeValueForChecksum(this.toJSON());
    return Thing.#computeQuickChecksum(JSON.stringify(normalized));
  }

  get combinerMechanicsChecksum() {
    const mechanics = this.toJSON();
    for (const key of [
      'id',
      'name',
      'description',
      'shortDescription',
      'imageId',
      'imagePrompt',
      'count',
      'createdAt',
      'lastUpdated'
    ]) {
      delete mechanics[key];
    }
    const normalized = Thing.#normalizeValueForChecksum(mechanics);
    return Thing.#computeQuickChecksum(JSON.stringify(normalized));
  }

  get count() {
    return this.#count;
  }

  get hiddenFromPlayer() {
    return this.#hiddenFromPlayer;
  }

  get discoveryDifficulty() {
    return this.#discoveryDifficulty;
  }

  setHiddenDiscovery({ hiddenFromPlayer, discoveryDifficulty } = {}) {
    const normalized = validateHiddenDiscoveryPair({ hiddenFromPlayer, discoveryDifficulty }, {
      targetLabel: `Thing "${this.#name || this.#id || 'unknown'}"`
    });
    this.#hiddenFromPlayer = normalized.hiddenFromPlayer;
    this.#discoveryDifficulty = normalized.discoveryDifficulty;
    this.#lastUpdated = new Date().toISOString();
    return this;
  }

  get equippedBy() {
    // This field is not tracked in the Thing class itself
    const Player = require('./Player.js');
    return Player.getAll().filter(player => player.hasEquippedThing(this.#id))[0] || null;
  }

  get isEquipped() {
    return this.equippedBy !== null;
  }

  get equippedSlot() {
    const player = this.equippedBy;
    return player ? player.getEquippedSlotForThing(this.#id) : null;
  }

  get isVehicle() {
    return this.#flags.has(Thing.#booleanFlagMap.isVehicle);
  }
  set isVehicle(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.isVehicle, enabled, 'isVehicle');
  }

  get isCraftingStation() {
    return this.#flags.has(Thing.#booleanFlagMap.isCraftingStation);
  }
  set isCraftingStation(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.isCraftingStation, enabled, 'isCraftingStation');
  }

  get isProcessingStation() {
    return this.#flags.has(Thing.#booleanFlagMap.isProcessingStation);
  }
  set isProcessingStation(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.isProcessingStation, enabled, 'isProcessingStation');
  }

  get isHarvestable() {
    return this.#flags.has(Thing.#booleanFlagMap.isHarvestable);
  }
  set isHarvestable(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.isHarvestable, enabled, 'isHarvestable');
  }

  get isSalvageable() {
    return this.#flags.has(Thing.#booleanFlagMap.isSalvageable);
  }
  set isSalvageable(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.isSalvageable, enabled, 'isSalvageable');
  }

  get isContainer() {
    return this.#flags.has(Thing.#booleanFlagMap.isContainer);
  }
  set isContainer(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.isContainer, enabled, 'isContainer');
  }

  get requiresCheckToOpen() {
    return this.#flags.has(Thing.#booleanFlagMap.requiresCheckToOpen);
  }
  set requiresCheckToOpen(value) {
    const normalized = Thing.#normalizeBooleanFlag(value);
    const enabled = normalized === null ? false : normalized;
    this.#setBooleanFlag(Thing.#booleanFlagMap.requiresCheckToOpen, enabled, 'requiresCheckToOpen');
  }

  get containedThingIds() {
    return Array.from(this.#containedThingIds);
  }

  get containerContents() {
    return this.#containerContents.map(entry => ({ ...entry }));
  }

  set containerContents(entries) {
    const normalized = Thing.#normalizeContainerContents(entries);
    this.#containerContents = normalized;
    if (normalized.length && !this.isContainer) {
      console.warn(
        `Thing "${this.#name}" has container contents but is not marked as a container. Marking it as a container.`
      );
      this.isContainer = true;
    }
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  get rarity() {
    return this.#rarity;
  }

  set rarity(newRarity) {
    this.#rarity = typeof newRarity === 'string' ? newRarity.trim() : null;
    this.#lastUpdated = new Date().toISOString();
  }

  get itemTypeDetail() {
    return this.#itemTypeDetail;
  }

  set itemTypeDetail(newTypeDetail) {
    this.#itemTypeDetail = typeof newTypeDetail === 'string' ? newTypeDetail.trim() : null;
    this.#lastUpdated = new Date().toISOString();
  }

  #setBooleanFlag(flagName, enabled, metadataKey) {
    this.setFlag(flagName, enabled);
    if (metadataKey) {
      if (enabled) {
        this.#metadata[metadataKey] = true;
      } else {
        delete this.#metadata[metadataKey];
      }
    }
  }

  get metadata() {
    return { ...this.#metadata, ...(this.#metadata.itemValueAnchor ? { itemValueAnchor: { ...this.#metadata.itemValueAnchor } } : {}) };
  }

  set metadata(newMetadata) {
    if (this.#ammoType && newMetadata?.count !== undefined && !Number.isSafeInteger(Number(newMetadata.count))) throw new Error('Thing metadata.count must be a safe integer for loose ammunition.');
    if (this.#chargePool && newMetadata?.count !== undefined && Thing.#normalizeCount(newMetadata.count) !== 1) throw new Error('Thing metadata.count must remain 1 for charged items.');
    const nextMetadata = newMetadata && typeof newMetadata === 'object' ? { ...newMetadata } : {};
    if (nextMetadata.itemValueAnchor !== undefined) {
      const priced = require('./ItemValueService.js').applyAnchor({ level: nextMetadata.level ?? this.#level,
        metadata: nextMetadata }, nextMetadata.itemValueAnchor);
      Object.assign(nextMetadata, priced.metadata);
    }
    if (this.#registered) {
      Thing.#removeThingFromNameIndex(this, this.#name);
    }
    this.#metadata = nextMetadata;
    this.#applyMetadataFieldsFromMetadata();
    this.#lastUpdated = new Date().toISOString();
    if (this.#registered) {
      Thing.#addThingToNameIndex(this);
    }
  }

  setItemValueAnchor(anchor, config = Globals.config) {
    const fingerprint = this.#metadata.itemReuseFingerprint;
    const fingerprintFor = () => require('node:crypto').createHash('sha256')
      .update(JSON.stringify(ItemCatalogue.blueprintFrom(this))).digest('hex');
    const unchangedDesign = typeof fingerprint === 'string' && fingerprint === fingerprintFor();
    const priced = require('./ItemValueService.js').applyAnchor({ level: this.#level, metadata: this.#metadata }, anchor, config);
    this.#metadata = priced.metadata;
    if (unchangedDesign) this.#metadata.itemReuseFingerprint = fingerprintFor();
    return this.#metadata.value;
  }

  refreshItemValue(config = Globals.config) {
    if (this.#metadata.itemValueAnchor === undefined) return this.#metadata.value;
    return this.setItemValueAnchor(this.#metadata.itemValueAnchor, config);
  }

  get slot() {
    return this.#slot;
  }

  set slot(value) {
    const sanitized = this.#sanitizeSlot(value);
    if (sanitized !== this.#slot) {
      this.#slot = sanitized;
      this.#syncFieldsToMetadata();
      this.#lastUpdated = new Date().toISOString();
    }
  }

  hasFlag(flag) {
    if (typeof flag !== 'string') {
      throw new TypeError('Flag name must be a string.');
    }
    const trimmed = flag.trim();
    if (!trimmed) {
      throw new Error('Flag name cannot be empty.');
    }
    return this.#flags.has(trimmed);
  }

  setFlag(flag, enabled = true) {
    if (typeof flag !== 'string') {
      throw new TypeError('Flag name must be a string.');
    }
    const trimmed = flag.trim();
    if (!trimmed) {
      throw new Error('Flag name cannot be empty.');
    }
    if (typeof enabled !== 'boolean') {
      throw new TypeError('Flag value must be a boolean.');
    }

    if (enabled) {
      this.#flags.add(trimmed);
    } else {
      this.#flags.delete(trimmed);
    }

    this.#lastUpdated = new Date().toISOString();
  }

  getExtensionField(fieldName) {
    return thingExtensionFields.getField(this.#extensionFields, fieldName);
  }

  get techniqueGrants() { return Technique.clone(this.#techniqueGrants); }
  set techniqueGrants(value) {
    const normalized = Technique.normalizeGrants(value, this.#id, { allowUnbound: !this.#registered });
    this.#validateTechniqueGrants(normalized, { checkUnique: this.#registered });
    this.#techniqueGrants = normalized;
    if (this.#registered) for (const grant of normalized) IdGenerator.register('techniqueGrant', grant.id);
    this.#lastUpdated = new Date().toISOString();
  }

  #validateTechniqueGrants(grants, { checkUnique }) {
    if (!grants.length) return;
    const TechniqueService = require('./TechniqueService.js');
    for (const grant of grants) {
      const definition = TechniqueService.getDefinition(grant.techniqueId);
      if (!definition) throw new Error(`Item technique grant ${grant.id} references unknown technique ${grant.techniqueId}.`);
      new Technique(definition).getRevision(grant.definitionRevision);
      if (checkUnique && Thing.getAll().some(thing => thing.id !== this.#id && thing.techniqueGrants.some(existing => existing.id === grant.id))) throw new Error(`Technique grant ${grant.id} already belongs to another item.`);
    }
  }

  setExtensionField(fieldName, value) {
    const field = thingExtensionFields.getRequiredField(fieldName);
    this.#retryContextExtensionNotification();
    const linkedBaseId = field.fieldName === 'moduleType'
      && thingExtensionFields.getRegisteredField('moduleInstalledOnItemId')
      ? this.getExtensionField('moduleInstalledOnItemId') : null;
    const linkedBase = typeof linkedBaseId === 'string' && linkedBaseId.trim()
      ? Thing.getById(linkedBaseId) : null;
    const linkedBaseIds = linkedBase && thingExtensionFields.getRegisteredField('installedModuleIds')
      ? linkedBase.getExtensionField('installedModuleIds') : null;
    const visibleLinkedBase = Array.isArray(linkedBaseIds) && linkedBaseIds.includes(this.#id)
      ? linkedBase : null;
    const projected = field.fieldName === 'installedModuleIds'
      || field.fieldName === 'moduleInstalledOnItemId' || Boolean(visibleLinkedBase);
    if (!projected || !Globals.contextPublicationReady || Thing.getById(this.#id) !== this) {
      this.#setExtensionFieldValue(field, value, { updateTimestamp: true });
      return;
    }
    const previous = JSON.stringify(this.getExtensionField(field.fieldName));
    const version = this.#contextExtensionVersion + 1;
    const identity = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: `thing_extension:${this.#id}`, operationVersion: String(version) };
    const holderScope = field.fieldName === 'moduleInstalledOnItemId'
      ? Globals.resolveContextEntityScope('thing', this.#id) : null;
    const targetId = visibleLinkedBase?.id || this.#id;
    const paths = visibleLinkedBase
      ? [{ path: 'modPromptXml', value: 'changed' }]
      : field.fieldName === 'installedModuleIds'
      ? [{ path: 'installedModuleIds', value: [] }, { path: 'modPromptXml', value: 'changed' }]
      : holderScope.kind === 'holder' ? [{ path: 'holderId', value: holderScope.holderId }] : [];
    const capture = Globals.captureContextBeforeChange({ ...identity, changes: [paths.length
      ? { type: 'entity', projection: 'item', id: targetId, set: paths }
      : { type: 'remove', projection: 'item', id: targetId }
    ] });
    try {
      this.#setExtensionFieldValue(field, value, { updateTimestamp: true });
    } catch (error) {
      Globals.releaseContextBeforeChange(capture);
      throw error;
    }
    if (JSON.stringify(this.getExtensionField(field.fieldName)) === previous) {
      Globals.releaseContextBeforeChange(capture);
      return;
    }
    this.#contextExtensionVersion = version;
    let change;
    if (field.fieldName === 'installedModuleIds' || visibleLinkedBase) {
      change = { type: 'entity', projection: 'item', id: targetId, set: paths };
    } else {
      const installedOn = String(this.getExtensionField('moduleInstalledOnItemId') || '').trim().toLowerCase();
      if (installedOn && !['n/a', 'none', 'null'].includes(installedOn)) {
        change = { type: 'remove', projection: 'item', id: this.#id };
      } else {
        change = holderScope.kind === 'holder'
          ? { type: 'entity', projection: 'item', id: this.#id,
              set: [{ path: 'holderId', value: holderScope.holderId }] }
          : { type: 'remove', projection: 'item', id: this.#id };
      }
    }
    this.#pendingContextExtensionNotification = {
      input: { ...identity, changes: [change] }, capture
    };
    this.#retryContextExtensionNotification();
  }

  #retryContextExtensionNotification() {
    const pending = this.#pendingContextExtensionNotification;
    if (!pending) return;
    if (pending.input.runtimeGeneration !== Globals.getTurnPromptContext()?.runtimeGeneration) {
      this.#pendingContextExtensionNotification = null; // A replaced world owns a new transient journal.
      return;
    }
    try {
      Globals.queueContextUpdate(pending.input);
      Globals.releaseContextBeforeChange(pending.capture);
      Globals.releaseSettledContextOperationReceipt(pending.input);
      this.#pendingContextExtensionNotification = null;
    } catch (cause) {
      const error = new Error(`Thing ${this.#id} extension change committed, but context publication failed: ${cause.message}`, { cause });
      error.committedOperationId = pending.input.operationId;
      error.committedOperationVersion = pending.input.operationVersion;
      throw error;
    }
  }

  getExtensionFields({ includeDefaults = false } = {}) {
    return thingExtensionFields.getFields(this.#extensionFields, { includeDefaults });
  }

  get attributeBonuses() {
    return this.#attributeBonuses.map(bonus => ({ ...bonus }));
  }

  set attributeBonuses(bonuses) {
    const normalized = this.#normalizeAttributeBonuses(bonuses);
    this.#attributeBonuses = normalized;
    this.#unscaledAttributeBonuses = [];
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  get unscaledAttributeBonuses() {
    return this.#unscaledAttributeBonuses.map(bonus => ({ ...bonus }));
  }

  set unscaledAttributeBonuses(bonuses) {
    const normalized = this.#normalizeAttributeBonuses(bonuses);
    this.#unscaledAttributeBonuses = normalized;
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  getAttributeBonus(attributeName) {
    if (typeof attributeName !== 'string') {
      return 0;
    }
    const normalized = attributeName.trim().toLowerCase();
    if (!normalized) {
      return 0;
    }
    if (!Array.isArray(this.#attributeBonuses) || this.#attributeBonuses.length === 0) {
      return 0;
    }

    let total = 0;
    for (const entry of this.#attributeBonuses) {
      if (!entry || typeof entry.attribute !== 'string') {
        continue;
      }
      if (entry.attribute.trim().toLowerCase() !== normalized) {
        continue;
      }
      const numeric = Number(entry.bonus);
      if (Number.isFinite(numeric)) {
        total += numeric;
      }
    }
    return total;
  }

  get causeStatusEffect() {
    if (!Array.isArray(this.#causeStatusEffect) || !this.#causeStatusEffect.length) {
      return null;
    }
    if (this.#causeStatusEffect.length === 1) {
      const entry = this.#causeStatusEffect[0];
      return {
        ...entry.effect.toJSON(),
        applyToTarget: Boolean(entry.applyToTarget),
        applyToEquipper: Boolean(entry.applyToEquipper)
      };
    }
    const first = this.#causeStatusEffect[0];
    const baseKey = (first.effect.description || first.effect.name || '').toLowerCase();
    const allSame = this.#causeStatusEffect.every(e => (e.effect.description || e.effect.name || '').toLowerCase() === baseKey);
    if (!allSame) {
      return null;
    }
    const combined = {
      ...first.effect.toJSON(),
      applyToTarget: false,
      applyToEquipper: false
    };
    this.#causeStatusEffect.forEach(entry => {
      if (entry.applyToTarget) combined.applyToTarget = true;
      if (entry.applyToEquipper) combined.applyToEquipper = true;
    });
    return combined;
  }

  set causeStatusEffect(effect) {
    this.#causeStatusEffect = [];
    if (Array.isArray(effect)) {
      effect.forEach(entry => {
        const applyToTarget = Boolean(entry?.applyToTarget);
        const applyToEquipper = Boolean(entry?.applyToEquipper);
        const normalized = this.#normalizeCauseStatusEffectEntry(entry, { applyToTarget, applyToEquipper });
        this.#upsertCauseStatusEffectEntry(normalized);
      });
    } else if (effect) {
      const applyToTarget = Boolean(effect.applyToTarget);
      const applyToEquipper = Boolean(effect.applyToEquipper);
      const normalized = this.#normalizeCauseStatusEffectEntry(effect, { applyToTarget, applyToEquipper });
      this.#upsertCauseStatusEffectEntry(normalized);
    }
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
    this.#triggerStatusEffectEnrichment();
  }

  get level() {
    return this.#level;
  }

  get chargePool() { return this.#chargePool ? { ...this.#chargePool } : undefined; }

  set chargePool(value) {
    const pool = ItemChargePool.normalizePool(value, { count: this.#count });
    if (pool && this.#ammoType) throw new Error('Thing.ammoType identifies loose ammunition; use chargePool.ammoType on charged equipment.');
    this.#chargePool = pool;
    this.#lastUpdated = new Date().toISOString();
  }

  get ammoType() { return this.#ammoType; }

  set ammoType(value) {
    const ammoType = ItemChargePool.normalizeAmmoType(value);
    if (ammoType && !Number.isSafeInteger(this.#count)) throw new Error('Thing.count must be a safe integer for loose ammunition.');
    if (ammoType && this.#chargePool) throw new Error('Thing.ammoType identifies loose ammunition; use chargePool.ammoType on charged equipment.');
    this.#ammoType = ammoType;
    this.#lastUpdated = new Date().toISOString();
  }

  set count(value) {
    const normalized = Thing.#normalizeCount(value);
    if (this.#ammoType && !Number.isSafeInteger(normalized)) throw new Error('Thing.count must be a safe integer for loose ammunition.');
    if (this.#chargePool && normalized !== 1) throw new Error('Thing.count must be 1 for charged items; charge cannot be stacked or split.');
    if (normalized !== this.#count) {
      this.#count = normalized;
      this.#syncFieldsToMetadata();
      this.#lastUpdated = new Date().toISOString();
    }
  }

  set level(value) {
    if (Number.isFinite(value)) {
      const clamped = Math.max(1, Math.round(value));
      if (clamped !== this.#level) {
        const priced = this.#metadata.itemValueAnchor === undefined ? null
          : require('./ItemValueService.js').applyAnchor({ level: clamped, metadata: this.#metadata }, this.#metadata.itemValueAnchor);
        this.#level = clamped;
        if (priced) this.#metadata = priced.metadata;
        this.#syncFieldsToMetadata();
        this.#lastUpdated = new Date().toISOString();
      }
    } else if (this.#level !== null) {
      this.#level = null;
      this.#syncFieldsToMetadata();
      this.#lastUpdated = new Date().toISOString();
    }
  }

  get relativeLevel() {
    return this.#relativeLevel;
  }

  get causeStatusEffectOnTarget() {
    const entry = this.#getCauseStatusEffectEntry('target');
    return entry ? entry.effect.toJSON() : null;
  }

  get causeStatusEffectOnEquipper() {
    const entry = this.#getCauseStatusEffectEntry('equipper');
    return entry ? entry.effect.toJSON() : null;
  }

  // All status effects this item inflicts on a target (e.g. attack victims).
  // An item may carry several, from its own definition and/or added mechanisms.
  get causeStatusEffectsOnTarget() {
    return this.#getCauseStatusEffectEntries('target').map(entry => entry.effect.toJSON());
  }

  // All status effects this item applies to its equipper while equipped.
  get causeStatusEffectsOnEquipper() {
    return this.#getCauseStatusEffectEntries('equipper').map(entry => entry.effect.toJSON());
  }

  get previouslyHarvestedItems() {
    return Array.isArray(this.#previouslyHarvestedItems) ? [...this.#previouslyHarvestedItems] : [];
  }

  set previouslyHarvestedItems(value) {
    this.#previouslyHarvestedItems = this.#normalizePreviouslyHarvestedItems(value);
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  get lastHarvested() {
    return this.#lastHarvested;
  }

  set lastHarvested(value) {
    this.#lastHarvested = this.#normalizeLastHarvested(value);
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  recordSuccessfulHarvest(itemNames, { harvestedAtMinutes = Globals.getTotalWorldMinutes() } = {}) {
    const normalizedNames = this.#normalizePreviouslyHarvestedItems(itemNames);
    if (!normalizedNames.length) {
      throw new Error('Thing.recordSuccessfulHarvest requires at least one harvested item name.');
    }

    const combined = [...this.#previouslyHarvestedItems];
    const seen = new Set(combined.map(name => name.toLowerCase()));
    for (const name of normalizedNames) {
      const key = name.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      combined.push(name);
    }

    this.#previouslyHarvestedItems = combined;
    this.#lastHarvested = this.#normalizeLastHarvested(harvestedAtMinutes);
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  getLastHarvestedAgoText({ currentTotalMinutes = Globals.getTotalWorldMinutes() } = {}) {
    if (this.#lastHarvested === null) {
      return null;
    }
    return Utils.formatAbsoluteWorldMinutesAgo(this.#lastHarvested, { currentTotalMinutes });
  }

  // `target` and `equipper` may each be a single effect or an array of effects;
  // all provided effects are retained (deduplicated by name/description), so an
  // item can inflict and/or apply multiple distinct status effects.
  setCauseStatusEffects({ target = null, equipper = null, legacy = null } = {}) {
    this.#causeStatusEffect = [];
    const asArray = (value) => (Array.isArray(value) ? value : (value ? [value] : []));
    for (const entry of asArray(target)) {
      this.#upsertCauseStatusEffectEntry(this.#normalizeCauseStatusEffectEntry(entry, { applyToTarget: true }));
    }
    for (const entry of asArray(equipper)) {
      this.#upsertCauseStatusEffectEntry(this.#normalizeCauseStatusEffectEntry(entry, { applyToEquipper: true }));
    }
    for (const entry of asArray(legacy)) {
      this.#upsertCauseStatusEffectEntry(this.#normalizeCauseStatusEffectEntry(entry, {
        applyToTarget: Boolean(entry?.applyToTarget),
        applyToEquipper: Boolean(entry?.applyToEquipper)
      }));
    }
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  patchPrimaryCauseStatusEffects({ target, equipper } = {}) {
    const roles = [
      { value: target, entry: this.#getCauseStatusEffectEntry('target'), flag: 'applyToTarget', field: 'causeStatusEffectOnTarget' },
      { value: equipper, entry: this.#getCauseStatusEffectEntry('equipper'), flag: 'applyToEquipper', field: 'causeStatusEffectOnEquipper' }
    ].filter(role => role.value !== undefined).map(role => {
      if (role.value === null) return { ...role, replacement: null };
      const supplied = role.value;
      const previous = role.entry?.effect;
      const effect = supplied && typeof supplied === 'object' && this.#normalizeCauseStatusEffectEntry({
        ...supplied,
        id: previous?.id ?? supplied.id,
        appliedAt: supplied.appliedAt ?? previous?.appliedAt
      }, { [role.flag]: true });
      if (!effect) {
        throw new Error(`thing.${role.field} requires a named or described status effect. Supply the effect fields or null to clear the displayed effect.`);
      }
      return { ...role, replacement: effect };
    });
    const updated = this.#causeStatusEffect.flatMap(entry => {
      const changedRoles = roles.filter(role => role.entry === entry);
      if (!changedRoles.length) return [entry];
      const retained = { ...entry };
      for (const role of changedRoles) retained[role.flag] = false;
      const retainedEffect = retained.applyToTarget || retained.applyToEquipper;
      const replacements = changedRoles.map(role => role.replacement).filter(Boolean);
      return retainedEffect ? [retained, ...replacements] : replacements;
    });
    for (const role of roles.filter(role => !role.entry && role.replacement)) {
      updated.push(role.replacement);
    }
    // A collision with a sibling must not overwrite that sibling's mechanics.
    const byDescription = new Map();
    const ids = new Set();
    for (const entry of updated) {
      const value = entry.effect.toJSON();
      const description = value.description.toLowerCase();
      const prior = byDescription.get(description);
      if (prior) {
        const { id: previousId, ...previousFields } = prior.effect.toJSON();
        const { id: nextId, ...nextFields } = value;
        if (JSON.stringify(previousFields) !== JSON.stringify(nextFields)) {
          throw new Error(`thing.causeStatusEffects uses the same description for different effects. Give the edited effect a distinct description: ${JSON.stringify(value.description)}.`);
        }
        prior.applyToTarget ||= entry.applyToTarget;
        prior.applyToEquipper ||= entry.applyToEquipper;
        continue;
      }
      const effect = ids.has(value.id) ? new StatusEffect({
        ...value, id: null,
        techniqueGrants: value.techniqueGrants.map(({ id, sourceStatusId, ...grant }) => grant)
      }) : entry.effect;
      ids.add(effect.id);
      byDescription.set(description, { ...entry, effect });
    }
    this.#causeStatusEffect = [...byDescription.values()];
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  #triggerStatusEffectEnrichment() {
    if (!this.#enableStatusEffectEnrichment) {
      return;
    }
    if (this.#isEnrichingStatusEffects) {
      return;
    }
    this.#isEnrichingStatusEffects = true;
    this.#enrichStatusEffectsUsingGlobals()
      .catch(error => {
        console.warn('Failed to enrich status effects for thing:', error?.message || error);
      })
      .finally(() => {
        this.#isEnrichingStatusEffects = false;
      });
  }

  async #enrichStatusEffectsUsingGlobals() {
    let promptEnv = null;
    let parseXMLTemplate = null;
    let prepareBasePromptContext = null;
    try {
      promptEnv = typeof Globals.getPromptEnv === 'function' ? Globals.getPromptEnv() : null;
    } catch (error) {
      return;
    }
    try {
      parseXMLTemplate = typeof Globals.parseXMLTemplate === 'function' ? Globals.parseXMLTemplate : null;
    } catch (_) {
      return;
    }
    try {
      prepareBasePromptContext = typeof Globals.getBasePromptContext === 'function' ? Globals.getBasePromptContext : null;
    } catch (_) {
      return;
    }

    if (!promptEnv || typeof promptEnv.render !== 'function' || typeof parseXMLTemplate !== 'function' || typeof prepareBasePromptContext !== 'function') {
      return;
    }

    const seeds = [];
    const seen = new Set();
    const itemLevel = Number.isFinite(this.#level) ? this.#level : null;

    const addSeed = (effect) => {
      if (!effect) return;
      const description = effect.description || effect.name;
      if (!description) return;
      const key = description.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      seeds.push({ name: effect.name || null, description, level: itemLevel });
    };

    addSeed(this.causeStatusEffectOnTarget);
    addSeed(this.causeStatusEffectOnEquipper);
    const combinedCause = this.causeStatusEffect;
    if (combinedCause) addSeed(combinedCause);
    if (Array.isArray(this.#statusEffects)) {
      this.#statusEffects.forEach(addSeed);
    }

    if (!seeds.length) {
      return;
    }

    const generatedMap = await StatusEffect.generateFromDescriptions(seeds, {
      promptEnv,
      parseXMLTemplate,
      prepareBasePromptContext
    });
    if (!(generatedMap instanceof Map)) {
      return;
    }

    const applyGenerated = (effect) => {
      if (!effect) return effect;
      const key = effect.description || effect.name;
      if (!key) return effect;
      const generated = generatedMap.get(key);
      if (!generated) return effect;
      const attributes = Array.isArray(generated.attributes) && generated.attributes.length
        ? generated.attributes
        : (Array.isArray(effect.attributes) ? effect.attributes : []);
      const skills = Array.isArray(generated.skills) && generated.skills.length
        ? generated.skills
        : (Array.isArray(effect.skills) ? effect.skills : []);
      const needBars = Array.isArray(generated.needBars) && generated.needBars.length
        ? generated.needBars
        : (Array.isArray(effect.needBars) ? effect.needBars : []);
      return {
        name: generated.name || effect.name || null,
        description: generated.description || effect.description || null,
        duration: effect.duration ?? generated.duration ?? null,
        attributes,
        skills,
        needBars,
        needBarMaximums: generated.needBarMaximums?.length ? generated.needBarMaximums : (effect.needBarMaximums || []),
        maxHealthPercent: generated.maxHealthPercent ?? effect.maxHealthPercent,
        techniqueGrants: generated.techniqueGrants ?? effect.techniqueGrants
      };
    };

    const updatedCauseEntries = [];
    const targetEffect = applyGenerated(this.causeStatusEffectOnTarget);
    if (targetEffect) {
      updatedCauseEntries.push({ ...targetEffect, applyToTarget: true });
    }
    const equipperEffect = applyGenerated(this.causeStatusEffectOnEquipper);
    if (equipperEffect) {
      updatedCauseEntries.push({ ...equipperEffect, applyToEquipper: true });
    }
    if (updatedCauseEntries.length) {
      this.causeStatusEffect = updatedCauseEntries;
    }

    if (Array.isArray(this.#statusEffects) && this.#statusEffects.length) {
      const updated = this.#statusEffects.map(applyGenerated);
      this.setStatusEffects(updated);
    }
  }

  set relativeLevel(value) {
    if (Number.isFinite(value)) {
      const clamped = Math.max(-20, Math.min(20, Math.round(value)));
      if (clamped !== this.#relativeLevel) {
        this.#relativeLevel = clamped;
        this.#syncFieldsToMetadata();
        this.#lastUpdated = new Date().toISOString();
      }
    } else if (this.#relativeLevel !== null) {
      this.#relativeLevel = null;
      this.#syncFieldsToMetadata();
      this.#lastUpdated = new Date().toISOString();
    }
  }

  // Setter methods with validation
  set name(newName) {
    if (!newName || typeof newName !== 'string') {
      throw new Error('Thing name must be a non-empty string');
    }

    // Remove from name index with old name
    if (this.#registered) {
      Thing.#removeThingFromNameIndex(this, this.#name);
    }

    this.#name = Utils.capitalizeProperNoun(newName.trim());
    this.#lastUpdated = new Date().toISOString();

    // Add to name index with new name
    if (this.#registered) {
      Thing.#addThingToNameIndex(this);
    }
  }

  set description(newDescription) {
    if (!newDescription || typeof newDescription !== 'string') {
      throw new Error('Thing description must be a non-empty string');
    }

    this.#description = newDescription.trim();
    this.#lastUpdated = new Date().toISOString();
  }

  set shortDescription(newShortDescription) {
    if (newShortDescription === null || newShortDescription === undefined) {
      this.#shortDescription = '';
      this.#lastUpdated = new Date().toISOString();
      if (Globals.contextPublicationReady && Thing.getById(this.#id) === this) {
        Globals.notifyContextSummaryFinalized('item', this.#id);
      }
      return;
    }
    if (typeof newShortDescription !== 'string') {
      throw new Error('Thing shortDescription must be a string or null');
    }
    this.#shortDescription = newShortDescription.trim();
    this.#lastUpdated = new Date().toISOString();
    if (Globals.contextPublicationReady && Thing.getById(this.#id) === this) {
      Globals.notifyContextSummaryFinalized('item', this.#id);
    }
  }

  set thingType(newThingType) {
    if (!newThingType || typeof newThingType !== 'string') {
      throw new Error('Thing type must be a non-empty string');
    }

    if (!Thing.#validTypes.includes(newThingType.toLowerCase())) {
      throw new Error(`Thing type must be one of: ${Thing.#validTypes.join(', ')}`);
    }

    this.#thingType = newThingType.toLowerCase();
    this.#lastUpdated = new Date().toISOString();
  }

  set imageId(newImageId) {
    this.#imageId = newImageId;
    this.#lastUpdated = new Date().toISOString();
  }

  set imagePrompt(newImagePrompt) {
    if (typeof newImagePrompt !== 'string') {
      throw new Error('Thing imagePrompt must be a string');
    }
    this.#imagePrompt = newImagePrompt.trim();
    this.#lastUpdated = new Date().toISOString();
  }

  // Static methods for managing thing instances
  static getAll() {
    return Array.from(Thing.#indexByID.values());
  }

  static getById(id) {
    return Thing.#indexByID.get(id) || null;
  }

  static registerRuntimeRegistry(registry) {
    if (!(registry instanceof Map)) {
      throw new Error('Thing.registerRuntimeRegistry requires a Map.');
    }
    Thing.#runtimeRegistries.add(registry);
  }

  static unregisterRuntimeRegistry(registry) {
    if (registry instanceof Map) {
      Thing.#runtimeRegistries.delete(registry);
    }
  }

  static #forgetFromRuntimeRegistries(id) {
    if (!id) {
      return;
    }
    for (const registry of Thing.#runtimeRegistries) {
      if (registry instanceof Map) {
        registry.delete(id);
      }
    }
  }

  static getByName(name) {
    const bucket = Thing.#getNameBucket(name);
    if (!bucket || bucket.length === 0) {
      return null;
    }

    if (bucket.length === 1) {
      return bucket[0]?.item || null;
    }

    const currentLocation = Globals?.location || null;
    const currentLocationId = currentLocation && typeof currentLocation.id === 'string'
      ? currentLocation.id
      : null;

    if (currentLocationId) {
      const inCurrentLocation = bucket.find(entry => entry.locationId === currentLocationId);
      if (inCurrentLocation?.item) {
        return inCurrentLocation.item;
      }
    }

    if (currentLocationId) {
      let PlayerModule = null;
      try {
        PlayerModule = require('./Player.js');
      } catch (_) {
        PlayerModule = null;
      }

      if (PlayerModule && typeof PlayerModule.getById === 'function') {
        for (const entry of bucket) {
          if (!entry?.playerId || !entry.item) {
            continue;
          }
          let owner = null;
          try {
            owner = PlayerModule.getById(entry.playerId);
          } catch (_) {
            owner = null;
          }
          if (!owner) {
            continue;
          }
          const ownerLocationId = typeof owner.currentLocation === 'string'
            ? owner.currentLocation.trim()
            : null;
          if (ownerLocationId && ownerLocationId === currentLocationId) {
            return entry.item;
          }
        }
      }
    }

    const currentRegion = Globals?.region || null;
    const currentRegionId = currentRegion && typeof currentRegion.id === 'string'
      ? currentRegion.id
      : null;

    if (currentRegionId) {
      let LocationModule = null;
      try {
        LocationModule = require('./Location.js');
      } catch (_) {
        LocationModule = null;
      }

      if (LocationModule && typeof LocationModule.get === 'function') {
        for (const entry of bucket) {
          const { locationId, item } = entry || {};
          if (!locationId || !item) {
            continue;
          }
          let location = null;
          try {
            location = LocationModule.get(locationId);
          } catch (_) {
            location = null;
          }
          if (!location) {
            continue;
          }
          const locationRegionId = location.regionId
            || (location.stubMetadata && location.stubMetadata.regionId)
            || null;
          if (locationRegionId === currentRegionId) {
            return item;
          }
        }
      }
    }

    const nullLocationEntry = bucket.find(entry => entry && entry.locationId === null && entry.item);
    if (nullLocationEntry?.item) {
      return nullLocationEntry.item;
    }

    return bucket[0]?.item || null;
  }

  static getAllByName(name) {
    const bucket = Thing.#getNameBucket(name);
    if (!bucket || !bucket.length) {
      return [];
    }
    return bucket
      .map(entry => (entry && typeof entry === 'object' ? entry.item : null))
      .filter(Boolean);
  }

  static getByNameAndLocation(name, location) {
    if (!name || typeof name !== 'string' || !location) {
      return null;
    }
    const bucket = Thing.#getNameBucket(name);
    if (!bucket || !bucket.length) {
      return null;
    }

    const findInBucket = (candidateId) => {
      if (!candidateId || typeof candidateId !== 'string') {
        return null;
      }
      const normalized = candidateId.trim();
      if (!normalized) {
        return null;
      }
      const target = bucket.find(entry => entry && entry.locationId === normalized);
      return target?.item || null;
    };

    if (typeof location === 'object' && location !== null) {
      const candidateId = typeof location.id === 'string' ? location.id.trim() : null;
      return findInBucket(candidateId);
    }

    if (typeof location === 'string') {
      const trimmed = location.trim();
      if (!trimmed) {
        return null;
      }

      const direct = findInBucket(trimmed);
      if (direct) {
        return direct;
      }

      try {
        const Location = require('./Location.js');
        const locationObj = typeof Location.getByName === 'function'
          ? Location.getByName(trimmed)
          : null;
        if (locationObj && typeof locationObj.id === 'string') {
          return findInBucket(locationObj.id);
        }
      } catch (_) {
        // Ignore lookup failures
      }
    }
    return null;
  }

  static getByType(thingType) {
    return Thing.getAll().filter(thing => thing.thingType === thingType.toLowerCase());
  }

  static getAllScenery() {
    return Thing.getByType('scenery');
  }

  static getAllItems() {
    return Thing.getByType('item');
  }

  static canMergeStacks(targetThing, incomingThing) {
    if (!targetThing || !incomingThing || targetThing.id === incomingThing.id) {
      return false;
    }
    if (targetThing.thingType !== 'item' || incomingThing.thingType !== 'item') {
      return false;
    }
    if (targetThing.chargePool || incomingThing.chargePool) return false;
    if (targetThing.isContainer || incomingThing.isContainer) {
      return false;
    }
    if (targetThing.isEquipped || incomingThing.isEquipped) {
      return false;
    }
    if (targetThing.name !== incomingThing.name) {
      return false;
    }
    return targetThing.checksum === incomingThing.checksum;
  }

  static findMergeTarget(incomingThing, candidates = []) {
    if (!incomingThing || !Array.isArray(candidates)) {
      return null;
    }
    return candidates.find(candidate => Thing.canMergeStacks(candidate, incomingThing)) || null;
  }

  static mergeIntoExistingStack(incomingThing, candidates = []) {
    const target = Thing.findMergeTarget(incomingThing, candidates);
    if (!target) {
      return null;
    }
    return require('./ItemPlacementContext.js').runStandaloneMerge(incomingThing, target, candidates, () => {
      target.count = target.count + incomingThing.count;
      incomingThing.delete();
      return target;
    });
  }

  static clear() {
    require('./ItemChargeService.js').clear();
    ItemCatalogue.clear();
    Thing.#indexByID.clear();
    Thing.#indexByName.clear();
  }

  static get validTypes() {
    return [...Thing.#validTypes];
  }

  static #normalizeValueForChecksum(value, { inMetadata = false } = {}) {
    if (value === undefined) {
      return undefined;
    }
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value
        .map(entry => Thing.#normalizeValueForChecksum(entry, { inMetadata }))
        .filter(entry => entry !== undefined);
    }

    const normalized = {};
    const keys = Object.keys(value).sort((a, b) => a.localeCompare(b));
    for (const key of keys) {
      const normalizedKey = key.trim().toLowerCase();
      if (!inMetadata && Thing.#checksumExcludedTopLevelKeys.has(key)) {
        continue;
      }
      if (inMetadata && Thing.#checksumExcludedMetadataKeys.has(normalizedKey)) {
        continue;
      }

      const nextInMetadata = inMetadata || normalizedKey === 'metadata';
      const nextValue = Thing.#normalizeValueForChecksum(value[key], { inMetadata: nextInMetadata });
      if (nextValue === undefined) {
        continue;
      }
      if (nextValue && typeof nextValue === 'object' && !Array.isArray(nextValue) && Object.keys(nextValue).length === 0) {
        continue;
      }
      normalized[key] = nextValue;
    }

    return normalized;
  }

  static #computeQuickChecksum(text) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  }

  static #normalizeCount(value, fieldName = 'Thing count') {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue) || !Number.isInteger(numericValue)) {
      throw new Error(`${fieldName} must be an integer.`);
    }
    if (numericValue < 0) {
      throw new Error(`${fieldName} must be 0 or greater.`);
    }
    return numericValue;
  }

  static #normalizeContainerContentCount(value, fieldName = 'containerContents count') {
    if (value === null || value === undefined || value === '') {
      return 1;
    }
    if (typeof value === 'number') {
      return Thing.#normalizeCount(value, fieldName);
    }
    const text = String(value).trim();
    if (!text) {
      return 1;
    }
    const match = text.match(/-?\d+/);
    if (!match) {
      return 1;
    }
    return Thing.#normalizeCount(Number(match[0]), fieldName);
  }

  static #isEmptyContainerContentName(value) {
    if (typeof value !== 'string') {
      return false;
    }
    const normalized = value.trim().toLowerCase().replace(/[.!?]+$/g, '');
    return new Set([
      'empty',
      'none',
      'n/a',
      'na',
      'null',
      'nothing',
      'no item',
      'no items',
      'no contents',
      'not applicable'
    ]).has(normalized);
  }

  static #normalizeContainerContents(entries = []) {
    if (entries === null || entries === undefined || entries === '') {
      return [];
    }
    if (!Array.isArray(entries)) {
      throw new Error('containerContents must be an array of contained item seeds.');
    }

    const normalized = [];
    for (const entry of entries) {
      if (entry === null || entry === undefined || entry === '') {
        continue;
      }

      let name = '';
      let count = 1;
      if (typeof entry === 'string') {
        name = entry.trim();
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        name = typeof entry.name === 'string' ? entry.name.trim() : '';
        count = Thing.#normalizeContainerContentCount(entry.count, `containerContents count for "${name || 'contained item'}"`);
      } else {
        throw new Error('containerContents entries must be objects with name/count fields.');
      }

      if (!name || Thing.#isEmptyContainerContentName(name) || count === 0) {
        continue;
      }
      normalized.push({ name, count });
    }
    return normalized;
  }

  #normalizeContainedThingIds(ids = []) {
    if (ids === null || ids === undefined) {
      return [];
    }
    if (!Array.isArray(ids)) {
      throw new Error('containedThingIds must be an array of thing ids.');
    }
    const normalized = [];
    const seen = new Set();
    for (const entry of ids) {
      if (typeof entry !== 'string') {
        throw new Error('containedThingIds entries must be strings.');
      }
      const trimmed = entry.trim();
      if (!trimmed || trimmed === this.#id || seen.has(trimmed)) {
        continue;
      }
      seen.add(trimmed);
      normalized.push(trimmed);
    }
    return normalized;
  }

  #installExtensionFieldAccessors() {
    thingExtensionFields.installAccessors(this);
  }

  #setExtensionFieldValue(field, value, { updateTimestamp = false } = {}) {
    thingExtensionFields.setFieldValue(this, this.#extensionFields, field, value);
    if (updateTimestamp) {
      this.#lastUpdated = new Date().toISOString();
    }
  }

  #applyExtensionFieldInputs(inputs = {}) {
    thingExtensionFields.applyInputs(this, this.#extensionFields, inputs);
  }

  // Instance methods
  // Capture exact registry membership before a transactional deletion. The
  // caller restores owned placement through its native inventory API.
  captureDeletionRollback() {
    const registered = this.#registered;
    const runtimeEntries = [...Thing.#runtimeRegistries].map(registry => ({ registry, present: registry.has(this.#id), value: registry.get(this.#id) }));
    return () => {
      const existing = Thing.#indexByID.get(this.#id);
      if (existing && existing !== this) throw new Error(`Cannot restore deleted Thing ${this.#id}: another instance now owns that ID.`);
      if (registered) {
        this.#registered = true;
        Thing.#indexByID.set(this.#id, this);
        Thing.#addThingToNameIndex(this);
        ItemCatalogue.remember(this);
      }
      for (const entry of runtimeEntries) {
        if (entry.present) entry.registry.set(this.#id, entry.value);
        else entry.registry.delete(this.#id);
      }
    };
  }

  delete({ remember = true } = {}) {
    if (!this.#registered) {
      throw new Error('Cannot delete an unregistered Thing candidate.');
    }
    if (this.isContainer && this.#containedThingIds.size > 0) {
      throw new Error(`Cannot delete non-empty container "${this.#name}". Empty it first.`);
    }
    return require('./ItemPlacementContext.js').runPlacement(this, [], () => {
    if (remember) ItemCatalogue.remember(this, { retain: true });
    this.removeFromWorld();
    ItemCatalogue.forget(this);
    Thing.#forgetFromRuntimeRegistries(this.#id);
    Thing.#indexByID.delete(this.#id);
    Thing.#removeThingFromNameIndex(this, this.#name);
    this.#registered = false;
    }, { mergeStacks: false });
  }

  replaceStateFrom(candidate, { preserveCreatedAt = true, restoreLastUpdated = false } = {}) {
    if (!(candidate instanceof Thing)) {
      throw new TypeError('Thing.replaceStateFrom requires a Thing candidate.');
    }
    if (typeof preserveCreatedAt !== 'boolean') {
      throw new TypeError('Thing.replaceStateFrom preserveCreatedAt must be a boolean.');
    }
    if (typeof restoreLastUpdated !== 'boolean') {
      throw new TypeError('Thing.replaceStateFrom restoreLastUpdated must be a boolean.');
    }
    const techniqueGrants = Technique.normalizeGrants(candidate.#techniqueGrants, this.#id);
    this.#validateTechniqueGrants(techniqueGrants, { checkUnique: this.#registered });

    ItemCatalogue.validateThing(candidate);
    if (this.#registered) ItemCatalogue.remember(this, { retain: true });
    const previousName = this.#name;
    const previousCreatedAt = this.#createdAt;
    if (this.#registered) {
      Thing.#removeThingFromNameIndex(this, previousName);
    }

    this.#count = candidate.#count;
    this.#chargePool = candidate.#chargePool ? { ...candidate.#chargePool } : undefined;
    this.#ammoType = candidate.#ammoType;
    this.#name = candidate.#name;
    this.#description = candidate.#description;
    this.#shortDescription = candidate.#shortDescription;
    this.#thingType = candidate.#thingType;
    this.#imageId = candidate.#imageId;
    this.#imagePrompt = candidate.#imagePrompt;
    this.#rarity = candidate.#rarity;
    this.#itemTypeDetail = candidate.#itemTypeDetail;
    this.#metadata = { ...candidate.#metadata };
    this.#statusEffects = [...candidate.#statusEffects];
    this.#techniqueGrants = techniqueGrants;
    if (this.#registered) for (const grant of techniqueGrants) IdGenerator.register('techniqueGrant', grant.id);
    this.#slot = candidate.#slot;
    this.#attributeBonuses = candidate.#attributeBonuses.map(entry => ({ ...entry }));
    this.#unscaledAttributeBonuses = candidate.#unscaledAttributeBonuses.map(entry => ({ ...entry }));
    this.#causeStatusEffect = [...candidate.#causeStatusEffect];
    this.#enableStatusEffectEnrichment = candidate.#enableStatusEffectEnrichment;
    this.#level = candidate.#level;
    this.#relativeLevel = candidate.#relativeLevel;
    this.#previouslyHarvestedItems = [...candidate.#previouslyHarvestedItems];
    this.#lastHarvested = candidate.#lastHarvested;
    this.#containedThingIds = new Set(candidate.#containedThingIds);
    this.#containerContents = candidate.#containerContents.map(entry => ({ ...entry }));
    this.#flags = new SanitizedStringSet(Array.from(candidate.#flags));
    this.#hiddenFromPlayer = candidate.#hiddenFromPlayer;
    this.#discoveryDifficulty = candidate.#discoveryDifficulty;
    this.#extensionFields = JSON.parse(JSON.stringify(candidate.#extensionFields || {}));
    this.#createdAt = preserveCreatedAt ? previousCreatedAt : candidate.#createdAt;
    this.#syncFieldsToMetadata();
    // Field-registry boolean setters used by the metadata sync update the
    // modification timestamp. Restore it only after the full sync on rollback.
    this.#lastUpdated = restoreLastUpdated ? candidate.#lastUpdated : new Date().toISOString();

    if (this.#registered) {
      Thing.#addThingToNameIndex(this);
      ItemCatalogue.remember(this);
    }
    return this;
  }

  // Serialization methods
  toJSON() {
    const normalizeBoolean = value => (value === null || value === undefined ? undefined : Boolean(value));
    return {
      id: this.#id,
      name: this.#name,
      description: this.#description,
      shortDescription: this.#shortDescription || undefined,
      thingType: this.#thingType,
      imageId: this.#imageId,
      imagePrompt: this.#imagePrompt,
      createdAt: this.#createdAt,
      lastUpdated: this.#lastUpdated,
      rarity: this.#rarity,
      itemTypeDetail: this.#itemTypeDetail,
      slot: this.#slot || undefined,
      attributeBonuses: this.#attributeBonuses.length ? this.attributeBonuses : undefined,
      causeStatusEffectOnTarget: (() => {
        const entry = this.#getCauseStatusEffectEntry('target');
        return entry ? entry.effect.toJSON() : undefined;
      })(),
      causeStatusEffectOnEquipper: (() => {
        const entry = this.#getCauseStatusEffectEntry('equipper');
        return entry ? entry.effect.toJSON() : undefined;
      })(),
      causeStatusEffect: this.causeStatusEffect,
      causeStatusEffects: this.#causeStatusEffect.length ? this.#serializeCauseStatusEffectEntries() : undefined,
      chargePool: this.chargePool,
      ammoType: this.#ammoType,
      count: this.#count,
      level: this.#level || undefined,
      relativeLevel: this.#relativeLevel || undefined,
      previouslyHarvestedItems: this.#previouslyHarvestedItems.length ? [...this.#previouslyHarvestedItems] : undefined,
      lastHarvested: this.#lastHarvested ?? undefined,
      isVehicle: normalizeBoolean(this.isVehicle),
      isCraftingStation: normalizeBoolean(this.isCraftingStation),
      isProcessingStation: normalizeBoolean(this.isProcessingStation),
      isHarvestable: normalizeBoolean(this.isHarvestable),
      isSalvageable: normalizeBoolean(this.isSalvageable),
      isContainer: normalizeBoolean(this.isContainer),
      requiresCheckToOpen: normalizeBoolean(this.requiresCheckToOpen),
      hiddenFromPlayer: this.#hiddenFromPlayer,
      discoveryDifficulty: this.#discoveryDifficulty,
      containerContents: this.containerContents,
      containedThingIds: Array.from(this.#containedThingIds),
      flags: this.#flags && this.#flags.size ? Array.from(this.#flags) : undefined,
      ...this.getExtensionFields(),
      metadata: this.#metadata && Object.keys(this.#metadata).length ? { ...this.#metadata } : undefined,
      statusEffects: this.getStatusEffects(),
      techniqueGrants: this.techniqueGrants
    };
  }

  static fromJSON(data, { register = true, preserveItemValue = false } = {}) {
    if (!data || typeof data !== 'object') {
      throw new Error('Invalid data provided to Thing.fromJSON');
    }

    const booleanFlagKeys = Thing.booleanFlagKeys;
    const booleanFlagOptions = {};
    for (const key of booleanFlagKeys) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        booleanFlagOptions[key] = data[key];
      } else if (data.metadata && Object.prototype.hasOwnProperty.call(data.metadata, key)) {
        booleanFlagOptions[key] = data.metadata[key];
      }
    }
    const extensionFieldOptions = thingExtensionFields.extractInputs(data);

    const thing = new Thing({
      id: data.id,
      name: data.name,
      description: data.description,
      shortDescription: data.shortDescription ?? data.metadata?.shortDescription ?? null,
      thingType: data.thingType,
      imageId: data.imageId,
      imagePrompt: data.imagePrompt,
      rarity: data.rarity,
      itemTypeDetail: data.itemTypeDetail,
      metadata: data.metadata,
      statusEffects: Array.isArray(data.statusEffects) ? data.statusEffects : [],
      techniqueGrants: data.techniqueGrants,
      slot: data.slot ?? (data.metadata?.slot ?? null),
      attributeBonuses: data.attributeBonuses ?? data.metadata?.attributeBonuses ?? null,
      unscaledAttributeBonuses: data.unscaledAttributeBonuses ?? data.metadata?.unscaledAttributeBonuses,
      causeStatusEffect: (function resolveCauseStatusEffect() {
        const plural = data.causeStatusEffects ?? data.metadata?.causeStatusEffects;
        if (Array.isArray(plural) && plural.length) {
          return plural;
        }
        const target = data.causeStatusEffectOnTarget ?? data.metadata?.causeStatusEffectOnTarget;
        const equipper = data.causeStatusEffectOnEquipper ?? data.metadata?.causeStatusEffectOnEquipper;
        const legacy = data.causeStatusEffect ?? data.metadata?.causeStatusEffect ?? null;
        const entries = [];
        if (target) {
          entries.push({ ...target, applyToTarget: true });
        }
        if (equipper) {
          entries.push({ ...equipper, applyToEquipper: true });
        }
        if (legacy && !entries.length) {
          entries.push(legacy);
        }
        return entries.length ? entries : null;
      }()),
      chargePool: data.chargePool,
      ammoType: data.ammoType,
      count: data.count ?? data.metadata?.count ?? undefined,
      level: data.level ?? data.metadata?.level ?? null,
      relativeLevel: data.relativeLevel ?? data.metadata?.relativeLevel ?? null,
      previouslyHarvestedItems: data.previouslyHarvestedItems ?? data.metadata?.previouslyHarvestedItems ?? [],
      lastHarvested: data.lastHarvested ?? data.metadata?.lastHarvested ?? null,
      containerContents: data.containerContents ?? data.metadata?.containerContents ?? [],
      containedThingIds: data.containedThingIds ?? data.metadata?.containedThingIds ?? [],
      flags: Array.isArray(data.flags) ? data.flags : (Array.isArray(data.metadata?.flags) ? data.metadata.flags : []),
      hiddenFromPlayer: data.hiddenFromPlayer ?? data.metadata?.hiddenFromPlayer ?? false,
      discoveryDifficulty: data.discoveryDifficulty ?? data.metadata?.discoveryDifficulty ?? null,
      ...booleanFlagOptions,
      ...extensionFieldOptions,
      enrichStatusEffects: false,
      repriceItemValue: !preserveItemValue,
      register
    });

    if (data.createdAt && typeof data.createdAt === 'string') {
      thing.#createdAt = data.createdAt;
    }
    if (data.lastUpdated && typeof data.lastUpdated === 'string') {
      thing.#lastUpdated = data.lastUpdated;
    }

    return thing;
  }

  copy({
    count = this.#count,
    metadata = undefined,
    metadataOverrides = {},
    ...overrides
  } = {}) {
    if (metadata !== undefined && (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata))) {
      throw new Error('Thing.copy metadata must be an object when provided.');
    }
    if (metadataOverrides === null || typeof metadataOverrides !== 'object' || Array.isArray(metadataOverrides)) {
      throw new Error('Thing.copy metadataOverrides must be an object.');
    }

    const clonePlain = (value) => {
      if (value === undefined) {
        return undefined;
      }
      return JSON.parse(JSON.stringify(value));
    };

    const serialized = clonePlain(this.toJSON());
    delete serialized.id;
    delete serialized.createdAt;
    delete serialized.lastUpdated;

    const overridePayload = clonePlain(overrides) || {};
    // A copied item is a new source: retain its pinned mechanics while assigning
    // independent stable source/grant identities to inherited grants.
    if (serialized.techniqueGrants?.length && !Object.prototype.hasOwnProperty.call(overridePayload, 'techniqueGrants')) {
      overridePayload.id ??= Thing.#generateId(overridePayload.name ?? serialized.name);
      serialized.techniqueGrants = serialized.techniqueGrants.map(grant => ({ ...grant, id: IdGenerator.next('techniqueGrant', require('./TechniqueService.js').getDefinition(grant.techniqueId)?.name ?? overridePayload.name ?? serialized.name), sourceItemId: overridePayload.id }));
    }
    if (!Object.prototype.hasOwnProperty.call(overridePayload, 'containedThingIds')) {
      serialized.containedThingIds = [];
    }
    if (!Object.prototype.hasOwnProperty.call(overridePayload, 'containerContents')) {
      serialized.containerContents = [];
    }
    const baseMetadata = serialized.metadata && typeof serialized.metadata === 'object'
      ? serialized.metadata
      : {};
    const explicitMetadata = metadata === undefined ? null : clonePlain(metadata);
    const mergedMetadata = {
      ...(explicitMetadata || baseMetadata),
      ...clonePlain(metadataOverrides || {})
    };
    mergedMetadata.count = count;

    const copiedThing = Thing.fromJSON({
      ...serialized,
      ...overridePayload,
      metadata: mergedMetadata,
      count
    });

    return copiedThing;
  }

  #sanitizeSlot(value) {
    if (value === null || value === undefined) {
      return null;
    }
    const text = String(value).trim();
    if (!text || text.toLowerCase() === 'n/a') {
      return null;
    }
    return text;
  }

  #normalizeAttributeBonuses(rawBonuses) {
    if (!rawBonuses) {
      return [];
    }
    const entries = Array.isArray(rawBonuses) ? rawBonuses : [rawBonuses];
    const bonuses = [];
    for (const entry of entries) {
      if (!entry) continue;
      let attribute = null;
      let bonusValue = null;
      if (typeof entry === 'string') {
        attribute = entry.trim();
      } else if (typeof entry === 'object') {
        attribute = typeof entry.attribute === 'string' ? entry.attribute.trim() : null;
        const bonusRaw = 'bonus' in entry ? entry.bonus : entry.value;
        const parsedBonus = Number(bonusRaw);
        if (Number.isFinite(parsedBonus)) {
          bonusValue = parsedBonus;
        }
      }

      if (!attribute) {
        continue;
      }

      if (!Number.isFinite(bonusValue)) {
        const parsed = Number(entry?.bonus ?? entry?.value);
        if (Number.isFinite(parsed)) {
          bonusValue = parsed;
        }
      }

      bonuses.push({
        attribute,
        bonus: Number.isFinite(bonusValue) ? bonusValue : 0
      });
    }
    return bonuses;
  }

  #normalizePreviouslyHarvestedItems(rawItems) {
    if (rawItems === null || rawItems === undefined) {
      return [];
    }
    const entries = Array.isArray(rawItems) ? rawItems : [rawItems];
    const normalized = [];
    const seen = new Set();
    for (const entry of entries) {
      if (typeof entry !== 'string') {
        continue;
      }
      const trimmed = entry.trim();
      if (!trimmed) {
        continue;
      }
      const key = trimmed.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      normalized.push(trimmed);
    }
    return normalized;
  }

  #normalizeLastHarvested(value) {
    if (value === null || value === undefined) {
      return null;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      throw new Error('Thing lastHarvested must be a finite minute value or null.');
    }
    if (numeric < 0) {
      throw new Error('Thing lastHarvested must be a non-negative minute value.');
    }
    return Math.round(numeric);
  }

  #normalizeCauseStatusEffectEntry(effect, { applyToTarget = false, applyToEquipper = false } = {}) {
    if (!effect || typeof effect !== 'object') {
      return null;
    }

    const name = typeof effect.name === 'string' ? effect.name.trim() : null;
    const descriptionRaw = typeof effect.description === 'string' ? effect.description.trim() : null;
    const description = descriptionRaw || name;
    if (!description) {
      return null;
    }

    const attributes = Array.isArray(effect.attributes) ? effect.attributes : undefined;
    const skills = Array.isArray(effect.skills) ? effect.skills : undefined;
    const needBars = Array.isArray(effect.needBars) ? effect.needBars : undefined;
    const duration = effect.duration !== undefined ? effect.duration : null;

    const statusEffect = new StatusEffect({
      id: effect.id,
      name,
      description,
      attributes,
      skills,
      needBars,
      needBarMaximums: effect.needBarMaximums,
      maxHealthPercent: effect.maxHealthPercent,
      techniqueGrants: effect.techniqueGrants,
      duration,
      appliedAt: effect.appliedAt
    });

    const entry = {
      effect: statusEffect,
      applyToTarget: Boolean(applyToTarget),
      applyToEquipper: Boolean(applyToEquipper)
    };

    if (!entry.applyToTarget && !entry.applyToEquipper) {
      entry.applyToTarget = true;
    }
    return entry;
  }

  #upsertCauseStatusEffectEntry(entry) {
    if (!entry || !entry.effect) {
      return;
    }
    if (!Array.isArray(this.#causeStatusEffect)) {
      this.#causeStatusEffect = [];
    }
    const key = (entry.effect.description || entry.effect.name || '').trim().toLowerCase();
    const existingIndex = this.#causeStatusEffect.findIndex(e =>
      (e?.effect?.description || e?.effect?.name || '').trim().toLowerCase() === key
    );
    if (existingIndex >= 0) {
      const existing = this.#causeStatusEffect[existingIndex];
      this.#causeStatusEffect[existingIndex] = {
        effect: entry.effect,
        applyToTarget: Boolean(existing.applyToTarget || entry.applyToTarget),
        applyToEquipper: Boolean(existing.applyToEquipper || entry.applyToEquipper)
      };
    } else {
      this.#causeStatusEffect.push(entry);
    }
  }

  #getCauseStatusEffectEntry(targetType = null) {
    if (!Array.isArray(this.#causeStatusEffect) || !this.#causeStatusEffect.length) {
      return null;
    }
    if (!targetType) {
      return this.#causeStatusEffect[0] || null;
    }
    if (targetType === 'target') {
      return this.#causeStatusEffect.find(entry => entry.applyToTarget) || null;
    }
    if (targetType === 'equipper') {
      return this.#causeStatusEffect.find(entry => entry.applyToEquipper) || null;
    }
    return null;
  }

  #getCauseStatusEffectEntries(targetType = null) {
    if (!Array.isArray(this.#causeStatusEffect) || !this.#causeStatusEffect.length) {
      return [];
    }
    if (!targetType) {
      return [...this.#causeStatusEffect];
    }
    if (targetType === 'target') {
      return this.#causeStatusEffect.filter(entry => entry.applyToTarget);
    }
    if (targetType === 'equipper') {
      return this.#causeStatusEffect.filter(entry => entry.applyToEquipper);
    }
    return [];
  }

  // Serialize every cause-status-effect entry (with its role flags) so multiple
  // target/equipper effects survive save/load, not just the first of each role.
  #serializeCauseStatusEffectEntries() {
    if (!Array.isArray(this.#causeStatusEffect) || !this.#causeStatusEffect.length) {
      return [];
    }
    return this.#causeStatusEffect.map(entry => ({
      ...entry.effect.toJSON(),
      applyToTarget: Boolean(entry.applyToTarget),
      applyToEquipper: Boolean(entry.applyToEquipper)
    }));
  }

  #ingestCauseStatusEffects(effects) {
    if (!effects) {
      return;
    }
    if (Array.isArray(effects)) {
      effects.forEach(entry => {
        const applyToTarget = Boolean(entry?.applyToTarget);
        const applyToEquipper = Boolean(entry?.applyToEquipper);
        const normalized = this.#normalizeCauseStatusEffectEntry(entry, { applyToTarget, applyToEquipper });
        this.#upsertCauseStatusEffectEntry(normalized);
      });
      return;
    }
    const applyToTarget = Boolean(effects.applyToTarget);
    const applyToEquipper = Boolean(effects.applyToEquipper);
    const normalized = this.#normalizeCauseStatusEffectEntry(effects, { applyToTarget, applyToEquipper });
    this.#upsertCauseStatusEffectEntry(normalized);
  }

  #applyMetadataFieldsFromMetadata() {
    const meta = this.#metadata;

    for (const field of ['weight', 'value']) {
      if (typeof meta[field] === 'string' && ItemCatalogue.isUnsetOptionalMetadataValue(meta[field])) {
        meta[field] = null;
      }
    }
    this.#slot = this.#sanitizeSlot(meta.slot);
    if (typeof meta.shortDescription === 'string') {
      this.#shortDescription = meta.shortDescription.trim();
    }

    const bonuses = this.#normalizeAttributeBonuses(meta.attributeBonuses);
    this.#attributeBonuses = bonuses;
    const unscaledBonuses = this.#normalizeAttributeBonuses(meta.unscaledAttributeBonuses);
    this.#unscaledAttributeBonuses = unscaledBonuses;

    this.#causeStatusEffect = [];
    if (Array.isArray(meta.causeStatusEffects) && meta.causeStatusEffects.length) {
      // Preferred multi-effect form: every entry carries its own role flags.
      this.#ingestCauseStatusEffects(meta.causeStatusEffects);
    } else {
      const effectTarget = this.#normalizeCauseStatusEffectEntry(meta.causeStatusEffectOnTarget, { applyToTarget: true });
      const effectEquipper = this.#normalizeCauseStatusEffectEntry(meta.causeStatusEffectOnEquipper, { applyToEquipper: true });
      const legacyEffect = this.#normalizeCauseStatusEffectEntry(meta.causeStatusEffect, {
        applyToTarget: Boolean(meta?.causeStatusEffect?.applyToTarget),
        applyToEquipper: Boolean(meta?.causeStatusEffect?.applyToEquipper)
      });
      this.#upsertCauseStatusEffectEntry(effectTarget);
      this.#upsertCauseStatusEffectEntry(effectEquipper);
      this.#upsertCauseStatusEffectEntry(legacyEffect);
    }

    const metadataFlags = Array.isArray(meta.flags) ? meta.flags : [];
    if (metadataFlags.length) {
      const mergedFlags = new SanitizedStringSet();
      for (const existing of this.#flags) {
        mergedFlags.add(existing);
      }
      for (const entry of metadataFlags) {
        mergedFlags.add(entry);
      }
      this.#flags = mergedFlags;
    }

    if (Number.isFinite(meta.level)) {
      this.#level = Math.max(1, Math.round(meta.level));
    } else if (this.#level === undefined) {
      this.#level = null;
    }

    if (Number.isFinite(meta.relativeLevel)) {
      this.#relativeLevel = Math.max(-20, Math.min(20, Math.round(meta.relativeLevel)));
    } else if (this.#relativeLevel === undefined) {
      this.#relativeLevel = null;
    }

    if (meta.count !== undefined && meta.count !== null) {
      this.#count = Thing.#normalizeCount(meta.count, 'Thing metadata count');
    } else if (this.#count === undefined) {
      this.#count = 1;
    }

    this.#previouslyHarvestedItems = this.#normalizePreviouslyHarvestedItems(meta.previouslyHarvestedItems);
    this.#lastHarvested = this.#normalizeLastHarvested(meta.lastHarvested);
    if (Array.isArray(meta.containedThingIds)) {
      this.#containedThingIds = new Set(this.#normalizeContainedThingIds(meta.containedThingIds));
    }
    if (Array.isArray(meta.containerContents)) {
      this.#containerContents = Thing.#normalizeContainerContents(meta.containerContents);
    }

    if (meta.isVehicle !== undefined) {
      this.isVehicle = Thing.#normalizeBooleanFlag(meta.isVehicle);
    }
    if (meta.isCraftingStation !== undefined) {
      this.isCraftingStation = Thing.#normalizeBooleanFlag(meta.isCraftingStation);
    }
    if (meta.isProcessingStation !== undefined) {
      this.isProcessingStation = Thing.#normalizeBooleanFlag(meta.isProcessingStation);
    }
    if (meta.isHarvestable !== undefined) {
      this.isHarvestable = meta.isHarvestable;
    }
    if (meta.isSalvageable !== undefined) {
      this.isSalvageable = meta.isSalvageable;
    }
    if (meta.isContainer !== undefined) {
      this.isContainer = Thing.#normalizeBooleanFlag(meta.isContainer);
    }
    if (meta.requiresCheckToOpen !== undefined) {
      this.requiresCheckToOpen = Thing.#normalizeBooleanFlag(meta.requiresCheckToOpen);
    }
    if (this.#containerContents.length && !this.isContainer) {
      console.warn(
        `Thing "${this.#name}" has container contents but is not marked as a container. Marking it as a container.`
      );
      this.isContainer = true;
    }

    this.#syncFieldsToMetadata();
  }

  #syncFieldsToMetadata() {
    if (this.#slot) {
      this.#metadata.slot = this.#slot;
    } else {
      delete this.#metadata.slot;
    }

    if (this.#attributeBonuses && this.#attributeBonuses.length) {
      this.#metadata.attributeBonuses = this.#attributeBonuses.map(bonus => ({ ...bonus }));
    } else {
      delete this.#metadata.attributeBonuses;
    }

    if (this.#unscaledAttributeBonuses && this.#unscaledAttributeBonuses.length) {
      this.#metadata.unscaledAttributeBonuses = this.#unscaledAttributeBonuses.map(bonus => ({ ...bonus }));
    } else {
      delete this.#metadata.unscaledAttributeBonuses;
    }

    const targetEntry = this.#getCauseStatusEffectEntry('target');
    const equipperEntry = this.#getCauseStatusEffectEntry('equipper');
    if (targetEntry) {
      this.#metadata.causeStatusEffectOnTarget = targetEntry.effect.toJSON();
    } else {
      delete this.#metadata.causeStatusEffectOnTarget;
    }
    if (equipperEntry) {
      this.#metadata.causeStatusEffectOnEquipper = equipperEntry.effect.toJSON();
    } else {
      delete this.#metadata.causeStatusEffectOnEquipper;
    }
    // Persist the full set (with per-entry role flags) so items with multiple
    // target and/or equipper effects round-trip; the singular fields above remain
    // for backward compatibility with readers that expect one effect per role.
    const allEntries = this.#serializeCauseStatusEffectEntries();
    if (allEntries.length) {
      this.#metadata.causeStatusEffects = allEntries;
    } else {
      delete this.#metadata.causeStatusEffects;
    }
    delete this.#metadata.causeStatusEffect;

    this.#metadata.count = this.#count;

    if (Number.isFinite(this.#level)) {
      this.#metadata.level = this.#level;
    } else {
      delete this.#metadata.level;
    }

    if (Number.isFinite(this.#relativeLevel)) {
      this.#metadata.relativeLevel = this.#relativeLevel;
    } else {
      delete this.#metadata.relativeLevel;
    }

    if (this.#previouslyHarvestedItems.length) {
      this.#metadata.previouslyHarvestedItems = [...this.#previouslyHarvestedItems];
    } else {
      delete this.#metadata.previouslyHarvestedItems;
    }

    if (this.#lastHarvested !== null) {
      this.#metadata.lastHarvested = this.#lastHarvested;
    } else {
      delete this.#metadata.lastHarvested;
    }
    if (this.#containerContents.length) {
      this.#metadata.containerContents = this.containerContents;
    } else {
      delete this.#metadata.containerContents;
    }
    delete this.#metadata.containedThingIds;

    // Boolean flags: persist when true, default to false when absent.
    this.isVehicle = this.isVehicle;
    this.isCraftingStation = this.isCraftingStation;
    this.isProcessingStation = this.isProcessingStation;
    this.isHarvestable = this.isHarvestable;
    this.isSalvageable = this.isSalvageable;
    this.isContainer = this.isContainer;
    this.requiresCheckToOpen = this.requiresCheckToOpen;
  }

  #normalizeStatusEffects(effects = []) {
    return StatusEffectList.normalizeStatusEffectInstances(effects, { throwOnInvalid: true, ownerPath: 'Thing.statusEffects' });
  }

  whoseInventory() {
    const Player = require('./Player.js');
    return Player.getAll().filter(player => player.hasInventoryItem(this.#id));
  }

  static whoseInventoryById(thingId) {
    const thing = Thing.getById(thingId);
    if (!thing) {
      return [];
    }
    return thing.whoseInventory();
  }

  whoseContainer() {
    return Thing.getAll().filter(container => container && container.id !== this.#id && container.hasInventoryItem(this.#id));
  }

  static whoseContainerById(thingId) {
    const thing = Thing.getById(thingId);
    if (!thing) {
      return [];
    }
    return thing.whoseContainer();
  }

  #resolveInventoryThing(thingLike) {
    if (!thingLike) {
      return null;
    }
    if (thingLike instanceof Thing) {
      return thingLike;
    }
    if (typeof thingLike === 'string') {
      return Thing.getById(thingLike);
    }
    if (typeof thingLike === 'object' && thingLike.id) {
      return Thing.getById(thingLike.id);
    }
    return null;
  }

  containsThingRecursive(thingId, visited = new Set()) {
    if (typeof thingId !== 'string' || !thingId.trim()) {
      return false;
    }
    const normalizedThingId = thingId.trim();
    if (visited.has(this.#id)) {
      return false;
    }
    visited.add(this.#id);

    if (this.#containedThingIds.has(normalizedThingId)) {
      return true;
    }

    for (const containedId of this.#containedThingIds) {
      const contained = Thing.getById(containedId);
      if (!contained || !contained.isContainer) {
        continue;
      }
      if (contained.containsThingRecursive(normalizedThingId, visited)) {
        return true;
      }
    }
    return false;
  }

  getInventoryItems() {
    return Array.from(this.#containedThingIds)
      .map(id => Thing.getById(id))
      .filter(Boolean);
  }

  hasInventoryItem(thingLike) {
    const resolved = this.#resolveInventoryThing(thingLike);
    if (!resolved) {
      return false;
    }
    return this.#containedThingIds.has(resolved.id);
  }

  addInventoryItem(thingLike, { updateTimestamp = true, mergeStacks = true } = {}) {
    if (!this.isContainer) {
      throw new Error(`Thing "${this.#name}" is not a container.`);
    }

    const resolved = this.#resolveInventoryThing(thingLike);
    if (!resolved) {
      throw new Error('Container inventory item could not be resolved.');
    }
    if (resolved.id === this.#id) {
      throw new Error('A container cannot contain itself.');
    }
    if (resolved.thingType !== 'item') {
      throw new Error('Only item-type things can be placed in containers.');
    }
    if (resolved.isEquipped) {
      throw new Error('Equipped items cannot be placed in containers.');
    }
    if (this.#containedThingIds.has(resolved.id)) {
      throw new Error(`Thing "${resolved.name}" is already in container "${this.#name}".`);
    }
    if (resolved.isContainer && resolved.containsThingRecursive(this.#id)) {
      throw new Error('Cannot place a container inside one of its own descendants.');
    }

    const candidates = mergeStacks ? this.getInventoryItems().filter(candidate => candidate !== resolved) : [];
    return require('./ItemPlacementContext.js').runPlacement(resolved, candidates, () => {
    resolved.removeFromWorld();
    if (mergeStacks) {
      const mergedTarget = Thing.mergeIntoExistingStack(resolved, candidates);
      if (mergedTarget) {
        if (updateTimestamp) {
          this.#lastUpdated = new Date().toISOString();
        }
        return true;
      }
    }

    this.#containedThingIds.add(resolved.id);

    const metadata = resolved.metadata || {};
    metadata.containerId = this.#id;
    delete metadata.container;
    delete metadata.containerID;
    delete metadata.container_id;
    delete metadata.owner;
    delete metadata.ownerId;
    delete metadata.ownerID;
    delete metadata.owner_id;
    delete metadata.playerId;
    delete metadata.player_id;
    delete metadata.inventoryOwnerId;
    delete metadata.inventory_owner_id;
    delete metadata.location;
    delete metadata.locationId;
    delete metadata.locationID;
    delete metadata.location_id;
    resolved.metadata = metadata;

    if (updateTimestamp) {
      this.#lastUpdated = new Date().toISOString();
    }
    return true;
    }, { mergeStacks });
  }

  removeInventoryItem(thingLike, { updateTimestamp = true } = {}) {
    const resolved = this.#resolveInventoryThing(thingLike);
    if (!resolved) {
      return false;
    }

    return require('./ItemPlacementContext.js').runPlacement(resolved, [], () => {
    const removed = this.#containedThingIds.delete(resolved.id);
    if (removed) {
      const metadata = resolved.metadata || {};
      let metadataChanged = false;
      const cleanupKeys = ['containerId', 'containerID', 'container_id'];
      for (const key of cleanupKeys) {
        const value = typeof metadata[key] === 'string' ? metadata[key].trim() : null;
        if (value && value === this.#id) {
          delete metadata[key];
          metadataChanged = true;
        }
      }
      if (metadata.container && typeof metadata.container === 'object') {
        const containerObjId = typeof metadata.container.id === 'string' ? metadata.container.id.trim() : null;
        if (containerObjId === this.#id) {
          delete metadata.container;
          metadataChanged = true;
        }
      }
      if (metadataChanged) {
        resolved.metadata = metadata;
      }
      if (updateTimestamp) {
        this.#lastUpdated = new Date().toISOString();
      }
    }
    return removed;
    }, { mergeStacks: false });
  }

  clearInventory() {
    const contained = this.getInventoryItems();
    return require('./ItemPlacementContext.js').runAffectedItems(contained, () => {
    for (const thing of contained) {
      this.removeInventoryItem(thing, { updateTimestamp: false });
    }
    if (this.#containedThingIds.size > 0) {
      this.#containedThingIds.clear();
    }
    this.#lastUpdated = new Date().toISOString();
    });
  }

  clearContainerContents() {
    this.#containerContents = [];
    this.#syncFieldsToMetadata();
    this.#lastUpdated = new Date().toISOString();
  }

  setInventory(items = []) {
    if (!Array.isArray(items)) {
      throw new Error('Container inventory must be provided as an array.');
    }
    const affected = [...this.getInventoryItems(), ...items.map(entry => this.#resolveInventoryThing(entry)).filter(Boolean)];
    return require('./ItemPlacementContext.js').runAffectedItems(affected, () => {
    this.clearInventory();
    for (const entry of items) {
      this.addInventoryItem(entry, { updateTimestamp: false, mergeStacks: false });
    }
    this.#lastUpdated = new Date().toISOString();
    return this.getInventoryItems();
    });
  }

  captureInventoryOrderRollback() {
    const ordered = [...this.#containedThingIds];
    const identities = new Map(ordered.map(id => [id, Thing.getById(id)]));
    const lastUpdated = this.#lastUpdated;
    return () => {
      if (ordered.length !== this.#containedThingIds.size
          || ordered.some(id => !this.#containedThingIds.has(id) || Thing.getById(id) !== identities.get(id))) {
        throw new Error('Container inventory membership or object identity changed before rollback ordering.');
      }
      this.#containedThingIds = new Set(ordered);
      this.#lastUpdated = lastUpdated;
    };
  }

  getStatusEffects() {
    return this.#statusEffects.map(effect => effect.toJSON());
  }

  setStatusEffects(effects = []) {
    this.#statusEffects = this.#normalizeStatusEffects(effects);
    this.#lastUpdated = new Date().toISOString();
    this.#triggerStatusEffectEnrichment();
    return this.getStatusEffects();
  }

  addStatusEffect(effectInput, defaultDuration = 1) {
    const normalized = this.#normalizeStatusEffects(
      StatusEffectList.prepareStatusEffectInputs(effectInput, defaultDuration)
    );

    if (!normalized.length) {
      return null;
    }

    const updated = StatusEffectList.upsertStatusEffects(this.#statusEffects, normalized);

    if (updated) {
      this.#lastUpdated = new Date().toISOString();
      this.#triggerStatusEffectEnrichment();
    }

    return normalized[normalized.length - 1];
  }

  removeStatusEffect(description) {
    const { removed, effects } = StatusEffectList.removeStatusEffectFromList(this.#statusEffects, description);
    if (removed) {
      this.#statusEffects = effects;
      this.#lastUpdated = new Date().toISOString();
      return true;
    }
    return false;
  }

  tickStatusEffects(elapsedMinutes = 1) {
    const retained = StatusEffectList.tickStatusEffectList(this.#statusEffects, elapsedMinutes, {
      copyRetained: effect => effect,
      tickEffect: StatusEffectList.tickStatusEffectInstance
    });
    if (retained) {
      this.#statusEffects = retained;
      this.#lastUpdated = new Date().toISOString();
    }
  }

  clearExpiredStatusEffects() {
    const filtered = StatusEffectList.clearExpiredStatusEffects(this.#statusEffects);
    if (filtered) {
      this.#statusEffects = filtered;
      this.#lastUpdated = new Date().toISOString();
    }
  }

  consumeOne({ things } = {}) {
    return this.consumeQuantity(1, { things });
  }

  consumeQuantity(quantity, { things } = {}) {
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new Error('Thing.consumeQuantity quantity must be a positive safe whole number.');
    }
    const storedCount = this.#count === undefined ? 1 : this.#count;
    const availableCount = storedCount === 0 ? 1 : storedCount;
    if (!Number.isSafeInteger(storedCount) || storedCount < 0 || quantity > availableCount) {
      throw new Error(`Thing.consumeQuantity requested ${quantity} units of "${this.#name}", but only ${availableCount} are available. Select no more than the available quantity.`);
    }
    const hasThingsContainer = things instanceof Map
      || Array.isArray(things)
      || (things && typeof things === 'object');
    if (!hasThingsContainer) {
      throw new Error('Thing.consumeQuantity requires a things container (Map, array, or object).');
    }

    if (availableCount > quantity) {
      this.count = availableCount - quantity;
      return {
        deleted: false,
        decremented: true,
        remainingCount: this.#count,
        thing: this
      };
    }

    this.delete();

    if (things instanceof Map) {
      things.delete(this.#id);
    } else if (Array.isArray(things)) {
      const index = things.findIndex(candidate => candidate?.id === this.#id);
      if (index >= 0) {
        things.splice(index, 1);
      }
    } else {
      delete things[this.#id];
    }

    return {
      deleted: true,
      decremented: false,
      remainingCount: 0,
      thing: this
    };
  }

  // Remove this thing from all locations and inventories
  removeFromWorld() {
    return require('./ItemPlacementContext.js').runPlacement(this, [], () => {
    const Player = require('./Player.js');
    const Location = require('./Location.js');

    for (const player of Player.getAll()) {
      if (player.hasEquippedThing(this.#id)) {
        player.unequipItemId(this.#id);
      }
      if (player.hasInventoryItem(this.#id)) {
        player.removeInventoryItem(this.#id);
      }
      if (typeof player.hasBarterInventoryItem === 'function' && player.hasBarterInventoryItem(this.#id)) {
        player.removeBarterInventoryItem(this.#id);
      }
    }

    for (const location of Location.getAll()) {
      const thingIds = Array.isArray(location.thingIds) ? location.thingIds : (typeof location.thingIds === 'function' ? location.thingIds() : []);
      if (Array.isArray(thingIds) && thingIds.includes(this.#id) && typeof location.removeThingId === 'function') {
        location.removeThingId(this.#id);
      }
    }

    for (const container of Thing.getAll()) {
      if (!container || container.id === this.#id || !container.hasInventoryItem(this.#id)) {
        continue;
      }
      container.removeInventoryItem(this.#id);
    }
    }, { mergeStacks: false });
  }

  static removeFromWorldById(thingId) {
    const thing = Thing.getById(thingId);
    if (thing) {
      thing.removeFromWorld();
    }
  }

  // Remove from all inventories and place in the current location
  drop(locationIdOverride = null) {
    return require('./ItemPlacementContext.js').runPlacement(this, [], () => {
    console.log(`Dropping thing ${this.#name} (${this.#id}) from world`);
    // set locationId to the current location
    const equippedPlayer = this.equippedBy;
    if (equippedPlayer) {
      equippedPlayer.unequipItemId(this.#id);
    }

    const owners = this.whoseInventory();
    if (owners.length > 1) {
      console.warn(`Thing ${this.#name} (${this.#id}) is in multiple inventories (${owners.length}). Removing from all.`);
      console.trace();
    }

    if (owners.length === 0) {
      if (!locationIdOverride) {
        console.warn(`Thing ${this.#name} (${this.#id}) is not in any inventory. Cannot determine location to drop into.`);
        console.trace();
        return;
      }
    } else {
      for (const player of owners) {
        player.removeInventoryItem(this.#id);
      }
    }

    let locationId = locationIdOverride;
    if (!locationId) {
      try {
        locationId = owners[0].location.id;
      } catch (error) {
        console.error(`Failed to get location ID for player ${owners[0].name} (${owners[0].id}): ${error.message}`);
        console.trace();
      }
      console.log("Current Location", owners[0].location);
    }
    if (!locationId) {
      throw new Error(`Unable to resolve location to drop ${this.#name} (${this.#id})`);
    }

    const Location = require('./Location.js');
    const location = Location.get(locationId);
    location.addThingId(this.#id);
    }, { mergeStacks: false });
  }

  static dropById(thingId) {
    const thing = Thing.getById(thingId);
    if (thing) {
      thing.drop();
    }
  }

  putInLocation(locationId) {
    const Location = require('./Location.js');
    const location = Location.get(locationId);
    if (!location) {
      throw new Error(`Location with ID ${locationId} does not exist`);
    }

    // location.addThingId calls removeFromWorld internally
    location.addThingId(this.#id);
  }

  static getAllByLocationId(locationId) {
    const Location = require('./Location.js');
    const location = Location.get(locationId);
    if (!location) {
      console.warn(`Location with ID ${locationId} does not exist`);
      console.trace();
      return [];
    }

    const thingIds = Array.isArray(location.thingIds) ? location.thingIds : (typeof location.thingIds === 'function' ? location.thingIds() : []);
    const things = [];
    for (const thingId of thingIds) {
      const thing = Thing.getById(thingId);
      if (thing) {
        things.push(thing);
      }
    }
    return things;
  }

  static putInLocationById(thingId, locationId) {
    const thing = Thing.getById(thingId);
    if (thing) {
      thing.putInLocation(locationId);
    }
  }

  putInInventory(playerId) {
    const Player = require('./Player.js');
    const player = Player.getById(playerId);
    if (!player) {
      throw new Error(`Player with ID ${playerId} does not exist`);
    }

    player.addInventoryItem(this.#id);
  }

  static putInInventoryById(thingId, playerId) {
    const thing = Thing.getById(thingId);
    if (thing) {
      thing.putInInventory(playerId);
    }
  }

  // Helper method to check if thing is a specific type
  isType(type) {
    return this.#thingType === type.toLowerCase();
  }

  isScenery() {
    return this.isType('scenery');
  }

  isItem() {
    return this.isType('item');
  }

  // String representation
  toString() {
    return `Thing(${this.#name}: ${this.#thingType})`;
  }
}

try {
  Thing.loadRarityDefinitions();
} catch (error) {
  console.warn(`Failed to initialize rarity definitions: ${error.message}`);
}

module.exports = Thing;
