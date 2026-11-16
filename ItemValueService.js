'use strict';

const { normalizeItemValueAnchor, evaluateItemValue } = require('./utils/item-value-formula.js');
const clone = value => JSON.parse(JSON.stringify(value));

function observedAnchor(record) {
    const data = typeof record?.toJSON === 'function' ? record.toJSON() : record;
    if (!data || !Number.isSafeInteger(data.level) || data.level < 1) return null;
    let value = data.metadata?.value;
    if (typeof value === 'string') {
        const text = value.trim();
        if (!text) return null;
        if (/^[+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text)) value = text.replace(/,/g, '');
        else if (!/^[+]?\d+(?:\.\d+)?$/.test(text)) return null;
        value = Number(value);
    }
    if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return null;
    return { basePrice: value, baseLevel: data.level };
}

function selectAnchor(records, { preferredThingId = null, canonicalValue = null } = {}) {
    const candidates = records.map(record => ({ record, anchor: observedAnchor(record) })).filter(entry => entry.anchor);
    candidates.sort((a, b) => a.anchor.baseLevel - b.anchor.baseLevel
        || Number(b.record.id === preferredThingId) - Number(a.record.id === preferredThingId)
        || Number(b.anchor.basePrice === canonicalValue) - Number(a.anchor.basePrice === canonicalValue)
        || String(a.record.id || '').localeCompare(String(b.record.id || '')));
    return candidates[0]?.anchor || null;
}

function withFamilyAnchors(family, records, { preferredThingIds = {} } = {}) {
    const next = clone(family);
    for (const rarity of family.rarities || family.variants.map(variant => variant.rarity)) {
        if (next.valueAnchors?.[rarity]) continue;
        const variant = family.variants.find(entry => entry.rarity === rarity);
        const anchor = selectAnchor(records.filter(record => String(record.rarity).toLowerCase() === rarity), {
            preferredThingId: preferredThingIds[rarity], canonicalValue: variant?.value
        });
        if (anchor) (next.valueAnchors ||= {})[rarity] = anchor;
    }
    return next;
}

function applyAnchor(data, anchor, config) {
    const normalized = normalizeItemValueAnchor(anchor, 'thing.metadata.itemValueAnchor');
    const value = evaluateItemValue({ ...normalized, level: data.level }, config);
    data.metadata = { ...(data.metadata || {}), itemValueAnchor: normalized, value };
    return data;
}

module.exports = { observedAnchor, selectAnchor, withFamilyAnchors, applyAnchor };
