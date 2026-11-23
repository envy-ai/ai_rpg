'use strict';

const ItemContextProjection = require('./ItemContextProjection.js');
const { appliedStatusRows } = require('./applied_status_markdown.js');
const { isDeepStrictEqual } = require('node:util');

const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function bodyOf(fragment, tag) {
  if (typeof fragment !== 'string') throw new Error('Native ' + tag + ' rows need a rendered field.');
  const start = '<' + tag + '>';
  const end = '</' + tag + '>';
  const from = fragment.indexOf(start);
  const to = fragment.lastIndexOf(end);
  if (from < 0 || to < from) throw new Error('Native ' + tag + ' rows have no matching parent tag.');
  return fragment.slice(from + start.length, to);
}

function linesOf(fragment, tag, count) {
  const rows = bodyOf(fragment, tag).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (rows.length !== count) throw new Error('Native ' + tag + ' rendered ' + rows.length + ' rows for ' + count + ' sources.');
  return rows;
}

function sharedRow(promptEnv, context, kind, source, nativeField, tag) {
  const text = promptEnv.render('_includes/base-context-markdown-row.njk', {
    ...context, rowKind: kind, row: source
  }).trim();
  if (!text || typeof nativeField !== 'string' || !bodyOf(nativeField, tag).includes(text)) {
    throw new Error('Native ' + tag + ' ' + kind + ' row is absent from the rendered field.');
  }
  return text;
}

function identity(source) {
  for (const key of ['id', 'sourceId', 'techniqueId', 'name']) {
    if (typeof source?.[key] === 'string' && source[key].trim()) return key + ':' + source[key];
  }
  throw new Error('Native Markdown row has no stable source identity.');
}

function semanticItem(value) {
  if (Array.isArray(value)) return value.map(semanticItem);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key !== 'shortDescription' && key !== 'sourceFactDescription') result[key] = semanticItem(entry);
  }
  return result;
}

function setStatusRowValue(result, statusRows) {
  if (statusRows.length) result.statusEffects = [...statusRows].sort((left, right) =>
    left.identity.localeCompare(right.identity) || left.text.localeCompare(right.text));
}

function statusDelta(previous = [], current = []) {
  const duplicated = new Set();
  for (const rows of [previous, current]) {
    const seen = new Set();
    for (const { identity } of rows) {
      if (seen.has(identity)) duplicated.add(identity);
      seen.add(identity);
    }
  }
  const keyed = rows => {
    const counts = new Map();
    return new Map(rows.map(row => {
      const identity = duplicated.has(row.identity) ? `${row.identity}|${JSON.stringify(row.value)}` : row.identity;
      const count = (counts.get(identity) || 0) + 1;
      counts.set(identity, count);
      return [`${identity}#${count}`, row];
    }));
  };
  const old = keyed(previous);
  const next = keyed(current);
  const fragments = [];
  for (const [key, row] of next) {
    if (!isDeepStrictEqual(row.value, old.get(key)?.value)) fragments.push(row.text);
  }
  for (const key of old.keys()) {
    if (!next.has(key)) fragments.push(`<remove identity="${escapeXml(key)}"/>`);
  }
  return fragments.length ? `<statusEffects>\n${fragments.join('\n')}\n</statusEffects>` : '';
}

function compactItemValue(item, statusRows = appliedStatusRows(item.statusEffects)) {
  const result = {};
  for (const key of ['id', 'name', 'rarity', 'level', 'count', 'value', 'description',
    'equippedSlot', 'chargePool', 'ammoType', 'installedModuleIds', 'isContainer',
    'requiresCheckToOpen', 'hiddenFromPlayer', 'isScenery', 'thingType', 'discoveryDifficulty']) {
    if (item[key] !== undefined && item[key] !== null) result[key] = semanticItem(item[key]);
  }
  if (item.containerContents !== undefined) {
    result.containerContents = (item.containerContents || []).map(child => compactItemValue(child));
  }
  setStatusRowValue(result, statusRows);
  return result;
}

