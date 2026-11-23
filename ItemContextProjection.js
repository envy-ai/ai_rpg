'use strict';

const { appliedStatusRows } = require('./applied_status_markdown.js');

const key = value => String(value ?? '').trim().normalize('NFC').toLowerCase();
const listEntryNames = { attributeBonuses: 'bonus',
    causeStatusEffects: 'effect', causeStatusEffectsOnTarget: 'effect',
    causeStatusEffectsOnEquipper: 'effect', techniqueGrants: 'grant', installedModuleIds: 'itemId' };
const fields = ['equippedSlot', 'chargePool', 'ammoType', 'attributeBonuses',
    'causeStatusEffects', 'causeStatusEffectsOnTarget', 'causeStatusEffectsOnEquipper',
    'techniqueGrants', 'weight', 'properties', 'isScenery', 'isVehicle', 'isContainer',
    'requiresCheckToOpen', 'hiddenFromPlayer', 'discoveryDifficulty', 'installedModuleIds',
    'itemFamilyId', 'familyId'];
const isInstalled = item => !['', 'n/a', 'none', 'null'].includes(key(item.moduleInstalledOnItemId));
const isScenery = item => item.isScenery || key(item.thingType) === 'scenery';
const hasFamilyId = item => typeof item.itemFamilyId === 'string' && item.itemFamilyId.length > 0
    && item.itemFamilyId === item.itemFamilyId.trim();

function isSummarizableFamilyItem(item) {
    return Boolean(item && hasFamilyId(item) && !isInstalled(item) && !item.hiddenFromPlayer && !isScenery(item)
        && typeof item.rarity === 'string' && item.rarity.trim() && Number.isSafeInteger(item.level)
        && !item.containerContents?.length);
}

