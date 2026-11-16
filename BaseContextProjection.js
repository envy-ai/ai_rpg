'use strict';

/* Scoped, native-format turn update projection. The server supplies the same
 * target DTO builders used by its ordinary base. No prompt path scans a world. */
const ItemContextProjection = require('./ItemContextProjection.js');

const TAGS = Object.freeze({
  actor: { name: 'name', description: 'description', shortDescription: 'description', class: 'class', race: 'race', disposition: 'disposition', isDead: 'isDead', hiddenFromPlayer: 'hidden', personality: 'personality', goals: 'goals', aiNotes: 'aiNotes', relationships: 'relationships', dispositionsTowardsPlayer: 'dispositionsTowardsPlayer', selectedImportantMemories: 'importantMemories', skills: 'skills', abilities: 'abilities', techniques: 'techniques', statusEffects: 'statusEffects', inventory: 'inventory', needs: 'needs' },
  location: { name: 'name', description: 'description', statusEffects: 'statusEffects', exits: 'exits', items: 'items', npcs: 'npcs' },
  region: { name: 'name', description: 'description', secrets: 'secrets', locations: 'locations', connectedRegions: 'connectedRegions' },
  item: { name: 'name', shortDescription: 'shortDescription', description: 'description', quantity: 'count', holderId: 'holderId', rarity: 'rarity', level: 'level', value: 'value', weight: 'weight', equippedSlot: 'equippedSlot', isScenery: 'isScenery', isVehicle: 'isVehicle', isContainer: 'isContainer', requiresCheckToOpen: 'requiresCheckToOpen', hiddenFromPlayer: 'hidden', discoveryDifficulty: 'discoveryDifficulty', containerContents: 'containerContents', statusEffects: 'statusEffects', properties: 'properties', charge: 'chargePool', ammoType: 'ammoType', installedModuleIds: 'installedModuleIds' },
  quest: { name: 'name', description: 'description', level: 'level', rewardXp: 'rewardXp', secretNotes: 'secretNotes', objectives: 'objectives', rewards: 'rewardBenefits', rewardNotes: 'rewardNotes', giver: 'giver' },
  faction: { name: 'name', description: 'description', shortDescription: 'shortDescription', tags: 'tags', goals: 'goals', homeRegionName: 'homeRegionName' },
  mystery: { name: 'name', status: 'status', summary: 'summary', constraints: 'constraints', boxes: 'mysteryBoxes', capacity: 'capacity' },
  tracker: { name: 'name', type: 'type', value: 'value', hidden: 'hidden', guidance: 'guidance', note: 'note' },
  rights: { owners: 'directPropertyFacts', recipients: 'relevantLivingRecipients', entitlements: 'individualEntitlements', providers: 'knownIndividualProviders', repeatableFavors: 'repeatableFavors' },
  world: { time: 'time', date: 'date', weather: 'weather', season: 'season' },
  continuity: { plotSummary: 'plotSummary', plotExpander: 'plotExpander', tonalEvaluation: 'tonalScaleEvaluation', mainQuest: 'mainQuest', factionPlan: 'factionPlan' }
});
const ROOTS = Object.freeze({ actor: { local: 'npc', party: 'member', player: 'player' }, location: 'currentLocation', region: 'currentRegion', item: 'itemProjection', quest: 'quest', faction: 'faction', mystery: 'mysteryThread', tracker: 'trackerProjection', rights: 'rightsProjection', world: 'worldProjection' });
const READY_PROJECTIONS = Object.freeze({ npc: 'actor', location: 'location', region: 'region', thing: 'item', ability: 'actor', technique: 'actor', status: 'actor', quest: 'quest', faction: 'faction' });
const CONTINUITY_GUIDANCE = Object.freeze({ mainQuest: 'main-quest', factionPlan: 'faction-plan', plotSummary: 'plot-summary', plotExpander: 'plot-expander', tonalEvaluation: 'tonal-evaluation' });
const MAIN_QUEST_TAGS = Object.freeze(['title', 'premise', 'currentStage', 'stageExitCondition', 'hiddenDirection', 'possibleHooks', 'castRoles', 'establishedFacts', 'pressure', 'instructions']);
const ITEM_COMPACT_FIELDS = new Set(['name', 'shortDescription', 'description', 'quantity', 'rarity', 'level', 'value', 'equippedSlot', 'isContainer', 'containerContents', 'charge', 'ammoType', 'installedModuleIds', 'requiresCheckToOpen', 'hiddenFromPlayer', 'discoveryDifficulty']);
const REGISTERED_FIELD_TYPES = Object.freeze({ string: 'text', number: 'number', integer: 'integer', boolean: 'boolean', array: 'list', object: 'object' });

