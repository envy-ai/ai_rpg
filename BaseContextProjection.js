'use strict';

/* Scoped, native-format turn update projection. The server supplies the same
 * target DTO builders used by its ordinary base. No prompt path scans a world. */
const ItemContextProjection = require('./ItemContextProjection.js');
const { isNarrativeFactionPlan } = require('./FactionHousekeepingState.js');
const { projectMarkdownRows, renderCompactItemCharge } = require('./BaseContextMarkdownRows.js');
const { appliedStatusRows } = require('./applied_status_markdown.js');
const { indexActionItemFamilies, indexRemoteActionItemFamilies, renderRemoteActionItemLines,
  renderActionItemDetails } = require('./ActionItemDetails.js');

const TAGS = Object.freeze({
  actor: { name: 'name', description: 'description', shortDescription: 'description', class: 'class', race: 'race', disposition: 'disposition', isDead: 'isDead', hiddenFromPlayer: 'hidden', personalityType: 'type', personalityTraits: 'traits', personalityNotes: 'notes', goals: 'goals', aiNotes: 'aiNotes', relationships: 'relationships', dispositionsTowardsPlayer: 'dispositionsTowardsPlayer', selectedImportantMemories: 'importantMemories', skills: 'skills', abilities: 'abilities', techniques: 'techniques', statusEffects: 'statusEffects', inventory: 'inventory', needs: 'needs', modStatusSections: 'modStatus', playerGuidance: 'playerGuidance', currency: 'currency', activeQuestCount: 'activeQuestCount' },
  location: { name: 'name', description: 'description', statusEffects: 'statusEffects', exits: 'exits', items: 'items', npcs: 'npcs' },
  region: { name: 'name', description: 'description', secrets: 'secrets', locations: 'locations', connectedRegions: 'connectedRegions' },
  item: { name: 'name', shortDescription: 'shortDescription', description: 'description', quantity: 'count', holderId: 'holderId', rarity: 'rarity', level: 'level', value: 'value', weight: 'weight', equippedSlot: 'equippedSlot', isScenery: 'isScenery', isVehicle: 'isVehicle', isContainer: 'isContainer', requiresCheckToOpen: 'requiresCheckToOpen', hiddenFromPlayer: 'hidden', discoveryDifficulty: 'discoveryDifficulty', containerContents: 'containerContents', statusEffects: 'statusEffects', properties: 'properties', charge: 'chargePool', ammoType: 'ammoType', installedModuleIds: 'installedModuleIds', modPromptXml: 'modPromptXml' },
  quest: { name: 'name', description: 'description', level: 'level', rewardXp: 'rewardXp', secretNotes: 'secretNotes', objectives: 'objectives', rewards: 'rewardBenefits', rewardNotes: 'rewardNotes', giver: 'giver' },
  faction: { name: 'name', description: 'description', shortDescription: 'shortDescription', tags: 'tags', goals: 'goals', homeRegionName: 'homeRegionName' },
  mystery: { name: 'name', status: 'status', summary: 'summary', constraints: 'constraints', boxes: 'mysteryBoxes', capacity: 'capacity' },
  tracker: { name: 'name', type: 'type', value: 'value', hidden: 'hidden', guidance: 'guidance', note: 'note' },
  rights: { owners: 'directPropertyFacts', recipients: 'relevantLivingRecipients', entitlements: 'individualEntitlements', providers: 'knownIndividualProviders', repeatableFavors: 'repeatableFavors' },
  world: { time: 'time', date: 'date', weather: 'weather', season: 'season', vehicle: 'vehicle' },
  continuity: { plotSummary: 'plotSummary', plotExpander: 'plotExpander', tonalEvaluation: 'tonalScaleEvaluation', mainQuest: 'mainQuest', factionPlan: 'factionPlan' }
});
const ROOTS = Object.freeze({ actor: { local: 'npc', party: 'member', player: 'player' }, location: 'currentLocation', region: 'currentRegion', item: 'itemProjection', quest: 'quest', faction: 'faction', mystery: 'mysteryThread', tracker: 'trackerProjection', rights: 'rightsProjection', world: 'worldProjection' });
const READY_PROJECTIONS = Object.freeze({ npc: 'actor', location: 'location', region: 'region', thing: 'item', ability: 'actor', technique: 'actor', status: 'actor', quest: 'quest', faction: 'faction' });
const CONTINUITY_GUIDANCE = Object.freeze({ mainQuest: 'main-quest', factionPlan: 'faction-plan', plotSummary: 'plot-summary', plotExpander: 'plot-expander', tonalEvaluation: 'tonal-evaluation' });
const MAIN_QUEST_TAGS = Object.freeze(['title', 'premise', 'currentStage', 'currentSubstage', 'currentObjective', 'stageExitCondition', 'substageExitCondition', 'hiddenDirection', 'possibleHooks', 'castRoles', 'establishedFacts', 'pressure', 'instructions']);
const MAIN_QUEST_ROW_TAGS = Object.freeze({ possibleHooks: 'hook', castRoles: 'role', establishedFacts: 'fact' });
const ITEM_COMPACT_FIELDS = new Set(['name', 'shortDescription', 'description', 'quantity', 'rarity', 'level', 'value', 'equippedSlot', 'isContainer', 'containerContents', 'statusEffects', 'charge', 'ammoType', 'installedModuleIds', 'requiresCheckToOpen', 'hiddenFromPlayer', 'discoveryDifficulty']);
const REGISTERED_FIELD_TYPES = Object.freeze({ string: 'text', number: 'number', integer: 'integer', boolean: 'boolean', array: 'list', object: 'object' });
const XML_ROW_TAGS = Object.freeze({
  actor: { goals: 'goal', dispositionsTowardsPlayer: 'dispositionTowardsPlayer', abilities: 'ability', inventory: 'item' },
  location: { exits: 'exit', npcs: 'npc', statusEffects: 'effect' },
  region: { secrets: 'secret', locations: 'locationName' },
  item: { containerContents: 'containedItem' },
  quest: { objectives: 'objective', rewards: 'benefit', rewardNotes: 'note' },
  faction: { tags: 'tag', goals: 'goal' },
  mystery: { constraints: 'constraint', boxes: 'mysteryBox' },
  rights: { owners: 'property', recipients: 'character', entitlements: 'favor', providers: 'provider', repeatableFavors: 'favor' }
});
const VEHICLE_FIELDS = Object.freeze(['name', 'description', 'isUnderway', 'hasArrived', 'isArriving',
  'location', 'destination', 'destinationResolved', 'pendingDestination.location',
  'pendingDestination.region', 'pendingDestination.rawText', 'minutesToDestination', 'timeToDestination']);