function legacyContainedValue(item) {
  return { name: item.name, count: item.count ?? 1,
    ...(item.isContainer ? { isContainer: true,
      containerContents: (item.containerContents || []).map(legacyContainedValue) } : {}) };
}

function legacyShortItemValue(item, { includeContainer = false, hiddenMarkup = false } = {}) {
  const result = {};
  const fields = hiddenMarkup && item.hiddenFromPlayer
    ? ['id', 'name', 'chargePool', 'ammoType', 'thingType', 'description', 'discoveryDifficulty', 'hiddenFromPlayer']
    : ['name', 'count', 'chargePool', 'ammoType', 'rarity', 'level', 'value', 'description', 'equippedSlot'];
  for (const key of fields) if (item[key] !== undefined && item[key] !== null) result[key] = semanticItem(item[key]);
  if (includeContainer && !(hiddenMarkup && item.hiddenFromPlayer)) {
    result.isContainer = Boolean(item.isContainer);
    if (item.isContainer) result.containerContents = (item.containerContents || []).map(legacyContainedValue);
  }
  setStatusRowValue(result, appliedStatusRows(item.statusEffects));
  return result;
}

function fullItemValue(item, statusRows = appliedStatusRows(item.statusEffects)) {
  const result = {};
  for (const key of ['id', 'name', 'rarity', 'level', 'count', 'description', 'value',
    'equippedSlot', 'chargePool', 'ammoType', 'attributeBonuses',
    'causeStatusEffects', 'causeStatusEffectsOnTarget', 'causeStatusEffectsOnEquipper',
    'causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper', 'techniqueGrants',
    'weight', 'properties', 'isScenery', 'isVehicle', 'isContainer', 'requiresCheckToOpen',
    'hiddenFromPlayer', 'discoveryDifficulty', 'installedModuleIds', 'itemFamilyId',
    'familyId', 'modPromptXml']) {
    if (item[key] !== undefined && item[key] !== null) result[key] = semanticItem(item[key]);
  }
  if (item.containerContents !== undefined) {
    result.containerContents = (item.containerContents || []).map(child => fullItemValue(child));
  }
  setStatusRowValue(result, statusRows);
  return result;
}

function directXmlField(record, tag) {
  const start = '<' + tag + '>';
  const empty = '<' + tag + '/>';
  if (record.includes(empty)) return empty;
  const from = record.indexOf(start);
  if (from < 0) return null;
  const tokens = new RegExp('<\\/?' + tag + '(?:\\s[^>]*)?\\s*\\/?>', 'g');
  tokens.lastIndex = from;
  let depth = 0;
  for (let match; (match = tokens.exec(record)); ) {
    if (match[0].startsWith('</')) depth--;
    else if (!match[0].endsWith('/>')) depth++;
    if (depth === 0) return record.slice(from, tokens.lastIndex);
  }
  throw new Error('Native full item field ' + tag + ' is unclosed.');
}

function focusedChargeDelta(previous, current, parts, fullText) {
  if (!previous) return fullText;
  if (!current || !parts) return '<remove field="chargePool"/>';
  const changed = [];
  for (const [field, label] of [
    ['amount', 'amount'], ['capacity', 'capacity'], ['unit', 'unit'], ['mode', 'mode'],
    ['ammoType', 'ammoType'], ['costPerUse', 'ordinary use cost']
  ]) {
    if (isDeepStrictEqual(previous[field], current[field])) continue;
    changed.push(parts[field] === undefined ? '<remove field="' + field + '"/>'
      : label + ' ' + parts[field]);
  }
  if (!changed.length) throw new Error('Native compact charge changed without a rendered subterm.');
  return 'charge ' + changed.join('; ');
}

function focusedFullChargeDelta(previous, current, fullRecord) {
  const full = directXmlField(fullRecord, 'chargePool');
  if (!previous) return full || '<chargePool/>';
  if (!current) return '<remove field="chargePool"/>';
  if (!full) throw new Error('Native full item charge changed but no chargePool was rendered.');
  const children = [];
  for (const field of ['mode', 'amount', 'capacity', 'unit', 'ammoType', 'costPerUse']) {
    if (isDeepStrictEqual(previous[field], current[field])) continue;
    children.push(directXmlField(full, field) || '<remove field="' + field + '"/>');
  }
  if (!children.length) throw new Error('Native full item charge changed without a rendered subfield.');
  return '<chargePool>' + children.join('') + '</chargePool>';
}

