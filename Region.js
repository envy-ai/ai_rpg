const CharacterOwnershipState = require('./CharacterOwnershipState.js');
const Utils = require('./Utils.js');
const StatusEffect = require('./StatusEffect.js');
const IdGenerator = require('./IdGenerator.js');
const Globals = require('./Globals.js');
const StatusEffectList = require('./status_effect_list.js');
const LocationRegionUtils = require('./location_region_utils.js');
const { parseHiddenDiscoveryXmlPair, validateHiddenDiscoveryPair } = require('./HiddenDiscovery.js');

let CachedLocationModule = null;
function getLocationModule() {
  if (!CachedLocationModule) {
    CachedLocationModule = require('./Location.js');
  }
  return CachedLocationModule;
}

class Region {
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
      const error = new Error(`Region ${this.#id} committed, but its context notification failed: ${cause.message}`, { cause });
      error.committedOperationId = pending.input.operationId;
      throw error;
    }
  }

  #commitRegionContextPaths(paths, mutator, { worldWeather = false, worldVehicle = false } = {}) {
    this.#retryContextNotification();
    if (!Globals.contextPublicationReady || Region.get(this.#id) !== this
      || ((worldWeather || worldVehicle) && Globals.region?.id !== this.#id)) return mutator();
    const version = this.#contextMutationVersion + 1;
    const input = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: `region:${this.#id}`, operationVersion: String(version),
      changes: worldVehicle ? [{ type: 'entity', projection: 'world', id: 'world',
        set: [{ path: 'vehicle', value: { present: true } }] }] : [{ type: 'entity', projection: worldWeather ? 'world' : 'region',
        id: worldWeather ? 'current' : this.#id,
        set: paths.map(path => ({ path, value: ['secrets', 'locations', 'connectedRegions'].includes(path)
          ? [] : 'changed' })) }] };
    if (!worldVehicle && !worldWeather && this.#vehicleInfo && Globals.region === this
      && paths.some(path => path === 'name' || path === 'description')) {
      input.changes.push({ type: 'entity', projection: 'world', id: 'world',
        set: [{ path: 'vehicle', value: { present: true } }] });
    }
    const capture = Globals.captureContextBeforeChange(input);
    let result;
    try { result = mutator(); }
    catch (error) { Globals.releaseContextBeforeChange(capture); throw error; }
    if (worldVehicle && !this.#vehicleInfo && !Globals.location?.isVehicle) input.changes[0] = {
      type: 'entity', projection: 'world', id: 'world', set: [], remove: ['vehicle']
    };
    this.#contextMutationVersion = version;
    this.#pendingContextNotification = { input, capture };
    this.#retryContextNotification();
    return result;
  }
  #id;
  #name;
  #description;
  #shortDescription;
  #locationBlueprints;
  #locationIds;
  #entranceLocationId;
  #parentRegionId;
  #createdAt;
  #lastUpdated;
  #statusEffects;
  #averageLevel;
  #relativeLevel;
  #numImportantNPCs;
  #controllingFactionId;
  #characterOwnership;
  #dangerModifier;
  #vehicleInfo;
  #weather;
  #weatherState;
  #lastVisitedTime = null;  // Minute timestamp of last visit by player.
  #randomEvents = [];
  #characterConcepts = [];
  #enemyConcepts = [];
  #secrets = [];
  static #indexById = new Map();
  static #indexByName = new Map();

  static #generateId(name) {
    return IdGenerator.next('region', name);
  }

  restoreSavedTimestamps({ createdAt, lastUpdated }) {
    for (const [field, value] of Object.entries({ createdAt, lastUpdated })) {
      if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) throw new Error(`Region ${this.#id}.${field} must be a valid saved timestamp.`);
    }
    this.#createdAt = createdAt;
    this.#lastUpdated = lastUpdated;
  }

  constructor({ name, description, shortDescription = null, locations = [], locationIds = [], entranceLocationId = null, parentRegionId = null, id = null, statusEffects = [], averageLevel = null, lastVisitedTime = null, randomEvents = [], characterConcepts = [], enemyConcepts = [], secrets = [], numImportantNPCs = null, controllingFactionId = null, characterOwnership = undefined, dangerModifier = 0, vehicleInfo = null, weather = null, weatherState = null } = {}) {
    if (!name || typeof name !== 'string') {
      throw new Error('Region name is required and must be a string');
    }

    if (typeof description !== 'string') {
      throw new Error('Region description is required and must be a string');
    }

    if (shortDescription !== null && shortDescription !== undefined && typeof shortDescription !== 'string') {
      throw new Error('Region shortDescription must be a string or null');
    }

    if (controllingFactionId !== null && controllingFactionId !== undefined && typeof controllingFactionId !== 'string') {
      throw new Error('Region controllingFactionId must be a string or null');
    }

    this.#characterOwnership = CharacterOwnershipState.reserve(characterOwnership);
    this.#id = id || Region.#generateId(name);
    IdGenerator.register('region', this.#id);
    this.#name = name.trim();
    this.#description = description.trim();
    const normalizedShortDescription = typeof shortDescription === 'string' ? shortDescription.trim() : null;
    this.#shortDescription = normalizedShortDescription || null;
    this.#locationBlueprints = Array.isArray(locations)
      ? locations.map(bp => Region.#normalizeBlueprint(bp))
      : [];
    this.#locationIds = Array.isArray(locationIds) ? [...locationIds] : [];
    this.#entranceLocationId = entranceLocationId && typeof entranceLocationId === 'string'
      ? entranceLocationId
      : null;
    this.#parentRegionId = parentRegionId && typeof parentRegionId === 'string'
      ? parentRegionId
      : null;
    this.#controllingFactionId = typeof controllingFactionId === 'string' && controllingFactionId.trim()
      ? controllingFactionId.trim()
      : null;
    this.#dangerModifier = Region.#normalizeDangerModifier(dangerModifier);
    this.#createdAt = new Date().toISOString();
    this.#lastUpdated = this.#createdAt;
    this.#statusEffects = this.#normalizeStatusEffects(statusEffects);
    this.#lastVisitedTime = lastVisitedTime;
    this.#randomEvents = Array.isArray(randomEvents)
      ? randomEvents.filter(event => typeof event === 'string' && event.trim()).map(event => event.trim())
      : [];
    this.#averageLevel = Number.isFinite(averageLevel)
      ? Math.max(1, Math.round(averageLevel))
      : null;
    this.#relativeLevel = null; // to be set externally if needed
    this.#numImportantNPCs = Region.#normalizeImportantNpcCount(numImportantNPCs);
    this.#characterConcepts = Array.isArray(characterConcepts) ? [...characterConcepts] : [];
    this.#enemyConcepts = Array.isArray(enemyConcepts) ? [...enemyConcepts] : [];
    this.#secrets = Array.isArray(secrets) ? [...secrets] : [];
    this.#vehicleInfo = Region.#normalizeVehicleInfo(vehicleInfo);
    this.#weather = Region.#normalizeWeatherDefinition(weather);
    this.#weatherState = Region.#normalizeWeatherState(weatherState);

    Region.#indexById.set(this.#id, this);
    Region.#indexByName.set(this.#name.toLowerCase(), this);
  }

  static #normalizeBoolean(value, fieldName) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'string') {
      const lowered = value.trim().toLowerCase();
      if (!lowered) {
        return null;
      }
      if (['true', '1', 'yes'].includes(lowered)) {
        return true;
      }
      if (['false', '0', 'no'].includes(lowered)) {
        return false;
      }
    }
    throw new Error(`${fieldName} must be a boolean.`);
  }

  static #normalizeDangerModifier(value) {
    const resolved = value === null || value === undefined ? 0 : value;
    if (typeof resolved !== 'number' || !Number.isFinite(resolved) || !Number.isInteger(resolved)) {
      throw new Error('Region dangerModifier must be a finite integer.');
    }
    return resolved;
  }

  static #normalizeWeatherExposure(value, fieldName) {
    return LocationRegionUtils.normalizeWeatherExposure(value, fieldName);
  }

  static #normalizeDurationRange(range, fieldName) {
    if (!range || typeof range !== 'object' || Array.isArray(range)) {
      throw new Error(`${fieldName} must be an object with minMinutes and maxMinutes.`);
    }
    const hasMinutes = Object.prototype.hasOwnProperty.call(range, 'minMinutes')
      || Object.prototype.hasOwnProperty.call(range, 'maxMinutes');
    const minMinutesSource = hasMinutes ? range.minMinutes : (Number(range.minHours) * 60);
    const maxMinutesSource = hasMinutes ? range.maxMinutes : (Number(range.maxHours) * 60);
    const minMinutes = Number(minMinutesSource);
    const maxMinutes = Number(maxMinutesSource);
    if (!Number.isFinite(minMinutes) || !Number.isFinite(maxMinutes)) {
      throw new Error(`${fieldName} must contain finite minMinutes and maxMinutes.`);
    }
    if (minMinutes <= 0 || maxMinutes <= 0) {
      throw new Error(`${fieldName} minMinutes and maxMinutes must be greater than zero.`);
    }
    if (maxMinutes < minMinutes) {
      throw new Error(`${fieldName} maxMinutes must be greater than or equal to minMinutes.`);
    }
    return {
      minMinutes: Math.round(minMinutes),
      maxMinutes: Math.round(maxMinutes)
    };
  }

  static #parseDurationRangeText(rawDurationRange, fieldName) {
    const text = typeof rawDurationRange === 'string' ? rawDurationRange.trim() : '';
    if (!text) {
      throw new Error(`${fieldName} is required.`);
    }
    const [minTextRaw, maxTextRaw, ...extra] = text.split('-');
    if (extra.length > 0) {
      throw new Error(`${fieldName} has too many range separators: "${rawDurationRange}".`);
    }
    const minText = (minTextRaw || '').trim();
    const maxText = (maxTextRaw || '').trim();
    const minMinutes = Utils.parseDurationToMinutes(minText, { fieldName: `${fieldName}.min` });
    const maxMinutes = Utils.parseDurationToMinutes(maxText || minText, { fieldName: `${fieldName}.max` });
    return Region.#normalizeDurationRange({ minMinutes, maxMinutes }, fieldName);
  }

  static #normalizeWeatherDefinition(weather = null) {
    if (weather === null || weather === undefined) {
      return {
        hasDynamicWeather: false,
        seasonWeather: []
      };
    }
    if (typeof weather !== 'object' || Array.isArray(weather)) {
      throw new Error('Region weather must be an object.');
    }

    const hasDynamicWeather = Region.#normalizeBoolean(weather.hasDynamicWeather, 'weather.hasDynamicWeather');
    const seasonWeatherSource = weather.seasonWeather;
    let seasonWeatherList = [];
    if (seasonWeatherSource !== null && seasonWeatherSource !== undefined) {
      if (!Array.isArray(seasonWeatherSource)) {
        throw new Error('weather.seasonWeather must be an array.');
      }
      seasonWeatherList = seasonWeatherSource;
    }

    const seasonWeather = [];
    for (let index = 0; index < seasonWeatherList.length; index += 1) {
      const seasonEntry = seasonWeatherList[index];
      if (!seasonEntry || typeof seasonEntry !== 'object' || Array.isArray(seasonEntry)) {
        throw new Error(`weather.seasonWeather[${index}] must be an object.`);
      }
      const seasonName = typeof seasonEntry.seasonName === 'string' ? seasonEntry.seasonName.trim() : '';
      if (!seasonName) {
        throw new Error(`weather.seasonWeather[${index}] is missing seasonName.`);
      }

      const weatherTypesSource = seasonEntry.weatherTypes;
      if (!Array.isArray(weatherTypesSource) || weatherTypesSource.length === 0) {
        throw new Error(`weather.seasonWeather[${index}] must include at least one weatherTypes entry.`);
      }

      const weatherTypes = [];
      for (let typeIndex = 0; typeIndex < weatherTypesSource.length; typeIndex += 1) {
        const typeEntry = weatherTypesSource[typeIndex];
        if (!typeEntry || typeof typeEntry !== 'object' || Array.isArray(typeEntry)) {
          throw new Error(`weather.seasonWeather[${index}].weatherTypes[${typeIndex}] must be an object.`);
        }
        const name = typeof typeEntry.name === 'string' ? typeEntry.name.trim() : '';
        const description = typeof typeEntry.description === 'string' ? typeEntry.description.trim() : '';
        const relativeFrequency = Number(typeEntry.relativeFrequency);
        if (!name) {
          throw new Error(`weather.seasonWeather[${index}].weatherTypes[${typeIndex}] is missing name.`);
        }
        if (!description) {
          throw new Error(`weather.seasonWeather[${index}].weatherTypes[${typeIndex}] is missing description.`);
        }
        if (!Number.isFinite(relativeFrequency) || relativeFrequency <= 0) {
          throw new Error(`weather.seasonWeather[${index}].weatherTypes[${typeIndex}] has invalid relativeFrequency.`);
        }

        const durationField = `weather.seasonWeather[${index}].weatherTypes[${typeIndex}].durationRange`;
        let durationRange = null;
        if (typeof typeEntry.durationRange === 'string') {
          try {
            durationRange = Region.#parseDurationRangeText(typeEntry.durationRange, durationField);
          } catch (error) {
            console.warn(`Skipping ${durationField}:`, error?.message || error);
            continue;
          }
        } else if (typeEntry.durationRange && typeof typeEntry.durationRange === 'object') {
          durationRange = Region.#normalizeDurationRange(typeEntry.durationRange, durationField);
        } else {
          throw new Error(`weather.seasonWeather[${index}].weatherTypes[${typeIndex}] is missing durationRange.`);
        }

        weatherTypes.push({
          name,
          description,
          relativeFrequency,
          durationRange
        });
      }

      if (!weatherTypes.length) {
        console.warn(`Skipping weather.seasonWeather[${index}] because it has no valid weatherTypes entries.`);
        continue;
      }

      seasonWeather.push({
        seasonName,
        weatherTypes
      });
    }

    if (Boolean(hasDynamicWeather) && seasonWeather.length === 0) {
      throw new Error('weather.hasDynamicWeather is true but no seasonWeather entries were provided.');
    }

    return {
      hasDynamicWeather: Boolean(hasDynamicWeather),
      seasonWeather
    };
  }

  static #normalizeWeatherState(weatherState = null) {
    if (weatherState === null || weatherState === undefined) {
      return null;
    }
    if (typeof weatherState !== 'object' || Array.isArray(weatherState)) {
      throw new Error('Region weatherState must be an object or null.');
    }
    const seasonName = typeof weatherState.seasonName === 'string' ? weatherState.seasonName.trim() : '';
    const name = typeof weatherState.name === 'string' ? weatherState.name.trim() : '';
    const description = typeof weatherState.description === 'string' ? weatherState.description.trim() : '';
    const hasMinuteFields = Object.prototype.hasOwnProperty.call(weatherState, 'nextChangeMinutes')
      || Object.prototype.hasOwnProperty.call(weatherState, 'durationMinutes');
    const nextChangeMinutesRaw = hasMinuteFields
      ? weatherState.nextChangeMinutes
      : (Number(weatherState.nextChangeHours) * 60);
    const durationMinutesRaw = hasMinuteFields
      ? weatherState.durationMinutes
      : (Number(weatherState.durationHours) * 60);
    const nextChangeMinutes = Number(nextChangeMinutesRaw);
    const durationMinutes = Number(durationMinutesRaw);
    if (!seasonName || !name || !description) {
      throw new Error('Region weatherState must include seasonName, name, and description.');
    }
    if (!Number.isFinite(nextChangeMinutes) || nextChangeMinutes < 0) {
      throw new Error('Region weatherState.nextChangeMinutes must be a non-negative number.');
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      throw new Error('Region weatherState.durationMinutes must be greater than zero.');
    }

    return {
      seasonName,
      name,
      description,
      nextChangeMinutes: Math.round(nextChangeMinutes),
      durationMinutes: Math.round(durationMinutes)
    };
  }

  static #normalizeVehicleInfo(vehicleInfo = null) {
    return LocationRegionUtils.normalizeVehicleInfo(vehicleInfo, 'Region');
  }

  static #normalizeBlueprint(blueprint = {}) {
    const name = typeof blueprint.name === 'string' ? blueprint.name.trim() : null;
    if (!name) {
      throw new Error('Region location blueprint requires a name');
    }
    const description = typeof blueprint.description === 'string'
      ? blueprint.description.trim()
      : '';
    const shortDescription = typeof blueprint.shortDescription === 'string'
      ? blueprint.shortDescription.trim()
      : null;
    const controllingFaction = typeof blueprint.controllingFaction === 'string'
      ? blueprint.controllingFaction.trim()
      : null;
    const exits = Array.isArray(blueprint.exits)
      ? blueprint.exits
        .map(exit => {
          if (!exit) {
            return null;
          }
          if (typeof exit === 'string') {
            const trimmed = exit.trim();
            if (!trimmed) {
              return null;
            }
            return {
              target: trimmed,
              travelTimeMinutes: 0,
              ...validateHiddenDiscoveryPair({}, { targetLabel: `Location blueprint exit "${trimmed}"` })
            };
          }
          if (typeof exit === 'object') {
            const target = typeof exit.target === 'string'
              ? exit.target.trim()
              : (typeof exit.name === 'string' ? exit.name.trim() : (typeof exit.destination === 'string' ? exit.destination.trim() : ''));
            if (!target) {
              return null;
            }
            let travelTimeMinutes = 0;
            if (Object.prototype.hasOwnProperty.call(exit, 'travelTimeMinutes')) {
              const numericTravelTimeMinutes = Number(exit.travelTimeMinutes);
              if (!Number.isFinite(numericTravelTimeMinutes) || !Number.isInteger(numericTravelTimeMinutes) || numericTravelTimeMinutes < 0) {
                throw new Error(`Location blueprint exit "${target}" has an invalid travelTimeMinutes value.`);
              }
              travelTimeMinutes = Utils.normalizeGeneratedExitTravelTimeMinutes(numericTravelTimeMinutes, {
                fieldName: `location blueprint exit "${target}" travelTime`
              });
            } else if (typeof exit.travelTime === 'string' && exit.travelTime.trim()) {
              travelTimeMinutes = Utils.normalizeGeneratedExitTravelTimeMinutes(
                Utils.parseDurationToMinutes(exit.travelTime.trim(), {
                  fieldName: `location blueprint exit "${target}" travelTime`
                }),
                { fieldName: `location blueprint exit "${target}" travelTime` }
              );
            }
            return {
              target,
              travelTimeMinutes,
              ...validateHiddenDiscoveryPair(exit, { targetLabel: `Location blueprint exit "${target}"` })
            };
          }
          return null;
        })
        .filter(Boolean)
      : [];

    const aliases = Array.isArray(blueprint.aliases)
      ? blueprint.aliases.map(alias => typeof alias === 'string' ? alias.trim() : '').filter(Boolean)
      : [];

    const relativeLevelRaw = blueprint.relativeLevel;
    let relativeLevel = null;
    if (relativeLevelRaw !== undefined && relativeLevelRaw !== null && relativeLevelRaw !== '') {
      const parsedRelative = Number(relativeLevelRaw);
      if (Number.isFinite(parsedRelative)) {
        relativeLevel = Math.max(-10, Math.min(10, Math.round(parsedRelative)));
      }
    }

    const normalizeCount = (value) => {
      if (value === null || value === undefined || value === '') {
        return null;
      }
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) {
        return null;
      }
      return Math.max(0, Math.min(20, Math.round(numeric)));
    };

    const numNpcs = normalizeCount(blueprint.numNpcs);
    const numHostiles = normalizeCount(blueprint.numHostiles);
    const hasWeather = Region.#normalizeWeatherExposure(blueprint.hasWeather, 'location blueprint hasWeather');

    return {
      name,
      description,
      shortDescription,
      exits,
      aliases,
      relativeLevel,
      numNpcs,
      numHostiles,
      controllingFaction,
      hasWeather
    };
  }

  static #normalizeImportantNpcCount(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      return null;
    }
    return Math.max(0, Math.min(20, Math.round(numeric)));
  }

  static get(id) {
    return Region.#indexById.get(id) || null;
  }

  static getByName(name) {
    if (!name || typeof name !== 'string') {
      return null;
    }
    return Region.#indexByName.get(name.toLowerCase()) || null;
  }

  static getAll() {
    return Array.from(Region.#indexById.values());
  }

  static get indexById() {
    return new Map(Region.#indexById);
  }

  static get indexByName() {
    return new Map(Region.#indexByName);
  }

  static clear() {
    Region.#indexById.clear();
    Region.#indexByName.clear();
  }

  static getIndexById() {
    return new Map(Region.#indexById);
  }

  static getIndexByName() {
    return new Map(Region.#indexByName);
  }

  /**
   * Remove a region from internal id/name indices.
   * Useful when rolling back failed region creation so stale lookups do not linger.
   */
  static removeFromIndex(regionOrId) {
    if (!regionOrId) {
      return;
    }
    const id = typeof regionOrId === 'string' ? regionOrId : regionOrId.id;
    if (id) {
      Region.#indexById.delete(id);
    }
    const name = typeof regionOrId === 'object' ? regionOrId.name : null;
    if (name && typeof name === 'string') {
      Region.#indexByName.delete(name.toLowerCase());
    }
  }

  static fromJSON(data = {}) {
    return new Region({
      id: data.id,
      name: data.name,
      description: data.description,
      shortDescription: data.shortDescription ?? null,
      locations: data.locationBlueprints || [],
      locationIds: data.locationIds || [],
      entranceLocationId: data.entranceLocationId || null,
      parentRegionId: data.parentRegionId || null,
      controllingFactionId: data.controllingFactionId || null,
      characterOwnership: data.characterOwnership,
      dangerModifier: data.dangerModifier ?? 0,
      vehicleInfo: data.vehicleInfo ?? null,
      statusEffects: Array.isArray(data.statusEffects) ? data.statusEffects : [],
      averageLevel: data.averageLevel || null,
      lastVisitedTime: Number.isFinite(Number(data.lastVisitedTime)) ? Number(data.lastVisitedTime) : null,
      randomEvents: Array.isArray(data.randomEvents) ? data.randomEvents : [],
      characterConcepts: Array.isArray(data.characterConcepts) ? data.characterConcepts : [],
      enemyConcepts: Array.isArray(data.enemyConcepts) ? data.enemyConcepts : [],
      secrets: Array.isArray(data.secrets) ? data.secrets : [],
      numImportantNPCs: data.numImportantNPCs ?? null,
      weather: data.weather ?? null,
      weatherState: data.weatherState ?? null
    });
  }

  static parseWeatherDefinitionFromXmlSnippet(xmlSnippet) {
    if (!xmlSnippet || typeof xmlSnippet !== 'string') {
      throw new Error('Region weather XML snippet must be a string.');
    }

    const regionXml = Utils.extractFinalXmlRootBlock(xmlSnippet, 'region');
    if (!regionXml) {
      throw new Error('Region weather XML missing a complete <region> root element.');
    }
    const xmlDoc = Utils.parseXmlDocument(regionXml, 'text/xml');
    const parserError = xmlDoc.getElementsByTagName('parsererror')[0];
    if (parserError) {
      throw new Error(`Region weather XML parsing error: ${parserError.textContent}`);
    }

    const regionElement = xmlDoc.getElementsByTagName('region')[0];
    if (!regionElement) {
      throw new Error('Region weather XML missing <region> root element.');
    }

    const weatherElement = Array.from(regionElement.childNodes || []).find(node =>
      node
      && node.nodeType === 1
      && node.tagName
      && node.tagName.toLowerCase() === 'weather'
    ) || null;
    if (!weatherElement) {
      return {
        hasDynamicWeather: false,
        seasonWeather: []
      };
    }

    const getDirectChild = (parent, tagName) => {
      if (!parent) {
        return null;
      }
      const lowered = tagName.toLowerCase();
      return Array.from(parent.childNodes || []).find(node =>
        node
        && node.nodeType === 1
        && node.tagName
        && node.tagName.toLowerCase() === lowered
      ) || null;
    };

    const getDirectChildren = (parent, tagName) => {
      if (!parent) {
        return [];
      }
      const lowered = tagName.toLowerCase();
      return Array.from(parent.childNodes || []).filter(node =>
        node
        && node.nodeType === 1
        && node.tagName
        && node.tagName.toLowerCase() === lowered
      );
    };

    const getText = (node, tagName) => {
      const child = getDirectChild(node, tagName);
      if (!child || typeof child.textContent !== 'string') {
        return '';
      }
      return child.textContent.trim();
    };

    const hasDynamicWeatherText = getText(weatherElement, 'hasDynamicWeather');
    const hasDynamicWeather = Region.#normalizeBoolean(hasDynamicWeatherText || false, 'weather.hasDynamicWeather');

    const seasonWeather = [];
    const seasonNodes = getDirectChildren(weatherElement, 'seasonWeather');
    for (let seasonIndex = 0; seasonIndex < seasonNodes.length; seasonIndex += 1) {
      const seasonNode = seasonNodes[seasonIndex];
      const seasonName = getText(seasonNode, 'seasonName');
      if (!seasonName) {
        throw new Error(`weather.seasonWeather[${seasonIndex}] is missing <seasonName>.`);
      }

      const weatherTypes = [];
      const weatherTypeNodes = getDirectChildren(seasonNode, 'weatherType');
      for (let typeIndex = 0; typeIndex < weatherTypeNodes.length; typeIndex += 1) {
        const typeNode = weatherTypeNodes[typeIndex];
        const name = getText(typeNode, 'name');
        const description = getText(typeNode, 'description');
        const relativeFrequencyText = getText(typeNode, 'relativeFrequency');
        const durationRangeText = getText(typeNode, 'durationRange');
        if (!name) {
          throw new Error(`weather.seasonWeather[${seasonIndex}].weatherType[${typeIndex}] is missing <name>.`);
        }
        if (!description) {
          throw new Error(`weather.seasonWeather[${seasonIndex}].weatherType[${typeIndex}] is missing <description>.`);
        }
        if (!relativeFrequencyText) {
          throw new Error(`weather.seasonWeather[${seasonIndex}].weatherType[${typeIndex}] is missing <relativeFrequency>.`);
        }
        if (!durationRangeText) {
          throw new Error(`weather.seasonWeather[${seasonIndex}].weatherType[${typeIndex}] is missing <durationRange>.`);
        }

        const durationField = `weather.seasonWeather[${seasonIndex}].weatherType[${typeIndex}].durationRange`;
        let durationRange = null;
        try {
          durationRange = Region.#parseDurationRangeText(durationRangeText, durationField);
        } catch (error) {
          console.warn(`Skipping ${durationField}:`, error?.message || error);
          continue;
        }

        weatherTypes.push({
          name,
          description,
          relativeFrequency: Number(relativeFrequencyText),
          durationRange
        });
      }

      if (!weatherTypes.length) {
        console.warn(`Skipping weather.seasonWeather[${seasonIndex}] because it has no valid weatherType entries.`);
        continue;
      }

      seasonWeather.push({
        seasonName,
        weatherTypes
      });
    }

    return Region.#normalizeWeatherDefinition({
      hasDynamicWeather,
      seasonWeather
    });
  }

  static fromXMLSnippet(xmlSnippet, { requireLocationHasWeather = false, includeSecrets = true } = {}) {
    return new Region(Region.parseXMLSnippet(xmlSnippet, { requireLocationHasWeather, includeSecrets }));
  }

  static parseXMLSnippet(xmlSnippet, { requireLocationHasWeather = false, includeSecrets = true } = {}) {
    if (!xmlSnippet || typeof xmlSnippet !== 'string') {
      throw new Error('Region XML snippet must be a string');
    }

    const regionXml = Utils.extractFinalXmlRootBlock(xmlSnippet, 'region');
    if (!regionXml) {
      throw new Error('Region XML missing a complete <region> root element.');
    }

    const xmlDoc = Utils.parseXmlDocument(regionXml, 'text/xml');

    const parserError = xmlDoc.getElementsByTagName('parsererror')[0];
    if (parserError) {
      throw new Error(`Region XML parsing error: ${parserError.textContent}`);
    }

    const regionElement = xmlDoc.getElementsByTagName('region')[0];
    if (!regionElement) {
      throw new Error('Region XML missing <region> root element');
    }

    let regionName = null;
    let regionDescription = null;
    let regionShortDescription = null;
    let regionLevel = null;
    let numImportantNPCs = null;
    const characterConcepts = [];
    const enemyConcepts = [];
    const secrets = [];

    const childElements = Array.from(regionElement.childNodes).filter(node => node.nodeType === 1);
    for (const child of childElements) {
      const tag = child.tagName?.toLowerCase();
      if (!tag) continue;

      if (!regionName && (tag === 'regionname' || tag === 'name')) {
        regionName = child.textContent.trim();
      } else if (!regionDescription && (tag === 'regiondescription' || tag === 'description')) {
        regionDescription = child.textContent.trim();
      } else if (!regionShortDescription && tag === 'shortdescription') {
        const value = child.textContent?.trim();
        if (value) {
          regionShortDescription = value;
        }
      } else if (!regionLevel && tag === 'relativelevel') {
        const parsedLevel = Number(child.textContent.trim());
        if (Number.isFinite(parsedLevel)) {
          regionLevel = Math.max(1, Math.round(parsedLevel));
        }
      } else if (tag === 'numimportantnpcs') {
        numImportantNPCs = Region.#normalizeImportantNpcCount(child.textContent.trim());
      } else if (tag === 'characterconcept' || tag === 'characterconcepts') {
        if (tag === 'characterconcepts') {
          const conceptNodes = Array.from(child.getElementsByTagName('concept'));
          if (conceptNodes.length) {
            conceptNodes.forEach(node => {
              const value = node.textContent?.trim();
              if (value) {
                characterConcepts.push(value);
              }
            });
          } else {
            const value = child.textContent?.trim();
            if (value) {
              characterConcepts.push(value);
            }
          }
        } else {
          const value = child.textContent?.trim();
          if (value) {
            characterConcepts.push(value);
          }
        }
      } else if (tag === 'enemyconcept' || tag === 'enemyconcepts') {
        if (tag === 'enemyconcepts') {
          const conceptNodes = Array.from(child.getElementsByTagName('concept'));
          if (conceptNodes.length) {
            conceptNodes.forEach(node => {
              const value = node.textContent?.trim();
              if (value) {
                enemyConcepts.push(value);
              }
            });
          } else {
            const value = child.textContent?.trim();
            if (value) {
              enemyConcepts.push(value);
            }
          }
        } else {
          const value = child.textContent?.trim();
          if (value) {
            enemyConcepts.push(value);
          }
        }
      } else if (tag === 'secrets' && includeSecrets) {
        const secretNodes = Array.from(child.getElementsByTagName('secret'));
        if (secretNodes.length) {
          secretNodes.forEach(node => {
            const value = node.textContent?.trim();
            if (value) {
              secrets.push(value);
            }
          });
        }
      }
    }

    if (!regionShortDescription) {
      const nameForLog = regionName || 'unknown';
      console.warn(`[Region.fromXMLSnippet] Missing <shortDescription> for region "${nameForLog}".`);
    }

    if (!regionName) {
      throw new Error('Region XML missing <regionName>');
    }

    if (!regionDescription) {
      throw new Error('Region XML missing <regionDescription>');
    }

    const locationsContainer = childElements.find(child => (
      child.tagName
      && child.tagName.toLowerCase() === 'locations'
    )) || null;
    const blueprintElements = locationsContainer
      ? Array.from(locationsContainer.childNodes).filter(node => (
        node.nodeType === 1
        && node.tagName
        && node.tagName.toLowerCase() === 'location'
      ))
      : [];
    const locationBlueprints = blueprintElements.map((node, index) => {
      const attrId = node.getAttribute('id')?.trim();
      const attrName = node.getAttribute('name')?.trim();

      const childElements = Array.from(node.childNodes).filter(child => child.nodeType === 1);
      const findDirectChild = (tagName) => childElements.find(child => child.tagName && child.tagName.toLowerCase() === tagName);

      const locNameNode = findDirectChild('name');
      const locDescriptionNode = findDirectChild('description');
      const locShortDescriptionNode = findDirectChild('shortdescription');
      const relativeLevelNode = findDirectChild('relativelevel');
      const numNpcsNode = findDirectChild('numnpcs');
      const numHostilesNode = findDirectChild('numhostiles');
      const hasWeatherNode = findDirectChild('hasweather');
      const exitsNode = findDirectChild('exits');
      const controllingFactionNode = findDirectChild('controllingfaction');
      let relativeLevel = null;
      let numNpcs = null;
      let numHostiles = null;
      let hasWeather = null;

      let locName = locNameNode ? locNameNode.textContent.trim() : null;
      if (!locName && attrName) {
        locName = attrName;
      }
      if (!locName) {
        locName = `Location ${index + 1}`;
      }

      const locDescription = locDescriptionNode ? locDescriptionNode.textContent.trim() : '';
      const locShortDescription = locShortDescriptionNode ? locShortDescriptionNode.textContent.trim() : '';
      const controllingFaction = controllingFactionNode ? controllingFactionNode.textContent.trim() : null;
      if (!locShortDescription) {
        console.warn(`[Region.fromXMLSnippet] Missing <shortDescription> for location "${locName}".`);
      }

      if (relativeLevelNode) {
        const parsedRelative = Number(relativeLevelNode.textContent.trim());
        if (Number.isFinite(parsedRelative)) {
          relativeLevel = Math.max(-10, Math.min(10, Math.round(parsedRelative)));
        }
      }

      if (numNpcsNode) {
        const parsedNumNpcs = Number(numNpcsNode.textContent.trim());
        if (Number.isFinite(parsedNumNpcs)) {
          numNpcs = Math.max(0, Math.min(20, Math.round(parsedNumNpcs)));
        }
      }

      if (numHostilesNode) {
        const parsedNumHostiles = Number(numHostilesNode.textContent.trim());
        if (Number.isFinite(parsedNumHostiles)) {
          numHostiles = Math.max(0, Math.min(20, Math.round(parsedNumHostiles)));
        }
      }

      if (hasWeatherNode) {
        hasWeather = Region.#normalizeWeatherExposure(hasWeatherNode.textContent?.trim(), `location "${locName}" hasWeather`);
      }
      if (requireLocationHasWeather && hasWeather === null) {
        throw new Error(`Generated region location "${locName}" is missing required <hasWeather>.`);
      }

      const exitEntries = exitsNode
        ? Array.from(exitsNode.childNodes || [])
          .filter(child => child && child.nodeType === 1 && child.tagName && child.tagName.toLowerCase() === 'exit')
          .map(exitNode => {
            const exitChildren = Array.from(exitNode.childNodes || []).filter(child => child && child.nodeType === 1);
            const findExitChild = (tagName) => exitChildren.find(child => child.tagName && child.tagName.toLowerCase() === tagName) || null;

            const destinationNode = findExitChild('destination');
            const travelTimeNode = findExitChild('traveltime');
            const destinationAttr = exitNode.getAttribute('destination');
            const namedAttr = exitNode.getAttribute('name')?.trim();
            const targetCandidate = destinationNode?.textContent?.trim()
              || destinationAttr?.trim()
              || namedAttr
              || '';
            const target = targetCandidate.trim();
            if (!target) {
              throw new Error(`Region XML exit for location "${locName}" is missing <destination>.`);
            }

            const travelTimeText = travelTimeNode?.textContent?.trim() || '';
            if (!travelTimeText) {
              throw new Error(`Region XML exit "${target}" for location "${locName}" is missing <travelTime>.`);
            }

            return {
              target,
              ...parseHiddenDiscoveryXmlPair(exitNode, `Region location "${locName}" exit "${target}"`),
              travelTimeMinutes: Utils.normalizeGeneratedExitTravelTimeMinutes(
                Utils.parseDurationToMinutes(travelTimeText, {
                  fieldName: `region location "${locName}" exit "${target}" travelTime`
                }),
                { fieldName: `region location "${locName}" exit "${target}" travelTime` }
              )
            };
          })
        : [];

      const aliases = [];
      if (attrId) aliases.push(attrId);
      if (attrName) aliases.push(attrName);

      return Region.#normalizeBlueprint({
        name: locName,
        description: locDescription,
        shortDescription: locShortDescription,
        exits: exitEntries,
        aliases,
        relativeLevel,
        numNpcs,
        numHostiles,
        controllingFaction,
        hasWeather
      });
    });

    const randomEventsNode = regionElement.getElementsByTagName('randomStoryEvents')?.[0] || null;
    const randomEvents = randomEventsNode
      ? Array.from(randomEventsNode.getElementsByTagName('event'))
        .map(node => (node.textContent || '').trim())
        .filter(Boolean)
      : [];
    const regionWeather = Region.parseWeatherDefinitionFromXmlSnippet(regionXml);

    return {
      name: regionName,
      description: regionDescription,
      shortDescription: regionShortDescription,
      locations: locationBlueprints,
      averageLevel: regionLevel,
      randomEvents,
      characterConcepts,
      enemyConcepts,
      secrets,
      numImportantNPCs,
      weather: regionWeather
    };
  }

  get id() {
    return this.#id;
  }

  static get stubRegionCount() {
    return Array.from(Region.#indexById.values()).filter(region => region.isStub).length;
  }

  get randomEvents() {
    return [...this.#randomEvents];
  }

  get isStub() {
    return !Array.isArray(this.#locationIds) || this.#locationIds.length === 0;
  }

  get isVehicle() {
    return this.#vehicleInfo !== null;
  }

  get vehicleInfo() {
    return this.#vehicleInfo ? this.#vehicleInfo.toJSON() : null;
  }

  set vehicleInfo(value) {
    this.#commitRegionContextPaths([], () => {
      this.#vehicleInfo = Region.#normalizeVehicleInfo(value);
      this.#lastUpdated = new Date().toISOString();
    }, { worldVehicle: true });
  }

  set randomEvents(events) {
    this.#randomEvents = Array.isArray(events) ? [...events] : [];
    this.#lastUpdated = new Date().toISOString();
  }

  addRandomEvent(event) {
    if (LocationRegionUtils.pushRandomEvent(this.#randomEvents, event)) {
      this.#lastUpdated = new Date().toISOString();
    }
  }

  removeRandomEvent(event) {
    const removed = LocationRegionUtils.removeRandomEvent(this.#randomEvents, event);
    if (removed) {
      this.#lastUpdated = new Date().toISOString();
    }
    return removed;
  }

  get childRegions() {
    const children = [];
    for (const region of Region.#indexById.values()) {
      if (region.parentRegionId === this.#id) {
        children.push(region);
      }
    }
    return children;
  }

  get siblingRegions() {
    if (!this.#parentRegionId) {
      return [];
    }
    const siblings = [];
    for (const region of Region.#indexById.values()) {
      if (region.id !== this.#id && region.parentRegionId === this.#parentRegionId) {
        siblings.push(region);
      }
    }
    return siblings;
  }

  get parentRegion() {
    return this.#parentRegionId ? Region.get(this.#parentRegionId) : null;
  }

  get parentHierarchy() {
    const hierarchy = [];

    let ids = new Set();

    let current = this.parentRegion;
    while (current) {
      hierarchy.unshift(current);
      if (ids.has(current.id)) {
        throw new Error('Circular parentRegion reference detected in Region hierarchy');
      }
      ids.add(current.id);

      if (!current.parentRegionId) {
        break;
      }
      current = current.parentRegion;
    }
    return hierarchy;
  }

  get name() {
    return this.#name;
  }

  set name(value) {
    if (value === undefined || value === null) {
      throw new Error('Region name must be provided');
    }
    if (typeof value !== 'string') {
      throw new Error('Region name must be a string');
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('Region name cannot be empty');
    }
    this.#commitRegionContextPaths(['name'], () => {
      if (this.#name && Region.#indexByName.has(this.#name.toLowerCase())) {
        Region.#indexByName.delete(this.#name.toLowerCase());
      }
      this.#name = trimmed;
      Region.#indexByName.set(trimmed.toLowerCase(), this);
      this.#lastUpdated = new Date().toISOString();
    });
  }

  get description() {
    return this.#description;
  }

  get shortDescription() {
    return this.#shortDescription;
  }

  set description(value) {
    if (value === undefined || value === null) {
      throw new Error('Region description must be provided');
    }
    if (typeof value !== 'string') {
      throw new Error('Region description must be a string');
    }
    const trimmed = value.trim();
    this.#commitRegionContextPaths(['description'], () => {
      this.#description = trimmed;
      this.#lastUpdated = new Date().toISOString();
    });
  }

  set shortDescription(value) {
    if (value === null || value === undefined) {
      this.#shortDescription = null;
      this.#lastUpdated = new Date().toISOString();
      if (Globals.contextPublicationReady && Region.get(this.#id) === this) {
        Globals.notifyContextSummaryFinalized('region', this.#id);
      }
      return;
    }
    if (typeof value !== 'string') {
      throw new Error('Region shortDescription must be a string or null');
    }
    const trimmed = value.trim();
    this.#shortDescription = trimmed || null;
    this.#lastUpdated = new Date().toISOString();
    if (Globals.contextPublicationReady && Region.get(this.#id) === this) {
      Globals.notifyContextSummaryFinalized('region', this.#id);
    }
  }

  get locationBlueprints() {
    return this.#locationBlueprints.map(bp => ({ ...bp }));
  }

  get locationIds() {
    return [...this.#locationIds];
  }

  get numImportantNPCs() {
    return this.#numImportantNPCs;
  }

  set numImportantNPCs(value) {
    this.#numImportantNPCs = Region.#normalizeImportantNpcCount(value);
    this.#lastUpdated = new Date().toISOString();
  }

  get relativeLevel() {
    return this.#relativeLevel;
  }

  get characterConcepts() {
    return LocationRegionUtils.copyConceptList(this.#characterConcepts);
  }

  get secrets() {
    return [...this.#secrets];
  }

  set secrets(secrets) {
    this.#commitRegionContextPaths(['secrets'], () => {
      this.#secrets = Array.isArray(secrets) ? [...secrets] : [];
      this.#lastUpdated = new Date().toISOString();
    });
  }

  set characterConcepts(concepts) {
    this.#characterConcepts = LocationRegionUtils.normalizeConceptList(concepts);
    this.#lastUpdated = new Date().toISOString();
  }

  get enemyConcepts() {
    return LocationRegionUtils.copyConceptList(this.#enemyConcepts);
  }

  set enemyConcepts(concepts) {
    this.#enemyConcepts = LocationRegionUtils.normalizeConceptList(concepts);
    this.#lastUpdated = new Date().toISOString();
  }

  set lastVisitedTime(value) {
    if (value === null || value === undefined) {
      this.#lastVisitedTime = null;
      this.#lastUpdated = new Date().toISOString();
      return;
    }
    this.#lastVisitedTime = LocationRegionUtils.coerceLastVisitedTime(value, 'Region');
    this.#lastUpdated = new Date().toISOString();
  }

  get lastVisitedTime() {
    return this.#lastVisitedTime;
  }

  minutesSinceLastVisit(currentTime = null) {
    return LocationRegionUtils.minutesSinceLastVisit(this.#lastVisitedTime, currentTime, 'Region');
  }

  set relativeLevel(level) {
    if (Number.isFinite(level)) {
      this.#relativeLevel = Math.round(level);
      this.#lastUpdated = new Date().toISOString();
    }
  }

  set locationIds(ids) {
    this.#commitRegionContextPaths(['locations'], () => {
      this.#locationIds = Array.isArray(ids) ? [...ids] : [];
      this.#lastUpdated = new Date().toISOString();
    });
  }

  addLocationId(id) {
    if (!id || typeof id !== 'string') {
      return;
    }
    if (!this.#locationIds.includes(id)) {
      this.#commitRegionContextPaths(['locations'], () => {
        this.#locationIds.push(id);
        this.#lastUpdated = new Date().toISOString();
      });
    }
  }

  removeLocationId(id) {
    if (!id || typeof id !== 'string') {
      return false;
    }
    const index = this.#locationIds.indexOf(id);
    if (index === -1) {
      return false;
    }
    return this.#commitRegionContextPaths(['locations'], () => {
      this.#locationIds.splice(index, 1);
      if (this.#entranceLocationId === id) {
        this.#entranceLocationId = this.#locationIds.length > 0
          ? this.#locationIds[0]
          : null;
      }
      this.#lastUpdated = new Date().toISOString();
      return true;
    });
  }

  get entranceLocationId() {
    return this.#entranceLocationId;
  }

  set entranceLocationId(id) {
    this.#entranceLocationId = typeof id === 'string' ? id : null;
    this.#lastUpdated = new Date().toISOString();
  }

  get parentRegionId() {
    return this.#parentRegionId;
  }

  set parentRegionId(regionId) {
    if (regionId !== null && typeof regionId !== 'string') {
      return;
    }
    this.#commitRegionContextPaths(['connectedRegions'], () => {
      this.#parentRegionId = regionId ? regionId.trim() || null : null;
      this.#lastUpdated = new Date().toISOString();
    });
  }

  get characterOwnership() { return CharacterOwnershipState.clone(this.#characterOwnership); }
  getCharacterOwnershipSummary() {
    return { ownerCharacterId: this.#characterOwnership.ownerCharacterId,
      ownerIdentity: CharacterOwnershipState.clone(this.#characterOwnership.ownerIdentity),
      revision: this.#characterOwnership.revision };
  }
  get ownerCharacterId() { return this.#characterOwnership.ownerCharacterId; }
  _commitCharacterOwnership(next, expectedRevision) {
    if (this.#characterOwnership.revision !== expectedRevision) throw new Error('characterOwnership.revision changed; refresh the property before retrying.');
    this.#characterOwnership = CharacterOwnershipState.normalize(next);
  }
  _restoreCharacterOwnership(previous) { this.#characterOwnership = CharacterOwnershipState.normalize(previous); }

  get controllingFactionId() {
    return this.#controllingFactionId;
  }

  get dangerModifier() {
    return this.#dangerModifier;
  }

  set dangerModifier(value) {
    this.#dangerModifier = Region.#normalizeDangerModifier(value);
    this.#lastUpdated = new Date().toISOString();
  }

  set controllingFactionId(value) {
    if (value === null || value === undefined || value === '') {
      if (this.#controllingFactionId !== null) {
        this.#controllingFactionId = null;
        this.#lastUpdated = new Date().toISOString();
      }
      return;
    }
    if (typeof value !== 'string') {
      throw new Error('Region controllingFactionId must be a string or null.');
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('Region controllingFactionId must be a non-empty string or null.');
    }
    this.#controllingFactionId = trimmed;
    this.#lastUpdated = new Date().toISOString();
  }

  get weather() {
    return JSON.parse(JSON.stringify(this.#weather));
  }

  set weather(value) {
    const normalized = Region.#normalizeWeatherDefinition(value);
    this.#commitRegionContextPaths(['weather'], () => {
      this.#weather = normalized;
      this.#weatherState = null;
      this.#lastUpdated = new Date().toISOString();
    }, { worldWeather: true });
  }

  get weatherState() {
    if (!this.#weatherState) {
      return null;
    }
    return { ...this.#weatherState };
  }

  set weatherState(value) {
    const normalized = Region.#normalizeWeatherState(value);
    this.#commitRegionContextPaths(['weather'], () => {
      this.#weatherState = normalized;
      this.#lastUpdated = new Date().toISOString();
    }, { worldWeather: true });
  }

  #pickWeatherTypeForSeason(seasonEntry) {
    if (!seasonEntry || !Array.isArray(seasonEntry.weatherTypes) || !seasonEntry.weatherTypes.length) {
      throw new Error('Cannot choose weather type for an empty season weather definition.');
    }
    const totalWeight = seasonEntry.weatherTypes.reduce((sum, entry) => sum + Number(entry.relativeFrequency), 0);
    if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
      throw new Error(`Region "${this.#name}" season "${seasonEntry.seasonName}" has invalid weather frequencies.`);
    }
    const roll = Math.random() * totalWeight;
    let cursor = 0;
    for (const weatherType of seasonEntry.weatherTypes) {
      cursor += Number(weatherType.relativeFrequency);
      if (roll <= cursor) {
        return weatherType;
      }
    }
    return seasonEntry.weatherTypes[seasonEntry.weatherTypes.length - 1];
  }

  resolveCurrentWeather({ seasonName = null, totalMinutes = null, totalHours = null, visitedRegionIds = null } = {}) {
    const hasTotalMinutes = totalMinutes !== null && totalMinutes !== undefined;
    const normalizedTotalMinutes = hasTotalMinutes
      ? Number(totalMinutes)
      : Number(totalHours) * 60;
    if (!Number.isFinite(normalizedTotalMinutes) || normalizedTotalMinutes < 0) {
      throw new Error('Region.resolveCurrentWeather requires a non-negative totalMinutes value.');
    }

    const visited = visitedRegionIds instanceof Set ? new Set(visitedRegionIds) : new Set();
    if (visited.has(this.#id)) {
      throw new Error(`Circular parent region weather lookup detected at region "${this.#name}".`);
    }
    visited.add(this.#id);

    const weatherConfig = this.#weather;
    if (!weatherConfig || weatherConfig.hasDynamicWeather !== true) {
      const parent = this.parentRegion;
      if (parent && typeof parent.resolveCurrentWeather === 'function') {
        return parent.resolveCurrentWeather({
          seasonName,
          totalMinutes: normalizedTotalMinutes,
          visitedRegionIds: visited
        });
      }
      return {
        name: 'No active weather',
        description: 'Conditions are sheltered from weather effects.',
        seasonName: seasonName || null,
        dynamic: false
      };
    }

    const normalizedSeasonName = typeof seasonName === 'string' ? seasonName.trim().toLowerCase() : '';
    const seasonEntry = weatherConfig.seasonWeather.find(entry =>
      typeof entry?.seasonName === 'string' && entry.seasonName.trim().toLowerCase() === normalizedSeasonName
    ) || weatherConfig.seasonWeather[0] || null;

    if (!seasonEntry || !Array.isArray(seasonEntry.weatherTypes) || !seasonEntry.weatherTypes.length) {
      return {
        name: 'No active weather',
        description: 'Conditions are steady with no notable weather changes.',
        seasonName: seasonName || null,
        dynamic: false
      };
    }

    const currentState = this.#weatherState;
    const stateMatchesSeason = currentState
      && typeof currentState.seasonName === 'string'
      && currentState.seasonName.trim().toLowerCase() === seasonEntry.seasonName.trim().toLowerCase();
    const stateStillValid = stateMatchesSeason
      && Number.isFinite(currentState.nextChangeMinutes)
      && normalizedTotalMinutes < Number(currentState.nextChangeMinutes);

    if (!stateStillValid) {
      const weatherType = this.#pickWeatherTypeForSeason(seasonEntry);
      const duration = weatherType.durationRange.minMinutes === weatherType.durationRange.maxMinutes
        ? weatherType.durationRange.minMinutes
        : weatherType.durationRange.minMinutes
          + (Math.random() * (weatherType.durationRange.maxMinutes - weatherType.durationRange.minMinutes));
      this.#weatherState = Region.#normalizeWeatherState({
        seasonName: seasonEntry.seasonName,
        name: weatherType.name,
        description: weatherType.description,
        durationMinutes: duration,
        nextChangeMinutes: normalizedTotalMinutes + duration
      });
      this.#lastUpdated = new Date().toISOString();
    }

    return {
      name: this.#weatherState.name,
      description: this.#weatherState.description,
      seasonName: this.#weatherState.seasonName,
      dynamic: true
    };
  }

  addLocation(locationId) {
    this.addLocationId(locationId);
  }

  removeLocation(locationId) {
    return this.removeLocationId(locationId);
  }

  toJSON({ includeOwnershipHistory = true } = {}) {
    return {
      id: this.#id,
      name: this.#name,
      description: this.#description,
      shortDescription: this.#shortDescription,
      locationBlueprints: this.locationBlueprints,
      locationIds: this.locationIds,
      entranceLocationId: this.#entranceLocationId,
      parentRegionId: this.#parentRegionId,
      controllingFactionId: this.#controllingFactionId,
      characterOwnership: includeOwnershipHistory ? this.characterOwnership : this.getCharacterOwnershipSummary(),
      dangerModifier: this.#dangerModifier,
      isVehicle: this.isVehicle,
      vehicleInfo: this.vehicleInfo,
      createdAt: this.#createdAt,
      lastUpdated: this.#lastUpdated,
      statusEffects: this.getStatusEffects(),
      averageLevel: this.#averageLevel,
      numImportantNPCs: this.#numImportantNPCs,
      randomEvents: [...this.#randomEvents],
      characterConcepts: [...this.#characterConcepts],
      enemyConcepts: [...this.#enemyConcepts],
      secrets: [...this.#secrets],
      weather: this.weather,
      weatherState: this.weatherState
    };
  }

  get averageLevel() {
    return this.#averageLevel;
  }

  setAverageLevel(level) {
    if (level === undefined) {
      return this.#averageLevel;
    }

    if (level === null || level === '') {
      if (this.#averageLevel !== null) {
        this.#averageLevel = null;
        this.#lastUpdated = new Date().toISOString();
      }
      return this.#averageLevel;
    }

    const numericLevel = Number(level);
    if (!Number.isFinite(numericLevel)) {
      throw new Error('Average level must be a finite number');
    }

    const normalized = Math.max(1, Math.round(numericLevel));
    if (normalized !== this.#averageLevel) {
      this.#averageLevel = normalized;
      this.#lastUpdated = new Date().toISOString();
    }

    return this.#averageLevel;
  }

  #normalizeStatusEffects(effects = []) {
    if (!Array.isArray(effects)) {
      return [];
    }

    const normalized = [];
    for (const entry of effects) {
      if (!entry) continue;

      if (typeof entry === 'string') {
        const description = entry.trim();
        if (!description) continue;
        const id = IdGenerator.next('status', description);
        normalized.push({ id, description, duration: 1 });
        continue;
      }

      if (typeof entry === 'object') {
        const descriptionValue = typeof entry.description === 'string'
          ? entry.description.trim()
          : (typeof entry.text === 'string' ? entry.text.trim() : (typeof entry.name === 'string' ? entry.name.trim() : ''));
        if (!descriptionValue) continue;
        const rawDuration = entry.duration;
        let duration = null;
        if (rawDuration === null || rawDuration === undefined || rawDuration === '') {
          duration = null;
        } else {
          duration = StatusEffect.normalizeDuration(rawDuration);
        }

        const normalizedEntry = {
          id: typeof entry.id === 'string' && entry.id.trim()
            ? entry.id.trim()
            : IdGenerator.next('status', typeof entry.name === 'string' && entry.name.trim() ? entry.name : descriptionValue),
          description: descriptionValue,
          duration
        };
        IdGenerator.register('status', normalizedEntry.id);
        if (Object.prototype.hasOwnProperty.call(entry, 'appliedAt')) {
          normalizedEntry.appliedAt = entry.appliedAt;
        }
        normalized.push(normalizedEntry);
      }
    }

    return normalized;
  }

  getStatusEffects() {
    return this.#statusEffects.map(effect => ({ ...effect }));
  }

  setStatusEffects(effects = []) {
    this.#statusEffects = this.#normalizeStatusEffects(effects);
    this.#lastUpdated = new Date().toISOString();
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
      copyRetained: effect => ({ ...effect }),
      tickEffect: (effect, nextRemainingMinutes) => ({ ...effect, duration: nextRemainingMinutes })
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

  getNPCs() {
    const npcs = [];
    const Location = getLocationModule();
    for (const locId of this.#locationIds) {
      const location = Location.get(locId);
      if (location && Array.isArray(location.npcIds)) {
        for (const npcId of location.npcIds) {
          const npc = Player.get(npcId);
          if (npc) {
            npcs.push(npc);
          }
        }
      }
    }
    return npcs;
  }

  get locations() {
    const locations = [];
    const Location = getLocationModule();
    for (const locId of this.#locationIds) {
      const location = Location.get(locId);
      if (location) {
        locations.push(location);
      }
    }
    return locations;
  }

  /**
   * Returns a Set of unique NPC IDs present in all locations of this region.
   * @returns {Set<string>} Set of NPC IDs
   */
  getNPCIds() {
    const npcIds = new Set();
    const Location = getLocationModule();
    for (const locId of this.#locationIds) {
      const location = Location.get(locId);
      if (location && Array.isArray(location.npcIds)) {
        for (const npcId of location.npcIds) {
          npcIds.add(npcId);
        }
      }
    }
    return npcIds;
  }
}

module.exports = Region;