function schemasForPlayerPromptFields(fields) {
  if (!Array.isArray(fields)) throw new TypeError('Registered native Player fields must be a list.');
  const actor = {};
  for (const [index, field] of fields.entries()) {
    const name = field?.fieldName;
    if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
      throw new Error(`Registered native Player field[${index}] has an invalid fieldName.`);
    }
    if (name === 'personality' || Object.hasOwn(TAGS.actor, name) || Object.hasOwn(actor, name)) {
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
function nativeChildFragments(source, parentTag, childTag) {
  if (!source) return [];
  const tokens = /<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:_-]*)(?:\s[^<>]*?)?\s*\/?>/g;
  const stack = [];
  const rows = [];
  let rowStart = null;
  let parentSeen = false;
  for (let match; (match = tokens.exec(source)); ) {
    if (match[0].startsWith('<!--')) continue;
    const name = match[1];
    const closing = match[0].startsWith('</');
    const selfClosing = match[0].endsWith('/>');
    if (!parentSeen) {
      if (name === parentTag && !closing) {
        parentSeen = true;
        if (!selfClosing) stack.push(name);
      }
      continue;
    }
    if (closing) {
      if (stack.at(-1) !== name) throw new Error(`Native ${parentTag} row projection has mismatched </${name}>.`);
      if (rowStart !== null && stack.length === 2 && name === childTag) {
        rows.push(source.slice(rowStart, tokens.lastIndex));
        rowStart = null;
      }
      stack.pop();
      if (!stack.length) return rows;
      continue;
    }
    if (stack.length === 1 && name === childTag) {
      if (selfClosing) rows.push(match[0]);
      else rowStart = match.index;
    }
    if (!selfClosing) stack.push(name);
  }
  if (stack.length) throw new Error(`Native ${parentTag} row projection has an unclosed field.`);
  return rows;
}
function nativeXmlRows(projection, field, target, nativeField, value) {
  const childTag = XML_ROW_TAGS[projection]?.[field];
  if (!childTag) return null;
  if (!Array.isArray(value)) throw new Error(`Native ${projection}.${field} rows require a projected list.`);
  const parentTag = TAGS[projection][field];
  let sources = value;
  if (projection === 'location' && field === 'npcs') {
    const party = new Set(target.partyMemberIds || []);
    sources = value.filter(entry => !entry?.id || !party.has(entry.id));
  }
  if (projection === 'actor' && field === 'inventory') {
    sources = value.filter(item => ['', 'n/a', 'none', 'null']
      .includes(String(item?.moduleInstalledOnItemId || '').trim().toLowerCase()));
  }
  if (projection === 'mystery' && field === 'boxes') sources = value.filter(entry => !entry?.resolved);
  const fragments = nativeChildFragments(nativeField, parentTag, childTag);
  if (fragments.length !== sources.length) {
    throw new Error(`Native ${projection}.${field} rendered ${fragments.length} rows for ${sources.length} eligible source entries.`);
  }
  return { parentTag, rows: sources.map((source, index) => {
    const identity = projection === 'quest' && field === 'objectives' ? `index:${index + 1}`
      : typeof source === 'string' ? `text:${source}`
        : projection === 'rights' && field === 'owners' ? `property:${source?.kind}:${source?.id}`
          : projection === 'rights' && field === 'repeatableFavors'
            ? `favor:${source?.providerKind}:${source?.providerId}:${source?.favorId}`
            : source?.favorId ? `favor:${source.favorId}`
        : source?.id ? `id:${source.id}`
          : source?.targetId ? `target:${source.targetId}`
            : source?.sourceId ? `source:${source.sourceId}`
              : source?.type ? `type:${source.type}`
                : source?.name ? `name:${source.name}`
                  : `value:${JSON.stringify(semantic(source))}`;
    if (projection === 'rights' && field === 'repeatableFavors') {
      const text = fragments[index];
      const status = nativeFragment(text, 'favor', 'status');
      if (!status) throw new Error(`Native repeatable favor ${identity} has no status.`);
      const value = status.slice('<status>'.length, -'</status>'.length);
      const statusClass = value.startsWith('ready in ') ? 'cooldown'
        : value === 'available' || value === 'needs presence' ? value : null;
      if (!statusClass) throw new Error(`Native repeatable favor ${identity} has unsupported status ${value}.`);
      const semanticText = text.replace(status, `<status>${statusClass}</status>`);
      return { identity, value: semanticText, text, sectionTag: parentTag,
        deltaText(previous) {
          const minimal = nativeRowStructure(minimalNativeRow(previous, semanticText));
          if (!minimal || minimal.name !== 'favor') throw new Error(`Native repeatable favor ${identity} has no focused row delta.`);
          const identityTags = ['providerKind', 'providerId', 'favorId'];
          const identityText = identityTags.map(tag => nativeFragment(text, 'favor', tag)).join('');
          if (identityTags.some(tag => !nativeFragment(text, 'favor', tag))) {
            throw new Error(`Native repeatable favor ${identity} has incomplete provider identity.`);
          }
          const previousName = nativeFragment(previous, 'favor', 'name');
          const currentName = nativeFragment(semanticText, 'favor', 'name');
          const changed = minimal.children.filter(child => !identityTags.includes(child.name)
            && !(child.name === 'name' && previousName === currentName))
            .map(child => child.text.replace(`<status>${statusClass}</status>`, status)).join('');
          return `<favor>${identityText}${changed}</favor>`;
        } };
    }
    return { identity, value: fragments[index], text: fragments[index], sectionTag: parentTag };
  }) };
}
function nativeModStatusRows(nativeField, sections) {
  if (!Array.isArray(sections)) throw new Error('Native actor.modStatusSections must be a list.');
  const rendered = nativeChildFragments(nativeField, 'modStatus', 'section');
  if (rendered.length !== sections.length) {
    throw new Error(`Native actor.modStatusSections rendered ${rendered.length} sections for ${sections.length} contributors.`);
  }
  const rows = [];
  for (const [sectionIndex, section] of sections.entries()) {
    if (!section || typeof section !== 'object' || typeof section.key !== 'string' || !section.key.trim()
      || !Array.isArray(section.entries)) {
      throw new Error(`Native actor.modStatusSections[${sectionIndex}] requires a key and entries list.`);
    }
    const native = rendered[sectionIndex];
    const opening = /^<section\b[^>]*>/.exec(native)?.[0];
    if (!opening || !opening.includes(`key="${escapeXml(section.key)}"`)) {
      throw new Error(`Native actor.modStatusSections[${sectionIndex}] lost its contributor key.`);
    }
    const sectionIdentity = `section:${section.key}`;
    const sectionTag = `<section key="${escapeXml(section.key)}">`;
    const meta = opening.slice(0, -1) + '/>';
    rows.push({ identity: `${sectionIdentity}:meta`, value: meta, text: meta, sectionTag: 'modStatus' });
    const entries = nativeChildFragments(native, 'section', 'entry');
    if (entries.length !== section.entries.length) {
      throw new Error(`Native actor.modStatusSections[${sectionIndex}] rendered ${entries.length} entries for ${section.entries.length} source rows.`);
    }
    for (const [entryIndex, entry] of section.entries.entries()) {
      if (!entry || typeof entry !== 'object') {
        throw new Error(`Native actor.modStatusSections[${sectionIndex}].entries[${entryIndex}] must be an object.`);
      }
      const entryIdentity = entry.itemId || entry.id || entry.key || entry.slot || entry.name || entry.itemName;
      const identity = `${sectionIdentity}:entry:${entryIdentity === undefined ? `position:${entryIndex}` : String(entryIdentity)}`;
      const fragment = entries[entryIndex];
      rows.push({ identity, value: fragment, text: `${sectionTag}${fragment}</section>`, sectionTag: 'modStatus',
        deltaText(previous) {
          return `${sectionTag}${minimalNativeRow(previous, fragment)}</section>`;
        } });
    }
  }
  return { parentTag: 'modStatus', rows };
}
function nativeItemModRows(nativeField, installedModuleIds, modPromptSources = null) {
  if (typeof nativeField !== 'string') throw new TypeError('Native item mod contribution must be XML text.');
  const wrapper = nativeRowStructure(`<nativeMod>${nativeField}</nativeMod>`);
  if (!wrapper) throw new Error('Native item mod contribution has invalid native XML fragments.');
  const rows = [];
  for (const fragment of wrapper.children) {
    if (fragment.name === 'installedModules') {
      const modules = nativeChildFragments(fragment.text, 'installedModules', 'module');
      if (!Array.isArray(installedModuleIds) || modules.length !== installedModuleIds.length) {
        throw new Error('Native installed-module XML does not match the base Thing installed IDs.');
      }
      for (const [index, native] of modules.entries()) {
        const id = installedModuleIds[index];
        if (typeof id !== 'string' || !id.trim()) throw new Error('Native installed-module row needs its canonical Thing ID.');
        const source = modPromptSources?.get(id);
        const sourceValue = source ? { source: {
          name: source.name, slot: source.slot, description: source.description
        }, visible: native } : native;
        rows.push({ identity: `installedModules:module:${id}`, value: sourceValue,
          text: `<installedModules>${native}</installedModules>`, sectionTag: 'modPromptXml',
          deltaText(previous) {
            const priorVisible = previous && typeof previous === 'object' && typeof previous.visible === 'string'
              ? previous.visible : previous;
            return `<installedModules>${minimalNativeRow(priorVisible, native)}</installedModules>`;
          } });
      }
      continue;
    }
    const native = fragment.text;
    const nativeId = /\b(?:id|key)="([^"]+)"/.exec(native)?.[1]
      || nativeFragment(native, fragment.name, 'id') || '';
    rows.push({ identity: `fragment:${fragment.name}:${nativeId}`, value: native, text: native,
      sectionTag: 'modPromptXml', deltaText(previous) { return minimalNativeRow(previous, native); } });
  }
  return { parentTag: 'modPromptXml', rows };
}
function normalizeNativeRows(descriptor, projection, field) {
  if (!descriptor || !Array.isArray(descriptor.rows) || typeof descriptor.parentTag !== 'string'
    || !descriptor.parentTag.trim()) throw new Error(`Native ${projection}.${field} row descriptor is incomplete.`);
  const counts = new Map();
  for (const row of descriptor.rows) {
    if (typeof row.identity !== 'string' || !row.identity.trim()
      || typeof row.text !== 'string' || !row.text.trim()) {
      throw new Error(`Native ${projection}.${field} row needs identity and native text.`);
    }
    counts.set(row.identity, (counts.get(row.identity) || 0) + 1);
  }
  const duplicates = new Map();
  const rows = descriptor.rows.map(row => {
    const source = semantic(row.value);
    const basis = counts.get(row.identity) > 1
      ? `${row.identity}|${stableValue(source)}` : row.identity;
    const ordinal = (duplicates.get(basis) || 0) + 1;
    duplicates.set(basis, ordinal);
    const normalized = { identity: `${basis}#${ordinal}`, value: source, text: row.text.trim(),
      sectionTag: row.sectionTag || descriptor.parentTag };
    if (row.deltaText !== undefined) {
      if (typeof row.deltaText !== 'function') throw new Error(`Native ${projection}.${field} deltaText must be a function.`);
      Object.defineProperty(normalized, 'deltaText', { value: row.deltaText });
    }
    return normalized;
  });
  return { parentTag: descriptor.parentTag, separator: descriptor.separator || '', rows,
    value: rows.map(({ identity, value, sectionTag }) => ({ identity, value, sectionTag }))
      .sort((left, right) => left.identity.localeCompare(right.identity)) };
}
function nativeRowStructure(fragment) {
  if (typeof fragment !== 'string' || !fragment.startsWith('<')) return null;
  const opening = /^<([A-Za-z][A-Za-z0-9:_-]*)(?:\s[^<>]*?)?\s*\/?>/.exec(fragment);
  if (!opening) return null;
  if (opening[0].endsWith('/>')) return { name: opening[1], opening: opening[0], body: '', children: [] };
  const closing = `</${opening[1]}>`;
  if (!fragment.endsWith(closing)) return null;
  const body = fragment.slice(opening[0].length, -closing.length);
  const tokens = /<!--[\s\S]*?-->|<\/?([A-Za-z][A-Za-z0-9:_-]*)(?:\s[^<>]*?)?\s*\/?>/g;
  const stack = [];
  const children = [];
  let childStart = null;
  let childName = null;
  for (let match; (match = tokens.exec(body)); ) {
    if (match[0].startsWith('<!--')) continue;
    const name = match[1];
    const selfClosing = match[0].endsWith('/>');
    if (match[0].startsWith('</')) {
      if (stack.at(-1) !== name) throw new Error(`Native row has mismatched </${name}>.`);
      stack.pop();
      if (!stack.length && childStart !== null) {
        children.push({ name: childName, text: body.slice(childStart, tokens.lastIndex) });
        childStart = null;
        childName = null;
      }
      continue;
    }
    if (!stack.length) {
      if (selfClosing) children.push({ name, text: match[0] });
      else { childStart = match.index; childName = name; }
    }
    if (!selfClosing) stack.push(name);
  }
  if (stack.length) throw new Error('Native row has an unclosed child tag.');
  return { name: opening[1], opening: opening[0], body, children };
}
function nativeChildKeys(children) {
  const counts = new Map();
  for (const child of children) counts.set(child.name, (counts.get(child.name) || 0) + 1);
  const seen = new Map();
  return children.map(child => {
    let basis = child.name;
    if (counts.get(child.name) > 1) {
      const identity = /\b(?:id|key)="([^"]+)"/.exec(child.text)?.[1]
        || /<(?:id|favorId|needBar|name)>([^<]+)<\//.exec(child.text)?.[1]
        || child.text;
      basis += `:${identity}`;
    }
    const occurrence = (seen.get(basis) || 0) + 1;
    seen.set(basis, occurrence);
    return `${basis}#${occurrence}`;
  });
}
function minimalNativeRow(previous, current) {
  const old = nativeRowStructure(previous);
  const next = nativeRowStructure(current);
  if (!old || !next || old.name !== next.name) return current;
  if (!next.children.length || !old.children.length) {
    return old.body === next.body && old.opening !== next.opening
      ? next.opening.replace(/>$/, '/>') : current;
  }
  const oldKeys = nativeChildKeys(old.children);
  const oldByPosition = new Map(old.children.map((child, index) => [oldKeys[index], child.text]));
  const nextKeys = nativeChildKeys(next.children);
  const changed = [];
  const retained = new Set();
  const hasAttributeId = /\sid\s*=/.test(next.opening);
  let identityChild = null;
  for (const [index, child] of next.children.entries()) {
    const key = nextKeys[index];
    retained.add(key);
    if (!hasAttributeId && !identityChild && ['id', 'name', 'type'].includes(child.name)) identityChild = child.text;
    if (oldByPosition.get(key) !== child.text) changed.push(oldByPosition.has(key)
      ? minimalNativeRow(oldByPosition.get(key), child.text) : child.text);
  }
  for (const key of oldByPosition.keys()) {
    if (!retained.has(key)) changed.push(`<remove identity="${escapeXml(key)}"/>`);
  }
  if (old.opening !== next.opening && !changed.length) return next.opening.replace(/>$/, '/>');
  if (!changed.length) return current;
  if (identityChild && !changed.includes(identityChild)) changed.unshift(identityChild);
  return `${next.opening}${changed.join('')}</${next.name}>`;
}
function isAppliedStatusField(projection, field) {
  return field === 'statusEffects' && (projection === 'actor' || projection === 'item');
}

