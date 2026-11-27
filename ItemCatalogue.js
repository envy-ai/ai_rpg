const IdGenerator = require('./IdGenerator.js');
const ThingFieldRegistry = require('./ThingFieldRegistry.js');
const ItemChargePool = require('./ItemChargePool.js');
const ItemFamilySearchIndex = require('./ItemFamilySearchIndex.js');

const clone = value => JSON.parse(JSON.stringify(value));
const ordered = value => Array.isArray(value) ? value.map(ordered)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
const transientFields = new Set(['count', 'containedThingIds', 'containerContents',
  'hiddenFromPlayer', 'discoveryDifficulty', 'imageId', 'imagePrompt', 'installedModuleIds', 'moduleInstalledOnItemId']);
// Older Thing metadata can contain display-formatted numbers. Canonicalize only
// unambiguous thousands grouping in the archive; never mutate the live metadata
// or guess a value from units, prose, or malformed separators.
const archiveNumericValue = value => {
  if (typeof value !== 'string' || !/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(value.trim())) return value;
  const numeric = Number(value.trim().replace(/,/g, ''));
  return Number.isFinite(numeric) ? numeric : value;
};
const scrubBindings = value => Array.isArray(value) ? value.map(scrubBindings)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['id', 'sourceItemId', 'sourceStatusId', 'sourceId', 'appliedAt', 'createdAt', 'lastUpdated'].includes(key))
    .map(([key, child]) => [key, scrubBindings(child)])) : value;
const normalizedFamilyName = name => String(name || '').trim().normalize('NFC').toLowerCase();
const invalidBlueprint = (field, message, fix, cause) => {
  const error = new Error(message, cause ? { cause } : undefined);
  error.code = 'ITEM_BLUEPRINT_INVALID';
  error.field = field;
  error.fix = fix;
  return error;
};

/** Durable item definitions. Live bindings are transient and never saved. */
class ItemCatalogue {
  static #definitions = new Map();
  static #byBlueprint = new Map();
  static #bindings = new Map();
  static #retained = new Set();
  static #families = new Map();
  static #familyNames = new Map();
  static #familySearch = new ItemFamilySearchIndex();
  static #familyRevision = 0;
  static #migrationDraft = null;
  static #generation = 0;
  static get generation() { return this.#generation; }
  static get familyRevision() { return this.#familyRevision; }
  static get familyCount() { return this.#families.size; }

  static #indexFamily(family) {
    const normalized = normalizedFamilyName(family.name);
    if (!this.#familyNames.has(normalized)) this.#familyNames.set(normalized, new Set());
    this.#familyNames.get(normalized).add(family.id);
    this.#familySearch.upsert(family);
  }

  static #unindexFamily(family) {
    const normalized = normalizedFamilyName(family.name);
    const ids = this.#familyNames.get(normalized);
    if (ids) { ids.delete(family.id); if (!ids.size) this.#familyNames.delete(normalized); }
    this.#familySearch.remove(family.id);
  }

  static #rebuildFamilyIndices() {
    this.#familyNames.clear();
    this.#familySearch.rebuild([...this.#families.values()]);
    for (const family of this.#families.values()) {
      const normalized = normalizedFamilyName(family.name);
      if (!this.#familyNames.has(normalized)) this.#familyNames.set(normalized, new Set());
      this.#familyNames.get(normalized).add(family.id);
    }
    this.#familyRevision += 1;
  }

  static searchFamilies(query, options = {}) {
    const stagedNames = new Set((options.stagedFamilies || []).map(family => normalizedFamilyName(family.name)));
    return this.#familySearch.search(query, options).map(result => ({ ...result,
      family: stagedNames.has(normalizedFamilyName(result.family.name))
        ? result.family : this.getFamilyById(result.family.id) }));
  }

