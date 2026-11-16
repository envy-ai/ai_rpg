'use strict';
const IdGenerator = require('./IdGenerator.js');
const IndividualFavor = require('./IndividualFavor.js');
const Effects = require('./FactionFavorEffectRegistry.js');
const Grants = require('./IndividualFavorGrants.js');
const clone = value => structuredClone(value);
class FavorService {
    static #activations = new Map();
    static #inflight = new Set();
    static resolveIndividualConfig(config = {}) {
        const section = config.individual_favors;
        if (section === undefined) return { enabled: true };
        if (!section || typeof section !== 'object' || Array.isArray(section)) throw new Error('individual_favors must be a mapping with enabled.');
        const enabled = section.enabled === undefined ? true : section.enabled;
        if (typeof enabled !== 'boolean') throw new Error('individual_favors.enabled must be true or false.');
        return { enabled };
    }
    static normalizeActivationRequest(raw) {
        if (raw === undefined || raw === null) return null;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('favorActivation must contain favorId and optional providerKind/providerId/target/itemId/fastTravelLocationId.');
        const allowed = ['favorId', 'providerKind', 'providerId', 'target', 'itemId', 'fastTravelLocationId'];
        for (const key of Object.keys(raw)) if (!allowed.includes(key)) throw new Error(`favorActivation.${key} is unknown; valid fields: ${allowed.join(', ')}.`);
        if (typeof raw.favorId !== 'string' || !raw.favorId.trim()) throw new Error('favorActivation.favorId is required.');
        const providerKind = raw.providerKind || 'faction';
        if (!['faction', 'individual'].includes(providerKind)) throw new Error('favorActivation.providerKind must be faction or individual.');
        if (providerKind === 'individual' && (typeof raw.providerId !== 'string' || !raw.providerId.trim())) throw new Error('favorActivation.providerId is required for an individual favor; select the exact provider.');
        const result = { favorId: raw.favorId.trim(), target: '', fastTravelLocationId: null };
        if (raw.providerKind !== undefined) result.providerKind = providerKind;
        for (const key of ['providerId', 'itemId', 'target', 'fastTravelLocationId']) {
            if (raw[key] === undefined || raw[key] === null || (typeof raw[key] === 'string' && !raw[key].trim())) continue;
            if (typeof raw[key] !== 'string') throw new Error(`favorActivation.${key} must be scalar text when populated.`);
            result[key] = raw[key].trim();
        }
        if (result.target.length > 300) throw new Error('favorActivation.target must be at most 300 characters.');
        if (providerKind === 'individual' && result.fastTravelLocationId) throw new Error('Individual favor activations do not support fastTravelLocationId; faction territorial travel is required.');
        return result;
    }
    static getIndividualFavorStatus({ player, favor, location, worldMinute, config = {}, deps }) {
        if (!this.resolveIndividualConfig(config).enabled) return { status: 'disabled', reason: 'Individual favors are disabled.' };
        const grant = player.getIndividualFavorGrant(favor.id);
        if (grant?.providerCharacterId !== favor.providerCharacterId) return { status: 'locked', accessSource: null, reason: 'Requires earned individual favor access.' };
        if (typeof deps?.findActorById !== 'function') throw new Error('Individual favor status requires findActorById.');
        const provider = deps.findActorById(favor.providerCharacterId);
        const base = { accessSource: 'individual-grant', requirementText: 'Earned individual favor access' };
        if (!provider) return { ...base, status: 'unavailable', reason: 'The service provider is archived or missing.', providerState: 'archived' };
        if (provider.isDead === true || !(provider.health > 0)) return { ...base, status: 'unavailable', reason: 'The service provider is deceased.', providerState: 'deceased' };
        if (provider.isDisabled === true) return { ...base, status: 'unavailable', reason: 'The service provider is disabled.', providerState: 'disabled' };
        if (provider.hiddenFromPlayer === true) return { ...base, status: 'unavailable', reason: 'The service provider is unavailable.', hidden: true };
        const usage = player.getFavorUsage(favor.id);
        if (usage && worldMinute < usage.lastUsedWorldMinute + favor.cooldownMinutes) {
            const readyAtWorldMinute = usage.lastUsedWorldMinute + favor.cooldownMinutes;
            const readyInMinutes = readyAtWorldMinute - worldMinute;
            const readyIn = require('./Utils.js').formatMinutesAsDuration(readyInMinutes);
            return { ...base, status: 'cooldown', readyAtWorldMinute, readyInMinutes, readyIn, reason: `${favor.name} is ready again in ${readyIn}.` };
        }
        const party = player.getPartyMembers();
        const present = provider === player || party.includes(provider.id) || Boolean(player.currentLocation && provider.currentLocation === player.currentLocation && (!location || location.id === player.currentLocation));
        if (favor.presence === 'provider-presence' && !present) return { ...base, status: 'needs-presence', reason: `${favor.name} requires its provider at your location or in your party.` };
        return { ...base, status: 'available', reason: null, providerState: 'living' };
    }
    static listIndividualFavors({ player, location, worldMinute, config = {}, deps, includeLocked = true }) {
        if (!this.resolveIndividualConfig(config).enabled) return [];
        const result = [];
        for (const [id, grant] of Object.entries(player.individualFavorGrants)) {
            const favor = IndividualFavor.get(id);
            if (!favor || favor.providerCharacterId !== grant.providerCharacterId) continue;
            const status = this.getIndividualFavorStatus({ player, favor, location, worldMinute, config, deps });
            if (status.hidden || (!includeLocked && status.status === 'locked')) continue;
            const actor = deps.findActorById(favor.providerCharacterId);
            const provider = { id: favor.providerCharacterId, name: actor?.name || favor.providerIdentity.name, imageId: actor?.imageId || null, state: status.providerState || 'living' };
            result.push({ providerKind: 'individual', providerId: provider.id, provider, favor, tierLabel: null, cooldown: require('./Utils.js').formatMinutesAsDuration(favor.cooldownMinutes), ...status });
        }
        return result.sort((a, b) => a.provider.name.localeCompare(b.provider.name) || a.favor.name.localeCompare(b.favor.name));
    }
    static listPlayerFavors(options) {
        const Faction = require('./FactionFavorService.js');
        const factionEnabled = Faction.resolveConfig(options.config).enabled;
        return [...(factionEnabled ? Faction.listPlayerFavors(options) : []), ...this.listIndividualFavors(options)];
    }
    static getActivationReceipt(operationId, fingerprint = null) {
        const receipt = this.#activations.get(operationId);
        if (!receipt) return null;
        if (fingerprint && receipt.requestFingerprint !== fingerprint) throw new Error(`Favor activation operationId ${operationId} belongs to a different request; retain the original activation command.`);
        return clone(receipt);
    }
    static assertHealingReceipt({ operationId, mutationId, actorId, amount }) {
        const receipt = this.getActivationReceipt(operationId);
        const healing = receipt?.result.effectResult?.details;
        if (!receipt || receipt.result.metadata.effectType !== 'heal' || healing.mutationId !== mutationId || healing.actorId !== actorId || healing.actualDelta !== amount) throw new Error('Favor healing receipt does not match the exact activation, actor, mutation and actual delta; reference its authoritative committed result.');
        return clone(healing);
    }
    static async activate({ request: raw, player, location, worldMinute, config = {}, deps = {}, beforeApply = null, operationId = null }) {
        const request = this.normalizeActivationRequest(raw);
        if (!request || !player?.id) throw new Error('A canonical player and favor activation request are required.');
        if (!Number.isSafeInteger(worldMinute) || worldMinute < 0) throw new Error('Favor activation worldMinute must be a nonnegative whole minute.');
        if (!operationId) operationId = IdGenerator.nextSequential('favor_activation');
        if (typeof operationId !== 'string' || !operationId.trim()) throw new Error('Favor activation operationId must be a nonblank server-owned ID.');
        IdGenerator.registerSequential(operationId);
        const immutable = { actorId: player.id, request };
        const requestFingerprint = Grants.fingerprint(immutable);
        const Globals = require('./Globals.js');
        const contextIdentity = { runtimeGeneration: Globals.getTurnPromptContext()?.runtimeGeneration,
            operationId, operationVersion: '1' };
        const prior = this.getActivationReceipt(operationId, requestFingerprint);
        if (prior) {
            if (Globals.contextPublicationReady) Globals.retryStagedContextUpdates(contextIdentity);
            return clone(prior.result);
        }
        if (this.#inflight.has(operationId)) { const error = new Error('This favor activation is already running; retry after it settles.'); error.code = 'GAMEPLAY_BUSY'; throw error; }
        this.#inflight.add(operationId);
        try {
            const Faction = require('./FactionFavorService.js');
            const providerKind = request.providerKind || 'faction';
            let faction = null, provider = null, favor, status;
            if (providerKind === 'faction') {
                if (!Faction.resolveConfig(config).enabled) throw new Error('Faction favors are disabled (faction_favors.enabled is false).');
                if (typeof deps.findFavor !== 'function') throw new Error('Faction favor activation requires findFavor dependency.');
                const found = deps.findFavor(request.favorId);
                if (!found) throw new Error(`Favor ${request.favorId} does not exist.`);
                ({ faction, favor } = found); provider = faction;
                if (request.providerId && request.providerId !== faction.id) throw new Error('favorActivation.providerId does not own the selected faction favor.');
                status = Faction.getFavorStatus({ player, faction, favor, location, worldMinute, deps });
            } else {
                favor = IndividualFavor.get(request.favorId);
                if (!favor || favor.providerCharacterId !== request.providerId) throw new Error('favorActivation provider/favor tuple does not identify an installed individual favor.');
                status = this.getIndividualFavorStatus({ player, favor, location, worldMinute, config, deps });
                provider = deps.findActorById(favor.providerCharacterId);
            }
            if (status.status !== 'available') { const error = new Error(status.reason || 'Favor is unavailable.'); error.code = 'FAVOR_UNAVAILABLE'; error.favorStatus = status.status; throw error; }
            if (favor.effect?.type === 'refill-item' && (request.target || request.fastTravelLocationId)) throw new Error('refill-item activation requires only an exact itemId target; omit free-text target and travel destination.');
            if (favor.effect?.type !== 'refill-item' && request.itemId) throw new Error('favorActivation.itemId is only valid for refill-item; omit it for other service effects.');
            if (favor.requiresTarget && favor.effect?.type !== 'refill-item' && !request.target) throw new Error(`${favor.name} needs a target: ${favor.targetPrompt}`);
            const createdThings = [];
            const context = { player, faction, provider, providerKind, providerId: provider.id, favor, location, target: request.target, itemId: request.itemId, deps, operationId, fastTravelLocationId: request.fastTravelLocationId, listFastTravelTargets: () => Faction.listFastTravelTargets({ faction, player, deps }), onCreatedThing: thing => createdThings.push(thing) };
            const handler = favor.effect ? Effects.get(favor.effect.type) : null;
            const plan = handler ? handler.prepare(favor.effect, context) : null;
            if (beforeApply !== null) {
                if (typeof beforeApply !== 'function') throw new Error('Favor beforeApply must be a synchronous function.');
                const result = beforeApply(); if (result?.then) throw new Error('Favor beforeApply must be synchronous.');
            }
            if (typeof player.captureFavorMutationRollback !== 'function') throw new Error('Favor activation requires the native player.captureFavorMutationRollback() boundary.');
            const rollbackActor = player.captureFavorMutationRollback();
            const Charge = require('./ItemChargeService.js');
            const rollbackCharge = favor.effect?.type === 'refill-item' ? Charge.captureOperationRollback(`${operationId}:charge:${plan.itemId}`) : null;
            if (Globals.contextPublicationReady && Globals.currentPlayer !== player) {
                throw new Error('Favor context publication requires the installed canonical player.');
            }
            const contextChanges = [{ type: 'entity', projection: 'rights', id: player.id,
                set: [{ path: 'repeatableFavors', value: [] }] }];
            if (favor.effect?.type === 'refill-item') contextChanges.push({ type: 'entity', projection: 'item', id: plan.itemId,
                set: [{ path: 'charge', value: {} }] });
            if (favor.effect?.type === 'reveal-route') contextChanges.push({ type: 'entity', projection: 'location', id: plan.location.id,
                set: [{ path: 'exits', value: [] }] });
            let effectResult = null;
            const commit = async () => {
              try {
                if (Globals.contextPublicationReady) Globals.queueContextUpdate({ ...contextIdentity, changes: contextChanges });
                deps.assertCurrent?.();
                if (deps.findActorById && deps.findActorById(player.id) !== player) throw new Error('Favor activation player changed after preparation; start a new activation.');
                effectResult = handler ? await handler.apply(favor.effect, plan, context) : null;
                deps.assertCurrent?.();
                if (deps.findActorById && deps.findActorById(player.id) !== player) throw new Error('Favor activation player changed during effect preparation; start a new activation.');
                const rivalPenalties = providerKind === 'faction' ? Faction.computeRivalPenalties({ faction, player, location, deps, basePenalty: Faction.resolveConfig(config).rivalWitnessPenalty }) : [];
                for (const penalty of rivalPenalties) player.setFactionStanding(penalty.factionId, (player.getFactionStanding(penalty.factionId) || 0) + penalty.amount);
                player.recordFavorUse(favor.id, worldMinute);
                const grantGuard = effectResult?.grantGuard ? { operationId, providerKind, providerId: provider.id, favorId: favor.id, favorName: favor.name, providerName: provider.name, ...(faction ? { factionName: faction.name } : {}), ...effectResult.grantGuard } : null;
                const result = { ...(faction ? { faction: { id: faction.id, name: faction.name } } : {}), provider: { id: provider.id, name: provider.name }, providerKind, favor, target: request.target, actionText: `I call in a favor from ${provider.name}: ${favor.name}.${request.target ? ` ${request.target}` : ''}`, effectResult, rivalPenalties, grantGuard, fastTravel: favor.effect?.type === 'fast-travel' ? effectResult.details : null,
                    promptContext: { providerKind, providerId: provider.id, providerName: provider.name, factionName: faction?.name || '', favorName: favor.name, description: favor.description, target: request.target || '', effectSummary: effectResult?.summary || '', operationId, healingReceipt: favor.effect?.type === 'heal' ? effectResult.details : null, chargeReceipt: effectResult?.details?.chargeReceipt || null, rivalPenaltySummary: rivalPenalties.map(row => `${row.factionName} (${row.relation}) saw this; standing with them ${row.amount}.`).join(' ') },
                    metadata: { operationId, providerKind, providerId: provider.id, providerName: provider.name, favorId: favor.id, favorName: favor.name, ...(faction ? { factionId: faction.id, factionName: faction.name } : {}), beneficiaryCharacterId: player.id, itemId: request.itemId || null, effectType: favor.effect?.type || null, effectSummary: effectResult?.summary || null, healingReceipt: favor.effect?.type === 'heal' ? effectResult.details : null, chargeReceipt: effectResult?.details?.chargeReceipt || null, rivalPenalties } };
                const receipt = { version: 1, operationId, requestFingerprint, request: immutable, result: clone(result), worldMinute };
                this.validateState({ version: 1, activations: [receipt] });
                this.#activations.set(operationId, receipt);
                return clone(result);
            } catch (error) {
                const errors = [];
                const restore = fn => { try { fn(); } catch (cause) { errors.push(cause); } };
                if (rollbackCharge) { restore(() => { plan.item.chargePool = plan.before; }); restore(rollbackCharge); }
                const Thing = require('./Thing.js');
                for (const thing of [...new Set(createdThings)].reverse()) restore(() => { if (thing?.id && Thing.getById(thing.id) === thing) thing.delete({ remember: false }); });
                restore(rollbackActor); this.#activations.delete(operationId);
                if (errors.length) throw new AggregateError([error, ...errors], `Favor activation failed and rollback was incomplete: ${error.message}`, { cause: error });
                const wrapped = new Error(`Applying ${favor.name} failed: ${error.message}. The favor was not used and its cooldown did not start.`, { cause: error }); wrapped.favorStage = 'apply'; throw wrapped;
              }
            };
            return Globals.contextPublicationReady
                ? await Globals.withStagedContextUpdates({ ...contextIdentity, changes: contextChanges }, commit)
                : await commit();
        } finally { this.#inflight.delete(operationId); }
    }
    static serialize() { return { version: 1, activations: [...this.#activations.values()].map(clone) }; }
    static validateState(state) {
        if (state === undefined) return { version: 1, activations: [] };
        if (!state || state.version !== 1 || !Array.isArray(state.activations)) throw new Error('favorActivations must contain version 1 and activations array.');
        for (const key of Object.keys(state)) if (!['version', 'activations'].includes(key)) throw new Error(`favorActivations.${key} is unknown; use version and activations.`);
        const seen = new Set();
        for (const row of state.activations) {
            if (!row || row.version !== 1 || typeof row.operationId !== 'string' || !row.operationId.trim() || seen.has(row.operationId) || !row.request?.actorId || !row.result?.metadata || row.result.metadata.operationId !== row.operationId || row.result.metadata.beneficiaryCharacterId !== row.request.actorId || row.requestFingerprint !== Grants.fingerprint(row.request)) throw new Error('favorActivations contains a malformed or duplicate immutable activation receipt; preserve exact operation, actor, request and result.');
            this.normalizeActivationRequest(row.request.request);
            if (row.result.metadata.favorId !== row.request.request.favorId) throw new Error(`favorActivations.${row.operationId}.result favor does not match its exact request.`);
            for (const key of Object.keys(row)) if (!['version', 'operationId', 'requestFingerprint', 'request', 'result', 'worldMinute'].includes(key)) throw new Error(`favorActivations.${row.operationId}.${key} is unknown.`);
            for (const key of Object.keys(row.request)) if (!['actorId', 'request'].includes(key)) throw new Error(`favorActivations.${row.operationId}.request.${key} is unknown.`);
            if (!Number.isSafeInteger(row.worldMinute) || row.worldMinute < 0) throw new Error(`favorActivations.${row.operationId}.worldMinute must be a nonnegative whole minute.`);
            if (row.result.providerKind !== (row.request.request.providerKind || 'faction') || row.result.metadata.providerKind !== row.result.providerKind || row.result.favor?.id !== row.request.request.favorId || (row.request.request.providerId && row.result.metadata.providerId !== row.request.request.providerId)) throw new Error(`favorActivations.${row.operationId}.result must retain its exact provider/favor tuple.`);
            const effect = Effects.normalize(row.result.favor.effect, `favorActivations.${row.operationId}.result.favor.effect`);
            if ((effect?.type || null) !== row.result.metadata.effectType) throw new Error(`favorActivations.${row.operationId}.result.metadata.effectType must match its saved favor.`);
            const details = row.result.effectResult?.details;
            if (effect?.type === 'heal') {
                if (!details || details.actorId !== row.request.actorId || details.mutationId !== `${row.operationId}:heal:${row.request.actorId}` || details.magnitude !== effect.params.magnitude || !['resolvedAmount', 'maxHealth', 'before', 'after', 'actualDelta'].every(key => typeof details[key] === 'number' && Number.isFinite(details[key])) || details.resolvedAmount <= 0 || details.maxHealth <= 0 || details.actualDelta !== details.after - details.before) throw new Error(`favorActivations.${row.operationId}.result.effectResult.details must retain the exact healing actor/mutation and native numeric before/after/delta snapshot.`);
                if (!row.result.metadata.healingReceipt || Grants.fingerprint(details) !== Grants.fingerprint(row.result.metadata.healingReceipt)) throw new Error(`favorActivations.${row.operationId}.result.metadata.healingReceipt must match its exact committed healing result.`);
            }
            if (effect?.type === 'refill-item') {
                const receipt = details?.chargeReceipt;
                if (!receipt || receipt.actorId !== row.request.actorId || receipt.itemId !== row.request.request.itemId || receipt.operationId !== `${row.operationId}:charge:${receipt.itemId}` || receipt.mutationId !== `${receipt.operationId}:charge:${receipt.itemId}` || !['amount', 'before', 'after'].every(key => typeof receipt[key] === 'number' && Number.isFinite(receipt[key]) && receipt[key] >= 0) || receipt.amount !== receipt.after) throw new Error(`favorActivations.${row.operationId}.result.effectResult.details.chargeReceipt must retain its exact actor/item/native adjustment and numeric before/after amounts.`);
                if (!row.result.metadata.chargeReceipt || Grants.fingerprint(receipt) !== Grants.fingerprint(row.result.metadata.chargeReceipt)) throw new Error(`favorActivations.${row.operationId}.result.metadata.chargeReceipt must match the native charge result.`);
            }
            seen.add(row.operationId);
        }
        return clone(state);
    }
    static hydrate(state) { const normalized = this.validateState(state); this.#activations = new Map(normalized.activations.map(row => [row.operationId, clone(row)])); this.#inflight.clear(); }
    static clear() { this.#activations.clear(); this.#inflight.clear(); }
}
// Existing services export functions; bind to permit destructuring without losing static state.
for (const key of Object.getOwnPropertyNames(FavorService)) if (typeof FavorService[key] === 'function' && !['length', 'name', 'prototype'].includes(key)) FavorService[key] = FavorService[key].bind(FavorService);
module.exports = FavorService;
