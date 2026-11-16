'use strict';
const FavorService = require('./FavorService.js');
const FactionFavorService = require('./FactionFavorService.js');
const IndividualFavor = require('./IndividualFavor.js');
const { normalizeFavor } = require('./FactionFavor.js');
const Charge = require('./ItemChargeService.js');
const clone = value => structuredClone(value);
const optional = value => value === undefined || value === null || (typeof value === 'string' && !value.trim());
/** Host adapters only: gameplay admission and runtime gates remain caller-owned. */
class FavorRuntime {
    static availability(favor) {
        if (!favor?.availability || !['reputation', 'quest-grant'].includes(favor.availability.kind)) throw new Error('Favor availability is missing; normalize the definition before accessing its requirements.');
        return clone(favor.availability);
    }
    static isReputationFavor(favor) { return this.availability(favor).kind === 'reputation'; }
    static threshold(favor) { const value = this.availability(favor); return value.kind === 'reputation' ? value.minThreshold : null; }
    static needsReputationBackfill(faction) { return faction.reputationTiers.some(tier => tier.threshold > 0) && !faction.favors.some(favor => this.isReputationFavor(favor)); }
    static appendReputationBackfill(faction, drafts, { assertCurrent = null } = {}) {
        const generated = drafts.map((raw, index) => normalizeFavor(raw, { tiers: faction.reputationTiers, factionName: faction.name, index }));
        if (!generated.length || generated.some(favor => !this.isReputationFavor(favor))) throw new Error('Faction reputation backfill requires one or more reputation-kind favors; do not replace quest-granted definitions.');
        assertCurrent?.();
        if (!this.needsReputationBackfill(faction)) return { updated: false, reason: 'Reputation favors were installed while generation was running.' };
        faction.favors = [...faction.favors, ...generated];
        return { updated: true, favors: generated };
    }
    static normalizeRegeneration(original, draft, faction) {
        const availability = this.availability(original);
        if (draft.availability && (draft.availability.kind !== availability.kind || draft.availability.minThreshold !== availability.minThreshold)) throw new Error('Regenerated favor availability must match the original kind and reputation threshold; retain the promised access branch.');
        if (!optional(draft.minThreshold) && (availability.kind !== 'reputation' || Number(draft.minThreshold) !== availability.minThreshold)) throw new Error('Regenerated favor minThreshold must match its original reputation branch; quest-grant favors omit thresholds.');
        const { minThreshold, ...content } = draft;
        return normalizeFavor({ ...content, id: original.id, availability, imageId: null, imagePrompt: '' }, { tiers: faction.reputationTiers, factionName: faction.name, register: false });
    }
    static serializeRow(row) {
        return { providerKind: row.providerKind || 'faction', providerId: row.providerId || row.faction?.id, ...(row.faction ? { faction: clone(row.faction) } : {}), ...(row.provider ? { provider: clone(row.provider) } : {}), favor: clone(row.favor), tierLabel: row.tierLabel ?? null, cooldown: row.cooldown, status: row.status, reason: row.reason || null, accessSource: row.accessSource || null, requirementText: row.requirementText || null, readyAtWorldMinute: row.readyAtWorldMinute ?? null, readyInMinutes: row.readyInMinutes ?? null, readyIn: row.readyIn || null };
    }
    static create({ getPlayer, getFactions, getLocation, getWorldMinute, getConfig, getDeps, beforeApply = null, emit = null } = {}) {
        for (const [name, fn] of Object.entries({ getPlayer, getFactions, getLocation, getWorldMinute, getConfig, getDeps })) if (typeof fn !== 'function') throw new Error(`FavorRuntime requires ${name}().`);
        const state = () => ({ player: getPlayer(), factions: getFactions(), location: getLocation(), worldMinute: getWorldMinute(), config: getConfig(), deps: getDeps() });
        const runtime = {
            state,
            providerFlags() { return { faction: FactionFavorService.resolveConfig(getConfig()).enabled, individual: FavorService.resolveIndividualConfig(getConfig()).enabled }; },
            list({ includeLocked = true } = {}) {
                const options = state();
                if (!options.player) throw Object.assign(new Error('No current player available.'), { status: 404 });
                return FavorService.listPlayerFavors({ ...options, includeLocked }).map(row => FavorRuntime.serializeRow(row));
            },
            listPayload(options) { const providers = this.providerFlags(); return { success: true, enabled: providers.faction || providers.individual, providerEnabled: providers, factionFavorsEnabled: providers.faction, individualFavorsEnabled: providers.individual, worldMinute: getWorldMinute(), favors: this.list(options) }; },
            promptRows() { return this.list({ includeLocked: false }).filter(row => !['disabled', 'unavailable'].includes(row.status)).map(row => ({ providerKind: row.providerKind, providerId: row.providerId, favorId: row.favor.id, providerName: row.provider?.name || row.faction?.name, factionName: row.faction?.name || '', name: row.favor.name, shortDescription: row.favor.shortDescription, status: row.status === 'cooldown' ? `ready in ${row.readyIn}` : row.status === 'needs-presence' ? 'needs presence' : 'available' })); },
            resolve({ providerKind = 'faction', providerId, favorId }) {
                const deps = getDeps();
                if (!['faction', 'individual'].includes(providerKind)) throw new Error('Favor providerKind must be faction or individual.');
                if (providerKind === 'individual') {
                    const favor = IndividualFavor.get(favorId);
                    if (!favor || favor.providerCharacterId !== providerId) throw Object.assign(new Error('The exact individual provider/favor tuple does not exist.'), { status: 404 });
                    return { providerKind, providerId, favor, provider: deps.findActorById(providerId) || null };
                }
                const found = deps.findFavor(favorId);
                if (!found || (providerId && found.faction.id !== providerId)) throw Object.assign(new Error('The exact faction provider/favor tuple does not exist.'), { status: 404 });
                return { providerKind, providerId: found.faction.id, favor: found.favor, provider: found.faction, faction: found.faction };
            },
            targetOptions(tuple) {
                const options = state();
                if (!options.player) throw Object.assign(new Error('No current player available.'), { status: 404 });
                const found = this.resolve(tuple);
                if (found.favor.effect?.type !== 'refill-item') throw Object.assign(new Error('Exact owned-item target options are only available for refill-item favors.'), { status: 400 });
                // Native raw inventory includes installed modules; include native linked children too.
                const candidates = new Map();
                for (const item of options.player.getInventoryItems()) {
                    candidates.set(item.id, item);
                    for (const id of item.installedModuleIds || []) {
                        const module = require('./Thing.js').getById(id);
                        if (module && module.moduleInstalledOnItemId === item.id) candidates.set(id, module);
                    }
                }
                const targets = [];
                for (const item of candidates.values()) {
                    if (!item.chargePool || item.hiddenFromPlayer === true) continue;
                    Charge.assertOwned(options.player, item.id);
                    const pool = item.chargePool;
                    const absolute = found.favor.effect.params.mode === 'full' ? pool.capacity : Charge.add(pool.amount, found.favor.effect.params.amount);
                    let reason = null;
                    if (pool.mode === 'discrete' && !Number.isSafeInteger(absolute)) reason = `This discrete pool requires whole ${pool.unit}.`;
                    else if (absolute > pool.capacity) reason = `The requested refill exceeds remaining capacity ${Charge.subtract(pool.capacity, pool.amount)} ${pool.unit}.`;
                    targets.push({ itemId: item.id, name: item.name, chargePool: clone(pool), moduleInstalledOnItemId: item.moduleInstalledOnItemId || null, availableUses: pool.costPerUse > 0 ? Math.floor(pool.amount / pool.costPerUse) : null, eligible: !reason, reason });
                }
                return { providerKind: found.providerKind, providerId: found.providerId, favorId: found.favor.id, targets };
            },
            activationContext({ request, travel = false, travelMetadata = null, operationId = null, assertCurrent = null } = {}) {
                const normalized = FavorService.normalizeActivationRequest(request);
                const options = state();
                if ((normalized.providerKind || 'faction') === 'faction' && !(operationId && FavorService.getActivationReceipt(operationId))) {
                    const found = this.resolve(normalized);
                    if (found.favor.effect?.type === 'fast-travel' && (travel !== true || travelMetadata?.mode !== 'fast-travel' || travelMetadata?.exit?.destinationId !== normalized.fastTravelLocationId)) throw new Error('A fast-travel favor requires a fast-travel turn with destination matching favorActivation.fastTravelLocationId.');
                }
                return { ...options, request: normalized, operationId, beforeApply, deps: { ...options.deps, ...(assertCurrent ? { assertCurrent } : {}) } };
            },
            async activateForTurn(options) { return FavorService.activate(this.activationContext(options)); },
            emitChanged(detail) { if (emit) emit('favors_updated', detail); }
        };
        return runtime;
    }
}
module.exports = FavorRuntime;
