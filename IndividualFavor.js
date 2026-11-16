'use strict';
const IdGenerator = require('./IdGenerator.js');
const Identity = require('./FavorIdentityRegistry.js');
const { normalizeFavor } = require('./FactionFavor.js');
const clone = value => JSON.parse(JSON.stringify(value));
const FIELDS = ['id', 'providerCharacterId', 'providerIdentity', 'name', 'shortDescription', 'description', 'cooldownMinutes', 'cooldown', 'requiresTarget', 'targetPrompt', 'presence', 'effect', 'imageId', 'imagePrompt'];
/** World-owned catalogue survives actor deletion; callers explicitly resolve living providers. */
class IndividualFavor {
    static #definitions = new Map();
    static #providers = new Map();
    static normalize(raw, { register = false, providerCharacterId = raw?.providerCharacterId, providerIdentity = raw?.providerIdentity } = {}) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Individual favor must be an object.');
        for (const key of Object.keys(raw)) if (!FIELDS.includes(key)) throw new Error(`Individual favor.${key} is unknown; use ordinary descriptions, cooldown, target, presence and effect fields without faction reputation rules.`);
        if (typeof providerCharacterId !== 'string' || !providerCharacterId.trim()) throw new Error('Individual favor.providerCharacterId is required.');
        if (raw.providerCharacterId && raw.providerCharacterId !== providerCharacterId) throw new Error('Individual favor.providerCharacterId conflicts with the selected provider; select the exact provider identity.');
        if (!providerIdentity || typeof providerIdentity !== 'object' || Array.isArray(providerIdentity) || typeof providerIdentity.name !== 'string' || !providerIdentity.name.trim()) throw new Error('Individual favor.providerIdentity.name is required for durable archived presentation.');
        for (const key of Object.keys(providerIdentity)) if (key !== 'name') throw new Error(`Individual favor.providerIdentity.${key} is unknown; use name.`);
        const presence = raw.presence === undefined || raw.presence === null || (typeof raw.presence === 'string' && !raw.presence.trim()) ? 'provider-presence' : raw.presence;
        if (!['provider-presence', 'anywhere'].includes(presence)) throw new Error('Individual favor.presence must be provider-presence or anywhere; faction-presence is unsupported.');
        const base = normalizeFavor({ ...raw, presence: 'anywhere', availability: { kind: 'quest-grant' } }, { factionName: `individual provider ${providerCharacterId}`, register });
        if (['reveal-route', 'fast-travel'].includes(base.effect?.type)) throw new Error(`Individual favor.effect.type ${base.effect.type} requires faction territorial authority; use supplies, currency, needs, heal, refill-item or an ordinary narrative service.`);
        const { availability, ...favor } = base;
        return { ...favor, providerCharacterId, providerIdentity: { name: providerIdentity.name.trim() }, presence };
    }
    static get(id) { const favor = this.#definitions.get(id); return favor ? clone(favor) : null; }
    static getById(id) { return this.get(id); }
    static all() { return [...this.#definitions.values()].map(clone); }
    static getAll() { return this.all(); }
    static forProvider(id) { return [...(this.#providers.get(id) || [])].map(favorId => this.get(favorId)); }
    static set(raw) {
        const favor = this.normalize(raw, { register: true });
        const old = this.#definitions.get(favor.id);
        if (old && old.providerCharacterId !== favor.providerCharacterId) throw new Error(`Individual favor ${favor.id} cannot change its provider; create a distinct definition.`);
        const siblings = this.forProvider(favor.providerCharacterId).filter(row => row.id !== favor.id);
        if (siblings.some(row => row.name.toLowerCase() === favor.name.toLowerCase())) throw new Error(`Individual provider ${favor.providerCharacterId} already has a favor named ${favor.name}; use a unique name or its exact existing ID.`);
        Identity.replaceProvider('individual', favor.providerCharacterId, [...siblings, favor]);
        this.#definitions.set(favor.id, clone(favor));
        if (!this.#providers.has(favor.providerCharacterId)) this.#providers.set(favor.providerCharacterId, new Set());
        this.#providers.get(favor.providerCharacterId).add(favor.id);
        return clone(favor);
    }
    static replaceProvider(providerId, definitions, { actors = require('./Player.js').getAll() } = {}) {
        if (!Array.isArray(definitions)) throw new Error('Individual provider.favors must be an array.');
        const previous = this.forProvider(providerId), previousIds = new Set(previous.map(row => row.id));
        const normalized = definitions.map(raw => this.normalize(raw, { register: false, providerCharacterId: providerId }));
        const names = new Set(), ids = new Set();
        for (const row of normalized) {
            const key = row.name.toLowerCase();
            if (names.has(key) || (row.id && ids.has(row.id))) throw new Error(`Individual provider ${providerId} favors repeat a name or ID at ${row.name}; use unique definitions.`);
            if (row.id && !previousIds.has(row.id)) throw new Error(`Individual favor ${row.id} does not belong to this provider; omit the ID to create a new definition.`);
            names.add(key); if (row.id) ids.add(row.id);
        }
        for (const row of normalized) if (!row.id) { row.id = IdGenerator.nextSequential('favor'); IdGenerator.register('favor', row.id); }
        Identity.replaceProvider('individual', providerId, normalized);
        const remainingIds = new Set(normalized.map(row => row.id));
        for (const old of previous) this.#definitions.delete(old.id);
        this.#providers.set(providerId, remainingIds);
        for (const row of normalized) this.#definitions.set(row.id, clone(row));
        for (const old of previous) if (!remainingIds.has(old.id)) for (const actor of actors) { actor.removeIndividualFavorGrant(old.id); actor.removeFavorUsage(old.id); }
        return normalized.map(clone);
    }
    static captureMutationRollback(id) {
        const previous = this.#definitions.get(id);
        return () => {
            const current = this.#definitions.get(id);
            if (current) this.#providers.get(current.providerCharacterId)?.delete(id);
            if (previous) {
                this.#definitions.set(id, clone(previous));
                if (!this.#providers.has(previous.providerCharacterId)) this.#providers.set(previous.providerCharacterId, new Set());
                this.#providers.get(previous.providerCharacterId).add(id);
            } else this.#definitions.delete(id);
        };
    }
    static remove(id, { actors = require('./Player.js').getAll() } = {}) {
        const favor = this.#definitions.get(id); if (!favor) return false;
        Identity.retire(id);
        this.#definitions.delete(id); this.#providers.get(favor.providerCharacterId)?.delete(id);
        for (const actor of actors) { actor.removeIndividualFavorGrant(id); actor.removeFavorUsage(id); }
        return true;
    }
    static serialize() { return { version: 1, definitions: this.all() }; }
    static validateState(state) {
        if (state === undefined) return { version: 1, definitions: [] };
        if (!state || state.version !== 1 || !Array.isArray(state.definitions)) throw new Error('individualFavors must contain version 1 and a definitions array.');
        for (const key of Object.keys(state)) if (!['version', 'definitions'].includes(key)) throw new Error(`individualFavors.${key} is unknown; use version and definitions.`);
        const ids = new Set(), names = new Set();
        const definitions = state.definitions.map(raw => {
            const favor = this.normalize(raw);
            if (!favor.id) throw new Error('individualFavors.definitions.id is required for saved definitions.');
            const name = `${favor.providerCharacterId}:${favor.name.toLowerCase()}`;
            if (ids.has(favor.id) || names.has(name)) throw new Error(`individualFavors duplicate ID or provider/name at ${favor.id}; reconcile without rewriting saved IDs.`);
            ids.add(favor.id); names.add(name); return favor;
        });
        return { version: 1, definitions };
    }
    static hydrate(state) {
        const normalized = this.validateState(state);
        const snapshot = Identity.snapshot();
        try { for (const favor of normalized.definitions) Identity.reserve({ providerKind: 'individual', providerId: favor.providerCharacterId, favorId: favor.id, name: favor.name }); }
        catch (error) { Identity.restore(snapshot); throw error; }
        this.#definitions.clear(); this.#providers.clear();
        for (const favor of normalized.definitions) this.set(favor);
    }
    static clear() { for (const id of this.#providers.keys()) Identity.retireProvider('individual', id); this.#definitions.clear(); this.#providers.clear(); }
}
module.exports = IndividualFavor;