function wrapAppliedStatus(projection, target, fragment) {
  if (projection === 'item' && target.dto.hiddenFromPlayer) {
    return `<hiddenThing id="${escapeXml(target.id)}">${fragment}</hiddenThing>`;
  }
  return wrapComponent(projection, target, fragment);
}

function rowDeltaText(projection, target, current, prior, parentTag, separator = '') {
  if (!Array.isArray(prior)) throw new Error(`Native ${projection} row coverage must be a list.`);
  const before = new Map(prior.map(row => [row.identity, row]));
  const now = new Map(current.map(row => [row.identity, row]));
  const sections = new Map();
  const add = (section, fragment) => {
    if (!sections.has(section)) sections.set(section, []);
    sections.get(section).push(fragment);
  };
  for (const row of current) {
    const old = before.get(row.identity);
    if (!old || stableValue(old.value) !== stableValue(row.value)) add(row.sectionTag || parentTag,
      old && row.deltaText ? row.deltaText(old.value)
        : old && typeof old.value === 'string' ? minimalNativeRow(old.value, row.text) : row.text);
  }
  for (const row of prior) {
    if (!now.has(row.identity)) add(row.sectionTag || parentTag,
      `<remove identity="${escapeXml(row.identity)}"/>`);
  }
  const appliedStatus = isAppliedStatusField(projection, parentTag);
  const padding = appliedStatus ? '\n' : '';
  let inner = [...sections].map(([section, fragments]) =>
    `<${section}>${padding}${fragments.join(separator)}${padding}</${section}>`).join('');
  if (appliedStatus) return wrapAppliedStatus(projection, target, inner);
  if (projection === 'actor' && parentTag === 'goals') inner = `<personality>${inner}</personality>`;
  if (projection === 'rights' && parentTag !== 'repeatableFavors') {
    inner = `<characterPropertyAndIndividualServices>${inner}</characterPropertyAndIndividualServices>`;
  }
  return wrapComponent(projection, target, inner);
}
function itemRowsCoverageState(projection, currentRows, coveredRows, isCovered, getCoveredValue,
  getItemComponent, isDeferredSource) {
  if (!['actor', 'location'].includes(projection) || !Array.isArray(coveredRows)) return null;
  const old = new Map(coveredRows.map(row => [row.identity, row]));
  if (old.size !== currentRows.length) return null;
  let changed = false;
  let deferred = false;
  for (const row of currentRows) {
    const prior = old.get(row.identity);
    if (!prior || !row.identity.startsWith('id:')) return null;
    if (stableValue(prior.value) === stableValue(row.value)) continue;
    if (!prior.value || !row.value || typeof prior.value !== 'object' || typeof row.value !== 'object') return null;
    const keys = new Set([...Object.keys(prior.value), ...Object.keys(row.value)]);
    const differences = [...keys].filter(key => stableValue(prior.value[key]) !== stableValue(row.value[key]));
    const itemId = row.identity.slice(3).replace(/#\d+$/, '');
    for (const sourceField of differences) {
      const field = { count: 'quantity', chargePool: 'charge' }[sourceField] || sourceField;
      const component = getItemComponent(itemId, field);
      if (!component || !isCovered(component.key)) return null;
      const coveredValue = getCoveredValue(component.key);
      if (coveredValue === stableValue(component.value)) continue;
      if (sourceField === 'description' && isDeferredSource(itemId, component, coveredValue)) {
        deferred = true;
        continue;
      }
      return null;
    }
    changed = true;
  }
  return changed ? (deferred ? 'deferred' : 'conveyed') : null;
}
function modPromptRowDeltaText(target, current, prior) {
  if (!Array.isArray(prior)) throw new Error('Native item mod contribution coverage must be rows.');
  const before = new Map(prior.map(row => [row.identity, row]));
  const now = new Set(current.map(row => row.identity));
  const fragments = [];
  for (const row of current) {
    const old = before.get(row.identity);
    if (!old || stableValue(old.value) !== stableValue(row.value)) {
      fragments.push(old && row.deltaText ? row.deltaText(old.value) : row.text);
    }
  }
  for (const row of prior) {
    if (now.has(row.identity)) continue;
    const moduleId = /^installedModules:module:(.+)#\d+$/.exec(row.identity)?.[1];
    fragments.push(moduleId
      ? `<installedModules><remove moduleId="${escapeXml(moduleId)}"/></installedModules>`
      : `<remove modContribution="${escapeXml(row.identity)}"/>`);
  }
  return wrapComponent('item', target, fragments.join(''));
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
function stableValue(value) {
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort()
    .map(key => `${JSON.stringify(key)}:${stableValue(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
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
  if (projection === 'actor' && field === 'personalityType') return dto.personality?.type ?? '';
  if (projection === 'actor' && field === 'personalityTraits') return dto.personality?.traits ?? '';
  if (projection === 'actor' && field === 'personalityNotes') return dto.personality?.notes ?? '';
  if (projection === 'actor' && field === 'activeQuestCount') return (dto.currentQuests || [])
    .filter(quest => !quest.questLineId).length;
  if (projection === 'actor' && field === 'techniques') return target?.techniqueSummaries?.[target.id];
  if (projection === 'world' && field === 'vehicle') return target?.currentVehicle ?? null;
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
function vehicleProjectedFields(target, nativeXml) {
  const vehicle = target.currentVehicle;
  if (!vehicle) return [];
  const nativeVehicle = nativeFragment(nativeXml, 'worldProjection', 'vehicle');
  if (!nativeVehicle) throw new Error('Current native vehicle did not render in shared conditions.');
  const pending = nativeFragment(nativeVehicle, 'vehicle', 'pendingDestination');
  const valueFor = field => {
    if (field.startsWith('pendingDestination.')) {
      const key = { location: 'locationName', region: 'regionName', rawText: 'rawText' }[field.split('.')[1]];
      return vehicle.pendingDestination?.[key] ?? null;
    }
    if (field === 'minutesToDestination' || field === 'timeToDestination') {
      // The displayed countdown ages with the clock; only an actual ETA change
      // changes the represented trip fact.
      return vehicle.vehicleInfo?.ETA ?? '';
    }
    return vehicle[field] ?? '';
  };
  const result = [];
  for (const field of VEHICLE_FIELDS) {
    const nested = field.startsWith('pendingDestination.');
    const tag = nested ? field.split('.')[1] : field;
    const fragment = nested
      ? pending && nativeFragment(pending, 'pendingDestination', tag)
      : nativeFragment(nativeVehicle, 'vehicle', tag);
    if (!fragment) continue;
    const key = `world:current:world:vehicle.${field}`;
    const text = nested
      ? `<vehicle><pendingDestination>${fragment}</pendingDestination></vehicle>`
      : `<vehicle>${fragment}</vehicle>`;
    result.push({ key, value: valueFor(field), text });
  }
  return result;
}
function fieldText(dto, projection, field, nativeXml, target) {
  const tag = TAGS[projection]?.[field];
  if (!tag) throw new Error(`No native base component for ${projection}.${field}.`);
  const root = projection === 'actor' ? ROOTS.actor[target.scope] : ROOTS[projection];
  const parentTag = projection === 'actor' && ['goals', 'aiNotes', 'personalityType', 'personalityTraits', 'personalityNotes'].includes(field) ? 'personality'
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
function componentKey(projection, target, field, compactItems = false) {
  if (projection === 'item' && compactItems && field === 'shortDescription') field = 'description';
  return `${projection}:${scopeKind(projection, target)}:${target.id}:${field}`;
}
function wrapComponent(projection, target, fragment) {
  const root = projection === 'actor' ? ROOTS.actor[target.scope] : ROOTS[projection];
  if (!root) return `<${projection} id="${escapeXml(target.id)}">${fragment}</${projection}>`;
  return `<${root} id="${escapeXml(target.id)}">${fragment}</${root}>`;
}

function createBaseContextProjection({ promptEnv, context, resolveTarget, resolveTaskScope, findRemoteActionItemFamilies }) {
  if (!promptEnv || typeof promptEnv.render !== 'function') throw new TypeError('Native projection needs the active Nunjucks prompt environment.');
  if (typeof resolveTarget !== 'function') throw new TypeError('Native projection needs the shared live target resolver.');
  if (typeof resolveTaskScope !== 'function') throw new TypeError('Native projection needs the focused task-scope resolver.');
  plain(context, 'Native baseline context');
  const registeredActorFields = schemasForPlayerPromptFields(context.playerEntityPromptFields || []).actor;
  const actorTags = Object.freeze({ ...TAGS.actor,
    ...Object.fromEntries(Object.keys(registeredActorFields).map(name => [name, name])) });
  const beforeByOperation = new Map();
  const pendingSummarySources = new Map();
  let actionItemFamilies;
  let remoteActionItemFamilies = new Map();
  const getActionItemFamilies = () => actionItemFamilies ??= indexActionItemFamilies(context);
  let summaryNotificationVersion = 0;
  const operationKey = (operationId, operationVersion) => `${operationId.length}:${operationId}${operationVersion.length}:${operationVersion}`;
  function renderFactionPlan(sourceId, plans = context.Globals.getFactionHousekeepingState().factionPlans) {
    const plan = plans.find(entry => entry.factionRef === sourceId);
    if (!isNarrativeFactionPlan(plan)) return null;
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

  function notifySummaryFinalized(projection, id) {
    if (!['actor', 'item', 'location', 'region'].includes(projection)
      || typeof id !== 'string' || !id.trim()) {
      throw new TypeError('Native compact-summary finalization needs a supported projection and canonical ID.');
    }
    if (projection === 'item' && pendingSummarySources.has(`item-module:${id}`)) {
      const markerKey = `item-module:${id}`;
      const marker = pendingSummarySources.get(markerKey);
      const base = resolveTarget({ projection: 'item', id: marker.baseId, paths: ['modPromptXml'] });
      if (!base?.dto) throw new Error(`Installed module ${id} has no native base item ${marker.baseId}.`);
      const component = projectedFields('item', base, ['modPromptXml'])
        .find(entry => entry.key.endsWith(':modPromptXml'));
      const row = component?.nativeRows?.rows.find(entry => entry.identity.startsWith(`installedModules:module:${id}#`));
      if (!row?.value || typeof row.value !== 'object' || !Object.hasOwn(row.value, 'source')) {
        throw new Error(`Installed module ${id} has no source-bound native contributor row.`);
      }
      if (stableValue(row.value.source) !== stableValue(marker.source)) {
        throw new Error(`Installed module ${id} changed source before its accepted summary finalizer.`);
      }
      if (row.value.visible === marker.visible) return false;
      if (!marker.input) {
        const owner = context.Globals.getTurnPromptContext();
        if (!owner?.turnToken) return false;
        marker.input = { runtimeGeneration: owner.runtimeGeneration,
          operationId: `compact_summary:item-module:${id}`,
          operationVersion: String(++summaryNotificationVersion),
          changes: [{ type: 'entity', projection: 'item', id: marker.baseId,
            set: [{ path: 'modPromptXml', value: 'changed' }] }] };
      }
      marker.finalizing = true;
      try {
        context.Globals.queueContextUpdate(marker.input);
        context.Globals.releaseSettledContextOperationReceipt(marker.input);
        pendingSummarySources.delete(markerKey);
        return true;
      } catch (cause) {
        const error = new Error(`Installed module ${id} summary committed, but context publication failed: ${cause.message}`, { cause });
        error.committedOperationId = marker.input.operationId;
        error.committedOperationVersion = marker.input.operationVersion;
        throw error;
      }
    }
    const markerKey = `${projection}:${id}`;
    const marker = pendingSummarySources.get(markerKey);
    if (!marker) return false;
    const target = resolveTarget({ projection, id, paths: [marker.field] });
    if (!target?.dto) throw new Error(`Pending compact summary ${projection} ${id} has no native target.`);
    const current = projectedFields(projection, target, [marker.field])
      .find(component => component.key.endsWith(`:${marker.field}`)
        || projection === 'item' && component.key.endsWith(':description'));
    if (!current?.value || typeof current.value !== 'object'
      || !Object.hasOwn(current.value, 'source') || !Object.hasOwn(current.value, 'visible')) {
      throw new Error(`Pending compact summary ${projection} ${id} has no native source/visible component.`);
    }
    if (stableValue(current.value.source) !== stableValue(marker.source)) {
      throw new Error(`Pending compact summary ${projection} ${id} changed source before its accepted summary finalizer.`);
    }
    if (current.value.visible === marker.visible) return false;
    if (!marker.input) {
      const owner = context.Globals.getTurnPromptContext();
      if (!owner?.turnToken) return false;
      marker.input = {
        runtimeGeneration: owner.runtimeGeneration,
        operationId: `compact_summary:${projection}:${id}`,
        operationVersion: String(++summaryNotificationVersion),
        changes: [{ type: 'entity', projection, id,
          set: [{ path: marker.field, value: marker.source || 'changed' }] }]
      };
    }
    marker.finalizing = true;
    try {
      context.Globals.queueContextUpdate(marker.input);
      context.Globals.releaseSettledContextOperationReceipt(marker.input);
      pendingSummarySources.delete(markerKey);
      return true;
    } catch (cause) {
      const error = new Error(`Compact summary ${projection} ${id} committed, but context publication failed: ${cause.message}`, { cause });
      error.committedOperationId = marker.input.operationId;
      error.committedOperationVersion = marker.input.operationVersion;
      throw error;
    }
  }

  function mainQuestParts(native) {
    const prominence = /^<mainQuest\s+prominence="([^"]*)">/.exec(native)?.[1];
    if (prominence === undefined) throw new Error('The native main-quest block has no prominence component.');
    const parts = new Map([['prominence', prominence]]);
    for (const tag of MAIN_QUEST_TAGS) {
      const fragment = nativeFragment(native, 'mainQuest', tag);
      if (fragment !== null) parts.set(tag, MAIN_QUEST_ROW_TAGS[tag]
        ? mainQuestRows(tag, fragment).value : fragment);
    }
    return parts;
  }

  function mainQuestRows(part, fragment) {
    const childTag = MAIN_QUEST_ROW_TAGS[part];
    if (!childTag) throw new Error(`Main quest ${part} has no native row renderer.`);
    const rows = nativeChildFragments(fragment, part, childTag).map(text => ({
      identity: part === 'castRoles'
        ? `key:${/\bkey="([^"]+)"/.exec(text)?.[1] || text}` : `text:${text}`,
      value: text, text, sectionTag: part
    }));
    return normalizeNativeRows({ parentTag: part, rows }, 'mainQuest', part);
  }

  function mainQuestRowDelta(part, current, prior) {
    if (!Array.isArray(prior)) throw new Error(`Main quest ${part} coverage must be native rows.`);
    const before = new Map(prior.map(row => [row.identity, row]));
    const now = new Set(current.map(row => row.identity));
    const changed = current.filter(row => !before.has(row.identity)
      || stableValue(before.get(row.identity).value) !== stableValue(row.value))
      .map(row => {
        const old = before.get(row.identity);
        return old && typeof old.value === 'string' ? minimalNativeRow(old.value, row.text) : row.text;
      });
    for (const row of prior) if (!now.has(row.identity)) changed.push(`<remove identity="${escapeXml(row.identity)}"/>`);
    return `<mainQuest><${part}>${changed.join('')}</${part}></mainQuest>`;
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
      itemFamilySummaryOnly: false,
      targetKind: kind,
      target: target.dto,
      targetVehicle: projection === 'world' ? target.currentVehicle : null,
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
    const expandedPaths = projection === 'actor' && paths?.includes('personality')
      ? [...new Set(paths.flatMap(field => field === 'personality'
          ? ['personalityType', 'personalityTraits', 'personalityNotes', 'goals', 'aiNotes'] : [field]))]
      : paths;
    const selectedPaths = compactItems && expandedPaths?.some(field => field === 'description' || field === 'shortDescription')
      ? [...new Set([...expandedPaths, 'description', 'shortDescription'])] : expandedPaths;
    const fields = (selectedPaths || Object.keys(supported)).filter(field =>
      (!compactItems || ITEM_COMPACT_FIELDS.has(field))
      && !(compactItems && projection === 'item' && field === 'description' && target.dto.shortDescription?.trim())
      && !(compactItems && projection === 'item' && field === 'shortDescription' && !target.dto.shortDescription?.trim())
      && !(projection === 'actor' && target.scope === 'remote' && !['name', 'description'].includes(field))
      && !(projection === 'actor' && ['playerGuidance', 'currency', 'activeQuestCount'].includes(field)
        && target.scope !== 'player')
      && !(projection === 'world' && !['time', 'date', 'weather', 'season', 'vehicle'].includes(field))
      && !((projection === 'region' || projection === 'location') && target.scope === 'remote' && !['name', 'description'].includes(field))
      && !((projection === 'region' || projection === 'location') && target.scope === 'remote' && field === 'description' && !target.dto.description));
    const nativeXml = !fields.some(field => field !== 'playerGuidance' && !isAppliedStatusField(projection, field))
      || target.scope === 'remote' && ['actor', 'location', 'region'].includes(projection)
      ? null : renderTarget(projection, target);
    return fields.map(field => {
      if (!Object.hasOwn(supported, field)) throw new Error(`No native base field ${projection}.${field}.`);
      if (projection === 'actor' && field === 'playerGuidance') {
        const native = promptEnv.render('_includes/base-context-projection.njk', {
          ...context, targetKind: 'player-guidance', target: target.dto
        }).trim();
        if (!/^<playerGuidance>[\s\S]*<\/playerGuidance>$/.test(native)) {
          throw new Error('Current-player guidance did not render through the native shared tag.');
        }
        return { key: componentKey(projection, target, field), value: native, text: native };
      }
      if (projection === 'world') {
        if (field === 'vehicle') return vehicleProjectedFields(target, nativeXml);
        const nativeField = worldFieldFragment(nativeXml, field);
        return nativeField ? {
          key: componentKey(projection, target, field), value: nativeField,
          text: `<worldConditions>${nativeField}</worldConditions>`
        } : null;
      }
      const value = fieldValue(target.dto, projection, field, target);
      if (value === undefined || value === null) return null;
      if (projection === 'item' && field === 'modPromptXml' && !value) return null;
      if (projection === 'tracker') return {
        key: componentKey(projection, target, field), value: semantic(value),
        text: `${escapeXml(target.id)} | ${field}=${escapeXml(value)}`
      };
      if (projection === 'actor' && target.scope === 'remote') return {
        key: componentKey(projection, target, field),
        value: field === 'description'
          ? { source: target.dto.sourceFactDescription ?? value, visible: value }
          : semantic(value),
        text: field === 'name'
          ? `Character ${escapeXml(target.id)} is ${escapeXml(value)}.`
          : `${escapeXml(target.dto.name)}: ${escapeXml(value)}`
      };
      if ((projection === 'location' || projection === 'region') && target.scope === 'remote') return {
        key: componentKey(projection, target, field),
        value: field === 'description'
          ? { source: target.dto.sourceFactDescription ?? value, visible: value }
          : semantic(value),
        text: `${projection === 'location' ? 'Location' : 'Region'} ${escapeXml(target.id)} ${field}: ${escapeXml(value)}`
      };
      if (isAppliedStatusField(projection, field)) {
        const rows = appliedStatusRows(value);
        const nativeRows = normalizeNativeRows({ parentTag: field, separator: '\n', rows }, projection, field);
        const component = {
          key: componentKey(projection, target, field),
          value: nativeRows.value,
          ...(rows.length ? { text: wrapAppliedStatus(projection, target,
            `<statusEffects>\n${rows.map(row => row.text).join('\n')}\n</statusEffects>`) }
            : { coveredOnly: true })
        };
        Object.defineProperty(component, 'nativeRows', { value: nativeRows });
        return component;
      }
      const tag = supported[field];
      const root = projection === 'actor' ? ROOTS.actor[target.scope] : ROOTS[projection];
      const parentTag = projection === 'actor' && ['goals', 'aiNotes', 'personalityType', 'personalityTraits', 'personalityNotes'].includes(field) ? 'personality'
        : projection === 'actor' && field === 'activeQuestCount' ? 'questCapacity'
        : projection === 'rights' && field !== 'repeatableFavors' ? 'characterPropertyAndIndividualServices' : null;
      const parent = nativeXml && parentTag ? nativeFragment(nativeXml, root, parentTag) : nativeXml;
      const nativeField = projection === 'location' && field === 'items'
        ? ['items', 'itemsInScene', 'sceneryList'].map(name => nativeFragment(nativeXml, root, name)).filter(Boolean).join('')
        : projection === 'actor' && field === 'relationships'
          ? ['relationships', 'reciprocalRelationships'].map(name => nativeFragment(nativeXml, root, name)).filter(Boolean).join('')
        : projection === 'item' && field === 'modPromptXml'
          ? (value && !nativeXml.includes(value)
              ? (() => { throw new Error(`Native item ${target.id} mod contribution was not rendered in its full scoped item.`); })()
              : value)
        : projection === 'item' && !compactItems
        ? nativeDeepFragment(nativeXml, tag)
        : parent && nativeFragment(parent, parentTag || root, tag);
      const requestedList = Boolean(paths && (XML_ROW_TAGS[projection]?.[field]
        || projection === 'actor' && field === 'modStatusSections'
        || projection === 'item' && field === 'modPromptXml'
        || projection === 'actor' && ['skills', 'abilities', 'techniques', 'needs', 'inventory', 'relationships'].includes(field)
        || projection === 'location' && field === 'items'));
      if (!compactItems && nativeXml && !nativeField && !paths) return null;
      if (nativeXml && !nativeField && projection !== 'item' && !requestedList) return null;
      if (projection === 'item' && !compactItems && !nativeField && !requestedList) return null;
      let text;
      let compactCharge = null;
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
        compactCharge = renderCompactItemCharge({ item: target.dto, context });
        if (!compactCharge.text) throw new Error(`Native compact item ${target.id} has no charge term.`);
        text = `${escapeXml(target.dto.name)} [${escapeXml(target.id)}]: ${compactCharge.text}.`;
      } else if (compactItems && field === 'installedModuleIds') {
        text = `${escapeXml(target.dto.name)} [${escapeXml(target.id)}]: installed modules ${value.map(escapeXml).join(', ')}.`;
      } else {
        text = wrapComponent(projection, target,
          projection === 'item' || (projection === 'location' && field === 'items')
            || (projection === 'actor' && Object.hasOwn(registeredActorFields, field))
            ? (nativeField || `<${tag}/>` ) : nativeXml && !nativeField && requestedList
              ? `<${tag}/>` : field === 'activeQuestCount'
              ? `<questCapacity>${nativeField}</questCapacity>`
              : projection === 'actor' && ['personalityType', 'personalityTraits', 'personalityNotes'].includes(field)
                ? `<personality>${nativeField}</personality>`
              : fieldText(target.dto, projection, field, nativeXml, target));
      }
      if (compactItems && target.dto.hiddenFromPlayer) {
        text = `<hiddenThing id="${escapeXml(target.id)}">${text}</hiddenThing>`;
      } else if (compactItems && target.dto.isScenery) {
        text = `Scenery ${text}`;
      }
      const shortMode = Number(context.Globals.saveFileSaveVersion) >= 1;
      const xmlRowsEligible = !(projection === 'item' && compactItems)
        && !(projection === 'item' && field === 'containerContents'
          && promptEnv.globals?.canonicalItemFamiliesV3 === true)
        && !(projection === 'actor' && field === 'abilities' && shortMode)
        && !(projection === 'actor' && field === 'inventory'
          && (shortMode || promptEnv.globals?.canonicalItemFamiliesV3 === true));
      const rowDescriptor = projection === 'actor' && field === 'modStatusSections'
        ? nativeModStatusRows(nativeField, value)
        : projection === 'item' && field === 'modPromptXml'
          ? nativeItemModRows(nativeField || '', target.dto.installedModuleIds || [], target.dto.modPromptSources)
        : xmlRowsEligible ? nativeXmlRows(projection, field, target, nativeField, value) : null;
      const markdownDescriptor = rowDescriptor || !['actor', 'location', 'item'].includes(projection)
        ? null : projectMarkdownRows({ projection, field, target, context, promptEnv,
          nativeField, value, renderTarget });
      const nativeRows = rowDescriptor || markdownDescriptor
        ? normalizeNativeRows(rowDescriptor || markdownDescriptor, projection, field) : null;
      const component = {
        key: componentKey(projection, target, field, compactItems),
        value: nativeRows ? nativeRows.value
          : field === 'selectedImportantMemories' ? semantic(value)
          : projection === 'region' && field === 'connectedRegions'
            ? semantic(value.map(entry => typeof entry === 'string' ? entry : entry.name)
                .filter(Boolean).sort((left, right) => left.localeCompare(right)))
          : projection === 'actor' && field === 'techniques'
            ? semantic((value || []).map(entry => ({
                sourceId: entry.sourceId ?? entry.techniqueId ?? entry.name,
                name: entry.name,
                sourceDescription: entry.sourceDescription ?? entry.shortDescription ?? ''
              })))
            : projection === 'faction' && (field === 'description' || field === 'shortDescription')
              ? semantic(target.dto.description ?? '')
              : projection === 'item' && compactItems && (field === 'description' || field === 'shortDescription')
                ? (target.dto.hiddenFromPlayer ? semantic(target.dto.description ?? '')
                  : { source: target.dto.description ?? '',
                      visible: target.dto.shortDescription || target.dto.description || '' })
                : (projection === 'item' && compactItems ? semantic(value) : (nativeField || semantic(value))),
        text
      };
      if (nativeRows) Object.defineProperty(component, 'nativeRows', { value: nativeRows });
      if (compactCharge) Object.defineProperty(component, 'compactCharge', { value: compactCharge });
      return component;
    }).flat().filter(Boolean);
  }

  function captureBaseline(baseContext = context) {
    plain(baseContext, 'Native baseline context');
    pendingSummarySources.clear();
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
    if (baseContext.worldTime) add('world', { id: 'world', scope: 'current', dto: baseContext.worldTime,
      currentVehicle: baseContext.currentVehicle || null });
    if (typeof baseContext.plotSummary === 'string' && baseContext.plotSummary.trim()) coverage.set('guidance:plot-summary', baseContext.plotSummary);
    if (typeof baseContext.plotExpander === 'string' && baseContext.plotExpander.trim()) coverage.set('guidance:plot-expander', baseContext.plotExpander);
    if (typeof baseContext.tonalScaleEvaluation === 'string' && baseContext.tonalScaleEvaluation.trim()) coverage.set('guidance:tonal-evaluation', baseContext.tonalScaleEvaluation);
    if (baseContext.mainQuest) {
      const native = renderMainQuest(baseContext.mainQuest);
      coverage.set('guidance:main-quest', native);
      for (const [part, value] of mainQuestParts(native)) coverage.set(`guidance:main-quest:${part}`, value);
    }
    for (const plan of baseContext.factionHousekeepingPlans || []) {
      const renderedPlan = renderFactionPlan(plan.factionRef, [plan]);
      if (renderedPlan !== null) coverage.set(`guidance:faction-plan:${plan.factionRef}`, renderedPlan);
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
      const guidanceOnly = projection === 'actor' && paths?.length === 1 && paths[0] === 'playerGuidance';
      const capturePaths = guidanceOnly ? paths
        : projection === 'actor' || projection === 'item' && paths?.includes('holderId') ? null : paths;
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
      if (projection === 'actor' && capturePaths === null && target.scope !== 'remote') {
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
    isCovered = () => false, getCoveredValue = () => undefined,
    projectionState = null, stageProjectionEffect = null, knownAbsentBefore = false } = {}) {
    const markerGet = key => projectionState?.has(key)
      ? projectionState.get(key) : pendingSummarySources.get(key);
    const markerSet = (key, value) => {
      projectionState?.set(key, value);
      if (stageProjectionEffect) stageProjectionEffect(() => pendingSummarySources.set(key, value));
      else pendingSummarySources.set(key, value);
    };
    const markerDelete = key => {
      projectionState?.set(key, null);
      if (stageProjectionEffect) stageProjectionEffect(() => pendingSummarySources.delete(key));
      else pendingSummarySources.delete(key);
    };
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
    if (change.type === 'item-details') {
      if (!turnToken || !context.itemFamilySummaryOnly) throw new Error('Expanded item details require the active action context.');
      const text = renderActionItemDetails(context, getActionItemFamilies(), change.familyIds, remoteActionItemFamilies);
      return { occurrences: text ? [{ id: `item-details:${turnToken}`, text }] : [] };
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
          const nativePart = part === 'prominence' ? null : nativeFragment(text, 'mainQuest', part);
          if (value === undefined && !isCovered(key) && !before?.has(key)) continue;
          const covered = getCoveredValue(key);
          const prior = before?.get(key) ?? (typeof covered === 'string' && MAIN_QUEST_ROW_TAGS[part]
            ? JSON.parse(covered) : covered);
          const changedText = value === undefined ? null : MAIN_QUEST_ROW_TAGS[part] && Array.isArray(prior)
            ? mainQuestRowDelta(part, mainQuestRows(part, nativePart).rows, prior)
            : part === 'prominence' ? `<mainQuest prominence="${escapeXml(value)}"/>`
              : `<mainQuest>${nativePart}</mainQuest>`;
          const component = value === undefined
            ? { key, removed: true, text: `<mainQuest><remove>${escapeXml(part)}</remove></mainQuest>` }
            : { key, value, ...(firstBirth
              ? { coveredOnly: true }
              : { text: changedText }) };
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
      markerDelete(`${projection}:${change.id}`);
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
      markerDelete(`${projection}:${change.id}`);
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
    if (projection === 'world' && paths?.includes('vehicle')) {
      const active = projectedFields('world', target, ['vehicle']);
      const current = new Map(active.map(component => [component.key, component]));
      const priorKeys = VEHICLE_FIELDS.map(field => `world:current:world:vehicle.${field}`)
        .filter(key => before?.has(key) || isCovered(key));
      if (!target.currentVehicle) {
        return { components: priorKeys.map(key => ({ key, removed: true, coveredOnly: true,
          beforeCovered: before?.has(key) === true })),
        occurrences: priorKeys.length ? [{ id: `vehicle-removed:${operationId}:${operationVersion}`,
          text: '<vehicle><remove/></vehicle>' }] : [] };
      }
      const firstBirth = priorKeys.length === 0;
      const components = active.map(component => {
        const coveredComponent = { key: component.key, value: component.value };
        return { ...(firstBirth ? coveredComponent : component),
          ...(before?.has(component.key) ? { beforeCovered: true, beforeValue: before.get(component.key) } : {}),
          ...(firstBirth ? { coveredOnly: true } : {}) };
      });
      if (!firstBirth) for (const key of priorKeys) if (!current.has(key)) {
        const field = key.slice('world:current:world:vehicle.'.length);
        components.push({ key, removed: true, beforeCovered: before?.has(key) === true,
          text: `<vehicle><remove field="${escapeXml(field)}"/></vehicle>` });
      }
      return { components, occurrences: firstBirth ? [{ id: `vehicle-birth:${operationId}:${operationVersion}`,
        text: nativeFragment(renderTarget('world', target), 'worldProjection', 'vehicle') }] : [] };
    }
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
    if (holderChanged || scopeChanged) markerDelete(`${projection}:${target.id}`);
    const components = projectedFields(projection, target, holderChanged || newlyVisible || scopeChanged ? null : paths);
    const suppressedSummaryKeys = new Set();
    for (let index = components.length - 1; index >= 0; index--) {
      const component = components[index];
      const after = component.value;
      if (!after || typeof after !== 'object' || !Object.hasOwn(after, 'source')
        || !Object.hasOwn(after, 'visible')) continue;
      const covered = getCoveredValue(component.key);
      const prior = before?.get(component.key) ?? (typeof covered === 'string' ? JSON.parse(covered) : covered);
      if (!prior || typeof prior !== 'object' || !Object.hasOwn(prior, 'source')
        || !Object.hasOwn(prior, 'visible')) continue;
      const markerKey = `${projection}:${target.id}`;
      const marker = markerGet(markerKey);
      const sourceChanged = stableValue(prior.source) !== stableValue(after.source);
      const visibleChanged = prior.visible !== after.visible;
      const beforeValue = before?.get(component.key);
      if (sourceChanged && !visibleChanged && !beforeValue) {
        throw new Error(`Native ${projection} ${target.id} source edit needs precommit visible coverage before a compact summary can be deferred.`);
      }
      if (beforeValue && !visibleChanged && sourceChanged) {
        if (turnToken !== null) {
          if (marker?.input) throw new Error(`Compact summary ${projection} ${target.id} has an undelivered accepted notification; retry it before another source edit.`);
          markerSet(markerKey, { source: after.source, visible: after.visible,
            field: projection === 'item' ? 'shortDescription' : 'description', input: null, finalizing: false });
        }
        suppressedSummaryKeys.add(component.key);
        components.splice(index, 1);
      } else if (!sourceChanged && visibleChanged && !marker?.finalizing) {
        suppressedSummaryKeys.add(component.key);
        components.splice(index, 1); // Representation-only refinement of already conveyed facts.
      } else if (sourceChanged && visibleChanged && beforeValue) {
        markerDelete(markerKey); // The native visible projection already conveyed the source edit.
      }
    }
    if (projection === 'item') for (const component of components) {
      if (!component.key.endsWith(':modPromptXml') || !component.nativeRows) continue;
      const covered = getCoveredValue(component.key);
      const coveredRows = typeof covered === 'string' ? JSON.parse(covered) : covered;
      const beforeRows = before?.get(component.key);
      const priorRows = beforeRows || coveredRows;
      if (!Array.isArray(priorRows)) continue;
      const priorById = new Map(priorRows.map(row => [row.identity, row]));
      const coveredById = new Map((Array.isArray(coveredRows) ? coveredRows : priorRows)
        .map(row => [row.identity, row]));
      let adjustedPrior = null;
      for (const row of component.nativeRows.rows) {
        const moduleId = /^installedModules:module:(.+)#\d+$/.exec(row.identity)?.[1];
        if (!moduleId || !row.value || typeof row.value !== 'object'
          || !Object.hasOwn(row.value, 'source')) continue;
        const previous = priorById.get(row.identity)?.value;
        if (!previous || typeof previous !== 'object' || !Object.hasOwn(previous, 'source')) continue;
        const markerKey = `item-module:${moduleId}`;
        const marker = markerGet(markerKey);
        const sourceChanged = stableValue(previous.source) !== stableValue(row.value.source);
        const visibleChanged = previous.visible !== row.value.visible;
        if (sourceChanged && !visibleChanged && !beforeRows) {
          throw new Error(`Installed module ${moduleId} source edit needs precommit visible coverage.`);
        }
        if (sourceChanged && !visibleChanged && beforeRows) {
          if (marker?.input) throw new Error(`Installed module ${moduleId} has an undelivered accepted summary notification.`);
          if (turnToken !== null) markerSet(markerKey, {
            source: row.value.source, visible: row.value.visible, baseId: target.id,
            field: 'modPromptXml', input: null, finalizing: false
          });
        } else if (!sourceChanged && visibleChanged && !marker?.finalizing) {
          // A shorter rendering of unchanged module facts is presentation only.
        } else {
          if (sourceChanged && visibleChanged && beforeRows) markerDelete(markerKey);
          continue;
        }
        const retained = coveredById.get(row.identity)?.value || previous;
        row.value = retained;
        const semanticRow = component.value.find(entry => entry.identity === row.identity);
        if (semanticRow) semanticRow.value = retained;
        if (!adjustedPrior) adjustedPrior = priorRows.map(entry => ({ ...entry }));
        const adjusted = adjustedPrior.find(entry => entry.identity === row.identity);
        if (adjusted) adjusted.value = retained;
      }
      if (adjustedPrior) Object.defineProperty(component, 'rowPriorOverride', { value: adjustedPrior });
    }
    for (let rowIndex = components.length - 1; rowIndex >= 0; rowIndex--) {
      const component = components[rowIndex];
      const rowProjection = component.nativeRows;
      if (!rowProjection) continue;
      const covered = getCoveredValue(component.key);
      const coveredRows = typeof covered === 'string' ? JSON.parse(covered) : covered;
      const beforeRows = before?.get(component.key);
      const prior = component.rowPriorOverride ?? beforeRows ?? coveredRows;
      if (isAppliedStatusField(projection, rowProjection.parentTag) && component.coveredOnly) {
        if (!prior?.length) continue;
        delete component.coveredOnly;
      }
      if (beforeRows && Array.isArray(beforeRows) && Array.isArray(coveredRows)
        && stableValue(beforeRows) === stableValue(rowProjection.value)
        && stableValue(coveredRows) !== stableValue(rowProjection.value)
        && ['inventory', 'items'].includes(rowProjection.parentTag)) {
        const itemComponents = new Map();
        const state = itemRowsCoverageState(projection, rowProjection.rows, coveredRows,
          isCovered, getCoveredValue, (itemId, field) => {
            if (!Object.hasOwn(TAGS.item, field)) return null;
            const cacheKey = `${itemId}:${field}`;
            if (itemComponents.has(cacheKey)) return itemComponents.get(cacheKey);
            const itemTarget = resolveTarget({ projection: 'item', id: itemId, scope: null,
              paths: [field], runtimeGeneration, turnToken });
            const exactKey = itemTarget?.dto
              ? componentKey('item', itemTarget, field, Number(context.Globals.saveFileSaveVersion) >= 1)
              : null;
            const selected = itemTarget?.dto
              ? projectedFields('item', itemTarget, [field]).find(entry => entry.key === exactKey) : null;
            itemComponents.set(cacheKey, selected || null);
            return selected || null;
          }, (itemId, current, coveredValue) => {
            const marker = markerGet(`item:${itemId}`);
            const priorValue = typeof coveredValue === 'string' ? JSON.parse(coveredValue) : coveredValue;
            return marker && current.value?.source === marker.source
              && priorValue?.visible === current.value?.visible;
          });
        if (state === 'conveyed') {
          delete component.text;
          component.coveredOnly = true;
          continue;
        }
        if (state === 'deferred') {
          suppressedSummaryKeys.add(component.key);
          components.splice(rowIndex, 1);
          continue;
        }
        component.text = rowDeltaText(projection, target, rowProjection.rows,
          coveredRows, rowProjection.parentTag, rowProjection.separator);
        continue;
      }
      if (prior !== undefined) component.text = projection === 'item' && component.key.endsWith(':modPromptXml')
        ? modPromptRowDeltaText(target, rowProjection.rows, prior)
        : rowDeltaText(projection, target,
          rowProjection.rows, prior, rowProjection.parentTag, rowProjection.separator);
    }
    if (projection === 'item' && Number(context.Globals.saveFileSaveVersion) >= 1) {
      const charge = components.find(component => component.compactCharge);
      if (charge) {
        const covered = getCoveredValue(charge.key);
        const prior = before?.get(charge.key)
          ?? (typeof covered === 'string' ? JSON.parse(covered) : covered);
        if (prior && typeof prior === 'object') {
          const changed = charge.compactCharge.deltaText(prior);
          let text = `${escapeXml(target.dto.name)} [${escapeXml(target.id)}]: ${changed}.`;
          if (target.dto.hiddenFromPlayer) text = `<hiddenThing id="${escapeXml(target.id)}">${text}</hiddenThing>`;
          else if (target.dto.isScenery) text = `Scenery ${text}`;
          charge.text = text;
        }
      }
    }
    if (projection === 'item' && Number(context.Globals.saveFileSaveVersion) < 1) {
      const charge = components.find(component => component.key.endsWith(':charge'));
      if (charge) {
        const covered = getCoveredValue(charge.key);
        const prior = before?.get(charge.key)
          ?? (typeof covered === 'string' && covered.startsWith('<') ? covered
            : typeof covered === 'string' ? JSON.parse(covered) : covered);
        if (typeof prior === 'string' && typeof charge.value === 'string') {
          charge.text = wrapComponent('item', target, minimalNativeRow(prior, charge.value));
        }
      }
    }
    if (projection === 'region' && target.scope === 'current') {
      const connection = components.find(component => component.key.endsWith(':connectedRegions'));
      if (connection && (before?.has(connection.key) || isCovered(connection.key))) {
        const covered = getCoveredValue(connection.key);
        const oldNames = before?.get(connection.key)
          ?? (typeof covered === 'string' ? JSON.parse(covered) : covered);
        if (!Array.isArray(oldNames)) throw new Error('Native connected-region coverage must be a list of canonical names.');
        const prior = new Set(oldNames);
        const current = new Set(connection.value);
        const added = connection.value.filter(name => !prior.has(name));
        const removed = oldNames.filter(name => !current.has(name));
        connection.text = wrapComponent('region', target, '<connectedRegions>'
          + added.map(name => `<regionName>${escapeXml(name)}</regionName>`).join('')
          + removed.map(name => `<remove>${escapeXml(name)}</remove>`).join('')
          + '</connectedRegions>');
      }
    }
    // A compact faction summary can first appear after its source facts were
    // already represented. It is presentation of that existing faction, not a
    // newly accepted world fact. A new faction still uses the full native birth.
    if (projection === 'faction' && isCovered(componentKey('faction', target, 'name'))) {
      const descriptionKey = componentKey('faction', target, 'shortDescription');
      for (let index = components.length - 1; index >= 0; index--) {
        if (components[index].key === descriptionKey) {
          suppressedSummaryKeys.add(descriptionKey);
          components.splice(index, 1);
        }
      }
    }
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
        const key = componentKey(projection, target, field,
          projection === 'item' && Number(context.Globals.saveFileSaveVersion) >= 1);
        if (emitted.has(key) || suppressedSummaryKeys.has(key)
          || (!isCovered(key) && !before?.has(key))) continue;
        components.push({
          key, removed: true,
          text: `<${projection} id="${escapeXml(change.id)}"><remove>${escapeXml(field)}</remove></${projection}>`,
          beforeCovered: before?.has(key) === true
        });
      }
    }
    const cohortBirth = change.type === 'entity-ready' && !definitionField && knownAbsentBefore;
    if (turnToken === null && !before && !cohortBirth) {
      throw new Error(`Native projection before-capture is required for ${operationId} version ${operationVersion} without a turn epoch.`);
    }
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
        const remoteSource = remote && typeof remote === 'object' && Object.hasOwn(remote, 'source')
          ? remote.source : remote;
        if (remoteSource !== undefined && stableValue(remoteSource) === stableValue(representedValue)) {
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
    prepareActionItemSelection(action) {
      const local = getActionItemFamilies();
      if (context.itemFamilySummaryOnly && Number(context.Globals.saveFileSaveVersion) >= 1 && findRemoteActionItemFamilies) {
        remoteActionItemFamilies = indexRemoteActionItemFamilies(local, findRemoteActionItemFamilies(action));
      }
      return { familyIds: [...local.keys(), ...remoteActionItemFamilies.keys()],
        remoteLines: renderRemoteActionItemLines(context, remoteActionItemFamilies) };
    },
    notifySummaryFinalized,
    releaseBefore: ({ operationId, operationVersion }) => beforeByOperation.delete(operationKey(operationId, operationVersion)),
    projectChange, refreshTaskContext: (baseContext, options = {}) => {
      const locationOverride = options.locationOverride || null;
      const task = resolveTaskScope(locationOverride);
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
        itemFamilySummaryOnly: false,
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
        taskLocationOverrideActive: Boolean(locationOverride && locationOverride.id !== baseContext.Globals.location?.id),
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
