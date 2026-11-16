'use strict';
const crypto = require('node:crypto');
const IdGenerator = require('./IdGenerator.js');
const IndividualFavor = require('./IndividualFavor.js');
const Identity = require('./FavorIdentityRegistry.js');
const { normalizeFavor } = require('./FactionFavor.js');
const clone = value => structuredClone(value);
const text = (value, path) => { if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} is required.`); return value.trim(); };
const canonical = value => JSON.stringify(sort(value));
function sort(value) { return value && typeof value === 'object' ? Array.isArray(value) ? value.map(sort) : Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, sort(value[key])])) : value; }
const fingerprint = value => crypto.createHash('sha256').update(canonical(value)).digest('hex');
function mechanics(definition) { const { imageId, imagePrompt, providerIdentity, ...value } = definition; return value; }
function actorById(context, id) {
    if (typeof context.findActorById !== 'function') throw new Error('Favor grants require findActorById context; supply the canonical actor lookup.');
    return context.findActorById(id);
}
function factionById(context, id) {
    if (typeof context.findFactionById !== 'function') throw new Error('Faction favor grants require findFactionById context; supply the canonical faction lookup.');
    return context.findFactionById(id);
}
function grantMethods(kind) { return kind === 'faction' ? ['getFactionFavorGrant', 'grantFactionFavor', 'removeFactionFavorGrant', 'factionId'] : ['getIndividualFavorGrant', 'grantIndividualFavor', 'removeIndividualFavorGrant', 'providerCharacterId']; }
/** One durable entitlement journal for faction and individual adapters. */
class IndividualFavorGrants {
    static #receipts = new Map();
    static fingerprint = fingerprint;
    static mechanicalFingerprint(definition) { return fingerprint(mechanics(definition)); }
    static prepare(raw, context = {}) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Favor grant must be an object.');
        const providerKind = context.providerKind || raw.providerKind;
        for (const key of Object.keys(raw)) if (!['id', 'type', 'providerKind', 'providerId', 'factionId', 'providerCharacterId', 'beneficiaryCharacterId', 'existingFavor', 'newFavor', 'label', 'description', 'reason'].includes(key)) throw new Error(`Favor grant.${key} is unknown; supply an exact provider/beneficiary and existingFavor or newFavor with source evidence.`);
        if (raw.providerKind && context.providerKind && raw.providerKind !== context.providerKind) throw new Error('Favor grant.providerKind conflicts with its typed source.');
        if (!['faction', 'individual'].includes(providerKind)) throw new Error('Favor grant.providerKind must be faction or individual.');
        const providerId = text(providerKind === 'faction' ? raw.factionId || raw.providerId : raw.providerCharacterId || raw.providerId, 'Favor grant.providerId');
        const beneficiaryCharacterId = text(raw.beneficiaryCharacterId || context.player?.id, 'Favor grant.beneficiaryCharacterId');
        const actor = actorById(context, beneficiaryCharacterId);
        if (!actor || actor.isDead === true || !(actor.health > 0)) throw new Error(`Favor grant.beneficiaryCharacterId ${beneficiaryCharacterId} must resolve to a living character.`);
        const provider = providerKind === 'faction' ? factionById(context, providerId) : actorById(context, providerId);
        if (!provider || (providerKind === 'individual' && (provider.isDead === true || !(provider.health > 0)))) throw new Error(`Favor grant.providerId ${providerId} must resolve to ${providerKind === 'individual' ? 'a living exact character' : 'an existing faction'}.`);
        const hasExisting = Boolean(raw.existingFavor), hasNew = Boolean(raw.newFavor);
        if (hasExisting === hasNew) throw new Error('Favor grant requires exactly one existingFavor or newFavor; supply an exact reference or complete detached definition.');
        let definition, mode;
        if (hasExisting) {
            if (typeof raw.existingFavor !== 'object' || Array.isArray(raw.existingFavor) || Object.keys(raw.existingFavor).some(key => key !== 'favorId')) throw new Error('Favor grant.existingFavor must contain only favorId.');
            const favorId = text(raw.existingFavor.favorId, 'Favor grant.existingFavor.favorId');
            definition = providerKind === 'faction' ? provider.getFavor(favorId) : IndividualFavor.get(favorId);
            if (!definition || (providerKind === 'individual' && definition.providerCharacterId !== providerId)) throw new Error(`Favor grant.existingFavor.favorId ${favorId} does not belong to ${providerKind}:${providerId}; select its exact provider.`);
            mode = 'existing';
        } else {
            if (!raw.newFavor || typeof raw.newFavor !== 'object' || Array.isArray(raw.newFavor)) throw new Error('Favor grant.newFavor must contain a complete definition.');
            if (Object.hasOwn(raw.newFavor, 'id')) throw new Error('Favor grant.newFavor.id is server-owned; omit it and retain the accepted prepared command on retry.');
            for (const key of ['providerCharacterId', 'providerIdentity']) if (Object.hasOwn(raw.newFavor, key)) throw new Error(`Favor grant.newFavor.${key} is server-owned; select the provider outside the definition.`);
            if (providerKind === 'faction' && raw.newFavor.availability && canonical(raw.newFavor.availability) !== canonical({ kind: 'quest-grant' })) throw new Error('Favor grant.newFavor.availability must be quest-grant; reputation favors are existing references.');
            definition = providerKind === 'faction'
                ? normalizeFavor({ ...raw.newFavor, availability: { kind: 'quest-grant' } }, { tiers: provider.reputationTiers, factionName: provider.name, register: false })
                : IndividualFavor.normalize(raw.newFavor, { providerCharacterId: providerId, providerIdentity: { name: provider.name } });
            const siblings = providerKind === 'faction' ? provider.favors : IndividualFavor.forProvider(providerId);
            if (siblings.some(row => row.name.toLowerCase() === definition.name.toLowerCase())) throw new Error(`Favor grant.newFavor.name ${definition.name} already exists for provider ${providerId}; select its exact existingFavor ID or use a distinct name.`);
            // Validation precedes allocation. Accepted command stores this identity unchanged.
            definition.id = IdGenerator.nextSequential('favor'); IdGenerator.register('favor', definition.id); mode = 'new';
        }
        const source = clone(context.source || {});
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Favor grant.source must contain server-owned source identity and evidence.');
        source.providerName = text(provider.name, 'Favor grant canonical provider.name');
        const evidence = raw.reason || context.commitmentEvidence || source.reason;
        if (providerKind === 'individual') source.reason = text(evidence, 'Individual favor grant.source.reason (established repeatable commitment evidence)');
        const prepared = { mode, definition: clone(definition), mechanicalFingerprint: this.mechanicalFingerprint(definition) };
        Identity.reserve({ providerKind, providerId, favorId: definition.id, name: definition.name, path: `prepared:${context.operationId || 'pending'}` });
        const request = { providerKind, providerId, beneficiaryCharacterId, favorId: definition.id, prepared, source };
        return { version: 1, ...request, requestFingerprint: fingerprint(request), ...(context.operationId ? { operationId: context.operationId } : {}) };
    }
    static normalizeCommand(raw) {
        if (!raw || raw.version !== 1 || !['faction', 'individual'].includes(raw.providerKind)) throw new Error('Favor grant command must have version 1 and providerKind faction or individual.');
        for (const key of Object.keys(raw)) if (!['version', 'providerKind', 'providerId', 'beneficiaryCharacterId', 'favorId', 'prepared', 'source', 'requestFingerprint', 'operationId'].includes(key)) throw new Error(`Favor grant command.${key} is unknown.`);
        for (const key of ['providerId', 'beneficiaryCharacterId', 'favorId', 'requestFingerprint']) text(raw[key], `Favor grant command.${key}`);
        if (!raw.prepared || !['new', 'existing'].includes(raw.prepared.mode) || !raw.prepared.definition || raw.prepared.definition.id !== raw.favorId) throw new Error('Favor grant command.prepared requires mode new/existing and the exact reserved definition.');
        const definition = raw.prepared.definition;
        const normalizedDefinition = raw.providerKind === 'individual' ? IndividualFavor.normalize(definition) : normalizeFavor(definition, { register: false, tiers: definition.availability?.kind === 'reputation' ? [{ threshold: definition.availability.minThreshold }] : [] });
        if (raw.providerKind === 'individual' && normalizedDefinition.providerCharacterId !== raw.providerId) throw new Error('Favor grant command.prepared.definition provider does not match the selected exact provider.');
        if (canonical(normalizedDefinition) !== canonical(definition)) throw new Error('Favor grant command.prepared.definition must retain its canonical normalized fields; intentionally reprepare malformed data.');
        if (raw.providerKind === 'faction' && raw.prepared.mode === 'new' && definition.availability.kind !== 'quest-grant') throw new Error('New quest faction favor definitions require availability.kind quest-grant; reprepare the promise.');
        for (const key of Object.keys(raw.prepared)) if (!['mode', 'definition', 'mechanicalFingerprint'].includes(key)) throw new Error(`Favor grant command.prepared.${key} is unknown.`);
        if (this.mechanicalFingerprint(raw.prepared.definition) !== raw.prepared.mechanicalFingerprint) throw new Error('Favor grant command.prepared.mechanicalFingerprint does not match its promised definition; intentionally reprepare the promise.');
        if (!raw.source || typeof raw.source !== 'object' || Array.isArray(raw.source)) throw new Error('Favor grant command.source must be an object.');
        if (raw.source.providerName !== undefined) text(raw.source.providerName, 'Favor grant command.source.providerName');
        if (raw.providerKind === 'individual') text(raw.source.reason, 'Favor grant command.source.reason (established repeatable commitment evidence)');
        const request = { providerKind: raw.providerKind, providerId: raw.providerId, beneficiaryCharacterId: raw.beneficiaryCharacterId, favorId: raw.favorId, prepared: raw.prepared, source: raw.source };
        if (fingerprint(request) !== raw.requestFingerprint) throw new Error('Favor grant command.requestFingerprint does not match its immutable request; retain the accepted command or intentionally reprepare.');
        IdGenerator.register('favor', raw.favorId);
        return clone(raw);
    }
    static getReceipt(operationId, requestFingerprint = null) {
        const receipt = this.#receipts.get(operationId);
        if (!receipt) return null;
        if (requestFingerprint && receipt.requestFingerprint !== requestFingerprint) throw new Error(`Favor grant operationId ${operationId} already belongs to another immutable request; use the accepted command.`);
        return clone(receipt);
    }
    static validate(command, context = {}) {
        const checked = this.normalizeCommand(command);
        const receipt = checked.operationId ? this.getReceipt(checked.operationId, checked.requestFingerprint) : null;
        if (receipt) return { command: checked, receipt };
        const actor = actorById(context, checked.beneficiaryCharacterId);
        if (!actor || actor.isDead === true || !(actor.health > 0)) throw new Error(`Favor grant recipient ${checked.beneficiaryCharacterId} must be living before first delivery.`);
        const provider = checked.providerKind === 'faction' ? factionById(context, checked.providerId) : actorById(context, checked.providerId);
        if (!provider || (checked.providerKind === 'individual' && (provider.isDead === true || !(provider.health > 0)))) throw new Error(`Favor grant provider ${checked.providerId} is missing or dead before first delivery; restore the exact provider or intentionally edit/reprepare.`);
        const [getGrant, , , ownerKey] = grantMethods(checked.providerKind);
        if (typeof actor[getGrant] !== 'function') throw new Error(`Favor grant recipient must implement ${getGrant}().`);
        const oldGrant = actor[getGrant](checked.favorId);
        if (oldGrant && oldGrant[ownerKey] !== checked.providerId) throw new Error(`Favor grant ${checked.favorId} belongs to a different provider; reconcile the saved grant.`);
        if (oldGrant) return { command: checked, actor, provider, oldGrant };
        const current = checked.providerKind === 'faction' ? provider.getFavor(checked.favorId) : IndividualFavor.get(checked.favorId);
        if (checked.prepared.mode === 'existing') {
            if (!current || this.mechanicalFingerprint(current) !== checked.prepared.mechanicalFingerprint) throw new Error(`Favor grant ${checked.favorId} has a missing or mechanically changed promise; intentionally edit and reprepare this reward.`);
        } else {
            const siblings = checked.providerKind === 'faction' ? provider.favors : IndividualFavor.forProvider(checked.providerId);
            if (current || siblings.some(row => row.name.toLowerCase() === checked.prepared.definition.name.toLowerCase())) throw new Error(`Favor grant ${checked.favorId} new definition collides with installed ID/name; intentionally reprepare without overwriting the canonical definition.`);
        }
        Identity.reserve({ providerKind: checked.providerKind, providerId: checked.providerId, favorId: checked.favorId, name: checked.prepared.definition.name });
        return { command: checked, actor, provider, oldGrant: null };
    }
    static commit(command, context = {}) {
        const checked = this.normalizeCommand(command);
        text(checked.operationId, 'Favor grant command.operationId');
        const Globals = require('./Globals.js');
        const contextIdentity = { runtimeGeneration: Globals.getTurnPromptContext()?.runtimeGeneration,
            operationId: checked.operationId, operationVersion: '1' };
        const prior = this.getReceipt(checked.operationId, checked.requestFingerprint);
        if (prior) {
            if (Globals.contextPublicationReady) Globals.retryStagedContextUpdates(contextIdentity);
            context.writeResult?.(clone(prior.result));
            return clone(prior.result);
        }
        const { actor, provider, oldGrant } = this.validate(checked, context);
        context.assertCurrent?.();
        const [getGrant, grant, remove, ownerKey] = grantMethods(checked.providerKind);
        const identitySnapshot = Identity.snapshot(), oldFavors = checked.providerKind === 'faction' ? provider.favors : null;
        const rollbackIndividual = checked.providerKind === 'individual' ? IndividualFavor.captureMutationRollback(checked.favorId) : null;
        const result = { operationId: checked.operationId, requestFingerprint: checked.requestFingerprint, outcome: oldGrant ? 'already-unlocked' : 'granted', providerKind: checked.providerKind, providerId: checked.providerId, providerName: provider.name, beneficiaryCharacterId: actor.id, beneficiaryName: actor.name || actor.id, favorId: checked.favorId, favorName: checked.prepared.definition.name, definition: clone(checked.prepared.definition), source: clone(checked.source) };
        const currentPlayer = Globals.currentPlayer;
        if (Globals.contextPublicationReady && !currentPlayer) {
            throw new Error('Favor grant context publication requires the installed canonical player.');
        }
        const contextChanges = Globals.contextPublicationReady && currentPlayer ? [{
            type: 'entity', projection: 'rights', id: currentPlayer.id,
            set: [{ path: 'entitlements', value: [] }, { path: 'providers', value: [] },
                { path: 'repeatableFavors', value: [] }]
        }] : [];
        const commitGrant = () => {
          try {
            if (contextChanges.length) Globals.queueContextUpdate({ ...contextIdentity, changes: contextChanges });
            if (!oldGrant) {
                if (checked.prepared.mode === 'new') {
                    if (checked.providerKind === 'faction') provider.favors = [...provider.favors, checked.prepared.definition];
                    else IndividualFavor.set(checked.prepared.definition);
                }
                actor[grant](checked.favorId, { [ownerKey]: checked.providerId, operationId: checked.operationId, source: checked.source, ...(checked.source.questId ? { questId: checked.source.questId } : {}), ...(checked.source.benefitId ? { benefitId: checked.source.benefitId } : {}) });
            }
            this.#receipts.set(checked.operationId, { version: 1, operationId: checked.operationId, requestFingerprint: checked.requestFingerprint, command: clone(checked), result: clone(result) });
            context.writeResult?.(clone(result));
            return clone(result);
        } catch (error) {
            const errors = [];
            const restore = fn => { try { fn(); } catch (cause) { errors.push(cause); } };
            restore(() => { if (oldGrant) { actor[remove](checked.favorId); actor[grant](checked.favorId, oldGrant); } else actor[remove](checked.favorId); });
            restore(() => { if (oldFavors) provider.favors = oldFavors; else if (rollbackIndividual) rollbackIndividual(); });
            restore(() => Identity.restore(identitySnapshot));
            this.#receipts.delete(checked.operationId);
            if (context.restoreResult) restore(context.restoreResult);
            if (errors.length) throw new AggregateError([error, ...errors], `Favor grant failed and rollback was incomplete: ${error.message}`, { cause: error });
            throw error;
          }
        };
        return contextChanges.length
            ? Globals.withStagedContextUpdates({ ...contextIdentity, changes: contextChanges }, commitGrant)
            : commitGrant();
    }
    static serialize() { return { version: 1, receipts: [...this.#receipts.values()].map(clone), reservations: Identity.snapshot() }; }
    static validateState(state) {
        if (state === undefined) return { version: 1, receipts: [], reservations: [] };
        if (!state || state.version !== 1 || !Array.isArray(state.receipts) || !Array.isArray(state.reservations)) throw new Error('favorGrants must contain version 1, receipts and reservations arrays.');
        for (const key of Object.keys(state)) if (!['version', 'receipts', 'reservations'].includes(key)) throw new Error(`favorGrants.${key} is unknown; use version, receipts and reservations.`);
        const ids = new Set();
        for (const receipt of state.receipts) {
            if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) throw new Error('favorGrants.receipts must contain saved receipt objects.');
            for (const key of Object.keys(receipt)) if (!['version', 'operationId', 'requestFingerprint', 'command', 'result'].includes(key)) throw new Error(`favorGrants.receipts.${receipt.operationId || '?'}.${key} is unknown.`);
            const command = this.normalizeCommand(receipt.command);
            if (receipt.version !== 1 || receipt.operationId !== command.operationId || receipt.requestFingerprint !== command.requestFingerprint || ids.has(receipt.operationId)) throw new Error('favorGrants.receipts contains an invalid/duplicate immutable operation.');
            if (!receipt.result || receipt.result.operationId !== receipt.operationId || receipt.result.requestFingerprint !== receipt.requestFingerprint || receipt.result.favorId !== command.favorId || receipt.result.beneficiaryCharacterId !== command.beneficiaryCharacterId || receipt.result.providerId !== command.providerId || receipt.result.providerKind !== command.providerKind || !['granted', 'already-unlocked'].includes(receipt.result.outcome)) throw new Error(`favorGrants.receipts.${receipt.operationId}.result does not match its exact committed command.`);
            for (const key of Object.keys(receipt.result)) if (!['operationId', 'requestFingerprint', 'outcome', 'providerKind', 'providerId', 'providerName', 'beneficiaryCharacterId', 'beneficiaryName', 'favorId', 'favorName', 'definition', 'source'].includes(key)) throw new Error(`favorGrants.receipts.${receipt.operationId}.result.${key} is unknown.`);
            for (const key of ['providerName', 'beneficiaryName', 'favorName']) text(receipt.result[key], `favorGrants.receipts.${receipt.operationId}.result.${key}`);
            if (canonical(receipt.result.definition) !== canonical(command.prepared.definition) || canonical(receipt.result.source) !== canonical(command.source)) throw new Error(`favorGrants.receipts.${receipt.operationId}.result must preserve its exact definition and source snapshots.`);
            ids.add(receipt.operationId);
        }
        const snapshot = Identity.snapshot();
        try { for (const row of state.reservations) Identity.reserve(row); } finally { Identity.restore(snapshot); }
        return clone(state);
    }
    static hydrate(state) { const normalized = this.validateState(state); for (const row of normalized.reservations) Identity.reserve(row); this.#receipts = new Map(normalized.receipts.map(row => [row.operationId, clone(row)])); }
    static clear() { this.#receipts.clear(); }
}
module.exports = IndividualFavorGrants;