/** XML prompt projection only. It never rewrites Things or combines holders. */
class ItemContextProjection {
    static render(items, { useShortDescriptions = true, itemFamilySummaryOnly = false, rarityDefinitions = [],
        currencyName = 'coin', currencyNamePlural = '', rowTerms = null } = {}) {
        if (rowTerms !== null && !(rowTerms instanceof Map)) throw new TypeError('Item context rowTerms must be a Map.');
        const { escapeXmlText } = require('./nunjucks_filters.js');
        const escape = value => escapeXmlText(String(value));
        const compactText = value => escape(String(value).replace(/\s+/g, ' ').trim());
        const rawCurrency = String(currencyName || 'coin').replace(/\s+/g, ' ').trim();
        const currency = compactText(rawCurrency).toLowerCase();
        const pluralCurrency = compactText(currencyNamePlural || `${rawCurrency}s`).toLowerCase();
        const valueSummary = value => {
            if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return '';
            const amount = value;
            return `${compactText(amount)} ${Number(amount) === 1 ? currency : pluralCurrency}`;
        };
        const stack = new Set();
        const statusByItem = new WeakMap();
        const statusRows = item => {
            if (!statusByItem.has(item)) statusByItem.set(item, appliedStatusRows(item.statusEffects));
            return statusByItem.get(item);
        };
        const statusXml = item => {
            const rows = statusRows(item);
            if (!rows.length) return '';
            return `<statusEffects>\n${rows.map(row => row.text).join('\n')}\n</statusEffects>`;
        };
        const statusMarkdown = (item, indent) => statusRows(item).map(row => `\n${indent}${row.text}`).join('');
        const xml = (tag, value) => {
            if (value === undefined || value === null) return '';
            if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(tag)) throw new Error(`Item context has an invalid XML field name: ${tag}.`);
            if (typeof value !== 'object') {
                const body = escape(value);
                return body ? `<${tag}>${body}</${tag}>` : `<${tag}/>`;
            }
            if (stack.has(value)) throw new Error(`Item context ${tag} contains a circular value.`);
            stack.add(value);
            const body = Array.isArray(value)
                ? value.map(entry => xml(listEntryNames[tag] || 'entry', entry)).join('')
                : Object.entries(value).map(([name, entry]) => xml(name, entry)).join('');
            stack.delete(value);
            return body ? `<${tag}>${body}</${tag}>` : `<${tag}/>`;
        };
        const ranks = new Map(rarityDefinitions.map((definition, index) => [key(definition.key), index]));
        const description = item => useShortDescriptions && typeof item.shortDescription === 'string' && item.shortDescription.trim()
            ? item.shortDescription : item.description;
        const common = (records, project) => {
            const value = project(records[0]);
            return records.every(record => JSON.stringify(project(record)) === JSON.stringify(value))
                ? { shared: true, value } : { shared: false };
        };
        const renderRecords = (records, depth = 0, summarizeFamilies = itemFamilySummaryOnly === true && useShortDescriptions) => {
            if (!Array.isArray(records)) throw new Error('Item context items must be an array from one holder.');
            if (stack.has(records)) throw new Error('Item context container contents contain a cycle.');
            stack.add(records);
            const groups = new Map();
            const ordered = [];
            for (const item of records) {
                if (!item || typeof item !== 'object') throw new Error('Item context requires item records.');
                if (isInstalled(item)) continue;
                if (item.hiddenFromPlayer || isScenery(item)) {
                    ordered.push({ standalone: item });
                    continue;
                }
                if (typeof item.name !== 'string' || !item.name.trim()) throw new Error('Item context item.name is required.');
                if (!Number.isSafeInteger(item.count) || item.count < 0) throw new Error(`Item context ${item.id || item.name}.count must be a nonnegative safe integer.`);
                const levelMissing = item.level === undefined || item.level === null || item.level === '';
                const rarityMissing = item.rarity === undefined || item.rarity === null || item.rarity === '';
                if (!levelMissing && !Number.isSafeInteger(item.level)) throw new Error(`Item context ${item.id || item.name}.level requires its recorded absolute integer level.`);
                if (!rarityMissing && typeof item.rarity !== 'string') throw new Error(`Item context ${item.id || item.name}.rarity must be its recorded rarity text.`);
                if (levelMissing || rarityMissing) {
                    // Saved records remain usable before explicit family review.
                    // Preserve known facts without fabricating a canonical variant.
                    ordered.push({ standalone: item, unrecordedCanonicalFields: true });
                    continue;
                }
                const summarize = summarizeFamilies && isSummarizableFamilyItem(item);
                const groupKey = summarize ? `summary:${item.itemFamilyId}`
                    : summarizeFamilies && hasFamilyId(item) ? `family:${item.itemFamilyId}` : `name:${key(item.name)}`;
                let group = groups.get(groupKey);
                if (!group) {
                    group = { name: item.name, items: [], summaryFamilyId: summarize ? item.itemFamilyId : null };
                    groups.set(groupKey, group);
                    ordered.push(group);
                }
                group.items.push(item);
            }
            const recordXml = (item, { sharedDescription = false, sharedValue = false, includeKnownIdentity = false } = {}) => {
                if (typeof item.id !== 'string' || !item.id.trim()) throw new Error(`Item context ${item.name || 'item'}.id is required; provide the actual Thing ID.`);
                let body = (includeKnownIdentity ? xml('name', item.name) + xml('rarity', item.rarity) + xml('level', item.level) : '') + xml('id', item.id) + xml('count', item.count);
                if (!sharedDescription) body += xml('description', description(item));
                if (!sharedValue) body += xml('value', item.value);
                body += statusXml(item);
                for (const field of fields) body += xml(field, item[field]);
                if (item.causeStatusEffectsOnTarget === undefined) body += xml('causeStatusEffectOnTarget', item.causeStatusEffectOnTarget);
                if (item.causeStatusEffectsOnEquipper === undefined) body += xml('causeStatusEffectOnEquipper', item.causeStatusEffectOnEquipper);
                if (item.containerContents !== undefined) {
                    const contents = renderRecords(item.containerContents, 0, summarizeFamilies && !item.hiddenFromPlayer);
                    body += contents ? `<containerContents>${contents}</containerContents>` : '<containerContents/>';
                }
                // Mod-owned prompt fragments are already generated XML, just as in the native full context.
                if (item.modPromptXml) {
                    if (typeof item.modPromptXml !== 'string') throw new Error(`Item context ${item.id}.modPromptXml must be XML text.`);
                    body += item.modPromptXml;
                }
                return `<item>${body}</item>`;
            };
            const rarityLevel = item => `${item.rarity === undefined || item.rarity === null || item.rarity === ''
                ? 'rarity unrecorded' : compactText(item.rarity)} ${item.level === undefined || item.level === null || item.level === ''
                ? 'level unrecorded' : `L.${item.level}`}`;
            const chargeParts = pool => pool ? {
                amount: compactText(pool.amount), capacity: compactText(pool.capacity),
                unit: compactText(pool.unit), mode: compactText(pool.mode),
                ...(pool.ammoType ? { ammoType: compactText(pool.ammoType) } : {}),
                ...(pool.costPerUse !== undefined ? { costPerUse: compactText(pool.costPerUse) } : {})
            } : null;
            const recordStateParts = item => {
                const parts = {};
                if (item.equippedSlot) parts.equippedSlot = `equipped ${compactText(item.equippedSlot)}`;
                if (item.chargePool) {
                    const pool = chargeParts(item.chargePool);
                    let charge = `charge ${pool.amount}/${pool.capacity} ${pool.unit} (${pool.mode}`;
                    if (pool.ammoType) charge += `; ammoType ${pool.ammoType}`;
                    if (pool.costPerUse !== undefined) charge += `; ordinary use cost ${pool.costPerUse}`;
                    parts.chargePool = `${charge})`;
                }
                if (item.ammoType) parts.ammoType = `loose ammoType ${compactText(item.ammoType)}`;
                if (Array.isArray(item.installedModuleIds) && item.installedModuleIds.length) {
                    parts.installedModuleIds = `installed modules ${item.installedModuleIds.map(compactText).join(', ')}`;
                }
                if (item.isContainer) parts.isContainer = item.containerContents?.length || item.hasUnexpandedContents
                    ? 'container' : 'container empty';
                if (item.requiresCheckToOpen) parts.requiresCheckToOpen = 'requires check to open';
                return parts;
            };
            const recordState = item => {
                const notes = Object.values(recordStateParts(item));
                return notes.length ? ` (${notes.join('; ')})` : '';
            };
            const compactContents = (item, indent) => item.containerContents?.length
                ? `\n${indent}  - contents of ${compactText(item.id)}:\n${renderRecords(item.containerContents, depth + 2, summarizeFamilies)}` : '';
            const recordId = item => {
                if (typeof item.id !== 'string' || !item.id.trim()) throw new Error(`Item context ${item.name || 'item'}.id is required; provide the actual Thing ID.`);
                return compactText(item.id);
            };
            const collectRowTerms = item => {
                if (!rowTerms) return;
                rowTerms.set(item.id, {
                    name: compactText(item.name),
                    variant: rarityLevel(item),
                    count: `${recordId(item)} x${item.count}`,
                    value: valueSummary(item.value),
                    description: description(item) ? compactText(description(item)) : '',
                    state: recordState(item),
                    stateParts: recordStateParts(item),
                    chargeParts: chargeParts(item.chargePool),
                    statusRows: statusRows(item),
                    fullRecord: useShortDescriptions ? null : recordXml(item, { includeKnownIdentity: true })
                });
            };
            const output = ordered.map(group => {
                if (group.standalone) {
                    const item = group.standalone;
                    collectRowTerms(item);
                    if (useShortDescriptions) {
                        const indent = '  '.repeat(depth);
                        if (item.hiddenFromPlayer) {
                            recordId(item);
                            const contents = item.containerContents?.length ? renderRecords(item.containerContents, depth + 1, false) : '';
                            return `${indent}<hiddenThing>${xml('id', item.id)}${xml('name', item.name)}${xml('count', item.count)}${xml('type', item.thingType)}${xml('rarity', item.rarity)}${xml('level', item.level)}${xml('ammoType', item.ammoType)}${xml('chargePool', item.chargePool)}${xml('description', item.description)}${xml('discoveryDifficulty', item.discoveryDifficulty)}${xml('isContainer', item.isContainer)}${xml('requiresCheckToOpen', item.requiresCheckToOpen)}${statusXml(item)}${contents ? `<containerContents>\n${contents}\n${indent}</containerContents>` : '<containerContents/>'}<hidden>true</hidden></hiddenThing>`;
                        }
                        const kind = isScenery(item) ? 'scenery; ' : '';
                        const detail = description(item) ? ` — ${compactText(description(item))}` : '';
                        const valueDetail = valueSummary(item.value) ? `; ${valueSummary(item.value)}` : '';
                        return `${indent}* ${compactText(item.name)} (${kind}${rarityLevel(item)} x${item.count}) — ${recordId(item)} x${item.count}${valueDetail}${detail}${recordState(item)}${statusMarkdown(item, indent + '  ')}${compactContents(item, indent)}`;
                    }
                    if (group.unrecordedCanonicalFields) return recordXml(item, { includeKnownIdentity: true });
                    return `<${item.hiddenFromPlayer ? 'hiddenThing' : 'sceneThing'}>${xml('name', item.name)}${xml('rarity', item.rarity)}${xml('level', item.level)}${recordXml(item)}</${item.hiddenFromPlayer ? 'hiddenThing' : 'sceneThing'}>`;
                }
                const variants = new Map();
                group.items.forEach(item => {
                    if (group.summaryFamilyId) recordId(item);
                    else collectRowTerms(item);
                    const variantKey = `${key(item.rarity)}:${item.level}`;
                    if (!variants.has(variantKey)) variants.set(variantKey, { rarity: item.rarity, level: item.level, items: [], count: 0 });
                    const variant = variants.get(variantKey);
                    variant.items.push(item); variant.count += item.count;
                    if (!Number.isSafeInteger(variant.count)) throw new Error(`Item context ${group.name}.count exceeds safe integer precision.`);
                });
                const sorted = [...variants.values()].sort((a, b) =>
                    (ranks.get(key(a.rarity)) ?? Number.MAX_SAFE_INTEGER) - (ranks.get(key(b.rarity)) ?? Number.MAX_SAFE_INTEGER) || a.level - b.level);
                const indent = '  '.repeat(depth);
                if (group.summaryFamilyId) {
                    const counts = sorted.map(variant => `${compactText(variant.rarity)} L.${variant.level} x${variant.count}`).join(', ');
                    return `${indent}* ${compactText(group.name)} [${escape(group.summaryFamilyId)}] (${counts})`;
                }
                const sharedDescription = common(group.items, description);
                const sharedValue = common(group.items, item => item.value);
                if (useShortDescriptions) {
                    const groupDetail = sharedDescription.shared && sharedDescription.value
                        ? ` — ${compactText(sharedDescription.value)}` : '';
                    const groupValue = sharedValue.shared && valueSummary(sharedValue.value) ? `; ${valueSummary(sharedValue.value)}` : '';
                    const variantLines = sorted.map(variant => {
                        const variantDescription = sharedDescription.shared ? sharedDescription : common(variant.items, description);
                        const variantValue = sharedValue.shared ? sharedValue : common(variant.items, item => item.value);
                        const variantDetail = !sharedDescription.shared && variantDescription.shared && variantDescription.value
                            ? ` — ${compactText(variantDescription.value)}` : '';
                        const valueDetail = !sharedValue.shared && variantValue.shared && valueSummary(variantValue.value)
                            ? `; ${valueSummary(variantValue.value)}` : '';
                        const members = variant.items.map(item => {
                            const ownDescription = !variantDescription.shared && description(item) ? `; ${compactText(description(item))}` : '';
                            const ownValue = !variantValue.shared && valueSummary(item.value) ? `; ${valueSummary(item.value)}` : '';
                            return `${recordId(item)} x${item.count}${recordState(item)}${ownDescription}${ownValue}`;
                        }).join(', ');
                        const details = variant.items.map(item => {
                            const effects = statusMarkdown(item, indent + '      ');
                            const statuses = effects ? `\n${indent}    - ${recordId(item)} status effects:${effects}` : '';
                            return `${statuses}${compactContents(item, indent + '  ')}`;
                        }).join('');
                        return `${indent}  - ${compactText(variant.rarity)} L.${variant.level} x${variant.count}: ${members}${variantDetail}${valueDetail}${details}`;
                    });
                    return `${indent}* ${compactText(group.name)}${groupDetail}${groupValue}\n${variantLines.join('\n')}`;
                }
                return `<itemGroup>${xml('name', group.name)}` +
                    (sharedDescription.shared ? xml('description', sharedDescription.value) : '') +
                    (sharedValue.shared ? xml('value', sharedValue.value) : '') + '<variants>' + sorted.map(variant => {
                        const variantDescription = sharedDescription.shared ? sharedDescription : common(variant.items, description);
                        const variantValue = sharedValue.shared ? sharedValue : common(variant.items, item => item.value);
                        return `<variant>${xml('rarity', variant.rarity)}${xml('level', variant.level)}${xml('quantity', variant.count)}` +
                            (!sharedDescription.shared && variantDescription.shared ? xml('description', variantDescription.value) : '') +
                            (!sharedValue.shared && variantValue.shared ? xml('value', variantValue.value) : '') + '<items>' +
                            variant.items.map(item => recordXml(item, { sharedDescription: variantDescription.shared, sharedValue: variantValue.shared })).join('') +
                            '</items></variant>';
                    }).join('') + '</variants></itemGroup>';
            }).join('\n');
            stack.delete(records);
            return output;
        };
        return renderRecords(items);
    }
}

module.exports = ItemContextProjection;
module.exports.isSummarizableFamilyItem = isSummarizableFamilyItem;