function changedContainerContents(item, previous, current, context, useShortDescriptions) {
  const before = new Map((previous?.containerContents || []).map(child => [child.id, child]));
  const next = new Map((current.containerContents || []).map(child => [child.id, child]));
  const fragments = [];
  for (const child of item.containerContents || []) {
    const prior = before.get(child.id);
    const latest = next.get(child.id);
    if (isDeepStrictEqual(prior, latest)) continue;
    const childTerms = new Map();
    const text = ItemContextProjection.render([child], {
      useShortDescriptions, rarityDefinitions: context.rarityDefinitions || [],
      currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural,
      rowTerms: childTerms
    });
    if (!text) continue;
    const terms = childTerms.get(child.id);
    fragments.push(!prior ? text : useShortDescriptions
      ? changedCompactItemText(child, prior, latest, terms, context)
      : changedFullItemText(child, prior, latest, terms.fullRecord, context));
  }
  for (const id of before.keys()) if (!next.has(id)) {
    fragments.push('<remove itemId="' + escapeXml(id) + '"/>');
  }
  return fragments.length ? '<containerContents>' + fragments.join('\n') + '</containerContents>' : '';
}

function changedFullItemText(item, previous, current, fullRecord, context) {
  const fields = [];
  for (const [source, tag] of [
    ['name', 'name'], ['rarity', 'rarity'], ['level', 'level'], ['count', 'count'],
    ['description', 'description'], ['value', 'value'], ['equippedSlot', 'equippedSlot'],
    ['ammoType', 'ammoType'],
    ['attributeBonuses', 'attributeBonuses'], ['causeStatusEffects', 'causeStatusEffects'],
    ['causeStatusEffectsOnTarget', 'causeStatusEffectsOnTarget'],
    ['causeStatusEffectsOnEquipper', 'causeStatusEffectsOnEquipper'],
    ['causeStatusEffectOnTarget', 'causeStatusEffectOnTarget'],
    ['causeStatusEffectOnEquipper', 'causeStatusEffectOnEquipper'],
    ['techniqueGrants', 'techniqueGrants'], ['weight', 'weight'], ['properties', 'properties'],
    ['isScenery', 'isScenery'], ['isVehicle', 'isVehicle'], ['isContainer', 'isContainer'],
    ['requiresCheckToOpen', 'requiresCheckToOpen'], ['hiddenFromPlayer', 'hiddenFromPlayer'],
    ['discoveryDifficulty', 'discoveryDifficulty'], ['installedModuleIds', 'installedModuleIds'],
    ['itemFamilyId', 'itemFamilyId'], ['familyId', 'familyId']
  ]) {
    if (isDeepStrictEqual(previous?.[source], current[source])) continue;
    fields.push(directXmlField(fullRecord, tag) || '<remove field="' + tag + '"/>');
  }
  const statuses = statusDelta(previous?.statusEffects, current.statusEffects);
  if (statuses) fields.push(statuses);
  if (!isDeepStrictEqual(previous?.containerContents, current.containerContents)) {
    const contents = changedContainerContents(item, previous, current, context, false);
    fields.push(contents || directXmlField(fullRecord, 'containerContents') || '<remove field="containerContents"/>');
  }
  if (!isDeepStrictEqual(previous?.chargePool, current.chargePool)) {
    fields.push(focusedFullChargeDelta(previous?.chargePool, current.chargePool, fullRecord));
  }
  if (!isDeepStrictEqual(previous?.modPromptXml, current.modPromptXml)) {
    if (item.modPromptXml) {
      if (!fullRecord.includes(item.modPromptXml)) throw new Error('Native full item mod fragment was not rendered.');
      fields.push(item.modPromptXml);
    } else fields.push('<remove field="modPromptXml"/>');
  }
  if (!fields.length) throw new Error('Native full item row changed without a renderable projected field.');
  return '<item><id>' + escapeXml(item.id) + '</id>' + fields.join('') + '</item>';
}

