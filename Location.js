const CharacterOwnershipState = require('./CharacterOwnershipState.js');
const Player = require('./Player.js');
const Utils = require('./Utils.js');
const StatusEffectList = require('./status_effect_list.js');
const Region = require('./Region.js');
const Globals = require('./Globals.js');
const IdGenerator = require('./IdGenerator.js');
const LocationRegionUtils = require('./location_region_utils.js');
const { assertNewLocationNameAvailable } = require('./LocationCreationNameGuard.js');


/**
 * Location class for AI RPG
 * Represents a game location with description and base level stats
 * Uses ES13 syntax with private fields and modern JavaScript features
 */
class Location {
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
      const error = new Error(`Location ${this.#id} committed, but its context notification failed: ${cause.message}`, { cause });
      error.committedOperationId = pending.input.operationId;
      throw error;
    }
  }

  #commitLocationContextPaths(paths, mutator, { worldVehicle = false } = {}) {
    this.#retryContextNotification();
    if (!Globals.contextPublicationReady || Location.get(this.#id) !== this
      || (worldVehicle && (Globals.location !== this || Globals.region?.isVehicle))) return mutator();
    const version = this.#contextMutationVersion + 1;
    const input = { runtimeGeneration: Globals.getTurnPromptContext().runtimeGeneration,
      operationId: `location:${this.#id}`, operationVersion: String(version),
      changes: worldVehicle ? [{ type: 'entity', projection: 'world', id: 'world',
        set: [{ path: 'vehicle', value: { present: true } }] }] : [{ type: 'entity', projection: 'location', id: this.#id,
        set: paths.map(path => ({ path, value: ['exits', 'statusEffects', 'items', 'npcs'].includes(path)
          ? [] : path === 'visited' ? false : path === 'lastVisitedTime' ? 0 : 'changed' })) }] };
    if (!worldVehicle && this.#vehicleInfo && Globals.location === this && !Globals.region?.isVehicle
      && paths.some(path => path === 'name' || path === 'description')) {
      input.changes.push({ type: 'entity', projection: 'world', id: 'world',
        set: [{ path: 'vehicle', value: { present: true } }] });
    }
    const capture = Globals.captureContextBeforeChange(input);
    let result;
    try { result = mutator(); }
    catch (error) { Globals.releaseContextBeforeChange(capture); throw error; }
    if (worldVehicle && !this.#vehicleInfo) input.changes[0] = {
      type: 'entity', projection: 'world', id: 'world', set: [], remove: ['vehicle']
    };
    this.#contextMutationVersion = version;
    this.#pendingContextNotification = { input, capture };
    this.#retryContextNotification();
    return result;
  }
  // Private fields - encapsulated state
  #id;
  #name;
  #description;
  #shortDescription;
  #baseLevel;
  #dangerLevel;
  #exits;
  #visited;
  #favorite;
  #imageId;
  #imagePrompt;
  #imageVariants;
  #createdAt;
  #lastUpdated;
  #isStub;
  #stubMetadata;
  #hasGeneratedStubs;
  #npcIds;
  #statusEffects;
  #thingIds;
  #generationHints;
  #randomEvents;
  #regionId;
  #controllingFactionId;
  #characterOwnership;
  #vehicleInfo;
  #lastVisitedTime = null; // Minute timestamp of last visit by player
  #characterConcepts = [];
  #enemyConcepts = [];

  static #indexById = new Map();
  static #indexByName = new Map();

  // Static private method for generating unique IDs
  static #generateId(name) {
    return IdGenerator.next('location', name);
  }

  static #normalizeWeatherExposure(value, fieldName = 'Location generationHints.hasWeather') {
    return LocationRegionUtils.normalizeWeatherExposure(value, fieldName);
  }

  static #normalizeDangerLevel(value) {
    const resolved = value === null || value === undefined ? 1 : value;
    if (typeof resolved !== 'number' || !Number.isFinite(resolved) || !Number.isInteger(resolved)) {
      throw new Error('Location dangerLevel must be a finite integer.');
    }
    return resolved;
  }

  static #normalizeStubMetadata(metadata = null) {
    if (metadata === null || metadata === undefined) {
      return null;
    }
    if (typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new Error('Location stubMetadata must be an object or null.');
    }

    const normalized = { ...metadata };
    for (const fieldName of ['hasWeather', 'locationHasWeather']) {
      if (Object.prototype.hasOwnProperty.call(normalized, fieldName)) {
        normalized[fieldName] = Location.#normalizeWeatherExposure(
          normalized[fieldName],
          `Location stubMetadata.${fieldName}`
        );
      }
    }
    return normalized;
  }

  static #normalizeImageVariantEntry(entry, fallbackKey = null) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('Location image variant entries must be objects.');
    }

    const variantKey = typeof entry.variantKey === 'string' && entry.variantKey.trim()
      ? entry.variantKey.trim()
      : (typeof fallbackKey === 'string' && fallbackKey.trim() ? fallbackKey.trim() : '');
    if (!variantKey) {
      throw new Error('Location image variant entry is missing variantKey.');
    }

    const sourceImageId = typeof entry.sourceImageId === 'string' && entry.sourceImageId.trim()
      ? entry.sourceImageId.trim()
      : '';
    if (!sourceImageId) {
      throw new Error(`Location image variant "${variantKey}" is missing sourceImageId.`);
    }

    const normalizeOptionalString = (value, fieldName) => {
      if (value === null || value === undefined) {
        return null;
      }
      if (typeof value !== 'string') {
        throw new Error(`Location image variant "${variantKey}" ${fieldName} must be a string or null.`);
      }
      const trimmed = value.trim();
      return trimmed || null;
    };

    const conditions = entry.conditions === null || entry.conditions === undefined
      ? null
      : (typeof entry.conditions === 'object' && !Array.isArray(entry.conditions)
        ? JSON.parse(JSON.stringify(entry.conditions))
        : null);
    if (entry.conditions !== null && entry.conditions !== undefined && !conditions) {
      throw new Error(`Location image variant "${variantKey}" conditions must be an object or null.`);
    }

    const createdAt = normalizeOptionalString(entry.createdAt, 'createdAt') || new Date().toISOString();
    const updatedAt = normalizeOptionalString(entry.updatedAt, 'updatedAt') || createdAt;

    return {
      variantKey,
      sourceImageId,
      imageId: normalizeOptionalString(entry.imageId, 'imageId'),
      jobId: normalizeOptionalString(entry.jobId, 'jobId'),
      conditions,
      prompt: normalizeOptionalString(entry.prompt, 'prompt'),
      createdAt,
      updatedAt,
      completedAt: normalizeOptionalString(entry.completedAt, 'completedAt')
    };
  }

  static #normalizeImageVariants(imageVariants = null) {
    const variants = new Map();
    if (imageVariants === null || imageVariants === undefined) {
      return variants;
    }

    const entries = imageVariants instanceof Map
      ? Array.from(imageVariants.entries())
      : (typeof imageVariants === 'object' && !Array.isArray(imageVariants)
        ? Object.entries(imageVariants)
        : null);
    if (!entries) {
      throw new Error('Location imageVariants must be an object, Map, or null.');
    }

    for (const [key, entry] of entries) {
      const normalized = Location.#normalizeImageVariantEntry(entry, key);
      variants.set(normalized.variantKey, normalized);
    }
    return variants;
  }

  static #serializeImageVariants(variants) {
    const serialized = {};
    if (!(variants instanceof Map)) {
      return serialized;
    }
    for (const [key, entry] of variants.entries()) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      serialized[key] = JSON.parse(JSON.stringify(entry));
    }
    return serialized;
  }

  static #resolveLocationReference(locationOrId, { fieldName = 'location' } = {}) {
    if (typeof locationOrId === 'string') {
      const trimmedId = locationOrId.trim();
      if (!trimmedId) {
        throw new Error(`${fieldName} must be a non-empty location id or Location instance.`);
      }
      const resolved = Location.get(trimmedId);
      if (!resolved) {
        throw new Error(`${fieldName} "${trimmedId}" was not found.`);
      }
      return resolved;
    }

    if (locationOrId instanceof Location) {
      const resolved = Location.get(locationOrId.id);
      if (!resolved) {
        throw new Error(`${fieldName} "${locationOrId.id}" was not found.`);
      }
      return resolved;
    }

    throw new Error(`${fieldName} must be a non-empty location id or Location instance.`);
  }

  static #resolveExitTravelTimeMinutesForRouting(exit, { sourceLocationId = 'unknown', direction = 'unknown' } = {}) {
    if (!exit || typeof exit !== 'object') {
      throw new Error(`Exit "${direction}" from location "${sourceLocationId}" is invalid.`);
    }

    const numericValue = Number(exit.travelTimeMinutes);
    if (!Number.isFinite(numericValue) || !Number.isInteger(numericValue) || numericValue < 0) {
      throw new Error(
        `Exit "${direction}" from location "${sourceLocationId}" has invalid travelTimeMinutes; expected a non-negative integer.`
      );
    }

    return numericValue;
  }

  static #resolveLocationByExactRegionAndName(regionName, locationName, { fieldName = 'location' } = {}) {
    if (typeof regionName !== 'string' || !regionName.trim()) {
      throw new Error(`${fieldName} regionName must be a non-empty string.`);
    }
    if (typeof locationName !== 'string' || !locationName.trim()) {
      throw new Error(`${fieldName} locationName must be a non-empty string.`);
    }

    const trimmedRegionName = regionName.trim();
    const trimmedLocationName = locationName.trim();
    const resolvedRegion = Region.getByName(trimmedRegionName);
    if (!resolvedRegion) {
      throw new Error(`${fieldName} region "${trimmedRegionName}" was not found.`);
    }

    const matchingLocations = [];
    const locationIds = Array.isArray(resolvedRegion.locationIds) ? resolvedRegion.locationIds : [];
    for (const locationId of locationIds) {
      if (typeof locationId !== 'string' || !locationId.trim()) {
        continue;
      }
      const location = Location.get(locationId.trim());
      if (!location) {
        throw new Error(`${fieldName} region "${trimmedRegionName}" references missing location "${locationId}".`);
      }
      if (typeof location.name !== 'string' || !location.name.trim()) {
        continue;
      }
      if (location.name.trim().toLowerCase() === trimmedLocationName.toLowerCase()) {
        matchingLocations.push(location);
      }
    }

    if (matchingLocations.length === 0) {
      throw new Error(`${fieldName} location "${trimmedLocationName}" was not found in region "${trimmedRegionName}".`);
    }
    if (matchingLocations.length > 1) {
      throw new Error(`${fieldName} location "${trimmedLocationName}" is ambiguous in region "${trimmedRegionName}".`);
    }

    return matchingLocations[0];
  }

  static #routeLocationSummary(location) {
    const locationId = location?.id || null;
    const locationName = typeof location?.name === 'string' && location.name.trim()
      ? location.name.trim()
      : locationId;
    const regionId = typeof location?.regionId === 'string' && location.regionId.trim()
      ? location.regionId.trim()
      : null;
    const region = regionId ? Region.get(regionId) : null;
    const regionName = typeof region?.name === 'string' && region.name.trim()
      ? region.name.trim()
      : regionId;

    return {
      id: locationId,
      name: locationName,
      regionId,
      regionName
    };
  }

  static #routeStepSummary({ fromLocation, toLocation, exit, direction, travelTimeMinutes }) {
    const fromSummary = Location.#routeLocationSummary(fromLocation);
    const toSummary = Location.#routeLocationSummary(toLocation);
    const exitId = typeof exit?.id === 'string' ? exit.id.trim() : '';
    if (!exitId) {
      throw new Error(`Route step "${direction}" from location "${fromSummary.id}" is missing an exit id.`);
    }
    const description = typeof exit.description === 'string' ? exit.description.trim() : '';
    const vehicleType = typeof exit.vehicleType === 'string' && exit.vehicleType.trim()
      ? exit.vehicleType.trim()
      : null;
    return {
      exitId,
      direction,
      description,
      fromLocationId: fromSummary.id,
      fromLocationName: fromSummary.name,
      fromRegionId: fromSummary.regionId,
      fromRegionName: fromSummary.regionName,
      toLocationId: toSummary.id,
      toLocationName: toSummary.name,
      toRegionId: toSummary.regionId,
      toRegionName: toSummary.regionName,
      travelTimeMinutes,
      isVehicle: exit.isVehicle === true,
      vehicleType,
      destinationIsStub: toLocation.isStub === true
    };
  }

  /**
   * Creates a new Location instance
   * @param {Object} options - Location configuration
   * @param {string} options.description - Description of the location
   * @param {number} [options.baseLevel=1] - Base level for the location (defaults to 1)
   * @param {number} [options.dangerLevel=1] - Unbounded stored wild-danger base integer
   * @param {string} [options.id] - Custom ID (if not provided, one will be generated)
   * @param {string} [options.imageId] - Image ID for generated location scene (defaults to null)
   * @param {string} [options.imagePrompt] - Stored final image prompt (defaults to blank)
   */
  constructor({ description, shortDescription = null, baseLevel = 1, dangerLevel = 1, id = null, imageId = null, imagePrompt = '', imageVariants = null, name = null, isStub = false, stubMetadata = null, hasGeneratedStubs = false, statusEffects = [], npcIds = [], thingIds = [], generationHints = null, randomEvents = [], regionId = null, controllingFactionId = null, characterOwnership = undefined, vehicleInfo = null, checkRegionId = true, visited = false, favorite = false, lastVisitedTime = null, characterConcepts = [], enemyConcepts = [] } = {}) {
    const creatingStub = Boolean(isStub);

    if (!creatingStub) {
      if (typeof description !== 'string') {
        throw new Error('Location description is required and must be a string');
      }

      if (typeof baseLevel !== 'number' || baseLevel < 1) {
        throw new Error('Base level must be a positive number');
      }
    }

    if (!regionId || typeof regionId !== 'string') {
      throw new Error('Location initialized without regionId');
    }

    if (controllingFactionId !== null && controllingFactionId !== undefined && typeof controllingFactionId !== 'string') {
      throw new Error('Location controllingFactionId must be a string or null');
    }

    if (shortDescription !== null && shortDescription !== undefined && typeof shortDescription !== 'string') {
      throw new Error('Location shortDescription must be a string or null');
    }

    if (imagePrompt !== null && imagePrompt !== undefined && typeof imagePrompt !== 'string') {
      throw new Error('Location imagePrompt must be a string');
    }

    // Verify region exists
    if (checkRegionId) {
      const region = Region.get(regionId);
      if (!region) {
        console.trace();
        throw new Error('Location initialized with invalid regionId: ' + regionId);
      }
    }

    // Initialize private fields
    this.#characterOwnership = CharacterOwnershipState.reserve(characterOwnership);
    this.#id = id || Location.#generateId(name);
    IdGenerator.register('location', this.#id);
    this.#description = typeof description === 'string' ? description.trim() : null;
    const normalizedShortDescription = typeof shortDescription === 'string' ? shortDescription.trim() : null;
    let resolvedStubMetadata = creatingStub && stubMetadata
      ? Location.#normalizeStubMetadata(stubMetadata)
      : creatingStub ? {} : null;
    let resolvedShortDescription = normalizedShortDescription;
    if (creatingStub && !resolvedShortDescription) {
      const stubShort = typeof resolvedStubMetadata?.stubShortDescription === 'string'
        ? resolvedStubMetadata.stubShortDescription.trim()
        : '';
      const legacyShort = typeof resolvedStubMetadata?.shortDescription === 'string'
        ? resolvedStubMetadata.shortDescription.trim()
        : '';
      resolvedShortDescription = stubShort || legacyShort || null;
    }
    if (creatingStub && resolvedShortDescription) {
      if (!resolvedStubMetadata) {
        resolvedStubMetadata = {};
      }
      if (!resolvedStubMetadata.stubShortDescription || !String(resolvedStubMetadata.stubShortDescription).trim()) {
        resolvedStubMetadata.stubShortDescription = resolvedShortDescription;
      }
      if (!resolvedStubMetadata.shortDescription || !String(resolvedStubMetadata.shortDescription).trim()) {
        resolvedStubMetadata.shortDescription = resolvedShortDescription;
      }
    }
    this.#shortDescription = resolvedShortDescription || null;
    this.#name = name && typeof name === 'string' ? name.trim() : null;
    this.#baseLevel = creatingStub ? (typeof baseLevel === 'number' ? Math.floor(baseLevel) : null) : Math.floor(baseLevel);
    this.#dangerLevel = Location.#normalizeDangerLevel(dangerLevel);
    this.#exits = new Map(); // Map of direction -> LocationExit
    this.#imageId = imageId;
    this.#imagePrompt = typeof imagePrompt === 'string' ? imagePrompt.trim() : '';
    this.#imageVariants = Location.#normalizeImageVariants(imageVariants);
    this.#createdAt = new Date();
    this.#lastUpdated = this.#createdAt;
    this.#isStub = creatingStub;
    this.#regionId = regionId;
    this.#controllingFactionId = typeof controllingFactionId === 'string' && controllingFactionId.trim()
      ? controllingFactionId.trim()
      : null;
    this.#visited = Boolean(visited);
    this.#favorite = Boolean(favorite);
    this.#stubMetadata = resolvedStubMetadata;
    this.#hasGeneratedStubs = Boolean(hasGeneratedStubs);
    this.#npcIds = Array.isArray(npcIds)
      ? [...new Set(npcIds.filter(id => typeof id === 'string'))]
      : [];
    this.#thingIds = Array.isArray(thingIds)
      ? [...new Set(thingIds.filter(id => typeof id === 'string'))]
      : [];
    this.#statusEffects = this.#normalizeStatusEffects(statusEffects);
    this.#generationHints = Location.#normalizeGenerationHints(generationHints);
    this.#randomEvents = Location.#normalizeRandomEvents(randomEvents);
    this.#lastVisitedTime = Number.isFinite(lastVisitedTime) ? lastVisitedTime : null;
    this.#characterConcepts = Array.isArray(characterConcepts) ? [...characterConcepts] : [];
    this.#enemyConcepts = Array.isArray(enemyConcepts) ? [...enemyConcepts] : [];
    this.#vehicleInfo = Location.#normalizeVehicleInfo(vehicleInfo);

    // Index by ID and name if provided
    Location.#indexById.set(this.#id, this);
    if (this.#name) {
      Location.#indexByName.set(this.#name.toLowerCase(), this);
    }

    if (checkRegionId) {
      this.region.addLocation(this.#id);
    }
  }

  static fromXMLSnippet(xmlSnippet, options = {}) {
    return Location.commitParsedSnippet(Location.parseXMLSnippet(xmlSnippet, options));
  }

  /** Parse and validate generated fields without registering a location or changing a stub. */
  static parseXMLSnippet(xmlSnippet, options = {}) {
    const {
      existingLocation = null,
      allowRename = true,
      baseLevelFallback = null,
      relativeLevelBase = null,
      regionId = null,
      requireHasWeather = false,
      requireDangerLevel = false
    } = options || {};

    //console.log('🔍 Parsing XML snippet (length:', xmlSnippet.length, 'chars)');

    const strippedXML = Utils.extractFinalXmlRootBlock(xmlSnippet, 'location');

    const xmlDoc = Utils.parseXmlDocumentStrict(strippedXML, 'text/xml');

    // Check for parsing errors
    const parserError = xmlDoc.getElementsByTagName('parsererror')[0];
    if (parserError) {
      console.error('XML parsing error:', parserError.textContent);
      throw new Error(`XML parsing error: ${parserError.textContent}`);
    }

    // Convert the whole thing to javascript object
    const locationData = {};
    const locationElem = xmlDoc.getElementsByTagName('location')[0];

    if (!locationElem) {
      console.error('No <location> element found in:', strippedXML);
      throw new Error('Invalid XML snippet: missing <location> root element: ' + strippedXML);
    }

    // Populate locationData with the text content of each child element
    const childNodes = Array.from(locationElem.childNodes);
    for (const child of childNodes) {
      // Only process element nodes (nodeType 1)
      // <description> can contain HTML, so we take the full inner XML
      if (child.nodeType === 1) {
        let value = null;
        if (child.tagName === 'description') {
          value = Utils.innerXML(child).trim();
        } else {
          value = child.textContent.trim();
        }

        // Convert numeric fields to numbers
        if (child.tagName === 'dangerLevel') {
          if (!/^[+-]?\d+$/.test(value)) {
            throw new Error('Generated location <dangerLevel> must be an integer from 1 to 5.');
          }
          locationData[child.tagName] = Number(value);
        } else if (child.tagName === 'relativeLevel') {
          locationData[child.tagName] = parseInt(value, 10);
        } else if (child.tagName === 'numItems' || child.tagName === 'numScenery' || child.tagName === 'numNpcs' || child.tagName === 'numHostiles') {
          locationData[child.tagName] = parseInt(value, 10);
        } else if (child.tagName === 'hasWeather') {
          locationData[child.tagName] = Location.#normalizeWeatherExposure(value, 'location.hasWeather');
        } else {
          locationData[child.tagName] = value;
        }
      }
    }

    //console.log('Successfully parsed location data:', locationData);

    const randomEventsNode = locationElem.getElementsByTagName('randomStoryEvents')?.[0] || null;
    const extractedRandomEvents = randomEventsNode
      ? Array.from(randomEventsNode.getElementsByTagName('event'))
        .map(node => (node.textContent || '').trim())
        .filter(Boolean)
      : [];
    const randomEvents = Location.#normalizeRandomEvents(extractedRandomEvents);
    const randomEventsProvided = Boolean(randomEventsNode);
    const directDangerNodes = childNodes.filter(child => child?.nodeType === 1 && child.tagName === 'dangerLevel');
    if (requireDangerLevel && directDangerNodes.length !== 1) {
      throw new Error('Generated location must contain exactly one direct <dangerLevel>.');
    }
    if (directDangerNodes.length > 0
      && (!Number.isInteger(locationData.dangerLevel) || locationData.dangerLevel < 1 || locationData.dangerLevel > 5)) {
      throw new Error('Generated location <dangerLevel> must be an integer from 1 to 5.');
    }

    const stubMetadata = existingLocation?.stubMetadata || {};
    const rawStubDescription = typeof stubMetadata.stubDescription === 'string' && stubMetadata.stubDescription.trim()
      ? stubMetadata.stubDescription.trim()
      : null;
    const stubDescription = rawStubDescription
      || (typeof stubMetadata.blueprintDescription === 'string' && stubMetadata.blueprintDescription.trim()
        ? stubMetadata.blueprintDescription.trim()
        : null)
      || (typeof stubMetadata.shortDescription === 'string' && stubMetadata.shortDescription.trim()
        ? stubMetadata.shortDescription.trim()
        : null)
      || (typeof existingLocation?.description === 'string' && existingLocation.description.trim()
        ? existingLocation.description.trim()
        : null)
      || (typeof existingLocation?.shortDescription === 'string' && existingLocation.shortDescription.trim()
        ? existingLocation.shortDescription.trim()
        : null);
    const stubShortDescription = (() => {
      if (typeof stubMetadata.stubShortDescription === 'string' && stubMetadata.stubShortDescription.trim()) {
        return stubMetadata.stubShortDescription.trim();
      }
      if (rawStubDescription) {
        const candidate = typeof stubMetadata.shortDescription === 'string' ? stubMetadata.shortDescription.trim() : '';
        if (candidate) {
          return candidate;
        }
        const fallback = typeof existingLocation?.shortDescription === 'string' ? existingLocation.shortDescription.trim() : '';
        if (fallback) {
          return fallback;
        }
      }
      return null;
    })();
    const stubRelativeLevel = Number.isFinite(stubMetadata.relativeLevel) ? stubMetadata.relativeLevel : null;
    const stubBaseLevel = Number.isFinite(existingLocation?.baseLevel)
      ? existingLocation.baseLevel
      : (Number.isFinite(stubMetadata.computedBaseLevel) ? stubMetadata.computedBaseLevel : null);
    const stubNumNpcs = existingLocation?.generationHints?.numNpcs ?? stubMetadata.numNpcs ?? null;
    const stubNumHostiles = existingLocation?.generationHints?.numHostiles ?? stubMetadata.numHostiles ?? null;

    const normalizeAuthoritativeText = (value) => {
      if (typeof value !== 'string') {
        return '';
      }
      return value.replace(/\s+/g, ' ').trim();
    };

    const enforceAuthoritativeText = (fieldLabel, stubValue) => {
      if (!stubValue) {
        return;
      }
      const aiValue = typeof locationData[fieldLabel] === 'string'
        ? locationData[fieldLabel].trim()
        : '';
      const normalizedAi = normalizeAuthoritativeText(aiValue);
      const normalizedStub = normalizeAuthoritativeText(stubValue);
      if (aiValue && normalizedAi !== normalizedStub) {
        if (normalizedAi.startsWith(normalizedStub)) {
          console.warn(`Stub expansion expanded ${fieldLabel}; accepting AI text.`);
          locationData[fieldLabel] = aiValue;
          return;
        }
        console.warn(`Stub expansion returned ${fieldLabel} "${aiValue}" but stub requires "${stubValue}". Using stub value.`);
      }
      locationData[fieldLabel] = stubValue;
    };

    const enforceAuthoritativeNumber = (fieldLabel, stubValue) => {
      if (!Number.isFinite(stubValue)) {
        return;
      }
      const aiValue = Number.isFinite(locationData[fieldLabel]) ? locationData[fieldLabel] : null;
      if (Number.isFinite(aiValue) && aiValue !== stubValue) {
        console.warn(`Stub expansion returned ${fieldLabel} ${aiValue} but stub requires ${stubValue}. Using stub value.`);
      }
      locationData[fieldLabel] = stubValue;
    };

    if (existingLocation) {
      enforceAuthoritativeText('shortDescription', stubShortDescription);
      enforceAuthoritativeText('description', stubDescription);
      enforceAuthoritativeNumber('relativeLevel', stubRelativeLevel);
      enforceAuthoritativeNumber('baseLevel', stubBaseLevel);
      enforceAuthoritativeNumber('numNpcs', stubNumNpcs);
      enforceAuthoritativeNumber('numHostiles', stubNumHostiles);
    }

    const parsedShortDescription = typeof locationData.shortDescription === 'string'
      ? locationData.shortDescription.trim()
      : '';
    const hasShortDescription = Boolean(parsedShortDescription);
    if (!hasShortDescription) {
      const locationName = locationData.name
        || existingLocation?.name
        || existingLocation?.id
        || 'unknown';
      console.warn(`[Location.fromXMLSnippet] Missing <shortDescription> for location "${locationName}".`);
    }

    if (existingLocation) {
      if (!locationData.description || typeof locationData.description !== 'string') {
        console.log('Stub expansion missing description in AI response');
        const fallbackDescription = existingLocation.description
          || existingLocation.stubMetadata?.shortDescription
          || existingLocation.name
          || 'No description available.';
        locationData.description = fallbackDescription;
      }

      let parsedBaseLevel = typeof locationData.baseLevel === 'number' && !Number.isNaN(locationData.baseLevel)
        ? locationData.baseLevel
        : null;

      const parsedRelativeLevel = Number.isFinite(locationData.relativeLevel)
        ? locationData.relativeLevel
        : Number.isFinite(parseInt(locationData.relativeLevel, 10))
          ? parseInt(locationData.relativeLevel, 10)
          : null;

      if (!parsedBaseLevel) {
        if (Number.isFinite(parsedRelativeLevel)) {
          const baseReference = Number.isFinite(relativeLevelBase)
            ? relativeLevelBase
            : (Number.isFinite(existingLocation?.baseLevel) ? existingLocation.baseLevel : Number.isFinite(baseLevelFallback) ? baseLevelFallback : 1);
          parsedBaseLevel = Math.round(baseReference + parsedRelativeLevel);
        } else if (Number.isFinite(existingLocation?.baseLevel)) {
          parsedBaseLevel = existingLocation.baseLevel;
        } else if (Number.isFinite(baseLevelFallback)) {
          parsedBaseLevel = baseLevelFallback;
        }
      }

      parsedBaseLevel = Math.max(1, Math.round(parsedBaseLevel || 1));

      if (!parsedBaseLevel) {
        throw new Error('Stub expansion missing valid base level in AI response');
      }

      const existingHints = existingLocation?.generationHints || {};
      const stubHints = existingLocation?.stubMetadata || {};
      const resolveHint = (...values) => {
        for (const value of values) {
          if (value === null || value === undefined || value === '') {
            continue;
          }
          const numeric = Number(value);
          if (Number.isFinite(numeric)) {
            return numeric;
          }
        }
        return null;
      };
      const resolveHintPreserveExisting = (parsedValue, existingValue, stubValue) => {
        const preserved = resolveHint(existingValue, stubValue);
        if (preserved !== null) {
          return preserved;
        }
        return resolveHint(parsedValue);
      };
      const resolveWeatherExposureHint = (...values) => {
        for (const value of values) {
          const normalized = Location.#normalizeWeatherExposure(value, 'location.hasWeather');
          if (normalized !== null) {
            return normalized;
          }
        }
        return null;
      };

      const promotionData = {
        description: locationData.description,
        shortDescription: hasShortDescription ? parsedShortDescription : undefined,
        baseLevel: parsedBaseLevel,
        dangerLevel: locationData.dangerLevel,
        generationHints: {
          numItems: resolveHint(locationData.numItems, existingHints.numItems, stubHints.numItems),
          numScenery: resolveHint(locationData.numScenery, existingHints.numScenery, stubHints.numScenery),
          numNpcs: resolveHintPreserveExisting(locationData.numNpcs, existingHints.numNpcs, stubHints.numNpcs),
          numHostiles: resolveHintPreserveExisting(locationData.numHostiles, existingHints.numHostiles, stubHints.numHostiles),
          hasWeather: resolveWeatherExposureHint(locationData.hasWeather, existingHints.hasWeather, stubHints.hasWeather, stubHints.locationHasWeather)
        },
        randomEvents: randomEventsProvided ? randomEvents : undefined,
        npcIds: existingLocation.npcIds,
        thingIds: existingLocation.thingIds
      };
      if (requireHasWeather && promotionData.generationHints.hasWeather === null) {
        const locationName = locationData.name || existingLocation.name || existingLocation.id || 'unknown';
        throw new Error(`Generated location "${locationName}" is missing required <hasWeather>.`);
      }

      if (allowRename && locationData.name) {
        promotionData.name = locationData.name;
      }

      promotionData.generationHints = Location.#normalizeGenerationHints(promotionData.generationHints);
      return { existingLocation, data: promotionData, randomEventsProvided };
    }

    let baseLevel = typeof locationData.baseLevel === 'number' && !Number.isNaN(locationData.baseLevel)
      ? locationData.baseLevel
      : null;

    const parsedRelativeLevel = Number.isFinite(locationData.relativeLevel)
      ? locationData.relativeLevel
      : Number.isFinite(parseInt(locationData.relativeLevel, 10))
        ? parseInt(locationData.relativeLevel, 10)
        : null;

    if (!baseLevel) {
      if (Number.isFinite(parsedRelativeLevel)) {
        const baseReference = Number.isFinite(relativeLevelBase)
          ? relativeLevelBase
          : Number.isFinite(baseLevelFallback)
            ? baseLevelFallback
            : 1;
        baseLevel = baseReference + parsedRelativeLevel;
      } else if (Number.isFinite(baseLevelFallback)) {
        baseLevel = baseLevelFallback;
      } else {
        baseLevel = 1;
      }
    }

    baseLevel = Math.max(1, Math.round(baseLevel));

    if (requireHasWeather && !locationData.hasWeather) {
      const locationName = locationData.name || 'unknown';
      throw new Error(`Generated location "${locationName}" is missing required <hasWeather>.`);
    }

    const data = {
      description: locationData.description,
      shortDescription: hasShortDescription ? parsedShortDescription : null,
      baseLevel,
      dangerLevel: Number.isInteger(locationData.dangerLevel) ? locationData.dangerLevel : 1,
      name: locationData.name,
      regionId: regionId,
      generationHints: {
        numItems: locationData.numItems,
        numScenery: locationData.numScenery,
        numNpcs: locationData.numNpcs,
        numHostiles: locationData.numHostiles,
        hasWeather: locationData.hasWeather || null
      },
      randomEvents
    };
    if (typeof data.description !== 'string') throw new Error('Location description is required and must be a string');
    if (!regionId || typeof regionId !== 'string' || !Region.get(regionId)) throw new Error('Location initialized with invalid regionId: ' + regionId);
    data.generationHints = Location.#normalizeGenerationHints(data.generationHints);
    assertNewLocationNameAvailable(data.name);
    return { existingLocation: null, data, randomEventsProvided };
  }

  /** Apply only an already validated parse, retaining existing stub identity. */
  static commitParsedSnippet({ existingLocation, data, randomEventsProvided }) {
    if (!existingLocation) {
      assertNewLocationNameAvailable(data.name);
      return new Location(data);
    }
    if (existingLocation.isStub) {
      existingLocation.promoteFromStub(data);
    } else {
      if (data.name) existingLocation.name = data.name;
      existingLocation.description = data.description;
      if (data.shortDescription !== undefined) existingLocation.shortDescription = data.shortDescription;
      existingLocation.baseLevel = data.baseLevel;
      if (Number.isInteger(data.dangerLevel)) existingLocation.dangerLevel = data.dangerLevel;
    }
    if (randomEventsProvided) existingLocation.randomEvents = data.randomEvents;
    return existingLocation;
  }

  get regionId() {
    return this.#regionId;
  }

  set regionId(newRegionId) {
    if (!newRegionId || typeof newRegionId !== 'string') {
      throw new Error('Region ID must be a non-empty string');
    }
    const normalizedRegionId = newRegionId.trim();
    if (!normalizedRegionId) {
      throw new Error('Region ID must be a non-empty string');
    }

    const nextRegion = Region.get(normalizedRegionId);
    if (!nextRegion) {
      throw new Error('Invalid region ID: ' + normalizedRegionId);
    }

    const currentRegionId = typeof this.#regionId === 'string' ? this.#regionId.trim() : '';
    if (currentRegionId && currentRegionId !== normalizedRegionId) {
      const currentRegion = Region.get(currentRegionId);
      if (!currentRegion) {
        console.warn(
          `Location "${this.#name || this.#id}" is leaving missing region "${currentRegionId}" `
          + `during reassignment to "${normalizedRegionId}".`
        );
      } else {
        if (typeof currentRegion.removeLocationId !== 'function') {
          throw new Error(`Region "${currentRegionId}" cannot remove location membership.`);
        }
        currentRegion.removeLocationId(this.#id);
      }
    }

    this.#regionId = normalizedRegionId;
    if (this.#stubMetadata && typeof this.#stubMetadata === 'object' && !Array.isArray(this.#stubMetadata)) {
      this.#stubMetadata.regionId = normalizedRegionId;
    }
    if (typeof nextRegion.addLocationId !== 'function') {
      throw new Error(`Region "${normalizedRegionId}" cannot add location membership.`);
    }
    nextRegion.addLocationId(this.#id);
    this.#lastUpdated = new Date();
  }

  setStubRegionId(newRegionId, { requireLiveRegion = false } = {}) {
    if (!this.#isStub) {
      throw new Error('setStubRegionId can only be used for stub locations');
    }
    if (!newRegionId || typeof newRegionId !== 'string') {
      throw new Error('Stub region ID must be a non-empty string');
    }
    const normalizedRegionId = newRegionId.trim();
    if (!normalizedRegionId) {
      throw new Error('Stub region ID must be a non-empty string');
    }

    const nextRegion = Region.get(normalizedRegionId);
    if (requireLiveRegion && !nextRegion) {
      throw new Error('Invalid stub region ID: ' + normalizedRegionId);
    }

    const currentRegionId = typeof this.#regionId === 'string' ? this.#regionId.trim() : '';
    if (currentRegionId && currentRegionId !== normalizedRegionId) {
      const currentRegion = Region.get(currentRegionId);
      if (currentRegion && typeof currentRegion.removeLocationId === 'function') {
        currentRegion.removeLocationId(this.#id);
      }
    }

    this.#regionId = normalizedRegionId;
    if (!this.#stubMetadata || typeof this.#stubMetadata !== 'object' || Array.isArray(this.#stubMetadata)) {
      this.#stubMetadata = {};
    }
    this.#stubMetadata.regionId = normalizedRegionId;
    if (!this.#stubMetadata.isRegionEntryStub && this.#stubMetadata.targetRegionId) {
      delete this.#stubMetadata.targetRegionId;
    }
    if (nextRegion) {
      if (typeof nextRegion.addLocationId !== 'function') {
        throw new Error(`Region "${normalizedRegionId}" cannot add location membership.`);
      }
      nextRegion.addLocationId(this.#id);
    }
    this.#lastUpdated = new Date();
  }

  get region() {
    return Region.get(this.#regionId) || null;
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

  set controllingFactionId(value) {
    if (value === null || value === undefined || value === '') {
      if (this.#controllingFactionId !== null) {
        this.#controllingFactionId = null;
        this.#lastUpdated = new Date();
      }
      return;
    }
    if (typeof value !== 'string') {
      throw new Error('Location controllingFactionId must be a string or null.');
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('Location controllingFactionId must be a non-empty string or null.');
    }
    this.#controllingFactionId = trimmed;
    this.#lastUpdated = new Date();
  }

  restoreSavedTimestamps({ createdAt, lastUpdated }) {
    for (const [field, value] of Object.entries({ createdAt, lastUpdated })) {
      if (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value))) throw new Error(`Location ${this.#id}.${field} must be a valid saved timestamp.`);
    }
    this.#createdAt = new Date(createdAt);
    this.#lastUpdated = new Date(lastUpdated);
  }

  static get(locationId) {
    if (!locationId || typeof locationId !== 'string') {
      return null;
    }
    return Location.#indexById.get(locationId) || null;
  }

  // Alias for consistency
  static getById(id) {
    return Location.get(id);
  }

  // Alias for consistency
  static getByName(name) {
    return Location.findByName(name);
  }

  static get indexById() {
    return new Map(Location.#indexById);
  }

  static get indexByName() {
    return new Map(Location.#indexByName);
  }

  static getAll() {
    return Array.from(Location.#indexById.values());
  }

  static clear() {
    Location.#indexById.clear();
    Location.#indexByName.clear();
  }

  static findShortestTravelTimeMinutes(startLocationOrId, endLocationOrId, options = {}) {
    const route = Location.findShortestTravelRoute(startLocationOrId, endLocationOrId, options);
    return route ? route.travelTimeMinutes : null;
  }

  static findShortestTravelRoute(startLocationOrId, endLocationOrId, {
    canTraverseExit = null,
    canExpandLocation = null
  } = {}) {
    if (canTraverseExit !== null && typeof canTraverseExit !== 'function') {
      throw new TypeError('findShortestTravelRoute canTraverseExit must be a function or null.');
    }
    if (canExpandLocation !== null && typeof canExpandLocation !== 'function') {
      throw new TypeError('findShortestTravelRoute canExpandLocation must be a function or null.');
    }
    const startLocation = Location.#resolveLocationReference(startLocationOrId, { fieldName: 'startLocation' });
    const endLocation = Location.#resolveLocationReference(endLocationOrId, { fieldName: 'endLocation' });

    if (startLocation.id === endLocation.id) {
      return {
        origin: Location.#routeLocationSummary(startLocation),
        destination: Location.#routeLocationSummary(endLocation),
        travelTimeMinutes: 0,
        steps: []
      };
    }

    const distances = new Map([[startLocation.id, 0]]);
    const previousSteps = new Map();
    const visited = new Set();

    while (true) {
      let currentLocationId = null;
      let currentDistance = Infinity;

      for (const [locationId, distance] of distances.entries()) {
        if (visited.has(locationId)) {
          continue;
        }
        if (distance < currentDistance) {
          currentDistance = distance;
          currentLocationId = locationId;
        }
      }

      if (currentLocationId === null) {
        return null;
      }

      if (currentLocationId === endLocation.id) {
        const steps = [];
        let cursorLocationId = endLocation.id;

        while (cursorLocationId !== startLocation.id) {
          const previousStep = previousSteps.get(cursorLocationId);
          if (!previousStep) {
            throw new Error(`Route resolution reached "${endLocation.id}" without a complete predecessor chain.`);
          }
          const fromLocation = Location.get(previousStep.fromLocationId);
          const toLocation = Location.get(cursorLocationId);
          if (!fromLocation || !toLocation) {
            throw new Error('Route resolution predecessor chain references a missing location.');
          }
          steps.push(Location.#routeStepSummary({
            fromLocation,
            toLocation,
            exit: previousStep.exit,
            direction: previousStep.direction,
            travelTimeMinutes: previousStep.travelTimeMinutes
          }));
          cursorLocationId = previousStep.fromLocationId;
        }

        steps.reverse();
        return {
          origin: Location.#routeLocationSummary(startLocation),
          destination: Location.#routeLocationSummary(endLocation),
          travelTimeMinutes: currentDistance,
          steps
        };
      }

      visited.add(currentLocationId);
      const currentLocation = Location.get(currentLocationId);
      if (!currentLocation) {
        throw new Error(`Location "${currentLocationId}" disappeared during route resolution.`);
      }
      if (canExpandLocation && canExpandLocation(currentLocation, {
        startLocation,
        endLocation,
        currentDistance
      }) !== true) {
        continue;
      }

      for (const direction of currentLocation.getAvailableDirections()) {
        const exit = currentLocation.getExit(direction);
        if (!exit) {
          throw new Error(`Location "${currentLocation.id}" reported an exit direction "${direction}" with no exit object.`);
        }
        if (exit.hiddenFromPlayer === true) {
          continue;
        }

        const destinationId = typeof exit.destination === 'string' ? exit.destination.trim() : '';
        if (!destinationId) {
          throw new Error(`Exit "${direction}" from location "${currentLocation.id}" is missing a destination id.`);
        }

        const destinationLocation = Location.get(destinationId);
        if (!destinationLocation) {
          throw new Error(
            `Exit "${direction}" from location "${currentLocation.id}" points to missing destination "${destinationId}".`
          );
        }

        if (canTraverseExit && canTraverseExit(exit, {
          direction,
          sourceLocation: currentLocation,
          destinationLocation,
          startLocation,
          endLocation
        }) !== true) {
          continue;
        }

        const edgeWeight = Location.#resolveExitTravelTimeMinutesForRouting(exit, {
          sourceLocationId: currentLocation.id,
          direction
        });
        const candidateDistance = currentDistance + edgeWeight;
        const knownDistance = distances.get(destinationId);

        if (knownDistance === undefined || candidateDistance < knownDistance) {
          distances.set(destinationId, candidateDistance);
          previousSteps.set(destinationId, {
            fromLocationId: currentLocation.id,
            direction,
            travelTimeMinutes: edgeWeight,
            exit
          });
        }
      }
    }
  }

  static findShortestTravelTimeMinutesByRegionAndLocationNames(
    startRegionName,
    startLocationName,
    endRegionName,
    endLocationName
  ) {
    const startLocation = Location.#resolveLocationByExactRegionAndName(
      startRegionName,
      startLocationName,
      { fieldName: 'startLocation' }
    );
    const endLocation = Location.#resolveLocationByExactRegionAndName(
      endRegionName,
      endLocationName,
      { fieldName: 'endLocation' }
    );

    return Location.findShortestTravelTimeMinutes(startLocation, endLocation);
  }

  static findShortestTravelRouteByRegionAndLocationNames(
    startRegionName,
    startLocationName,
    endRegionName,
    endLocationName
  ) {
    const startLocation = Location.#resolveLocationByExactRegionAndName(
      startRegionName,
      startLocationName,
      { fieldName: 'startLocation' }
    );
    const endLocation = Location.#resolveLocationByExactRegionAndName(
      endRegionName,
      endLocationName,
      { fieldName: 'endLocation' }
    );

    return Location.findShortestTravelRoute(startLocation, endLocation);
  }

  /**
   * Remove a location from internal id/name indices.
   * Useful when deleting stubs so stale lookups do not linger.
   */
  static removeFromIndex(locationOrId) {
    if (!locationOrId) {
      return;
    }
    const id = typeof locationOrId === 'string' ? locationOrId : locationOrId.id;
    if (id) {
      Location.#indexById.delete(id);
    }
    const name = typeof locationOrId === 'object' ? locationOrId.name : null;
    if (name && typeof name === 'string') {
      Location.#indexByName.delete(name.toLowerCase());
    }
  }

  static findByName(name) {
    if (!name || typeof name !== 'string') {
      return null;
    }
    return Location.#indexByName.get(name.toLowerCase()) || null;
  }

  // Getters for accessing private fields
  get id() {
    return this.#id;
  }

  get name() {
    return this.#name;
  }

  set lastVisitedTime(value) {
    if (value === null || value === undefined) {
      this.#lastVisitedTime = null;
      this.#lastUpdated = new Date();
      return;
    }
    const num = LocationRegionUtils.coerceLastVisitedTime(value, 'Location');
    this.#lastVisitedTime = num;
    this.region.lastVisitedTime = num;
    this.#lastUpdated = new Date();
  }

  get lastVisitedTime() {
    return this.#lastVisitedTime;
  }

  minutesSinceLastVisit(currentTime = null) {
    return LocationRegionUtils.minutesSinceLastVisit(this.#lastVisitedTime, currentTime, 'Location');
  }

  get description() {
    return this.#description;
  }

  get shortDescription() {
    return this.#shortDescription;
  }

  get baseLevel() {
    return this.#baseLevel;
  }

  get dangerLevel() {
    return this.#dangerLevel;
  }

  get exits() {
    // Return a copy to prevent external modification
    return new Map(this.#exits);
  }

  get visited() {
    return this.#visited;
  }

  get favorite() {
    return this.#favorite;
  }

  get isFavorite() {
    return this.#favorite;
  }

  get createdAt() {
    return new Date(this.#createdAt);
  }

  get imageId() {
    return this.#imageId;
  }

  get imagePrompt() {
    return this.#imagePrompt;
  }

  get imageVariants() {
    return Location.#serializeImageVariants(this.#imageVariants);
  }

  getImageVariant(variantKey) {
    const normalizedKey = typeof variantKey === 'string' ? variantKey.trim() : '';
    if (!normalizedKey) {
      return null;
    }
    const entry = this.#imageVariants.get(normalizedKey) || null;
    return entry ? JSON.parse(JSON.stringify(entry)) : null;
  }

  setImageVariant(variantKey, entry) {
    const normalizedKey = typeof variantKey === 'string' ? variantKey.trim() : '';
    if (!normalizedKey) {
      throw new Error('Location image variant key must be a non-empty string.');
    }
    const normalizedEntry = Location.#normalizeImageVariantEntry({
      ...(entry || {}),
      variantKey: entry?.variantKey || normalizedKey
    }, normalizedKey);
    if (normalizedEntry.variantKey !== normalizedKey) {
      throw new Error(`Location image variant key mismatch: expected "${normalizedKey}", got "${normalizedEntry.variantKey}".`);
    }
    this.#imageVariants.set(normalizedKey, normalizedEntry);
    this.#lastUpdated = new Date();
    return JSON.parse(JSON.stringify(normalizedEntry));
  }

  removeImageVariant(variantKey) {
    const normalizedKey = typeof variantKey === 'string' ? variantKey.trim() : '';
    if (!normalizedKey) {
      return null;
    }
    const existing = this.#imageVariants.get(normalizedKey) || null;
    if (!existing) {
      return null;
    }
    this.#imageVariants.delete(normalizedKey);
    this.#lastUpdated = new Date();
    return JSON.parse(JSON.stringify(existing));
  }

  clearImageVariants({ sourceImageId = null } = {}) {
    const sourceFilter = typeof sourceImageId === 'string' && sourceImageId.trim()
      ? sourceImageId.trim()
      : null;
    const removed = [];
    for (const [key, entry] of this.#imageVariants.entries()) {
      if (sourceFilter && entry?.sourceImageId !== sourceFilter) {
        continue;
      }
      removed.push(JSON.parse(JSON.stringify(entry)));
      this.#imageVariants.delete(key);
    }
    if (removed.length) {
      this.#lastUpdated = new Date();
    }
    return removed;
  }

  get lastUpdated() {
    return new Date(this.#lastUpdated);
  }

  // Setters for modifying private fields

  set name(newName) {
    if (newName !== null && typeof newName !== 'string') {
      throw new Error('Name must be a string or null');
    }

    this.#commitLocationContextPaths(['name'], () => {
      if (this.#name) Location.#indexByName.delete(this.#name.toLowerCase());
      this.#name = newName ? newName.trim() : null;
      if (this.#name) Location.#indexByName.set(this.#name.toLowerCase(), this);
      this.#lastUpdated = new Date();
    });
  }

  set description(newDescription) {
    const normalized = newDescription.trim();
    this.#commitLocationContextPaths(['description'], () => {
      this.#description = normalized;
      this.#lastUpdated = new Date();
    });
  }

  set shortDescription(newShortDescription) {
    if (newShortDescription === null || newShortDescription === undefined) {
      this.#shortDescription = null;
      this.#lastUpdated = new Date();
      if (Globals.contextPublicationReady && Location.get(this.#id) === this) {
        Globals.notifyContextSummaryFinalized('location', this.#id);
      }
      return;
    }
    if (typeof newShortDescription !== 'string') {
      throw new Error('Location shortDescription must be a string or null');
    }
    const trimmed = newShortDescription.trim();
    this.#shortDescription = trimmed || null;
    this.#lastUpdated = new Date();
    if (Globals.contextPublicationReady && Location.get(this.#id) === this) {
      Globals.notifyContextSummaryFinalized('location', this.#id);
    }
  }

  set imageId(newImageId) {
    if (newImageId !== null && typeof newImageId !== 'string') {
      throw new Error('Image ID must be a string or null');
    }
    this.#imageId = newImageId;
    this.#lastUpdated = new Date();
  }

  set imagePrompt(newImagePrompt) {
    if (typeof newImagePrompt !== 'string') {
      throw new Error('Location imagePrompt must be a string');
    }
    this.#imagePrompt = newImagePrompt.trim();
    this.#lastUpdated = new Date();
  }

  set baseLevel(newLevel) {
    if (typeof newLevel !== 'number' || newLevel < 1) {
      throw new Error('Base level must be a positive number');
    }
    this.#baseLevel = Math.floor(newLevel);
    this.#lastUpdated = new Date();
  }

  set dangerLevel(newLevel) {
    this.#dangerLevel = Location.#normalizeDangerLevel(newLevel);
    this.#lastUpdated = new Date();
  }

  set visited(value) {
    this.#visited = Boolean(value);
    this.#lastUpdated = new Date();
  }

  set favorite(value) {
    this.#favorite = Boolean(value);
    this.#lastUpdated = new Date();
  }

  markVisited(visitedAt = undefined) {
    this.#visited = true;

    let resolvedVisitedAt = visitedAt;
    if (resolvedVisitedAt === undefined) {
      resolvedVisitedAt = Globals?.elapsedTime;
    }

    if (resolvedVisitedAt !== null && resolvedVisitedAt !== undefined) {
      this.lastVisitedTime = resolvedVisitedAt;
      return;
    }

    this.#lastUpdated = new Date();
  }

  get isStub() {
    return this.#isStub;
  }

  get isVehicle() {
    return this.#vehicleInfo !== null;
  }

  get vehicleInfo() {
    return this.#vehicleInfo ? this.#vehicleInfo.toJSON() : null;
  }

  set vehicleInfo(value) {
    this.#commitLocationContextPaths([], () => {
      this.#vehicleInfo = Location.#normalizeVehicleInfo(value);
      this.#lastUpdated = new Date();
    }, { worldVehicle: true });
  }

  get stubMetadata() {
    return this.#stubMetadata ? { ...this.#stubMetadata } : null;
  }

  set stubMetadata(metadata) {
    this.#stubMetadata = metadata ? Location.#normalizeStubMetadata(metadata) : null;
    this.#lastUpdated = new Date();
  }

  get hasGeneratedStubs() {
    return this.#hasGeneratedStubs;
  }

  set hasGeneratedStubs(value) {
    this.#hasGeneratedStubs = Boolean(value);
  }

  promoteFromStub({ name, description, shortDescription, baseLevel, dangerLevel, imageId, generationHints, randomEvents, npcIds, thingIds } = {}) {
    if (typeof description !== 'string') {
      throw new Error('Promoting stub requires a description string');
    }

    if (typeof baseLevel !== 'number' || baseLevel < 1) {
      throw new Error('Promoting stub requires a positive base level');
    }

    if (name && typeof name === 'string' && name.trim() && name.trim() !== this.#name) {
      this.name = name.trim();
    }

    this.description = description;
    if (typeof shortDescription === 'string' && shortDescription.trim()) {
      this.shortDescription = shortDescription.trim();
    }
    this.baseLevel = baseLevel;
    if (dangerLevel !== undefined) {
      this.dangerLevel = dangerLevel;
    }
    if (imageId !== undefined) {
      this.imageId = imageId;
    }
    if (generationHints !== undefined) {
      this.generationHints = generationHints;
    }
    if (randomEvents !== undefined) {
      this.randomEvents = randomEvents;
    }
    this.#isStub = false;
    this.#stubMetadata = null;
    this.#hasGeneratedStubs = false;
    this.setNpcIds(npcIds);
    this.setThingIds(thingIds);
  }

  get generationHints() {
    if (!this.#generationHints) {
      return {
        numItems: null,
        numScenery: null,
        numNpcs: null,
        numHostiles: null,
        hasWeather: null
      };
    }
    return { ...this.#generationHints };
  }

  set generationHints(hints) {
    this.#generationHints = Location.#normalizeGenerationHints(hints);
    this.#lastUpdated = new Date();
  }

  markStubsGenerated() {
    this.#hasGeneratedStubs = true;
    this.#lastUpdated = new Date();
  }

  resetStubGeneration() {
    this.#hasGeneratedStubs = false;
    this.#lastUpdated = new Date();
  }

  /**
   * Add an exit to this location
   * @param {string} direction - Direction of the exit (e.g., 'north', 'south', 'up', 'down')
   * @param {LocationExit} exit - The LocationExit instance
   */
  addExit(direction, exit) {
    if (!direction || typeof direction !== 'string') {
      throw new Error('Direction must be a non-empty string');
    }

    // Check if exit has the required interface (duck typing)
    if (!exit || typeof exit.destination !== 'string') {
      throw new Error('Exit must have a destination property');
    }

    this.#commitLocationContextPaths(['exits'], () => {
      this.#exits.set(direction.toLowerCase().trim(), exit);
      this.#lastUpdated = new Date();
    });
  }

  /**
   * Remove an exit from this location
   * @param {string} direction - Direction of the exit to remove
   * @returns {boolean} - True if exit was removed, false if it didn't exist
   */
  removeExit(direction) {
    this.#retryContextNotification();
    if (!direction || typeof direction !== 'string') {
      return false;
    }
    if (!this.#exits.has(direction.toLowerCase().trim())) return false;
    return this.#commitLocationContextPaths(['exits'], () => this.#exits.delete(direction.toLowerCase().trim()));
  }

  /**
   * Get an exit in a specific direction
   * @param {string} direction - Direction to check
   * @returns {LocationExit|null} - The exit or null if none exists
   */
  getExit(direction) {
    if (!direction || typeof direction !== 'string') {
      return null;
    }
    return this.#exits.get(direction.toLowerCase().trim()) || null;
  }

  /**
   * Get all available directions from this location
   * @returns {string[]} - Array of direction strings
   */
  getAvailableDirections() {
    return Array.from(this.#exits.keys());
  }

  /**
   * Check if an exit exists in a given direction
   * @param {string} direction - Direction to check
   * @returns {boolean} - True if exit exists
   */
  hasExit(direction) {
    if (!direction || typeof direction !== 'string') {
      return false;
    }
    return this.#exits.has(direction.toLowerCase().trim());
  }

  /**
   * Clear all exits from this location
   */
  clearExits() {
    this.#retryContextNotification();
    if (!this.#exits.size) return;
    this.#commitLocationContextPaths(['exits'], () => {
      this.#exits.clear();
      this.#lastUpdated = new Date();
    });
  }

  /**
   * Get a summary of the location
   * @returns {Object} - Location summary object
   */
  getSummary() {
    return {
      id: this.#id,
      name: this.#name,
      description: this.#description,
      shortDescription: this.#shortDescription,
      baseLevel: this.#baseLevel,
      dangerLevel: this.#dangerLevel,
      visited: this.#visited,
      favorite: this.#favorite,
      lastVisitedTime: this.#lastVisitedTime,
      imageId: this.#imageId,
      imagePrompt: this.#imagePrompt,
      imageVariants: this.imageVariants,
      regionId: this.#regionId,
      controllingFactionId: this.#controllingFactionId,
      characterOwnership: this.characterOwnership,
      isVehicle: this.isVehicle,
      vehicleInfo: this.vehicleInfo,
      exitCount: this.#exits.size,
      availableDirections: this.getAvailableDirections(),
      createdAt: this.#createdAt.toISOString(),
      lastUpdated: this.#lastUpdated.toISOString(),
      isStub: this.#isStub,
      hasGeneratedStubs: this.#hasGeneratedStubs,
      stubMetadata: this.#stubMetadata ? { ...this.#stubMetadata } : null,
      npcIds: [...this.#npcIds],
      thingIds: [...this.#thingIds],
      statusEffects: this.getStatusEffects(),
      randomEvents: this.randomEvents,
      characterConcepts: this.characterConcepts,
      enemyConcepts: this.enemyConcepts
    };
  }

  /**
   * Get detailed information about the location
   * @returns {Object} - Detailed location information
   */
  getDetails({ includeOwnershipHistory = true } = {}) {
    const exits = {};
    for (const [direction, exit] of this.#exits) {
      exits[direction] = {
        id: exit.id,
        description: exit.description || 'No description',
        destination: exit.destination,
        destinationRegion: Globals.locationById(exit.destination)?.region?.id,
        travelTimeMinutes: Number.isFinite(exit.travelTimeMinutes) ? exit.travelTimeMinutes : 0,
        bidirectional: exit.bidirectional !== false,
        imageId: exit.imageId,
        imagePrompt: exit.imagePrompt,
        isVehicle: Boolean(exit.isVehicle),
        hiddenFromPlayer: exit.hiddenFromPlayer === true,
        discoveryDifficulty: exit.discoveryDifficulty ?? null,
        name: exit.name,
        relativeName: exit.relativeName,
        vehicleType: typeof exit.vehicleType === 'string' ? exit.vehicleType : null,
        exitObject: exit.toJSON()
      };
    }

    return {
      id: this.#id,
      name: this.#name,
      description: this.#description,
      shortDescription: this.#shortDescription,
      baseLevel: this.#baseLevel,
      dangerLevel: this.#dangerLevel,
      imageId: this.#imageId,
      imagePrompt: this.#imagePrompt,
      imageVariants: this.imageVariants,
      visited: this.#visited,
      favorite: this.#favorite,
      lastVisitedTime: this.#lastVisitedTime,
      exits: exits,
      regionId: this.#regionId,
      controllingFactionId: this.#controllingFactionId,
      characterOwnership: includeOwnershipHistory ? this.characterOwnership : this.getCharacterOwnershipSummary(),
      isVehicle: this.isVehicle,
      vehicleInfo: this.vehicleInfo,
      createdAt: this.#createdAt.toISOString(),
      lastUpdated: this.#lastUpdated.toISOString(),
      isStub: this.#isStub,
      hasGeneratedStubs: this.#hasGeneratedStubs,
      stubMetadata: this.#stubMetadata ? { ...this.#stubMetadata } : null,
      generationHints: this.generationHints,
      npcIds: [...this.#npcIds],
      thingIds: [...this.#thingIds],
      randomEvents: this.randomEvents,
      statusEffects: this.getStatusEffects(),
      characterConcepts: this.characterConcepts,
      enemyConcepts: this.enemyConcepts
    };
  }

  get randomEvents() {
    return [...this.#randomEvents];
  }

  set randomEvents(events) {
    this.#randomEvents = Location.#normalizeRandomEvents(events);
    this.#lastUpdated = new Date();
  }

  addRandomEvent(event) {
    const added = LocationRegionUtils.pushRandomEvent(this.#randomEvents, event);
    if (added) {
      this.#lastUpdated = new Date();
    }
    return added;
  }

  removeRandomEvent(event) {
    const removed = LocationRegionUtils.removeRandomEvent(this.#randomEvents, event);
    if (removed) {
      this.#lastUpdated = new Date();
    }
    return removed;
  }

  /**
   * Get a Set of unique NPC IDs present in this location
   * @returns {Set<string>} - Set of unique NPC IDs
   */
  getNPCIds() {
    return new Set(this.#npcIds);
  }

  getNPCs() {
    const npcs = [];
    for (const npcId of this.#npcIds) {
      const npc = Player.get(npcId);
      if (npc && npc.isNPC) {
        npcs.push(npc);
      } else if (!npc) {
        console.warn(`NPC with ID ${npcId} not found in Player index`);
      }
    }
    return npcs;
  }

  getNPCNames() {
    const names = [];
    let npcs = this.getNPCs();
    npcs = npcs.filter(npc => npc && npc.name);
    for (const npc of npcs) {
      names.push(npc.name);
    }
    return names;
  }

  /**
   * Convert location to JSON representation
   * @returns {Object} - JSON-serializable object
   */
  toJSON() {
    return this.getDetails();
  }

  get npcIds() {
    return [...this.#npcIds];
  }

  get npcs() {
    return this.getNPCs();
  }

  get thingIds() {
    return [...this.#thingIds];
  }

  get things() {
    const Thing = require('./Thing.js');
    const things = [];
    for (const thingId of this.#thingIds) {
      const thing = Thing.getById(thingId);
      if (thing) {
        things.push(thing);
      } else {
        console.warn(`Thing with ID ${thingId} not found in Thing index`);
      }
    }
    return things;
  }

  // Get things, then filter by type
  get items() {
    return this.things.filter(thing => thing.thingType === 'item');
  }

  get scenery() {
    return this.things.filter(thing => thing.thingType === 'scenery');
  }

  get characterConcepts() {
    return LocationRegionUtils.copyConceptList(this.#characterConcepts);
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

  addNpcId(id) {
    if (!id || typeof id !== 'string') {
      return;
    }
    if (!this.#npcIds.includes(id)) {
      this.#npcIds.push(id);
      this.#lastUpdated = new Date();
    }
  }

  removeNpcId(id) {
    if (!id || typeof id !== 'string') {
      return false;
    }
    const before = this.#npcIds.length;
    this.#npcIds = this.#npcIds.filter(existing => existing !== id);
    if (this.#npcIds.length !== before) {
      this.#lastUpdated = new Date();
      return true;
    }
    return false;
  }

  setNpcIds(ids = []) {
    if (Array.isArray(ids)) {
      this.#npcIds = [...new Set(ids.filter(id => typeof id === 'string'))];
    } else {
      this.#npcIds = [];
    }
    this.#lastUpdated = new Date();
  }

  /** Exact native roster restoration for a larger placement's rollback. */
  restoreNpcIds(ids) {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim())
      || new Set(ids).size !== ids.length) {
      throw new TypeError('Location.restoreNpcIds requires a unique ordered list of nonempty native NPC IDs.');
    }
    this.#npcIds = [...ids];
    this.#lastUpdated = new Date();
  }

  captureNpcIdsRollback() {
    const ids = [...this.#npcIds];
    const lastUpdated = this.#lastUpdated;
    return () => {
      this.restoreNpcIds(ids);
      this.#lastUpdated = lastUpdated;
    };
  }

  clearNpcIds() {
    this.#npcIds = [];
    this.#lastUpdated = new Date();
  }

  addThingId(id, { mergeStacks = true } = {}) {
    if (!id || typeof id !== 'string') {
      return false;
    }

    const Thing = require('./Thing.js');
    const thing = Thing.getById(id);
    const candidates = thing && mergeStacks ? this.#thingIds
      .map(existingId => Thing.getById(existingId))
      .filter(candidate => candidate && candidate !== thing) : [];
    return require('./ItemPlacementContext.js').runPlacement(thing, candidates, () => {
    Thing.removeFromWorldById(id);
    if (thing && mergeStacks) {
      const mergedTarget = Thing.mergeIntoExistingStack(thing, candidates);
      if (mergedTarget) {
        this.#lastUpdated = new Date();
        return true;
      }
    }

    this.#thingIds.push(id);
    this.#lastUpdated = new Date();

    if (thing) {
      const metadata = thing.metadata || {};
      let metadataChanged = false;
      const locationId = this.#id;
      const existingLocationId = typeof metadata.locationId === 'string' ? metadata.locationId.trim() : null;
      if (locationId && existingLocationId !== locationId) {
        metadata.locationId = locationId;
        metadataChanged = true;
      }
      const cleanupKeys = ['locationID', 'location_id'];
      for (const key of cleanupKeys) {
        if (metadata[key] !== undefined) {
          delete metadata[key];
          metadataChanged = true;
        }
      }
      const ownerKeys = ['ownerId', 'ownerID', 'owner_id', 'playerId', 'inventoryOwnerId'];
      for (const key of ownerKeys) {
        if (metadata[key] !== undefined) {
          delete metadata[key];
          metadataChanged = true;
        }
      }
      const containerKeys = ['containerId', 'containerID', 'container_id'];
      for (const key of containerKeys) {
        if (metadata[key] !== undefined) {
          delete metadata[key];
          metadataChanged = true;
        }
      }
      if (metadata.owner !== undefined) {
        delete metadata.owner;
        metadataChanged = true;
      }
      if (metadataChanged) {
        thing.metadata = metadata;
      }
    }
    return true;
    }, { mergeStacks });
  }

  removeThingId(id) {
    if (!id || typeof id !== 'string') {
      return false;
    }
    const thing = require('./Thing.js').getById(id);
    return require('./ItemPlacementContext.js').runPlacement(thing, [], () => {
    const before = this.#thingIds.length;
    this.#thingIds = this.#thingIds.filter(existing => existing !== id);
    if (this.#thingIds.length !== before) {
      this.#lastUpdated = new Date();
      const Thing = require('./Thing.js');
      const thing = Thing.getById(id);
      if (thing) {
        const metadata = thing.metadata || {};
        let metadataChanged = false;
        const locationId = this.#id;
        const currentLocationId = typeof metadata.locationId === 'string' ? metadata.locationId.trim() : null;
        if (currentLocationId && currentLocationId === locationId) {
          delete metadata.locationId;
          metadataChanged = true;
        }
        const cleanupKeys = ['locationID', 'location_id'];
        for (const key of cleanupKeys) {
          const value = typeof metadata[key] === 'string' ? metadata[key].trim() : null;
          if (value && value === locationId) {
            delete metadata[key];
            metadataChanged = true;
          }
        }
        if (metadataChanged) {
          thing.metadata = metadata;
        }
      }
      return true;
    }
    return false;
    }, { mergeStacks: false });
  }

  setThingIds(ids = []) {
    const Thing = require('./Thing.js');
    const affected = [...this.#thingIds, ...(Array.isArray(ids) ? ids : [])]
      .map(id => Thing.getById(id)).filter(Boolean);
    return require('./ItemPlacementContext.js').runAffectedItems(affected, () => {
    if (Array.isArray(ids)) {
      this.#thingIds = [...new Set(ids.filter(id => typeof id === 'string'))];
    } else {
      this.#thingIds = [];
    }
    this.#lastUpdated = new Date();
    });
  }

  captureThingIdOrderRollback() {
    const ordered = [...this.#thingIds];
    const Thing = require('./Thing.js');
    const identities = new Map(ordered.map(id => [id, Thing.getById(id)]));
    const lastUpdated = this.#lastUpdated;
    return () => {
      if (ordered.length !== this.#thingIds.length || new Set(ordered).size !== ordered.length
          || ordered.some(id => !this.#thingIds.includes(id) || Thing.getById(id) !== identities.get(id))) {
        throw new Error('Location Thing membership or object identity changed before rollback ordering.');
      }
      this.#thingIds = [...ordered];
      this.#lastUpdated = lastUpdated;
    };
  }

  clearThingIds() {
    const Thing = require('./Thing.js');
    const affected = this.#thingIds.map(id => Thing.getById(id)).filter(Boolean);
    return require('./ItemPlacementContext.js').runAffectedItems(affected, () => {
    if (this.#thingIds.length > 0) {
      this.#thingIds = [];
      this.#lastUpdated = new Date();
    }
    });
  }

  #normalizeStatusEffects(effects = []) {
    return StatusEffectList.normalizeStatusEffectInstances(effects, { ownerPath: 'Location.statusEffects' });
  }

  static #normalizeRandomEvents(events = []) {
    if (!Array.isArray(events)) {
      return [];
    }

    return events
      .map(entry => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(entry => entry.length > 0);
  }

  static #normalizeGenerationHints(hints = null) {
    const clampCount = (value) => {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) {
        return 0;
      }
      return Math.max(0, Math.min(20, Math.round(numeric)));
    };

    if (!hints || typeof hints !== 'object') {
      return {
        numItems: null,
        numScenery: null,
        numNpcs: null,
        numHostiles: null,
        hasWeather: null
      };
    }

    const normalize = (value) => {
      if (value === null || value === undefined || value === '') {
        return null;
      }
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) {
        return null;
      }
      return Math.max(0, Math.min(20, Math.round(numeric)));
    };

    return {
      numItems: normalize(hints.numItems),
      numScenery: normalize(hints.numScenery),
      numNpcs: normalize(hints.numNpcs),
      numHostiles: normalize(hints.numHostiles),
      hasWeather: Location.#normalizeWeatherExposure(hints.hasWeather)
    };
  }

  static #normalizeVehicleInfo(vehicleInfo = null) {
    return LocationRegionUtils.normalizeVehicleInfo(vehicleInfo, 'Location');
  }

  getStatusEffects() {
    return this.#statusEffects.map(effect => effect.toJSON());
  }

  // Constructors hydrate directly. Explicit source edits use the same world
  // transaction as equipment/audience changes, including actor rollback.
  #withStatusEffectMutation(mutator) {
    const previousEffects = this.#statusEffects.slice();
    const previousUpdated = this.#lastUpdated;
    try {
      return Player.withNeedBarWorldMutation(mutator);
    } catch (error) {
      this.#statusEffects = previousEffects;
      this.#lastUpdated = previousUpdated;
      throw error;
    }
  }

  setStatusEffects(effects = []) {
    const normalized = this.#normalizeStatusEffects(effects);
    return this.#commitLocationContextPaths(['statusEffects'], () => this.#withStatusEffectMutation(() => {
      this.#statusEffects = normalized;
      this.#lastUpdated = new Date();
      return this.getStatusEffects();
    }));
  }

  addStatusEffect(effectInput, defaultDuration = 1) {
    const normalized = this.#normalizeStatusEffects(
      StatusEffectList.prepareStatusEffectInputs(effectInput, defaultDuration)
    );
    if (!normalized.length) return null;
    return this.#commitLocationContextPaths(['statusEffects'], () => this.#withStatusEffectMutation(() => {
      const updated = StatusEffectList.upsertStatusEffects(this.#statusEffects, normalized);
      if (updated) this.#lastUpdated = new Date();
      return normalized[normalized.length - 1];
    }));
  }

  removeStatusEffect(description) {
    const { removed, effects } = StatusEffectList.removeStatusEffectFromList(this.#statusEffects, description);
    if (!removed) return false;
    return this.#commitLocationContextPaths(['statusEffects'], () => this.#withStatusEffectMutation(() => {
      this.#statusEffects = effects;
      this.#lastUpdated = new Date();
      return true;
    }));
  }

  tickStatusEffects(elapsedMinutes = 1) {
    const retained = StatusEffectList.tickStatusEffectList(this.#statusEffects, elapsedMinutes, {
      copyRetained: effect => effect,
      tickEffect: StatusEffectList.tickStatusEffectInstance
    });
    if (!retained) return;
    this.#commitLocationContextPaths(['statusEffects'], () => this.#withStatusEffectMutation(() => {
      this.#statusEffects = retained;
      this.#lastUpdated = new Date();
    }));
  }

  clearExpiredStatusEffects() {
    const filtered = StatusEffectList.clearExpiredStatusEffects(this.#statusEffects);
    if (!filtered) return;
    this.#commitLocationContextPaths(['statusEffects'], () => this.#withStatusEffectMutation(() => {
      this.#statusEffects = filtered;
      this.#lastUpdated = new Date();
    }));
  }

  /**
   * Create a string representation of the location
   * @returns {string} - String representation
   */
  toString() {
    const exitList = this.getAvailableDirections().join(', ') || 'no exits';
    return `Location(${this.#id}): "${this.#description}" [Level ${this.#baseLevel}, Exits: ${exitList}]`;
  }
}

module.exports = Location;
