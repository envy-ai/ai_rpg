(function (root, factory) {
    const exported = factory();
    if (typeof module === 'object' && module.exports) module.exports = exported;
    else root.ItemEquipment = exported;
})(typeof window === 'undefined' ? globalThis : window, function () {
    'use strict';

    function normalizeSlotType(value) {
        return value == null ? '' : String(value).trim().toLowerCase();
    }

    function isEquippableThing(thing = {}) {
        const slot = typeof thing.slot === 'string' ? thing.slot : thing.metadata?.slot;
        if (typeof slot !== 'string') return false;
        const normalized = normalizeSlotType(slot);
        return Boolean(normalized) && normalized !== 'n/a' && normalized !== 'none';
    }

    function hasTypeWord(value, word) {
        return typeof value === 'string' && value.toLowerCase().split(/[^a-z0-9]+/).includes(word);
    }

    function isWeaponThing(thing = {}) {
        const metadata = thing.metadata;
        const types = [thing.type, thing.itemTypeDetail, thing.category,
            metadata?.type, metadata?.itemTypeDetail, metadata?.itemType, metadata?.category];
        const slots = [thing.slot, metadata?.slot];
        return [...types, ...slots].some(value => hasTypeWord(value, 'weapon'))
            || (types.some(value => hasTypeWord(value, 'tool')) && isEquippableThing(thing));
    }

    return { normalizeSlotType, isEquippableThing, isWeaponThing };
});