function changedCompactItemText(item, previous, current, terms, context) {
  const changed = key => !isDeepStrictEqual(previous?.[key], current[key]);
  const statuses = statusDelta(previous?.statusEffects, current.statusEffects);
  if (item.hiddenFromPlayer || item.isScenery || String(item.thingType || '').toLowerCase() === 'scenery') {
    if (statuses && Object.keys({ ...previous, ...current }).every(key => key === 'statusEffects' || !changed(key))) {
      const tag = item.hiddenFromPlayer ? 'hiddenThing' : 'sceneThing';
      return `<${tag}><id>${escapeXml(item.id)}</id>${statuses}</${tag}>`;
    }
    return ItemContextProjection.render([item], {
      useShortDescriptions: true, rarityDefinitions: context.rarityDefinitions || [],
      currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural
    });
  }
  const fragments = [];
  if (changed('name')) fragments.push(terms.name);
  if (changed('rarity') || changed('level')) fragments.push(terms.variant);
  if (changed('count')) fragments.push(terms.count);
  if (changed('value')) fragments.push(terms.value || '<remove field="value"/>');
  if (changed('description')) fragments.push(terms.description ? '— ' + terms.description : '<remove field="description"/>');
  for (const key of ['equippedSlot', 'ammoType', 'isContainer', 'requiresCheckToOpen']) {
    if (changed(key)) fragments.push(terms.stateParts[key] || '<remove field="' + key + '"/>');
  }
  if (changed('chargePool')) fragments.push(focusedChargeDelta(previous?.chargePool,
    item.chargePool, terms.chargeParts, terms.stateParts.chargePool));
  if (changed('installedModuleIds')) {
    const old = new Set(previous?.installedModuleIds || []);
    const now = new Set(current.installedModuleIds || []);
    const added = (current.installedModuleIds || []).filter(id => !old.has(id));
    if (added.length) {
      if (!terms.stateParts.installedModuleIds) throw new Error('Native installed modules phrase was not rendered.');
      fragments.push('installed modules ' + added.map(id => escapeXml(id)).join(', '));
    }
    for (const id of previous?.installedModuleIds || []) if (!now.has(id)) {
      fragments.push('<remove moduleId="' + escapeXml(id) + '"/>');
    }
  }
  if (changed('containerContents')) {
    if (item.isContainer) fragments.push(terms.stateParts.isContainer || 'container');
    const contents = changedContainerContents(item, previous, current, context, true);
    if (contents) fragments.push(contents);
  }
  if (['hiddenFromPlayer', 'isScenery', 'thingType', 'discoveryDifficulty'].some(changed)) {
    throw new Error('Native compact item scope/type changed; publish its actual holder movement or ready boundary.');
  }
  if (!fragments.length && !statuses) throw new Error('Native compact item row changed without a renderable projected field.');
  return terms.count.split(' x')[0] + ':' + (fragments.length ? ' ' + fragments.join('; ') : '')
    + (statuses ? '\n' + statuses : '');
}

