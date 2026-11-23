'use strict';

const normalize = value => String(value).trim().normalize('NFC').toLowerCase();
const present = value => value !== undefined && value !== null && String(value).trim() !== '';
const fail = (field, message, fix) => {
    const error = new Error(`${field}: ${message} ${fix}`);
    error.field = field;
    error.fix = fix;
    throw error;
};

/** Read-only allocation over one caller-supplied, authoritative holder ledger. */
class ItemSelectionService {
    static normalizeName(value) {
        if (typeof value !== 'string' || !value.trim()) fail('name', 'An item name is required.', 'Provide its exact name.');
        return normalize(value);
    }

    static matchReference(items, reference) {
        const nameKey = this.normalizeName(reference);
        const exact = reference.trim();
        const matches = { thingId: [], familyId: [], name: [] };
        for (const item of items) {
            if (item?.id === exact) matches.thingId.push(item);
            if (item?.metadata?.itemFamilyId === exact) matches.familyId.push(item);
            if (typeof item?.name === 'string' && normalize(item.name) === nameKey) matches.name.push(item);
        }
        if (matches.thingId.length) return { kind: 'thingId', items: matches.thingId };
        if (matches.familyId.length || (!matches.name.length && exact.startsWith('itemfamily_'))) {
            return { kind: 'familyId', items: matches.familyId };
        }
        return { kind: 'name', items: matches.name };
    }