function schemasForPlayerPromptFields(fields) {
  if (!Array.isArray(fields)) throw new TypeError('Registered native Player fields must be a list.');
  const actor = {};
  for (const [index, field] of fields.entries()) {
    const name = field?.fieldName;
    if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
      throw new Error(`Registered native Player field[${index}] has an invalid fieldName.`);
    }
    if (Object.hasOwn(TAGS.actor, name) || Object.hasOwn(actor, name)) {
      throw new Error(`Registered native Player field ${name} collides with an ordinary actor projection.`);
    }
    const type = REGISTERED_FIELD_TYPES[field.type];
    if (!type) throw new Error(`Registered native Player field ${name} has unsupported type ${field.type}.`);
    actor[name] = type;
  }
  return { actor };
}

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function plain(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path} must be an object.`);
  return value;
}
function nativeFragment(source, rootTag, tag) {
  const tokens = /<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:_-]*)(?:\s[^<>]*?)?\s*\/?>/g;
  const stack = [];
  let inRoot = false;
  let foundStart = null;
  for (let match; (match = tokens.exec(source)); ) {
    if (match[0].startsWith('<!--')) continue;
    const name = match[1];
    const closing = match[0].startsWith('</');
    const selfClosing = match[0].endsWith('/>');
    if (!inRoot) {
      if (name === rootTag && !closing) { inRoot = true; stack.push(name); }
      continue;
    }
    if (closing) {
      if (stack.at(-1) !== name) throw new Error(`Native base projection has mismatched </${name}>.`);
      if (foundStart !== null && stack.length === 2 && name === tag) return source.slice(foundStart, tokens.lastIndex);
      stack.pop();
      if (!stack.length) return null;
      continue;
    }
    if (stack.length === 1 && name === tag) {
      if (selfClosing) return match[0];
      foundStart = match.index;
    }
    if (!selfClosing) stack.push(name);
  }
  if (inRoot) throw new Error(`Native base projection has an unclosed <${rootTag}> scope.`);
  return null;
}
function nativeDeepFragment(source, tag) {
  const start = new RegExp(`<${tag}(?:\\s[^>]*)?\\s*\\/?>`).exec(source);
  if (!start) return null;
  if (start[0].endsWith('/>')) return start[0];
  const from = start.index;
  const tags = new RegExp(`<\\/?${tag}(?:\\s[^>]*)?\\s*\\/?>`, 'g');
  tags.lastIndex = from;
  let depth = 0;
  for (let match; (match = tags.exec(source)); ) {
    if (match[0].startsWith('</')) depth -= 1;
    else if (!match[0].endsWith('/>')) depth += 1;
    if (depth === 0) return source.slice(from, tags.lastIndex);
  }
  throw new Error(`Native item projection has an unclosed <${tag}> component.`);
}
function semantic(value) {
  if (Array.isArray(value)) return value.map(semantic);
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== null && entry !== undefined) result[key] = semantic(entry);
    }
    return result;
  }
  return value;
}
function fieldValue(dto, projection, field, target) {
  if (projection === 'location' && field === 'npcs') return target.npcs || [];
  if (projection === 'location' && field === 'items') return {
    items: dto.items || [], itemsInScene: target.itemsInScene || [], scenery: dto.scenery || []
  };
  if (projection === 'actor' && field === 'selectedImportantMemories') {
    return (dto.selectedImportantMemories || []).map(entry => entry.memory).filter(Boolean).sort();
  }
  if (projection === 'item' && field === 'quantity') return dto.count;
  if (projection === 'item' && field === 'charge') return dto.chargePool;
  if (projection === 'quest' && field === 'rewards') return dto.rewardBenefits;
  if (projection === 'mystery' && field === 'boxes') return dto.mysteryBoxes;
  if (projection === 'rights' && field === 'owners') return dto.properties;
  if (projection === 'rights' && field === 'entitlements') return dto.individualEntitlements;
  if (projection === 'rights' && field === 'providers') return dto.individualProviders;
  if (projection === 'rights' && field === 'repeatableFavors') return dto.factionFavors;
  if (projection === 'actor' && field === 'goals') return dto.personality?.goals;
  if (projection === 'actor' && field === 'techniques') return target?.techniqueSummaries?.[target.id];
  return dto[field];
}
function worldFieldFragment(nativeXml, field) {
  const worldTime = nativeFragment(nativeXml, 'worldProjection', 'worldTime');
  const withinTime = tag => worldTime && nativeFragment(worldTime, 'worldTime', tag);
  const parts = field === 'time' ? [withinTime('dayIndex'), withinTime('timeMinutes'), withinTime('currentTime'), withinTime('timeSegment')]
    : field === 'date' ? [withinTime('dateLabel'), withinTime('holiday')]
      : field === 'season' ? [withinTime('season'), withinTime('seasonDescription'), withinTime('lighting')]
        : field === 'weather' ? [nativeFragment(nativeXml, 'worldProjection', 'weatherOutside') || nativeFragment(nativeXml, 'worldProjection', 'weather'), nativeFragment(nativeXml, 'worldProjection', 'lightLevel')]
          : null;
  if (!parts) throw new Error(`No native world-condition component for world.${field}.`);
  return parts.filter(Boolean).join('');
}
function fieldText(dto, projection, field, nativeXml, target) {
  const tag = TAGS[projection]?.[field];
  if (!tag) throw new Error(`No native base component for ${projection}.${field}.`);
  const root = projection === 'actor' ? ROOTS.actor[target.scope] : ROOTS[projection];
  const parentTag = projection === 'actor' && ['goals', 'aiNotes'].includes(field) ? 'personality'
    : projection === 'rights' && field !== 'repeatableFavors' ? 'characterPropertyAndIndividualServices' : null;
  const parent = parentTag ? nativeFragment(nativeXml, root, parentTag) : nativeXml;
  const extracted = parent && nativeFragment(parent, parentTag || root, tag);
  if (extracted) return extracted;
  const value = fieldValue(dto, projection, field, target);
  if (value === undefined || value === null || value === '') return `<${tag}/>`;
  if (Array.isArray(value) || typeof value === 'object') throw new Error(`Native base component ${projection}.${field} did not render; do not serialize raw nested data.`);
  return `<${tag}>${escapeXml(value)}</${tag}>`;
}
function scopeKind(projection, target) {
  if (projection === 'actor') return target.scope;
  return target.scope || projection;
}
function componentKey(projection, target, field) {
  return `${projection}:${scopeKind(projection, target)}:${target.id}:${field}`;
}
function wrapComponent(projection, target, fragment) {
  const root = projection === 'actor' ? ROOTS.actor[target.scope] : ROOTS[projection];
  if (!root) return `<${projection} id="${escapeXml(target.id)}">${fragment}</${projection}>`;
  return `<${root} id="${escapeXml(target.id)}">${fragment}</${root}>`;
}

function createBaseContextProjection({ promptEnv, context, resolveTarget, resolveTaskScope }) {
  if (!promptEnv || typeof promptEnv.render !== 'function') throw new TypeError('Native projection needs the active Nunjucks prompt environment.');
  if (typeof resolveTarget !== 'function') throw new TypeError('Native projection needs the shared live target resolver.');
  if (typeof resolveTaskScope !== 'function') throw new TypeError('Native projection needs the focused task-scope resolver.');
  plain(context, 'Native baseline context');
  const registeredActorFields = schemasForPlayerPromptFields(context.playerEntityPromptFields || []).actor;
  const actorTags = Object.freeze({ ...TAGS.actor,
    ...Object.fromEntries(Object.keys(registeredActorFields).map(name => [name, name])) });
  const beforeByOperation = new Map();
  const operationKey = (operationId, operationVersion) => `${operationId.length}:${operationId}${operationVersion.length}:${operationVersion}`;
  function renderFactionPlan(sourceId, plans = context.Globals.getFactionHousekeepingState().factionPlans) {
    const plan = plans.find(entry => entry.factionRef === sourceId);
    if (!plan) return null;
    const faction = resolveTarget({ projection: 'faction', id: sourceId, scope: { kind: 'current' } });
    if (!faction?.dto) throw new Error(`Faction plan ${sourceId} has no canonical faction.`);
    const native = promptEnv.render('_includes/faction-housekeeping-plans.njk', {
      ...context, factionHousekeepingPlans: [plan], factions: [faction.dto]
    });
    const heading = native.indexOf('### ');
    if (heading < 0) throw new Error(`Native faction plan ${sourceId} did not render.`);
    return native.slice(heading).trim();
  }

  function renderMainQuest(questView) {
    const current = questView === undefined
      ? resolveTarget({ projection: 'continuity', id: 'main-quest', scope: { kind: 'current' } })?.dto?.mainQuest
      : questView;
    if (!current) return null;
    const native = promptEnv.render('_includes/main-quest-block.njk', { ...context, mainQuest: current }).trim();
    if (!native.startsWith('<mainQuest ') || !native.endsWith('</mainQuest>')) {
      throw new Error('The active main quest did not render as the ordinary native base block.');
    }
    return native;
  }

  function resolveReadyScope(kind, id) {
    if (typeof id !== 'string' || !id.trim()) throw new TypeError('Native readiness requires a canonical entity ID.');
    if (['ability', 'technique', 'status'].includes(kind)) return { kind: 'unprojected' };
    const projection = { npc: 'actor', thing: 'item', location: 'location', region: 'region', quest: 'quest', faction: 'faction' }[kind];
    if (!projection) throw new Error(`No native readiness projection for ${kind}.`);
    const target = resolveTarget({ projection, id, scope: null, paths: [] });
    if (!target) throw new Error(`Native ${kind} ${id} is unavailable for readiness scope validation.`);
    if (target.outOfScope) return { kind: 'unprojected' };
    if (projection === 'item') {
      if (typeof target.scope !== 'string' || !target.scope.startsWith('holder:')) {
        throw new Error(`Native Thing ${id} has no validated holder scope.`);
      }
      return { kind: 'holder', holderId: target.scope.slice('holder:'.length) };
    }
    if (!target.scope || target.scope === 'player' && kind === 'npc') {
      throw new Error(`Native ${kind} ${id} has no supported readiness scope.`);
    }
    return { kind: target.scope };
  }

  function mainQuestParts(native) {
    const prominence = /^<mainQuest\s+prominence="([^"]*)">/.exec(native)?.[1];
    if (prominence === undefined) throw new Error('The native main-quest block has no prominence component.');
    const parts = new Map([['prominence', prominence]]);
    for (const tag of MAIN_QUEST_TAGS) {
      const fragment = nativeFragment(native, 'mainQuest', tag);
      if (fragment !== null) parts.set(tag, fragment);
    }
    return parts;
  }

  function captureMainQuestBefore(before, native) {
    if (!native) return;
    if (!before.has('guidance:main-quest')) before.set('guidance:main-quest', native);
    for (const [part, value] of mainQuestParts(native)) {
      const key = `guidance:main-quest:${part}`;
      if (!before.has(key)) before.set(key, value);
    }
  }

  function renderTarget(projection, target) {
    const kind = projection === 'actor'
      ? (target.scope === 'local' ? 'local-actor' : target.scope === 'party' ? 'party-actor' : target.scope)
      : projection;
    if (!['local-actor', 'party-actor', 'player', 'location', 'region', 'item', 'quest', 'faction', 'mystery', 'tracker', 'rights', 'world'].includes(kind)) return null;
    return promptEnv.render('_includes/base-context-projection.njk', {
      ...context,
      targetKind: kind,
      target: target.dto,
      targetNpcs: target.npcs || [],
      targetItemsInScene: target.itemsInScene || [],
      targetPartyMemberIds: target.partyMemberIds || [],
      targetHolderKind: projection === 'item' && target.scope === `holder:${context.Globals.location?.id}` ? 'location' : 'actor',
      techniqueSummaries: target.techniqueSummaries || context.techniqueSummaries
    });
  }

  function projectedFields(projection, target, paths = null) {
    const supported = projection === 'actor' ? actorTags : TAGS[projection];
    if (!supported) throw new Error(`No ordinary shared base projection for ${projection}.`);
    if (projection === 'continuity') {
      throw new Error('Native continuity changes must use scoped actor memory, guidance, or evidence updates; there is no generic ordinary continuity entity renderer.');
    }
    if (projection === 'item') {
      const installedOn = String(target.dto.moduleInstalledOnItemId || '').trim().toLowerCase();
      if (installedOn && !['n/a', 'none', 'null'].includes(installedOn)) return [];
    }
    const compactItems = projection === 'item' && Number(context.Globals.saveFileSaveVersion) >= 1;
    const fields = (paths || Object.keys(supported)).filter(field =>
      (!compactItems || ITEM_COMPACT_FIELDS.has(field))
      && !(compactItems && projection === 'item' && field === 'description' && target.dto.shortDescription?.trim())
      && !(compactItems && projection === 'item' && field === 'shortDescription' && !target.dto.shortDescription?.trim())
      && !(projection === 'actor' && target.scope === 'remote' && !['name', 'description'].includes(field))
      && !(projection === 'world' && !['time', 'date', 'weather', 'season'].includes(field))
      && !((projection === 'region' || projection === 'location') && target.scope === 'remote' && !['name', 'description'].includes(field))
      && !((projection === 'region' || projection === 'location') && target.scope === 'remote' && field === 'description' && !target.dto.description));
    const nativeXml = target.scope === 'remote' && ['actor', 'location', 'region'].includes(projection)
      ? null : renderTarget(projection, target);
    return fields.map(field => {
      if (!Object.hasOwn(supported, field)) throw new Error(`No native base field ${projection}.${field}.`);
      if (projection === 'world') {
        const nativeField = worldFieldFragment(nativeXml, field);
        return nativeField ? {
          key: componentKey(projection, target, field), value: nativeField,
          text: `<worldConditions>${nativeField}</worldConditions>`
        } : null;
      }
      const value = fieldValue(target.dto, projection, field, target);
      if (value === undefined || value === null) return null;
      if (projection === 'tracker') return {
        key: componentKey(projection, target, field), value: semantic(value),
        text: `${escapeXml(target.id)} | ${field}=${escapeXml(value)}`
      };
      if (projection === 'actor' && target.scope === 'remote') return {
        key: componentKey(projection, target, field), value: semantic(value),
        text: field === 'name'
          ? `Character ${escapeXml(target.id)} is ${escapeXml(value)}.`
          : `${escapeXml(target.dto.name)}: ${escapeXml(value)}`
      };
      if ((projection === 'location' || projection === 'region') && target.scope === 'remote') return {
        key: componentKey(projection, target, field), value: semantic(value),
        text: `${projection === 'location' ? 'Location' : 'Region'} ${escapeXml(target.id)} ${field}: ${escapeXml(value)}`
      };
      const tag = supported[field];
      const root = projection === 'actor' ? ROOTS.actor[target.scope] : ROOTS[projection];
      const parentTag = projection === 'actor' && ['goals', 'aiNotes'].includes(field) ? 'personality'
        : projection === 'rights' && field !== 'repeatableFavors' ? 'characterPropertyAndIndividualServices' : null;
      const parent = nativeXml && parentTag ? nativeFragment(nativeXml, root, parentTag) : nativeXml;
      const nativeField = projection === 'location' && field === 'items'
        ? ['items', 'itemsInScene', 'sceneryList'].map(name => nativeFragment(nativeXml, root, name)).filter(Boolean).join('')
        : projection === 'item' && !compactItems
        ? nativeDeepFragment(nativeXml, tag)
        : parent && nativeFragment(parent, parentTag || root, tag);
      if (nativeXml && !nativeField && projection !== 'item') return null;
      if (projection === 'item' && !compactItems && !nativeField) return null;
      let text;
      if (compactItems && field === 'quantity') {
        text = promptEnv.globals?.canonicalItemFamiliesV3 === true
          ? `* ${escapeXml(target.dto.name)} [${escapeXml(target.id)}] x${escapeXml(value)}`
          : `${escapeXml(target.dto.name)}: quantity ${escapeXml(value)};`;
      } else if (compactItems && field === 'name') {
        text = `Item ${escapeXml(target.id)}: ${escapeXml(value)}.`;
      } else if (compactItems && typeof value !== 'object') {
        text = `${escapeXml(target.dto.name)} [${escapeXml(target.id)}]: ${field} ${escapeXml(value)}.`;
      } else if (compactItems && field === 'containerContents') {
        const contents = ItemContextProjection.render(value, {
          useShortDescriptions: true,
          rarityDefinitions: context.rarityDefinitions || [],
          currencyName: context.setting?.currencyName,
          currencyNamePlural: context.setting?.currencyNamePlural
        });
        text = `<containerContents itemId="${escapeXml(target.id)}">${contents}</containerContents>`;
      } else if (compactItems && field === 'charge') {
        text = `${escapeXml(target.dto.name)} [${escapeXml(target.id)}]: charge ${escapeXml(value.amount)}/${escapeXml(value.capacity)} ${escapeXml(value.unit)} (${escapeXml(value.mode)}).`;
      } else if (compactItems && field === 'installedModuleIds') {
        text = `${escapeXml(target.dto.name)} [${escapeXml(target.id)}]: installed modules ${value.map(escapeXml).join(', ')}.`;
      } else {
        text = wrapComponent(projection, target,
          projection === 'item' || (projection === 'location' && field === 'items')
            || (projection === 'actor' && Object.hasOwn(registeredActorFields, field))
            ? nativeField : fieldText(target.dto, projection, field, nativeXml, target));
      }
      if (compactItems && target.dto.hiddenFromPlayer) {
        text = `<hiddenThing id="${escapeXml(target.id)}">${text}</hiddenThing>`;
      } else if (compactItems && target.dto.isScenery) {
        text = `Scenery ${text}`;
      }
      return {
        key: componentKey(projection, target, field),
        value: field === 'selectedImportantMemories' ? semantic(value)
          : (projection === 'item' && compactItems ? semantic(value) : (nativeField || semantic(value))),
        text
      };
    }).filter(Boolean);
  }

  function captureBaseline(baseContext = context) {
    plain(baseContext, 'Native baseline context');
    const coverage = new Map();
    const characterInventoryVisible = !(baseContext.omitInventoryItems
      && baseContext.config?.prompt_uses_caching !== true);
    const add = (projection, target) => {
      if (!target || !target.id) return;
      for (const component of projectedFields(projection, target)) coverage.set(component.key, component.value);
    };
    const player = baseContext.currentPlayer;
    if (player) add('actor', { id: baseContext.Globals.currentPlayer.id, scope: 'player', dto: player, techniqueSummaries: baseContext.techniqueSummaries });
    for (const actor of baseContext.party || []) add('actor', { id: actor.id, scope: 'party', dto: actor, techniqueSummaries: baseContext.techniqueSummaries });
    const shared = baseContext.sharedLocationScope || baseContext;
    for (const actor of shared.npcs || []) add('actor', { id: actor.id, scope: 'local', dto: actor, techniqueSummaries: baseContext.techniqueSummaries });
    for (const [id, entry] of baseContext.nativeRemoteActorIndex || []) {
      if (id && entry) add('actor', { id, scope: 'remote', dto: entry });
    }
    for (const [id, entry] of baseContext.nativeWorldIndex?.regions || []) add('region', { id, scope: 'remote', dto: entry });
    for (const [id, entry] of baseContext.nativeWorldIndex?.locations || []) add('location', { id, scope: 'remote', dto: entry });
    if (shared.currentLocation && baseContext.Globals.location?.id) add('location', {
      id: baseContext.Globals.location.id, scope: 'current', dto: shared.currentLocation,
      npcs: shared.npcs || [], itemsInScene: shared.itemsInScene || [], partyMemberIds: baseContext.partyMemberIds || [],
      techniqueSummaries: baseContext.techniqueSummaries
    });
    if (shared.regionContext && baseContext.Globals.region?.id) add('region', { id: baseContext.Globals.region.id, scope: 'current', dto: shared.regionContext });
    const playerId = baseContext.Globals.currentPlayer?.id;
    if (characterInventoryVisible) for (const item of player?.inventory || []) if (item?.id) {
      add('item', { id: item.id, scope: `holder:${playerId}`, dto: item });
    }
    const locationId = baseContext.Globals.location?.id;
    const sceneItems = new Map([...(shared.itemsInScene || []), ...((shared.currentLocation?.items || []))].filter(item => item?.id).map(item => [item.id, item]));
    for (const item of sceneItems.values()) add('item', { id: item.id, scope: `holder:${locationId}`, dto: item });
    if (characterInventoryVisible) for (const actor of [...(baseContext.party || []), ...(shared.npcs || [])]) {
      for (const item of actor.inventory || []) if (item?.id) {
        add('item', { id: item.id, scope: `holder:${actor.id}`, dto: item });
      }
    }
    for (const quest of player?.currentQuests || []) if (quest?.id) add('quest', { id: quest.id, scope: 'player', dto: quest });
    for (const faction of baseContext.factions || []) if (faction?.id) add('faction', { id: faction.id, scope: 'global', dto: faction });
    for (const thread of baseContext.activeMysteryThreads || []) if (thread?.id) add('mystery', { id: thread.id, scope: 'active', dto: thread });
    for (const tracker of baseContext.trackers || []) if (tracker?.id) add('tracker', { id: tracker.id, scope: 'global', dto: tracker });
    if (baseContext.rewardOwnershipContext && playerId) add('rights', {
      id: playerId, scope: 'current', dto: { ...baseContext.rewardOwnershipContext, factionFavors: baseContext.factionFavors || [] }
    });
    if (baseContext.worldTime) add('world', { id: 'world', scope: 'current', dto: baseContext.worldTime });
    if (typeof baseContext.plotSummary === 'string' && baseContext.plotSummary.trim()) coverage.set('guidance:plot-summary', baseContext.plotSummary);
    if (typeof baseContext.plotExpander === 'string' && baseContext.plotExpander.trim()) coverage.set('guidance:plot-expander', baseContext.plotExpander);
    if (typeof baseContext.tonalScaleEvaluation === 'string' && baseContext.tonalScaleEvaluation.trim()) coverage.set('guidance:tonal-evaluation', baseContext.tonalScaleEvaluation);
    if (baseContext.mainQuest) {
      const native = renderMainQuest(baseContext.mainQuest);
      coverage.set('guidance:main-quest', native);
      for (const [part, value] of mainQuestParts(native)) coverage.set(`guidance:main-quest:${part}`, value);
    }
    for (const plan of baseContext.factionHousekeepingPlans || []) {
      coverage.set(`guidance:faction-plan:${plan.factionRef}`, renderFactionPlan(plan.factionRef, baseContext.factionHousekeepingPlans));
    }
    return coverage;
  }

  function captureBefore({ operationId, operationVersion, changes }) {
    if (typeof operationId !== 'string' || !operationId.trim() || typeof operationVersion !== 'string' || !operationVersion.trim()) {
      throw new TypeError('Native projection before-capture requires stable operationId and operationVersion.');
    }
    if (!Array.isArray(changes)) throw new TypeError('Native projection before-capture changes must be a list.');
    const key = operationKey(operationId, operationVersion);
    const before = beforeByOperation.get(key) || new Map();
    for (const change of changes) {
      if (change.type === 'guidance' && change.guidanceKind === 'faction-plan') {
        const current = renderFactionPlan(change.sourceId);
        if (current !== null && !before.has(`guidance:faction-plan:${change.sourceId}`)) before.set(`guidance:faction-plan:${change.sourceId}`, current);
        continue;
      }
      if (change.type === 'guidance' && change.guidanceKind === 'main-quest') {
        const current = renderMainQuest();
        captureMainQuestBefore(before, current);
        continue;
      }
      const projection = change.type === 'entity-ready'
        ? (change.entityKind === 'status' && change.scope?.kind === 'current' ? 'location' : READY_PROJECTIONS[change.entityKind])
        : change.projection;
      if (!projection || !TAGS[projection]) continue;
      const definitionField = change.type === 'entity-ready'
        ? { ability: 'abilities', technique: 'techniques', status: 'statusEffects' }[change.entityKind] : null;
      const targetId = definitionField
        ? (change.scope?.id || (change.scope?.kind === 'player' ? context.Globals.currentPlayer?.id : null))
        : change.id;
      if (!targetId) continue;
      const paths = definitionField ? [definitionField]
        : change.type === 'entity' ? [...change.set.map(entry => entry.path), ...(change.remove || [])] : null;
      const capturePaths = projection === 'actor' || projection === 'item' && paths?.includes('holderId') ? null : paths;
      const target = resolveTarget({ projection, id: targetId, scope: change.scope || null, paths: capturePaths });
      if (!target?.dto) continue;
      if (projection === 'continuity') {
        for (const field of capturePaths || []) {
          const kind = CONTINUITY_GUIDANCE[field];
          if (!kind) throw new Error(`No native continuity guidance component for ${field}.`);
          if (field === 'factionPlan') {
            const plan = renderFactionPlan(change.id);
            if (plan !== null && !before.has(`guidance:faction-plan:${change.id}`)) before.set(`guidance:faction-plan:${change.id}`, plan);
            continue;
          }
          if (target.dto[field]) {
            if (field === 'mainQuest') captureMainQuestBefore(before, renderMainQuest(target.dto[field]));
            else if (!before.has(`guidance:${kind}`)) before.set(`guidance:${kind}`, semantic(target.dto[field]));
          }
        }
        continue;
      }
      for (const component of projectedFields(projection, target, capturePaths)) {
        if (!before.has(component.key)) before.set(component.key, component.value);
      }
      if (projection === 'actor' && target.scope !== 'remote') {
        for (const item of target.dto.inventory || []) {
          if (!item?.id) continue;
          for (const component of projectedFields('item', { id: item.id, scope: `holder:${target.id}`, dto: item })) {
            if (!before.has(component.key)) before.set(component.key, component.value);
          }
        }
      }
    }
    beforeByOperation.set(key, before);
  }

  function projectChange(change, { runtimeGeneration, turnToken, operationId, operationVersion,
    isCovered = () => false, getCoveredValue = () => undefined } = {}) {
    if (change.type === 'entity-ready' && change.scope.kind === 'unprojected') {
      if (resolveReadyScope(change.entityKind, change.id).kind !== 'unprojected') {
        throw new Error(`Native ${change.entityKind} ${change.id} became projected; use its final scoped readiness handle.`);
      }
      return { components: [] };
    }
    if (change.type === 'party-membership') {
      const target = resolveTarget({ projection: 'actor', id: change.actorId, scope: { kind: 'membership' } });
      if (!target?.dto?.name) throw new Error(`Native party member ${change.actorId} has no canonical name.`);
      return { membershipName: target.dto.name };
    }
    if (change.type === 'evidence') {
      const label = change.evidenceKind === 'hidden-story-note' ? 'hiddenStoryNote'
        : change.evidenceKind === 'native-receipt' ? 'committedReceipt'
          : change.evidenceKind === 'offscreen-report' ? 'offscreenReport' : 'publishedPassage';
      return { occurrences: [{ id: change.evidenceId, text: `<${label}>${escapeXml(change.text)}</${label}>` }] };
    }
    if (change.type === 'guidance') {
      const label = { 'plot-summary': 'plotSummary', 'plot-expander': 'plotExpander', 'tonal-evaluation': 'tonalScaleEvaluation', 'faction-plan': 'factionPlan', 'main-quest': 'mainQuest' }[change.guidanceKind];
      if (!label) throw new Error(`No native guidance component for ${change.guidanceKind}.`);
      if (change.guidanceKind === 'main-quest') {
        const target = resolveTarget({ projection: 'continuity', id: 'main-quest', scope: { kind: 'current' } });
        if (target?.sourceId !== change.sourceId) {
          throw new Error(`contextUpdate.guidance.sourceId: "${change.sourceId}" is not the active native main quest ID.`);
        }
      }
      const text = change.guidanceKind === 'faction-plan' ? renderFactionPlan(change.sourceId)
        : change.guidanceKind === 'main-quest' ? renderMainQuest() : change.text;
      if (text === null) throw new Error(`Native guidance ${change.guidanceKind} for ${change.sourceId} is not installed; use an explicit removal.`);
      if (['faction-plan', 'main-quest'].includes(change.guidanceKind) && change.text !== text) {
        throw new Error(`contextUpdate.guidance ${change.sourceId}: text must be the exact native ${change.guidanceKind} block; use the matching nativeProjection renderer.`);
      }
      const before = beforeByOperation.get(operationKey(operationId, operationVersion));
      const coverageKey = `guidance:${change.guidanceKind}${change.guidanceKind === 'faction-plan' ? `:${change.sourceId}` : ''}`;
      if (change.guidanceKind === 'main-quest') {
        const parts = mainQuestParts(text);
        const firstBirth = !isCovered(coverageKey) && !before?.has(coverageKey);
        const components = [{ key: coverageKey, value: text, coveredOnly: true,
          beforeCovered: before?.has(coverageKey) === true,
          ...(before?.has(coverageKey) ? { beforeValue: before.get(coverageKey) } : {}) }];
        for (const part of ['prominence', ...MAIN_QUEST_TAGS]) {
          const key = `${coverageKey}:${part}`;
          const value = parts.get(part);
          if (value === undefined && !isCovered(key) && !before?.has(key)) continue;
          const component = value === undefined
            ? { key, removed: true, text: `<mainQuest><remove>${escapeXml(part)}</remove></mainQuest>` }
            : { key, value, ...(firstBirth
              ? { coveredOnly: true }
              : { text: part === 'prominence' ? `<mainQuest prominence="${escapeXml(value)}"/>` : `<mainQuest>${value}</mainQuest>` }) };
          component.beforeCovered = before?.has(key) === true;
          if (before?.has(key)) component.beforeValue = before.get(key);
          components.push(component);
        }
        return { components, occurrences: firstBirth
          ? [{ id: `ready:main-quest:${change.sourceId}`, text }] : [] };
      }
      return { components: [{
        key: coverageKey,
        value: text,
        text: change.guidanceKind === 'faction-plan' ? `<${label}>${text}</${label}>` : `<${label}>${escapeXml(text)}</${label}>`,
        beforeCovered: before?.has(coverageKey) === true,
        ...(before?.has(coverageKey) ? { beforeValue: before.get(coverageKey) } : {})
      }] };
    }
    if (change.type === 'entity' && change.projection === 'continuity') {
      if (change.set.length) throw new Error('Use typed guidance for a committed continuity value; entity:continuity supports explicit native guidance removal only.');
      const before = beforeByOperation.get(operationKey(operationId, operationVersion));
      if (turnToken === null && !before) throw new Error(`Native continuity removal needs precommit capture for ${operationId} version ${operationVersion}.`);
      return { components: change.remove.flatMap(field => {
        const kind = CONTINUITY_GUIDANCE[field];
        if (!kind) throw new Error(`No native continuity guidance component for ${field}.`);
        if (field === 'mainQuest') {
          return ['guidance:main-quest', ...['prominence', ...MAIN_QUEST_TAGS].map(part => `guidance:main-quest:${part}`)].map(key => ({
            key, removed: true,
            beforeCovered: before?.has(key) === true,
            ...(key === 'guidance:main-quest'
              ? { text: '<continuity><remove>mainQuest</remove></continuity>' }
              : { coveredOnly: true })
          }));
        }
        const key = `guidance:${kind}${field === 'factionPlan' ? `:${change.id}` : ''}`;
        return [{ key, removed: true,
          beforeCovered: before?.has(key) === true,
          text: field === 'factionPlan'
            ? `<factionPlan id="${escapeXml(change.id)}"><remove/></factionPlan>`
            : `<continuity><remove>${escapeXml(field)}</remove></continuity>` }];
      }) };
    }
    const definitionField = change.type === 'entity-ready'
      ? { ability: 'abilities', technique: 'techniques', status: 'statusEffects' }[change.entityKind] : null;
    const projection = change.type === 'entity-ready'
      ? (change.entityKind === 'status' && change.scope?.kind === 'current' ? 'location' : READY_PROJECTIONS[change.entityKind])
      : change.projection;
    if (!projection) throw new Error(`No native projection for ${change.type}.`);
    const targetId = definitionField
      ? (change.scope.id || (change.scope.kind === 'player' ? context.Globals.currentPlayer?.id : null))
      : change.id;
    if (definitionField && !targetId) return { components: [] }; // Unattached definition has no ordinary shared catalogue.
    const paths = definitionField ? [definitionField]
      : change.type === 'entity' ? [...change.set.map(entry => entry.path), ...change.remove] : null;
    const target = resolveTarget({ projection, id: targetId, scope: change.scope || null,
      paths: projection === 'item' && paths?.includes('holderId') ? null : paths, runtimeGeneration, turnToken });
    const before = typeof operationId === 'string' && typeof operationVersion === 'string'
      ? beforeByOperation.get(operationKey(operationId, operationVersion)) : null;
    if (target?.outOfScope) {
      if (!before) throw new Error(`Native ${projection} ${change.id} left shared scope without precommit coverage for ${operationId} version ${operationVersion}.`);
      const oldKeys = [...before.keys()].filter(key => key.startsWith(`${projection}:`) && key.includes(`:${change.id}:`)
        && (turnToken === null || isCovered(key)));
      return oldKeys.length ? {
        components: oldKeys.map(key => ({ key, removed: true, beforeCovered: true, coveredOnly: true })),
        occurrences: [{ id: `leave-scope:${projection}:${change.id}:${operationId}:${operationVersion}`,
          text: `${projection === 'item' ? 'Item' : projection === 'quest' ? 'Quest' : projection} ${escapeXml(change.id)} left its shared scope.` }]
      } : { components: [] };
    }
    if (change.type === 'entity-ready' && !definitionField && target && ['actor', 'location', 'region'].includes(projection)) {
      const actualScope = target.scope;
      if (change.scope.kind !== actualScope) {
        throw new Error(`Native ${projection} ${change.id} readiness scope ${change.scope.kind} conflicts with actual ${actualScope} base projection; use the final scoped handle.`);
      }
    }
    if (change.type === 'remove') {
      if (!before) throw new Error(`Native removed ${projection} ${change.id} needs its precommit projected coverage.`);
      const marker = `:${change.id}:`;
      const keys = [...before.keys()].filter(key => key.startsWith(`${projection}:`) && key.includes(marker)
        && (turnToken === null || isCovered(key)));
      return {
        components: keys.map(key => ({ key, removed: true, coveredOnly: true, beforeCovered: true })),
        occurrences: keys.length ? [{ id: `removed:${projection}:${change.id}:${operationId}:${operationVersion}`,
          text: `<${projection} id="${escapeXml(change.id)}"><remove/></${projection}>` }] : []
      };
    }
    if (!target?.dto) throw new Error(`Native ${projection} ${change.id} is unavailable for current projection.`);
    const movedItemKeys = projection === 'item' && before
      ? [...before.keys()].filter(key => key.startsWith('item:') && key.includes(`:${change.id}:`)
        && !key.startsWith(`item:${target.scope}:${target.id}:`)) : [];
    const movedSceneKeys = ['actor', 'location', 'region'].includes(projection) && before
      ? [...before.keys()].filter(key => key.startsWith(`${projection}:`) && key.includes(`:${change.id}:`)
        && !key.startsWith(`${projection}:${target.scope}:${target.id}:`)
        && !(projection === 'actor' && (target.scope !== 'remote' || key.startsWith('actor:remote:')))) : [];
    const actorPreviouslyRemote = projection === 'actor' && before
      && [...before.keys()].some(key => key.startsWith(`actor:remote:${change.id}:`));
    const scopeChanged = movedSceneKeys.length > 0 || Boolean(actorPreviouslyRemote && target.scope === 'local');
    const departedActorItemKeys = projection === 'actor' && target.scope === 'remote' && before
      ? [...before.keys()].filter(key => key.startsWith(`item:holder:${change.id}:`)) : [];
    const holderChanged = projection === 'item' && paths?.includes('holderId');
    const newlyVisible = change.type === 'entity'
      && ['quest', 'mystery', 'tracker', 'faction'].includes(projection)
      && !(before && [...before.keys()].some(key => key.startsWith(`${projection}:`) && key.includes(`:${target.id}:`)))
      && !isCovered(componentKey(projection, target, 'name'));
    const components = projectedFields(projection, target, holderChanged || newlyVisible || scopeChanged ? null : paths);
    if (projection === 'actor' && change.type === 'entity') {
      const selection = components.find(component => component.key.endsWith(':selectedImportantMemories'));
      if (selection) {
        const previous = before?.get(selection.key);
        const covered = getCoveredValue(selection.key);
        const prior = Array.isArray(previous) ? previous
          : typeof covered === 'string' ? JSON.parse(covered) : [];
        const current = selection.value;
        const newlySelected = current.filter(memory => !prior.includes(memory));
        const removedSelection = prior.filter(memory => !current.includes(memory));
        selection.text = `<contextViewMemorySelection actorId="${escapeXml(target.id)}">`
          + newlySelected.map(memory => `<selected>${escapeXml(memory)}</selected>`).join('')
          + removedSelection.map(memory => `<noLongerSelected>${escapeXml(memory)}</noLongerSelected>`).join('')
          + '</contextViewMemorySelection>';
      }
    }
    if (movedItemKeys.length) components.unshift(...movedItemKeys.map(key => ({
      key, removed: true, beforeCovered: true, coveredOnly: true
    })));
    if (movedSceneKeys.length) components.unshift(...movedSceneKeys.map(key => ({
      key, removed: true, beforeCovered: true, coveredOnly: true
    })));
    if (departedActorItemKeys.length) components.unshift(...departedActorItemKeys.map(key => ({
      key, removed: true, beforeCovered: true, coveredOnly: true
    })));
    if (change.type === 'entity') {
      const emitted = new Set(components.map(component => component.key));
      for (const field of paths) {
        const key = componentKey(projection, target, field);
        if (emitted.has(key) || (!isCovered(key) && !before?.has(key))) continue;
        components.push({
          key, removed: true,
          text: `<${projection} id="${escapeXml(change.id)}"><remove>${escapeXml(field)}</remove></${projection}>`,
          beforeCovered: before?.has(key) === true
        });
      }
    }
    if (turnToken === null && !before) throw new Error(`Native projection before-capture is required for ${operationId} version ${operationVersion} without a turn epoch.`);
    const fullNative = (change.type === 'entity-ready' && !definitionField) || holderChanged || newlyVisible || scopeChanged
      ? (projection === 'actor' && target.scope === 'remote'
          ? `- ${escapeXml(target.dto.name)}: ${escapeXml(target.dto.description || '')}`
          : ['location', 'region'].includes(projection) && target.scope === 'remote'
            ? `${projection === 'location' ? 'Location' : 'Region'} ${escapeXml(target.id)}: ${escapeXml(target.dto.label)}`
            : renderTarget(projection, target)?.trim()) : null;
    const newComponents = components.filter(component => component.removed !== true);
    const uncoveredBirth = Boolean(fullNative && newComponents.length
      && !actorPreviouslyRemote
      && newComponents.every(component => !isCovered(component.key) && !before?.has(component.key)));
    if (uncoveredBirth && ['actor', 'location'].includes(projection)) {
      const characterInventoryVisible = !(context.omitInventoryItems
        && context.config?.prompt_uses_caching !== true);
      const holderItems = projection === 'actor'
        ? (characterInventoryVisible ? (target.dto.inventory || []) : [])
        : [...(target.dto.items || []), ...(target.itemsInScene || [])];
      for (const item of holderItems) {
        if (!item?.id) continue;
        const childTarget = { id: item.id, scope: `holder:${target.id}`, dto: item };
        for (const child of projectedFields('item', childTarget)) {
          if (!components.some(component => component.key === child.key)) components.push(child);
        }
      }
      if (projection === 'location') for (const actor of target.npcs || []) {
        if (!actor?.id || target.partyMemberIds?.includes(actor.id)) continue;
        const childTarget = { id: actor.id, scope: 'local', dto: actor,
          techniqueSummaries: target.techniqueSummaries };
        for (const child of projectedFields('actor', childTarget)) {
          if (!components.some(component => component.key === child.key)) components.push(child);
        }
        if (characterInventoryVisible) for (const item of actor.inventory || []) {
          if (!item?.id) continue;
          for (const child of projectedFields('item', { id: item.id, scope: `holder:${actor.id}`, dto: item })) {
            if (!components.some(component => component.key === child.key)) components.push(child);
          }
        }
      }
    }
    if (uncoveredBirth) for (const component of components.filter(entry => entry.removed !== true)) {
      delete component.text;
      component.coveredOnly = true;
    }
    if (projection === 'actor' && target.scope !== 'remote'
      && components.some(component => component.key === componentKey('actor', target, 'inventory')
        && component.removed !== true)) {
      for (const item of target.dto.inventory || []) {
        if (!item?.id) continue;
        for (const child of projectedFields('item', { id: item.id, scope: `holder:${target.id}`, dto: item })) {
          if (!components.some(component => component.key === child.key)) {
            components.push({ ...child, coveredOnly: true, text: undefined });
            delete components.at(-1).text;
          }
        }
      }
    }
    if (projection === 'actor' && target.scope === 'local' && actorPreviouslyRemote) {
      for (const field of ['name', 'description']) {
        const localKey = componentKey('actor', target, field);
        const remoteKey = `actor:remote:${target.id}:${field}`;
        const local = components.find(component => component.key === localKey);
        if (!local || local.removed) continue;
        const remote = before?.get(remoteKey);
        const representedValue = fieldValue(target.dto, 'actor', field, target);
        if (remote !== undefined && JSON.stringify(remote) === JSON.stringify(representedValue)) {
          delete local.text;
          local.coveredOnly = true;
        }
      }
    }
    for (const component of components) {
      if (component.removed === true) continue;
      if (before?.has(component.key)) {
        component.beforeCovered = true;
        component.beforeValue = before.get(component.key);
      } else component.beforeCovered = false;
    }
    const moveOccurrence = movedItemKeys.length ? [{
      id: `move:${change.id}:${operationId}:${operationVersion}`,
      text: `Item ${escapeXml(change.id)} left its former holder.`
    }] : projection === 'actor' && movedSceneKeys.length && target.scope === 'remote' ? [{
      id: `actor-departure:${change.id}:${operationId}:${operationVersion}`,
      text: `${escapeXml(target.dto.name || change.id)} left the current scene.`
    }] : [];
    return uncoveredBirth
      ? { components, occurrences: [...moveOccurrence, { id: `ready:${projection}:${target.scope}:${target.id}`, text: fullNative }] }
      : { components, occurrences: moveOccurrence };
  }

  return Object.freeze({ captureBaseline, captureBefore, renderFactionPlan, renderMainQuest, resolveReadyScope,
    releaseBefore: ({ operationId, operationVersion }) => beforeByOperation.delete(operationKey(operationId, operationVersion)),
    projectChange, refreshTaskContext: (baseContext, options = {}) => {
      const task = resolveTaskScope(options.locationOverride || null);
      plain(task, 'Native task location projection');
      const playerId = baseContext.Globals.currentPlayer?.id;
      if (!playerId) throw new Error('Native task refresh requires the current player.');
      const currentPlayerTarget = resolveTarget({ projection: 'actor', id: playerId, scope: { kind: 'task' } });
      if (!currentPlayerTarget?.dto) throw new Error(`Native task refresh cannot resolve player ${playerId}.`);
      const rawParty = baseContext.Globals.currentPlayer.getPartyMembers?.() || [];
      const partyIds = Array.from(rawParty);
      const partyTargets = partyIds.map(id => resolveTarget({ projection: 'actor', id, scope: { kind: 'task' } }));
      for (const [index, target] of partyTargets.entries()) {
        if (!target?.dto) throw new Error(`Native task refresh cannot resolve party member ${partyIds[index]}.`);
      }
      const party = partyTargets.map(target => target.dto);
      const currentWorld = resolveTarget({ projection: 'world', id: 'world', scope: { kind: 'task' } });
      const currentRights = resolveTarget({ projection: 'rights', id: playerId, scope: { kind: 'task' } });
      if (!currentWorld?.dto || !currentRights?.dto) throw new Error('Native task refresh cannot resolve current conditions or rights.');
      const refreshed = {
        ...baseContext,
        currentPlayer: currentPlayerTarget.dto,
        party,
        partyMemberIds: partyIds,
        currentRegion: task.regionContext,
        currentLocation: task.locationContext,
        isExterior: task.locationContext?.isExterior,
        npcs: task.npcs,
        itemsInScene: task.itemsInScene,
        worldTime: currentWorld.dto,
        currentVehicle: baseContext.Globals.currentPlayer.currentVehicle || null,
        rewardOwnershipContext: currentRights.dto,
        techniqueSummaries: {
          ...(baseContext.techniqueSummaries || {}),
          ...(currentPlayerTarget.techniqueSummaries || {}),
          ...partyTargets.reduce((result, target) => Object.assign(result, target?.techniqueSummaries || {}), {}),
          ...(task.techniqueSummaries || {})
        },
        taskLocationOverrideActive: Boolean(options.locationOverride),
        sharedLocationScope: baseContext.sharedLocationScope
      };
      if (baseContext.nativeHistoryProjection) Object.defineProperty(refreshed, 'nativeHistoryProjection', {
        value: baseContext.nativeHistoryProjection, enumerable: false
      });
      Object.defineProperty(refreshed, 'nativeProjection', { value: baseContext.nativeProjection, enumerable: false });
      return refreshed;
    } });
}

module.exports = { createBaseContextProjection, schemasForPlayerPromptFields };