function compactRows(items, context, rendered, sectionTag, useShortDescriptions = true) {
  if (!Array.isArray(items)) throw new TypeError('Native ' + sectionTag + ' source must be a list.');
  const groups = new Map();
  const ordered = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') throw new TypeError('Native ' + sectionTag + ' item must be an object.');
    const installed = String(item.moduleInstalledOnItemId || '').trim().toLowerCase();
    if (installed && !['n/a', 'none', 'null'].includes(installed)) continue;
    const grouped = !item.hiddenFromPlayer && !item.isScenery && String(item.thingType || '').toLowerCase() !== 'scenery'
      && item.rarity !== undefined && item.rarity !== null && item.rarity !== ''
      && item.level !== undefined && item.level !== null && item.level !== '';
    if (!grouped) { ordered.push({ identity: identity(item), items: [item] }); continue; }
    const name = String(item.name || '').trim().normalize('NFC').toLowerCase();
    let group = groups.get(name);
    if (!group) { group = { identity: 'name:' + name, items: [] }; groups.set(name, group); ordered.push(group); }
    group.items.push(item);
  }
  return ordered.flatMap(group => {
    const rowTerms = new Map();
    const text = ItemContextProjection.render(group.items, {
      useShortDescriptions,
      rarityDefinitions: context.rarityDefinitions || [],
      currencyName: context.setting?.currencyName,
      currencyNamePlural: context.setting?.currencyNamePlural,
      rowTerms
    }).trim();
    if (!text || !rendered.includes(text)) throw new Error('Native ' + sectionTag + ' row ' + group.identity + ' was not in the rendered field.');
    return group.items.map(item => {
      const ownText = ItemContextProjection.render([item], {
        useShortDescriptions, rarityDefinitions: context.rarityDefinitions || [],
        currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural
      }).trim();
      const terms = rowTerms.get(item.id);
      if (!terms) throw new Error('Native ' + sectionTag + ' item ' + item.id + ' has no formatted terms.');
      const current = useShortDescriptions ? compactItemValue(item, terms.statusRows) : fullItemValue(item, terms.statusRows);
      return { identity: identity(item), value: current, text: ownText, sectionTag,
        deltaText: previous => useShortDescriptions
          ? changedCompactItemText(item, previous, current, terms, context)
          : changedFullItemText(item, previous, current, terms.fullRecord, context) };
    });
  });
}

function eligibleItems(items) {
  return items.filter(item => {
    const installed = String(item.moduleInstalledOnItemId || '').trim().toLowerCase();
    return !installed || ['n/a', 'none', 'null'].includes(installed);
  });
}

function xmlItemRows(fragment, tag, rowTag, items) {
  const body = bodyOf(fragment, tag);
  const pattern = new RegExp('<' + rowTag + '>([\\s\\S]*?)</' + rowTag + '>', 'g');
  const text = [...body.matchAll(pattern)].map(match => match[0]);
  if (text.length !== items.length) throw new Error('Native ' + tag + ' has ' + text.length + ' XML item rows for ' + items.length + ' sources.');
  return items.map((item, index) => ({ identity: identity(item), value: text[index], text: text[index], sectionTag: tag }));
}

function shortItemRows(fragment, tag, items, options = {}) {
  const body = bodyOf(fragment, tag);
  const markersBody = body.replace(/<statusEffects>[\s\S]*?<\/statusEffects>/g, block => ' '.repeat(block.length));
  const markers = items.map(item => item.hiddenFromPlayer && tag !== 'inventory'
    ? '<hiddenThing>' : String(item.name) + ':');
  const starts = [];
  let cursor = 0;
  for (const marker of markers) {
    let at = markersBody.indexOf(marker, cursor);
    while (at >= 0 && at > 0 && !/\s/.test(markersBody[at - 1])) at = markersBody.indexOf(marker, at + marker.length);
    if (at < cursor) throw new Error('Native ' + tag + ' short item marker was not rendered in source order: ' + marker);
    starts.push(at);
    cursor = at + marker.length;
  }
  if (!items.length && body.trim()) throw new Error('Native ' + tag + ' has content but no source items.');
  const prefix = items.length ? body.slice(0, starts[0]).trim() : '';
  if (prefix) throw new Error('Native ' + tag + ' has unmatched content before the first item.');
  return items.map((item, index) => {
    const text = body.slice(starts[index], starts[index + 1] ?? body.length).trim();
    const value = legacyShortItemValue(item, options);
    return { identity: identity(item), value, text, sectionTag: tag,
      deltaText: previous => legacyShortItemDeltaText(item, previous, value, text) };
  });
}

