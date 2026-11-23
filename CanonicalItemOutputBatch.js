'use strict';

const ItemCatalogue = require('./ItemCatalogue.js');
const ItemReuseService = require('./ItemReuseService.js');

/** Shared detached preparation for generated outputs of crafting/separation. */
class CanonicalItemOutputBatch {
    static async prepare(entries, { session, mutationService, resolveLevel, scaleBonuses,
        metadataFor = () => ({}), validateName = null } = {}) {
        if (!Array.isArray(entries) || !session || typeof session.resolve !== 'function'
            || typeof session.assertCurrent !== 'function' || typeof mutationService?.prepareCreate !== 'function'
            || typeof mutationService.fields?.getFields !== 'function' || typeof mutationService.fields?.applyPatchToData !== 'function'
            || typeof resolveLevel !== 'function' || typeof scaleBonuses !== 'function') {
            throw new TypeError('Canonical outputs require a roster, retained family session, native mutation service and native level/bonus functions.');
        }
        // Freeze every native absolute level before the first family prompt awaits.
        const roster = entries.map((entry, index) => {
            if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !entry.name.trim()) throw new Error(`outputs[${index}].name is required.`);
            const count = entry.count ?? 1;
            if (!Number.isSafeInteger(count) || count <= 0) throw new Error(`outputs[${index}].count must be a positive safe integer; omit it for one unit.`);
            const level = resolveLevel(entry, index);
            if (!Number.isSafeInteger(level) || level < 1) throw new Error(`outputs[${index}].level requires a positive absolute native level before family authoring.`);
            if (validateName) validateName(entry.name, index);
            return { ...entry, name: entry.name.trim(), count, level,
                itemOrScenery: String(entry.itemOrScenery || entry.thingType || 'item').trim().toLowerCase() };
        });
        // Preserve supplied design/structural intent while keeping native placement host-owned.
        const portableRoster = roster.filter(entry => entry.itemOrScenery === 'item');
        const portableResolved = await session.resolveBatch(portableRoster.map(entry => ({
            name: entry.name, description: entry.description, shortDescription: entry.shortDescription,
            designIntent: entry.designIntent, count: entry.count, rarity: entry.rarity,
            relativeLevel: entry.relativeLevel ?? 0, absoluteLevel: entry.level, itemOrScenery: 'item',
            seed: entry
        })));
        let portableIndex = 0;
        const preparedEntries = [], resolvedEntries = [];
        for (const [index, entry] of roster.entries()) {
            session.assertCurrent();
            const portable = entry.itemOrScenery === 'item';
            if (!portable && entry.itemOrScenery !== 'scenery') throw new Error(`outputs[${index}].itemOrScenery must be item or scenery.`);
            const resolved = portable ? portableResolved[portableIndex++] : entry;
            if (!resolved) throw new Error(`outputs[${index}] ${entry.name} has no canonical portable family; resolve the design before consuming inputs or registering outputs.`);
            session.assertCurrent();
            const units = portable && resolved.chargePool ? entry.count : 1;
            for (let unit = 0; unit < units; unit++) {
                const raw = units > 1 ? ItemReuseService.materializeBindings({ ...resolved, count: 1 }) : { ...resolved };
                const count = units > 1 ? 1 : entry.count;
                const rawBonuses = portable ? (raw.unscaledAttributeBonuses ?? raw.attributeBonuses ?? []) : [];
                const bonuses = portable ? scaleBonuses(rawBonuses, { level: entry.level, rarity: raw.rarity }) : [];
                const savedFamily = raw.itemFamilyId ? ItemCatalogue.getFamilyById(raw.itemFamilyId) : null;
                const metadata = { ...(raw.metadata || {}), ...metadataFor(entry, index),
                    value: raw.value ?? raw.metadata?.value ?? null,
                    weight: raw.weight ?? raw.metadata?.weight ?? null,
                    properties: raw.properties ?? raw.metadata?.properties ?? null,
                    itemType: raw.type || raw.itemTypeDetail || null,
                    level: entry.level, relativeLevel: entry.relativeLevel ?? 0,
                    attributeBonuses: bonuses, unscaledAttributeBonuses: rawBonuses,
                    ...(portable ? { itemReuseFamilyName: raw.itemReuseFamilyName || raw.name,
                        ...(raw.itemFamilyId ? { itemFamilyId: raw.itemFamilyId } : {}) } : {}) };
                const data = { ...raw, name: raw.name || entry.name, count,
                    thingType: entry.itemOrScenery, itemTypeDetail: raw.type || raw.itemTypeDetail || null,
                    level: entry.level, relativeLevel: entry.relativeLevel ?? 0,
                    attributeBonuses: bonuses, unscaledAttributeBonuses: rawBonuses,
                    imageId: savedFamily?.imageByRarity?.[raw.rarity] || null, metadata };
                const registeredPatch = Object.fromEntries(mutationService.fields.getFields({ builtIn: false })
                    .filter(field => Object.hasOwn(raw, field.fieldName) || Object.hasOwn(raw.metadata || {}, field.fieldName))
                    .map(field => [field.fieldName, Object.hasOwn(raw, field.fieldName) ? raw[field.fieldName] : raw.metadata[field.fieldName]]));
                const normalized = mutationService.fields.applyPatchToData(data, registeredPatch, { filter: { builtIn: false } });
                const prepared = mutationService.prepareCreate(normalized.data);
                preparedEntries.push(prepared);
                resolvedEntries.push({ ...raw, count, level: entry.level, relativeLevel: entry.relativeLevel ?? 0 });
            }
        }
        session.assertCurrent();
        return { roster, preparedEntries, resolvedEntries };
    }
}

module.exports = CanonicalItemOutputBatch;