  static blueprintFrom(thing, { normalizeGroupedNumbers = true } = {}) {
    const data = typeof thing?.toJSON === 'function' ? thing.toJSON() : thing;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw invalidBlueprint('thing', 'Item catalogue requires an item record.', 'Restore the saved item record before adding it to a family.');
    }
    if (data.thingType !== 'item') return null;
    if (typeof data.name !== 'string' || !data.name.trim()) throw invalidBlueprint('name', 'Item catalogue blueprint requires non-empty name and description.', 'Restore the saved item name before adding it to a family.');
    if (typeof data.description !== 'string' || !data.description.trim()) throw invalidBlueprint('description', 'Item catalogue blueprint requires non-empty name and description.', 'Restore the saved item description before adding it to a family.');
    const blueprint = {};
    for (const field of new ThingFieldRegistry().getFields({}, { resolveDynamicText: false })) {
      const key = field.fieldName;
      if (transientFields.has(key) || key === 'statusEffects') continue;
      const value = field.storage === 'metadata' ? data.metadata?.[key] : data[key];
      if (value !== undefined) blueprint[key] = clone(normalizeGroupedNumbers && ['value', 'weight'].includes(key) ? archiveNumericValue(value) : value);
    }
    if (blueprint.chargePool) {
      try { blueprint.chargePool = ItemChargePool.templateFrom(blueprint.chargePool); }
      catch (cause) {
        throw invalidBlueprint('chargePool', cause.message,
          'Resolve the saved charge template before adding this item to a family.', cause);
      }
    }
    const permanentStatuses = (data.statusEffects || []).filter(effect => effect?.duration === -1);
    if (permanentStatuses.length) blueprint.statusEffects = scrubBindings(permanentStatuses);
    // The complete role-bearing effect list is canonical; singular mirrors are redundant.
    if (Array.isArray(data.causeStatusEffects)) blueprint.causeStatusEffects = scrubBindings(data.causeStatusEffects);
    for (const key of ['causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper', 'techniqueGrants']) {
      if (blueprint[key]) blueprint[key] = scrubBindings(blueprint[key]);
    }
    if (data.metadata?.unscaledAttributeBonuses !== undefined && blueprint.unscaledAttributeBonuses === undefined) {
      blueprint.unscaledAttributeBonuses = clone(data.metadata.unscaledAttributeBonuses);
    }
    return ordered(blueprint);
  }

  static isUnsetOptionalMetadataValue(value) {
    return value == null || (typeof value === 'string' && !value.trim());
  }

  static normalizeOptionalDesignFields(design) {
    for (const field of ['weight', 'value', 'properties']) {
      const value = design[field];
      if (this.isUnsetOptionalMetadataValue(value)) {
        delete design[field];
      } else if (field !== 'properties' && typeof value === 'string' && Number.isFinite(Number(value))) {
        design[field] = Number(value);
      }
    }
    return design;
  }

  static validateEditedMetadataNumber(field, value) {
    if (this.isUnsetOptionalMetadataValue(value)) return;
    const numeric = archiveNumericValue(value);
    if ((typeof numeric === 'number' || typeof numeric === 'string') && Number.isFinite(Number(numeric))) return;
    throw new Error(`thing.metadata.${field} must be a finite number or empty. Received ${JSON.stringify(value)}. Enter a number or clear the field.`);
  }

  static validateThing(thing) {
    const blueprint = this.blueprintFrom(thing);
    if (blueprint) this.validateState({ version: 1, definitions: [{ id: 'itemdef_candidate', reusable: false, blueprint }] });
    return blueprint;
  }

  static #key(blueprint) { return JSON.stringify(ordered(blueprint)); }
  static #prune(id) {
    if (this.#retained.has(id) || [...this.#bindings.values()].includes(id)) return;
    const entry = this.#definitions.get(id);
    if (entry) this.#byBlueprint.delete(this.#key(entry.blueprint));
    this.#definitions.delete(id);
  }

  static remember(thing, { retain = false } = {}) {
    const blueprint = this.validateThing(thing);
    if (!blueprint) return null;
    const key = this.#key(blueprint);
    let id = this.#byBlueprint.get(key);
    if (!id) {
      id = IdGenerator.next('itemDefinition', blueprint.name);
      this.#definitions.set(id, { id, reusable: false, blueprint });
      this.#byBlueprint.set(key, id);
    }
    if (thing.id) {
      const previous = this.#bindings.get(thing.id);
      this.#bindings.set(thing.id, id);
      if (previous && previous !== id) this.#prune(previous);
    }
    if (retain) this.#retained.add(id);
    return this.getById(id);
  }

  static forget(thing) {
    const id = this.#bindings.get(thing.id);
    this.#bindings.delete(thing.id);
    if (id) this.#prune(id);
  }
  static capture(things) {
    const entries = things instanceof Map ? things.values() : things;
    for (const thing of entries) this.remember(thing, { retain: true });
  }
  static getById(id) { const entry = this.#definitions.get(id); return entry ? clone(entry) : null; }
  static getByName(name) {
    if (typeof name !== 'string') throw new Error('Item catalogue lookup name must be text.');
    return this.getAll().filter(entry => entry.blueprint.name.trim().toLowerCase() === name.trim().toLowerCase());
  }
  static getAll() { return [...this.#definitions.values()].map(clone); }
  static getFamilies() { return [...this.#families.values()].map(clone); }
  static getMigrationDraft() { return this.#migrationDraft ? clone(this.#migrationDraft) : null; }
  static captureTransactionalState() {
    return { generation: this.#generation, definitions: this.getAll(), families: this.getFamilies(),
      bindings: [...this.#bindings], retained: [...this.#retained], migrationDraft: this.getMigrationDraft() };
  }
  static restoreTransactionalState(snapshot) {
    if (!snapshot || snapshot.generation !== this.#generation || !Array.isArray(snapshot.bindings)
        || !Array.isArray(snapshot.retained)) {
      throw new Error('Item catalogue transaction cannot restore across a game reset or malformed snapshot.');
    }
    this.validateState({ version: 3, definitions: snapshot.definitions, families: snapshot.families,
      migrationDraft: snapshot.migrationDraft });
    this.#definitions = new Map(snapshot.definitions.map(entry => [entry.id, clone(entry)]));
    this.#byBlueprint = new Map(snapshot.definitions.map(entry => [this.#key(entry.blueprint), entry.id]));
    this.#families = new Map(snapshot.families.map(family => [family.id, clone(family)]));
    this.#bindings = new Map(snapshot.bindings);
    this.#retained = new Set(snapshot.retained);
    this.#migrationDraft = snapshot.migrationDraft ? clone(snapshot.migrationDraft) : null;
    this.#rebuildFamilyIndices();
  }
  static setMigrationDraft(draft) {
    if (draft !== null && (!draft || draft.version !== 1 || typeof draft.sourceFingerprint !== 'string'
        || !/^[a-f0-9]{64}$/.test(draft.sourceFingerprint) || !Array.isArray(draft.groups)
        || !Array.isArray(draft.renameCandidates) || !Array.isArray(draft.artConflicts))) {
      throw new Error('itemCatalogue.migrationDraft requires a version 1 reviewed draft with source fingerprint, groups, rename candidates and art conflicts, or null.');
    }
    this.#migrationDraft = draft ? clone(draft) : null;
    return this.getMigrationDraft();
  }
  static getFamiliesByName(name) {
    const normalized = normalizedFamilyName(name);
    return [...(this.#familyNames.get(normalized) || [])].map(id => this.getFamilyById(id));
  }
  static getFamilyById(id) { const family = this.#families.get(id); return family ? clone(family) : null; }
  static familyFingerprint(family) {
    if (!family || typeof family !== 'object') throw new Error('Item family fingerprint requires a family.');
    return this.#key({ id: family.id, name: family.name, rarities: family.rarities,
      variants: family.variants, ...(family.valueAnchors ? { valueAnchors: family.valueAnchors } : {}) });
  }
  static validateFamilyData(family, { requireId = true } = {}) {
    const fail = message => { throw new Error(`itemCatalogue.families: ${message}`); };
    if (!family || typeof family !== 'object' || Array.isArray(family)) fail('each family must be an object.');
    if (requireId && (typeof family.id !== 'string' || !family.id.startsWith('itemfamily_'))) fail('preserve a valid itemfamily ID.');
    if (typeof family.name !== 'string' || !family.name.trim()) fail('name is required.');
    if (!Array.isArray(family.rarities) || !family.rarities.length
        || family.rarities.some(rarity => typeof rarity !== 'string' || !rarity.trim())
        || new Set(family.rarities).size !== family.rarities.length) fail('rarities must contain distinct non-empty rarity keys.');
    const configuredRarities = require('./Thing.js').getAllRarityDefinitions().map(entry => entry.key);
    const minimumIndex = configuredRarities.indexOf(family.minimumRarity);
    const maximumIndex = configuredRarities.indexOf(family.maximumRarity);
    if (minimumIndex < 0 || maximumIndex < minimumIndex
        || this.#key(configuredRarities.slice(minimumIndex, maximumIndex + 1)) !== this.#key(family.rarities)) {
      fail('rarities must include every configured tier from minimumRarity through maximumRarity; choose existing ordered rarity keys and supply every intermediate variant.');
    }
    if (family.minimumRarity !== family.rarities[0] || family.maximumRarity !== family.rarities[family.rarities.length - 1]) fail('minimumRarity and maximumRarity must match the ends of the saved rarity range.');
    if (!Array.isArray(family.variants) || family.variants.length !== family.rarities.length) fail('variants must contain exactly one item for every saved rarity.');
    if (family.valueAnchors !== undefined) {
      if (!family.valueAnchors || typeof family.valueAnchors !== 'object' || Array.isArray(family.valueAnchors)) fail('valueAnchors must be a rarity-keyed object of observed price/level anchors.');
      for (const [rarity, anchor] of Object.entries(family.valueAnchors)) {
        if (!family.rarities.includes(rarity)) fail(`valueAnchors.${rarity} must refer to a saved rarity tier.`);
        require('./utils/item-value-formula.js').normalizeItemValueAnchor(anchor, `itemCatalogue.families.${family.name}.valueAnchors.${rarity}`);
      }
    }
    if (family.imageByRarity !== undefined) {
      if (!family.imageByRarity || typeof family.imageByRarity !== 'object' || Array.isArray(family.imageByRarity)) {
        fail('imageByRarity must be a rarity-keyed object.');
      }
      for (const [rarity, imageId] of Object.entries(family.imageByRarity)) {
        if (!family.rarities.includes(rarity) || typeof imageId !== 'string' || !imageId.trim()) {
          fail(`imageByRarity.${rarity} requires a saved rarity key and nonblank image ID.`);
        }
      }
    }
    const seen = new Set();
    for (const variant of family.variants) {
      if (!variant || variant.name !== family.name || variant.itemOrScenery !== 'item'
          || typeof variant.description !== 'string' || !variant.description.trim()
          || !family.rarities.includes(variant.rarity) || seen.has(variant.rarity)) fail('each variant must preserve family name, item kind, description and one distinct allowed rarity.');
      if (variant.statusEffects !== undefined && (!Array.isArray(variant.statusEffects) || variant.statusEffects.some(effect => !effect || effect.duration !== -1))) fail('variant.statusEffects must contain only permanent intrinsic item effects (duration -1); omit temporary instance buffs.');
      if (!Array.isArray(variant.unscaledAttributeBonuses) || variant.unscaledAttributeBonuses.some(bonus => (
        !bonus || typeof bonus.attribute !== 'string' || !bonus.attribute.trim() || !Number.isFinite(bonus.bonus)
      ))) fail('variants require their original finite unscaled attribute bonuses.');
      if (variant.id || variant.sourceItemId || variant.containedThingIds?.length || variant.containerContents?.length
          || variant.installedModuleIds?.length || variant.moduleInstalledOnItemId || variant.hiddenFromPlayer === true) fail('variant templates must not contain live instance bindings, hidden state or container contents.');
      if (variant.chargePool) ItemChargePool.normalizePool(variant.chargePool, { template: true });
      const blueprint = this.blueprintFrom({ ...variant, thingType: 'item', itemTypeDetail: variant.type,
        level: 1, relativeLevel: variant.relativeLevel ?? 0,
        metadata: { value: variant.value, weight: variant.weight, properties: variant.properties } }, { normalizeGroupedNumbers: false });
      this.validateState({ version: 1, definitions: [{ id: 'itemdef_family_candidate', reusable: false, blueprint }] });
      for (const field of ['statusEffects', 'techniqueGrants', 'causeStatusEffects', 'causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper', 'causeStatusEffect']) {
        if (variant[field] && this.#key(variant[field]) !== this.#key(scrubBindings(variant[field]))) fail(`variant.${field} contains live source bindings; save structural mechanics only.`);
      }
      seen.add(variant.rarity);
    }
  }
  static validateFamilyCommit(families) {
    if (!Array.isArray(families)) throw new Error('Item family commit requires an array.');
    const accepted = [];
    for (const family of families) {
      this.validateFamilyData(family, { requireId: Boolean(family?.id) });
      const matches = [...this.getFamiliesByName(family.name), ...accepted.filter(other => normalizedFamilyName(other.name) === normalizedFamilyName(family.name))];
      if (family.id) {
        const original = this.#families.get(family.id);
        if (!original || normalizedFamilyName(original.name) !== normalizedFamilyName(family.name)) {
          throw new Error(`Item family ${family.id} is not the saved family for "${family.name}"; preserve its ID and name.`);
        }
        if (typeof family.expectedFingerprint !== 'string' || family.expectedFingerprint !== this.familyFingerprint(original)) {
          throw new Error(`Item family "${family.name}" changed during extension; restart from its current saved variants.`);
        }
        if (matches.some(other => other.id !== family.id)) {
          throw new Error(`Item family "${family.name}" has another saved identity; resolve the conflict before extension.`);
        }
        const priorProposal = accepted.find(other => other.id === family.id);
        if (priorProposal) {
          if (this.#key(priorProposal.variants) === this.#key(family.variants)
              && this.#key(priorProposal.rarities) === this.#key(family.rarities)
              && this.#key(priorProposal.imageByRarity || {}) === this.#key(family.imageByRarity || {})) continue;
          throw new Error(`Item family "${family.name}" has incompatible simultaneous extensions; combine the missing tiers before commit.`);
        }
        const originalByRarity = new Map(original.variants.map(variant => [variant.rarity, variant]));
        for (const [rarity, anchor] of Object.entries(original.valueAnchors || {})) {
          if (this.#key(family.valueAnchors?.[rarity]) !== this.#key(anchor)) {
            throw new Error(`Item family "${family.name}" valueAnchors.${rarity} is immutable; preserve its original observed price and level.`);
          }
        }
        for (const [rarity, variant] of originalByRarity) {
          const proposed = family.variants.find(entry => entry.rarity === rarity);
          if (!proposed || this.#key(proposed) !== this.#key(variant)) {
            throw new Error(`Item family "${family.name}" ${rarity} variant is immutable; append missing tiers without rewriting it.`);
          }
        }
        accepted.push(family);
        continue;
      }
      const equal = matches.find(existing => this.#key(existing.variants) === this.#key(family.variants)
        && this.#key(existing.rarities) === this.#key(family.rarities));
      if (equal) continue;
      if (matches.length) throw new Error(`Item family "${family.name}" already has a different saved definition; extend its missing tiers or use a distinct item name.`);
      accepted.push(family);
    }
    return accepted;
  }
  static commitFamilies(families) {
    const prepared = this.validateFamilyCommit(families).map(family => {
      const copy = clone(family);
      delete copy.expectedFingerprint;
      if (copy.id) {
        const savedArtwork = this.#families.get(copy.id)?.imageByRarity;
        if (savedArtwork) copy.imageByRarity = { ...savedArtwork };
        else delete copy.imageByRarity;
      }
      if (!copy.id) copy.id = IdGenerator.next('itemFamily', copy.name);
      return copy;
    });
    for (const family of prepared) {
      this.#families.set(family.id, family);
      this.#indexFamily(family);
    }
    if (prepared.length) this.#familyRevision += 1;
    return prepared.map(clone);
  }
  static hasSoleLiveFamilyMember(thing) {
    const Thing = require('./Thing.js');
    const familyId = thing.metadata?.itemFamilyId;
    if (!familyId || thing.count !== 1 || Thing.getById(thing.id) !== thing) return false;
    for (const other of Thing.getAll()) {
      if (other !== thing && other.metadata?.itemFamilyId === familyId) return false;
    }
    return true;
  }
  static commitSingletonVariantEdit(thing, { expectedFingerprint, variant, valueAnchor }) {
    const familyId = thing.metadata?.itemFamilyId;
    const before = this.getFamilyById(familyId);
    if (!before || this.familyFingerprint(before) !== expectedFingerprint) {
      throw new Error(`Item family ${familyId} changed before its permanent edit; reload the item and retry.`);
    }
    if (!this.hasSoleLiveFamilyMember(thing)) {
      throw new Error(`Item family ${familyId} must have exactly one live item unit to revise it in place; author a distinct family for this change.`);
    }
    if (!before.rarities.includes(variant.rarity)) throw new Error(`Item family ${familyId} has no ${variant.rarity} tier to revise.`);
    const family = { ...before, variants: before.variants.map(entry =>
      entry.rarity === variant.rarity ? clone(variant) : entry) };
    if (valueAnchor !== undefined) {
      family.valueAnchors = { ...(before.valueAnchors || {}) };
      if (valueAnchor === null) delete family.valueAnchors[variant.rarity];
      else family.valueAnchors[variant.rarity] = clone(valueAnchor);
    }
    this.validateFamilyData(family);
    this.#families.set(familyId, family);
    this.#indexFamily(family);
    this.#familyRevision += 1;
    return { before, family: clone(family) };
  }
  static prepareValueAnchors(things, { config = require('./Globals.js').config } = {}) {
    const values = things instanceof Map ? [...things.values()] : [...things];
    const service = require('./ItemValueService.js');
    const byFamily = new Map();
    for (const thing of values) {
      const familyId = thing.thingType === 'item' ? thing.metadata?.itemFamilyId : null;
      if (!familyId) continue;
      if (!byFamily.has(familyId)) byFamily.set(familyId, []);
      byFamily.get(familyId).push(thing);
    }
    const preparedFamilies = this.getFamilies().map(family => service.withFamilyAnchors(family,
      byFamily.get(family.id) || []));
    const familiesById = new Map(preparedFamilies.map(family => [family.id, family]));
    const updates = [];
    for (const family of preparedFamilies) this.validateFamilyData(family);
    for (const thing of values) {
      const anchor = familiesById.get(thing.metadata?.itemFamilyId)?.valueAnchors?.[String(thing.rarity).toLowerCase()];
      if (!anchor || !Number.isSafeInteger(thing.level) || thing.level < 1) continue;
      service.applyAnchor({ level: thing.level, metadata: thing.metadata }, anchor, config);
      updates.push({ thing, anchor });
    }
    const generation = this.#generation;
    return { commit: () => {
      if (generation !== this.#generation) throw new Error('Item value initialization cannot commit after the game changed; prepare anchors for the current world.');
      for (const family of preparedFamilies) {
        const saved = clone(family);
        this.#families.set(family.id, saved);
        this.#indexFamily(saved);
      }
      if (preparedFamilies.length) this.#familyRevision += 1;
      for (const { thing, anchor } of updates) thing.setItemValueAnchor(anchor, config);
      return updates.length;
    } };
  }
  static initializeValueAnchors(things, options = {}) {
    return this.prepareValueAnchors(things, options).commit();
  }
  static publishValueAnchor(familyId, rarity, anchor) {
    const family = this.getFamilyById(familyId);
    if (!family || !family.rarities.includes(rarity)) throw new Error(`thing.metadata.itemFamilyId ${familyId} has no ${rarity} tier for its price anchor; preserve its canonical binding.`);
    const normalized = require('./utils/item-value-formula.js').normalizeItemValueAnchor(anchor);
    if (family.valueAnchors?.[rarity]) {
      if (this.#key(family.valueAnchors[rarity]) !== this.#key(normalized)) throw new Error(`thing.metadata.itemValueAnchor conflicts with family ${familyId} ${rarity}; preserve the saved family anchor.`);
      return;
    }
    const next = { ...family, valueAnchors: { ...(family.valueAnchors || {}), [rarity]: normalized } };
    this.validateFamilyData(next);
    this.#families.set(familyId, next);
    this.#familyRevision += 1;
  }
  static rollbackFamilyCommit(committed, previousFamilies = []) {
    if (!Array.isArray(committed) || !Array.isArray(previousFamilies)) throw new TypeError('Family rollback requires committed and previous family arrays.');
    const previous = new Map(previousFamilies.map(family => [family.id, family]));
    for (const family of committed) {
      const current = this.#families.get(family.id);
      if (!current || this.#key(current) !== this.#key(family)) {
        throw new Error(`Cannot roll back item family ${family.id}; it changed after this operation committed.`);
      }
    }
    for (const family of committed) {
      this.#unindexFamily(family);
      if (previous.has(family.id)) {
        const restored = clone(previous.get(family.id));
        this.#families.set(family.id, restored);
        this.#indexFamily(restored);
      } else this.#families.delete(family.id);
    }
    if (committed.length) this.#familyRevision += 1;
  }
  static setFamilyImage(familyId, rarity, imageId, { expectedFingerprint, expectedImageId } = {}) {
    const family = this.#families.get(familyId);
    if (!family) throw new Error(`Item family ${familyId} does not exist.`);
    if (!family.rarities.includes(rarity)) throw new Error(`Item family ${familyId} has no ${rarity} variant.`);
    if (expectedFingerprint !== undefined && expectedFingerprint !== this.familyFingerprint(family)) {
      throw new Error(`Item family ${familyId} changed before art assignment; retry against its current state.`);
    }
    if (expectedImageId !== undefined && expectedImageId !== (family.imageByRarity?.[rarity] || null)) {
      throw new Error(`Item family ${familyId} imageByRarity.${rarity} changed before art assignment; retry that rarity slot.`);
    }
    if (imageId !== null && (typeof imageId !== 'string' || !imageId.trim())) throw new Error(`Item family ${familyId} imageByRarity.${rarity} requires a nonblank image ID or explicit null to clear.`);
    const imageByRarity = { ...(family.imageByRarity || {}) };
    if (imageId === null) delete imageByRarity[rarity];
    else imageByRarity[rarity] = imageId;
    const next = { ...clone(family), imageByRarity };
    this.validateFamilyData(next);
    this.#families.set(familyId, next);
    return clone(next);
  }
  static toJSON() { return { version: 3, definitions: this.getAll(), families: this.getFamilies(),
    migrationDraft: this.getMigrationDraft() }; }
  static validateState(payload) {
    if (payload === undefined) return;
    if (!payload || ![1, 2, 3].includes(payload.version) || !Array.isArray(payload.definitions)) throw new Error('itemCatalogue must contain supported version 1, 2, or 3 and a definitions array.');
    if (payload.version >= 2 && !Array.isArray(payload.families)) throw new Error(`itemCatalogue version ${payload.version} requires a families array.`);
    if (payload.migrationDraft !== undefined && payload.migrationDraft !== null) {
      const draft = payload.migrationDraft;
      if (!draft || draft.version !== 1 || typeof draft.sourceFingerprint !== 'string'
          || !/^[a-f0-9]{64}$/.test(draft.sourceFingerprint) || !Array.isArray(draft.groups)
          || !Array.isArray(draft.renameCandidates) || !Array.isArray(draft.artConflicts)) {
        throw new Error('itemCatalogue.migrationDraft is malformed; restore its reviewed version 1 fields or omit the draft.');
      }
    }
    const familyIds = new Set();
    for (const family of payload.families || []) {
      this.validateFamilyData(family);
      if (familyIds.has(family.id)) throw new Error('itemCatalogue.families contains duplicate IDs.');
      familyIds.add(family.id);
    }
    const ids = new Set(); const keys = new Set();
    for (const entry of payload.definitions) {
      if (!entry || typeof entry.id !== 'string' || !entry.id.startsWith('itemdef_') || ids.has(entry.id)
          || typeof entry.reusable !== 'boolean' || !entry.blueprint || entry.blueprint.thingType !== 'item'
          || typeof entry.blueprint.name !== 'string' || !entry.blueprint.name.trim()
          || typeof entry.blueprint.description !== 'string' || !entry.blueprint.description.trim()) {
        throw new Error('itemCatalogue.definitions requires unique itemdef IDs, a reusable boolean, and named item blueprints with descriptions.');
      }
      for (const field of ThingFieldRegistry.BUILTIN_FIELDS) {
        const value = entry.blueprint[field.fieldName];
        if (value === undefined || value === null) continue;
        const valid = field.type === 'array' ? Array.isArray(value)
          : field.type === 'object' ? typeof value === 'object' && !Array.isArray(value)
            : field.type === 'integer' ? Number.isInteger(value)
              : field.type === 'number' ? ((typeof value === 'number' || typeof value === 'string') && value !== '' && Number.isFinite(Number(value)))
                : typeof value === field.type;
        if (!valid) throw new Error(`itemCatalogue blueprint.${field.fieldName} must be ${field.type}; restore canonical item definition data.`);
      }
      for (const field of ['attributeBonuses', 'unscaledAttributeBonuses']) {
        if (entry.blueprint[field] !== undefined && (!Array.isArray(entry.blueprint[field]) || entry.blueprint[field].some(bonus => (
          !bonus || typeof bonus.attribute !== 'string' || !bonus.attribute.trim() || !Number.isFinite(bonus.bonus)
        )))) throw new Error(`itemCatalogue blueprint.${field} requires named attributes with finite numeric bonuses.`);
      }
      for (const field of ['causeStatusEffects', 'statusEffects', 'techniqueGrants']) {
        if (entry.blueprint[field] !== undefined && (!Array.isArray(entry.blueprint[field])
            || entry.blueprint[field].some(value => !value || typeof value !== 'object' || Array.isArray(value)))) {
          throw new Error(`itemCatalogue blueprint.${field} requires an array of structural records.`);
        }
      }
      if (entry.blueprint.chargePool) ItemChargePool.normalizePool(entry.blueprint.chargePool, { template: true });
      ItemChargePool.normalizeAmmoType(entry.blueprint.ammoType);
      for (const field of ['level', 'relativeLevel']) {
        if (entry.blueprint[field] !== undefined && (!Number.isFinite(entry.blueprint[field]) || !Number.isInteger(entry.blueprint[field])
            || (field === 'level' && entry.blueprint[field] < 1))) {
          throw new Error(`itemCatalogue blueprint.${field} must be ${field === 'level' ? 'a positive' : 'an'} integer; restore the recorded item level.`);
        }
      }
      for (const field of ['statusEffects', 'techniqueGrants', 'causeStatusEffects', 'causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper']) {
        if (entry.blueprint[field] !== undefined && this.#key(entry.blueprint[field]) !== this.#key(scrubBindings(entry.blueprint[field]))) {
          throw new Error(`itemCatalogue blueprint.${field} contains live instance bindings; retain only structural definition data.`);
        }
      }
      if (entry.blueprint.statusEffects !== undefined && (!Array.isArray(entry.blueprint.statusEffects)
          || entry.blueprint.statusEffects.some(effect => effect?.duration !== -1))) {
        throw new Error('itemCatalogue blueprint.statusEffects must contain only permanent intrinsic effects (duration -1).');
      }
      for (const key of [...transientFields, 'id', 'createdAt', 'lastUpdated', 'metadata']) {
        if (Object.prototype.hasOwnProperty.call(entry.blueprint, key)) throw new Error(`itemCatalogue blueprint.${key} is instance state; remove it from the definition.`);
      }
      const key = this.#key(entry.blueprint);
      if (keys.has(key)) throw new Error('itemCatalogue contains duplicate canonical blueprints; preserve one definition per blueprint.');
      ids.add(entry.id); keys.add(key);
    }
  }
  static hydrate(payload) {
    this.validateState(payload);
    this.clear();
    for (const family of payload?.families || []) {
      this.#families.set(family.id, clone(family));
      IdGenerator.register('itemFamily', family.id);
    }
    this.#rebuildFamilyIndices();
    this.#migrationDraft = payload?.migrationDraft ? clone(payload.migrationDraft) : null;
    for (const entry of payload?.definitions || []) {
      const copy = clone(entry);
      this.#definitions.set(copy.id, copy);
      this.#byBlueprint.set(this.#key(copy.blueprint), copy.id);
      this.#retained.add(copy.id);
      IdGenerator.register('itemDefinition', copy.id);
    }
  }
  static clear() {
    this.#definitions.clear(); this.#byBlueprint.clear(); this.#bindings.clear(); this.#retained.clear(); this.#families.clear(); this.#migrationDraft = null; this.#generation += 1;
    this.#familyNames.clear(); this.#familySearch.clear(); this.#familyRevision += 1;
  }
}
module.exports = ItemCatalogue;