function legacyShortItemDeltaText(item, previous, current, nativeText) {
  const changed = key => !isDeepStrictEqual(previous?.[key], current[key]);
  const parts = [];
  const statuses = statusDelta(previous?.statusEffects, current.statusEffects);
  const nativePart = (pattern, field) => {
    const match = nativeText.match(pattern);
    if (!match) throw new Error('Native short item ' + item.id + ' changed ' + field + ' without its rendered term.');
    return match[0].trim();
  };
  if (changed('name')) parts.push(String(item.name) + ':');
  if (changed('count')) parts.push(nativePart(/\bquantity\s+[^;\s]+/, 'count'));
  if (changed('chargePool')) {
    parts.push(current.chargePool ? nativePart(/charge [^\n]*?\);/, 'chargePool')
      : '<remove field="chargePool"/>');
  }
  if (changed('ammoType')) parts.push(current.ammoType
    ? nativePart(/loose ammoType [^;]+;/, 'ammoType') : '<remove field="ammoType"/>');
  if (changed('rarity')) parts.push(nativePart(new RegExp('\\b' + escapeRegExp(String(item.rarity || 'common')) + '\\b'), 'rarity'));
  if (changed('level')) parts.push(nativePart(/\blevel\s+\d+/, 'level'));
  if (changed('value')) {
    const summary = nativeText.slice(0, nativeText.indexOf(' - '));
    parts.push(summary.match(/\([^()]*\)\s*$/)?.[0]?.trim() || '<remove field="value"/>');
  }
  if (changed('description')) {
    const shown = String(item.shortDescription || item.description || '').trim();
    if (shown && !nativeText.includes(shown)) throw new Error('Native short item ' + item.id + ' description was not rendered.');
    parts.push(shown ? '- ' + shown : '<remove field="description"/>');
  }
  if (changed('equippedSlot')) parts.push(current.equippedSlot
    ? nativePart(/\(Equipped to [^)]+\)/, 'equippedSlot') : '<remove field="equippedSlot"/>');
  if (changed('isContainer') || changed('containerContents')) {
    const start = nativeText.indexOf('(Container');
    const end = nativeText.indexOf('<statusEffects>', start);
    parts.push(start >= 0 ? nativeText.slice(start, end >= 0 ? end : undefined).trim() : '<remove field="containerContents"/>');
  }
  if (changed('hiddenFromPlayer') || changed('discoveryDifficulty')) {
    return nativeText; // Native hidden-row framing changes with visibility.
  }
  if (!parts.length && !statuses) return nativeText;
  if (item.hiddenFromPlayer && !parts.length) {
    return `<hiddenThing><id>${escapeXml(item.id)}</id>${statuses}</hiddenThing>`;
  }
  return String(item.name) + ' [' + item.id + ']:' + (parts.length ? ' ' + parts.join('; ') : '')
    + (statuses ? '\n' + statuses : '');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function actorRows(field, target, context, promptEnv, nativeField) {
  const dto = target.dto;
  if (field === 'skills') {
    const sources = (dto.skills || []).filter(skill => skill.value > 1);
    const body = bodyOf(nativeField, 'skills');
    let cursor = 0;
    const rows = sources.map(skill => {
      const at = body.indexOf(String(skill.name), cursor);
      if (at < cursor || !body.slice(at + String(skill.name).length).startsWith(',')) {
        throw new Error('Native actor.skills row was not rendered in source order: ' + skill.name);
      }
      cursor = at + String(skill.name).length + 1;
      return { identity: 'name:' + skill.name, value: skill.name, text: body.slice(at, at + String(skill.name).length) };
    });
    if (body.slice(cursor).replace(/[\s,]/g, '')) throw new Error('Native actor.skills has unmatched content.');
    return { parentTag: 'skills', separator: ', ', rows };
  }
  if (field === 'abilities') {
    const savedVersion = context.Globals?.saveGameSaveVersion ?? context.Globals?.saveFileSaveVersion;
    const sources = dto.abilities || [];
    if (!nativeField && sources.length) return null; // The native prompt omitted abilities for this task.
    if (!(Number(savedVersion) >= 1)) {
      return { parentTag: 'abilities', separator: '', rows: nativeField
        ? xmlItemRows(nativeField, 'abilities', 'ability', sources) : [] };
    }
    const lines = sources.map(source => sharedRow(promptEnv, context, 'ability', source, nativeField, 'abilities'));
    return { parentTag: 'abilities', separator: '\n', rows: sources.map((source, index) => ({
      identity: identity(source), value: { name: source.name, level: source.level, description: source.description, type: source.type }, text: lines[index]
    })) };
  }
  if (field === 'techniques') {
    const sources = target.techniqueSummaries?.[target.id] || context.techniqueSummaries?.[target.id] || [];
    const lines = sources.map(source => sharedRow(promptEnv, context, 'technique', source, nativeField, 'techniques'));
    return { parentTag: 'techniques', separator: '\n', rows: sources.map((source, index) => ({
      identity: identity(source), value: { sourceId: source.sourceId ?? source.techniqueId, name: source.name,
        sourceDescription: source.sourceDescription ?? source.description ?? '' }, text: lines[index]
    })) };
  }
  if (field === 'needs') {
    const sources = dto.needs || [];
    const lines = sources.map(source => sharedRow(promptEnv, context, 'need', source, nativeField, 'needs'));
    return { parentTag: 'needs', separator: '\n', rows: sources.map((source, index) => ({
      identity: 'text:' + source, value: source, text: lines[index]
    })) };
  }
  if (field === 'relationships') {
    const rows = [];
    for (const [tag, sources] of [
      ['relationships', dto.relationships || []],
      ['reciprocalRelationships', dto.reciprocalRelationships || []]
    ]) {
      const lines = sources.map(source => sharedRow(promptEnv, context, 'relationship', source, nativeField, tag));
      rows.push(...sources.map((source, index) => ({ identity: tag + ':' + identity(source),
        value: { name: source.name, label: source.label }, text: lines[index], sectionTag: tag })));
    }
    return { parentTag: 'relationships', parentTagBySection: true, separator: '\n', rows };
  }
  if (field === 'inventory') {
    if (!nativeField) return null; // The native prompt omitted inventory for this task.
    const sources = eligibleItems(dto.inventory || []);
    if (promptEnv.globals?.canonicalItemFamiliesV3 !== true) {
      const savedVersion = context.Globals?.saveGameSaveVersion ?? context.Globals?.saveFileSaveVersion;
      return { parentTag: 'inventory', separator: Number(savedVersion) >= 1 ? '\n' : '',
        rows: Number(savedVersion) >= 1
          ? shortItemRows(nativeField, 'inventory', sources, { includeContainer: target.scope !== 'player' })
          : xmlItemRows(nativeField, 'inventory', 'item', sources) };
    }
    const savedVersion = context.Globals?.saveGameSaveVersion ?? context.Globals?.saveFileSaveVersion;
    return { parentTag: 'inventory', separator: '\n',
      rows: compactRows(sources, context, bodyOf(nativeField, 'inventory'), 'inventory', Number(savedVersion) >= 1) };
  }
  return null;
}

