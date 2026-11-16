'use strict';
const IdGenerator = require('./IdGenerator.js');
const copy = value => JSON.parse(JSON.stringify(value));
/** Runtime identity reservations include retired and detached favors. */
class FavorIdentityRegistry {
    static #ids = new Map();
    static snapshot() { return [...this.#ids.values()].map(copy); }
    static restore(snapshot) { const next = new Map(); for (const row of snapshot) this.#put(next, row); this.#ids = next; }
    static #put(index, row) {
        if (!row || !['faction', 'individual'].includes(row.providerKind) || typeof row.providerId !== 'string' || !row.providerId.trim() || typeof row.favorId !== 'string' || !row.favorId.trim() || typeof row.name !== 'string' || !row.name.trim()) throw new Error('Favor identity requires providerKind, providerId, favorId and canonical name.');
        for (const key of Object.keys(row)) if (!['providerKind', 'providerId', 'favorId', 'name', 'path', 'installed', 'aliases'].includes(key)) throw new Error(`Favor identity.${key} is unknown; retain only provider identity, canonical name, path, installation state and historical name aliases.`);
        if (row.installed !== undefined && typeof row.installed !== 'boolean') throw new Error(`Favor identity ${row.favorId}.installed must be true or false.`);
        if (row.path !== undefined && (typeof row.path !== 'string' || !row.path.trim())) throw new Error(`Favor identity ${row.favorId}.path must be nonblank text when provided.`);
        if (row.aliases !== undefined && (!Array.isArray(row.aliases) || row.aliases.some(name => typeof name !== 'string' || !name.trim()))) throw new Error(`Favor identity ${row.favorId}.aliases must be a list of historical nonblank names.`);
        const old = index.get(row.favorId);
        if (old && (old.providerKind !== row.providerKind || old.providerId !== row.providerId || old.name.toLowerCase() !== row.name.toLowerCase() && !(old.aliases || []).some(name => name.toLowerCase() === row.name.toLowerCase()))) throw new Error(`Favor ID "${row.favorId}" conflicts between ${old.path || `${old.providerKind}:${old.providerId}/${old.name}`} and ${row.path || `${row.providerKind}:${row.providerId}/${row.name}`}. Preserve saved IDs and explicitly reconcile the conflicting definitions.`);
        index.set(row.favorId, copy({ ...old, ...row, ...(old?.installed && row.installed === undefined ? { name: old.name } : {}), installed: row.installed === undefined ? Boolean(old?.installed) : row.installed }));
    }
    static reserve(row) { const next = new Map(this.#ids); this.#put(next, row); IdGenerator.register('favor', row.favorId); this.#ids = next; return copy(row); }
    static replaceProvider(providerKind, providerId, favors, { path = `${providerKind}:${providerId}`, allowRename = true } = {}) {
        const next = new Map(this.#ids);
        const incomingIds = new Set(favors.map(favor => favor.id));
        for (const [id, row] of next) if (row.providerKind === providerKind && row.providerId === providerId && !incomingIds.has(id)) next.set(id, { ...row, installed: false });
        for (const favor of favors) {
            // Explicit edits may rename the same installed identity. Detached callers use reserve.
            const old = next.get(favor.id);
            if (allowRename && old?.providerKind === providerKind && old.providerId === providerId && old.installed === true) next.set(favor.id, { ...old, name: favor.name, aliases: [...new Set([...(old.aliases || []), old.name])] });
            this.#put(next, { providerKind, providerId, favorId: favor.id, name: favor.name, path: `${path}.favors.${favor.id}`, installed: true });
        }
        for (const favor of favors) IdGenerator.register('favor', favor.id);
        this.#ids = next;
    }
    static get(favorId) { const row = this.#ids.get(favorId); return row ? copy(row) : null; }
    static retire(favorId) { const row = this.#ids.get(favorId); if (row) this.#ids.set(favorId, { ...row, installed: false }); }
    static retireProvider(providerKind, providerId) { for (const [id, row] of this.#ids) if (row.providerKind === providerKind && row.providerId === providerId) this.#ids.set(id, { ...row, installed: false }); }
    static rebuild({ factions = [], individualFavors = [], reservations = [] } = {}) {
        const next = new Map();
        for (const row of reservations) this.#put(next, row);
        for (const faction of factions) for (const favor of faction.favors) this.#put(next, { providerKind: 'faction', providerId: faction.id, favorId: favor.id, name: favor.name, path: `factions.${faction.id}.favors.${favor.id}`, installed: true });
        for (const favor of individualFavors) this.#put(next, { providerKind: 'individual', providerId: favor.providerCharacterId, favorId: favor.id, name: favor.name, path: `individualFavors.${favor.id}`, installed: true });
        for (const id of next.keys()) IdGenerator.register('favor', id);
        this.#ids = next;
    }
    static clear() { this.#ids.clear(); }
}
module.exports = FavorIdentityRegistry;