    static #rarityOrder(rarityDefinitions) {
        if (!Array.isArray(rarityDefinitions) || !rarityDefinitions.length) {
            fail('rarityDefinitions', 'The configured rarity order is required.', 'Pass Thing.getAllRarityDefinitions().');
        }
        const ranks = new Map();
        const aliases = new Map();
        rarityDefinitions.forEach((definition, index) => {
            if (!definition || typeof definition.key !== 'string' || !definition.key.trim()) fail('rarityDefinitions', 'A configured rarity has no key.', 'Provide the native ordered rarity definitions.');
            const key = normalize(definition.key);
            if (ranks.has(key)) fail('rarityDefinitions', `Rarity ${definition.key} is repeated.`, 'Provide each configured rarity once.');
            ranks.set(key, index);
            aliases.set(key, key);
            if (present(definition.label)) aliases.set(normalize(definition.label), key);
        });
        return { ranks, aliases };
    }

    static #compareRanked(a, b) {
        if (a.rank === undefined && b.rank !== undefined) return 1;
        if (b.rank === undefined && a.rank !== undefined) return -1;
        const rankDifference = (a.rank ?? 0) - (b.rank ?? 0);
        if (rankDifference) return rankDifference;
        if (a.rank !== undefined && b.rank !== undefined) {
            const levelDifference = a.item.level - b.item.level;
            if (levelDifference) return levelDifference;
        }
        return a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0;
    }

    static orderRecords(items, rarityDefinitions) {
        const { ranks, aliases } = this.#rarityOrder(rarityDefinitions);
        return items.map(item => ({
            item,
            rank: item.thingType !== 'scenery' && Number.isSafeInteger(item.level)
                ? ranks.get(aliases.get(normalize(item.rarity))) : undefined
        })).sort(this.#compareRanked).map(({ item }) => item);
    }

    static resolve({ items, name, reference, thingId, thingIds, rarity, level, quantity,
        thingType, eligible, rarityDefinitions, allowUnrankedLegacy = false } = {}) {
        if (!items || typeof items[Symbol.iterator] !== 'function' || typeof items === 'string') {
            fail('items', 'An authoritative holder item ledger is required.', 'Pass only records belonging to the operation’s eligible holder.');
        }
        const { ranks, aliases } = this.#rarityOrder(rarityDefinitions);
        if (eligible !== undefined && typeof eligible !== 'function') fail('eligible', 'Eligibility must be a function.', 'Return true only for records the operation can use.');
        if (typeof allowUnrankedLegacy !== 'boolean') fail('allowUnrankedLegacy', 'Use true or false.', 'Enable only for native actions that must handle unmigrated saved items without inventing rank data.');
        if (thingId !== undefined && thingIds !== undefined) fail('thingIds', 'Use one selected-ID field.', 'Pass thingId for one record or thingIds for an explicit set.');
        let selectedIds = null;
        if (thingId !== undefined || thingIds !== undefined) {
            const ids = thingIds === undefined ? [thingId] : thingIds;
            if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim())) {
                fail('thingIds', 'Selected IDs must be nonempty text.', 'Provide the exact selected Thing IDs.');
            }
            selectedIds = new Set(ids);
            if (selectedIds.size !== ids.length) fail('thingIds', 'Selected IDs repeat.', 'Provide each selected Thing ID once.');
        }
        const nameKey = present(name) ? this.normalizeName(name) : null;
        let referencedIds = null;
        if (present(reference)) {
            items = Array.from(items);
            referencedIds = new Set(this.matchReference(items, reference).items.map(item => item.id));
        }
        if (!nameKey && !selectedIds && !referencedIds) fail('name', 'An item name or exact selected ID is required.', 'Provide name, reference, thingId, or thingIds.');
        const requestedCount = quantity === undefined ? 1 : quantity;
        if (!Number.isSafeInteger(requestedCount) || requestedCount <= 0) fail('quantity', 'Quantity must be a positive safe integer.', 'Provide the total number of eligible items to select.');
        const selectedLevel = present(level) ? level : null;
        if (selectedLevel !== null && !Number.isSafeInteger(selectedLevel)) fail('level', 'Level must be an absolute integer.', 'Provide the selected absolute level, or omit it to allow all levels.');
        const selectedRarity = present(rarity) ? aliases.get(normalize(rarity)) : null;
        if (present(rarity) && !selectedRarity) fail('rarity', `Unknown rarity "${rarity}".`, `Choose ${[...ranks.keys()].join(', ')}.`);
        const candidates = [];
        const exactSingleId = (selectedIds?.size === 1
            || (referencedIds?.size === 1 && referencedIds.has(reference.trim())))
            && selectedRarity === null && selectedLevel === null;
        const seen = new Set();
        const foundIds = new Set();
        for (const item of items) {
            if (!item || typeof item.id !== 'string' || !item.id) fail('items.id', 'A holder record has no Thing ID.', 'Resolve the real Things in the holder before selecting.');
            if (seen.has(item.id)) fail('items.id', `Thing ${item.id} appears twice in the holder ledger.`, 'Pass each real record once.');
            seen.add(item.id);
            if (selectedIds && !selectedIds.has(item.id)) continue;
            if (selectedIds) foundIds.add(item.id);
            if (referencedIds && !referencedIds.has(item.id)) continue;
            if (nameKey && (typeof item.name !== 'string' || normalize(item.name) !== nameKey)) continue;
            if (present(thingType) && normalize(item.thingType) !== normalize(thingType)) continue;
            const itemRarity = aliases.get(normalize(item.rarity));
            if (selectedRarity && selectedRarity !== itemRarity) continue;
            if (selectedLevel !== null && item.level !== selectedLevel) continue;
            if (eligible) {
                const result = eligible(item);
                if (typeof result !== 'boolean') fail('eligible', `Eligibility for ${item.id} did not return a boolean.`, 'Complete operation-specific checks synchronously and return true or false.');
                if (!result) continue;
            }
            if (!Number.isSafeInteger(item.count) || item.count < 0) fail(`items.${item.id}.count`, 'Item count must be a nonnegative safe integer.', 'Repair the holder record before selecting it.');
            if (item.count === 0) continue;
            if (!itemRarity && !exactSingleId && !allowUnrankedLegacy) fail(`items.${item.id}.rarity`, `Unknown rarity "${item.rarity}".`, `Choose ${[...ranks.keys()].join(', ')}.`);
            if (!Number.isSafeInteger(item.level) && !exactSingleId && !allowUnrankedLegacy) fail(`items.${item.id}.level`, 'An absolute integer level is required.', 'Resolve the item’s absolute level before selecting it.');
            candidates.push({ item, rank: Number.isSafeInteger(item.level) ? ranks.get(itemRarity) : undefined });
        }
        if (selectedIds && foundIds.size !== selectedIds.size) {
            const missing = [...selectedIds].filter(id => !foundIds.has(id));
            fail('thingIds', `Selected Things are outside the eligible holder: ${missing.join(', ')}.`, 'Refresh the holder and select existing records.');
        }
        candidates.sort(this.#compareRanked);
        const available = candidates.reduce((sum, candidate) => sum + candidate.item.count, 0);
        if (!Number.isSafeInteger(available)) fail('items.count', 'Eligible quantity exceeds safe integer precision.', 'Resolve the item counts before selecting.');
        if (available < requestedCount) fail('quantity', `Requested ${requestedCount}, but only ${available} eligible ${name || reference || 'selected items'} are available.`, 'Reduce the quantity or explicitly select other eligible variants; no items were changed.');
        let remaining = requestedCount;
        const allocations = [];
        for (const { item } of candidates) {
            if (!remaining) break;
            const count = Math.min(item.count, remaining);
            allocations.push({ thingId: item.id, count });
            remaining -= count;
        }
        return allocations;
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ItemSelectionService;
else if (typeof window !== 'undefined') window.ItemSelectionService = ItemSelectionService;