function itemRows(field, target, context) {
  const dto = target.dto;
  const savedVersion = context.Globals?.saveGameSaveVersion ?? context.Globals?.saveFileSaveVersion;
  const shortMode = Number(savedVersion) >= 1;
  if (field === 'containerContents') {
    const contents = dto.containerContents || [];
    const rendered = ItemContextProjection.render(contents, {
      useShortDescriptions: shortMode, rarityDefinitions: context.rarityDefinitions || [],
      currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural
    });
    return { parentTag: 'containerContents', separator: shortMode ? '\n' : '',
      rows: compactRows(contents, context, rendered, 'containerContents', shortMode) };
  }
  if (field === 'installedModuleIds') {
    const ids = dto.installedModuleIds || [];
    if (!Array.isArray(ids)) throw new TypeError('Native item.installedModuleIds must be a list.');
    if (dto.hiddenFromPlayer) return { parentTag: 'installedModuleIds', separator: ', ', rows: [] };
    const rendered = ItemContextProjection.render([dto], {
      useShortDescriptions: shortMode, rarityDefinitions: context.rarityDefinitions || [],
      currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural
    });
    if (!shortMode) {
      const rows = ids.map(id => {
        const text = '<itemId>' + String(id) + '</itemId>';
        if (!rendered.includes(text)) throw new Error('Native item.installedModuleIds XML omitted ' + id + '.');
        return { identity: 'id:' + id, value: id, text };
      });
      return { parentTag: 'installedModuleIds', separator: '', rows };
    }
    const phrase = /installed modules ([^;)]+)/.exec(rendered)?.[1];
    const terms = phrase ? phrase.split(', ').map(term => term.trim()) : [];
    if (terms.length !== ids.length || terms.some((term, index) => term !== String(ids[index]))) {
      throw new Error('Native item.installedModuleIds does not match its compact record phrase.');
    }
    return { parentTag: 'installedModuleIds', separator: ', ',
      rows: ids.map((id, index) => ({ identity: 'id:' + id, value: id, text: terms[index] })) };
  }
  return null;
}

function renderCompactItemCharge({ item, context }) {
  if (!item || typeof item !== 'object' || !context || typeof context !== 'object') {
    throw new TypeError('Native compact charge requires one scoped item and base context.');
  }
  const rowTerms = new Map();
  ItemContextProjection.render([item], {
    useShortDescriptions: true, rarityDefinitions: context.rarityDefinitions || [],
    currencyName: context.setting?.currencyName, currencyNamePlural: context.setting?.currencyNamePlural,
    rowTerms
  });
  const terms = rowTerms.get(item.id);
  if (!terms) throw new Error('Native compact charge item has no rendered row terms.');
  const text = terms.stateParts.chargePool || null;
  const parts = terms.chargeParts;
  return { text, parts, deltaText: previous => focusedChargeDelta(previous,
    item.chargePool, parts, text) };
}

function locationRows(target, context, promptEnv, nativeField) {
  const scene = target.itemsInScene || [];
  if (promptEnv.globals?.canonicalItemFamiliesV3 !== true) {
    const savedVersion = context.Globals?.saveGameSaveVersion ?? context.Globals?.saveFileSaveVersion;
    const short = Number(savedVersion) >= 1;
    const sections = [
      ['items', target.dto.items || [], 'item'],
      ['itemsInScene', scene.filter(item => !item.isScenery), 'item'],
      ['sceneryList', scene.filter(item => item.isScenery), 'sceneryItem']
    ];
    const rows = [];
    for (const [tag, items, rowTag] of sections) {
      rows.push(...(short ? shortItemRows(nativeField, tag, items,
        { includeContainer: tag !== 'itemsInScene', hiddenMarkup: true }) : xmlItemRows(nativeField, tag, rowTag, items)));
    }
    return { parentTag: 'items', parentTagBySection: true, separator: short ? '\n' : '', rows };
  }
  const sections = [
    ['items', target.dto.items || []],
    ['itemsInScene', scene.filter(item => !item.isScenery)]
  ];
  const rows = [];
  const savedVersion = context.Globals?.saveGameSaveVersion ?? context.Globals?.saveFileSaveVersion;
  for (const [tag, items] of sections) rows.push(...compactRows(items, context, bodyOf(nativeField, tag), tag, Number(savedVersion) >= 1));
  const scenery = scene.filter(item => item.isScenery);
  if (Number(savedVersion) >= 1) {
    rows.push(...shortItemRows(nativeField, 'sceneryList', scenery,
      { includeContainer: true, hiddenMarkup: true }));
  } else rows.push(...xmlItemRows(nativeField, 'sceneryList', 'sceneryItem', scenery));
  return { parentTag: 'items', parentTagBySection: true, separator: Number(savedVersion) >= 1 ? '\n' : '', rows };
}

function projectMarkdownRows({ projection, field, target, context, promptEnv, nativeField }) {
  if (projection === 'actor' && ['skills', 'abilities', 'techniques', 'needs', 'inventory', 'relationships'].includes(field)) {
    return actorRows(field, target, context, promptEnv, nativeField);
  }
  if (projection === 'location' && field === 'items') return locationRows(target, context, promptEnv, nativeField);
  if (projection === 'item' && ['containerContents', 'installedModuleIds'].includes(field)) {
    return itemRows(field, target, context);
  }
  return null;
}

module.exports = { projectMarkdownRows, renderCompactItemCharge };
