'use strict';
const IdGenerator = require('./IdGenerator.js');
const Grants = require('./IndividualFavorGrants.js');
const Results = require('./QuestRewardResults.js');
const Identity = require('./FavorIdentityRegistry.js');
const clone = value => structuredClone(value);
const text = (value, path) => { if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} is required.`); return value.trim(); };
function createHandler(providerKind) {
    const type = providerKind === 'faction' ? 'faction-favor' : 'individual-favor';
    const providerKey = providerKind === 'faction' ? 'factionId' : 'providerCharacterId';
    const handler = {
        prepare(raw, context = {}) {
            const id = raw.id || IdGenerator.nextSequential('quest_reward_benefit');
            IdGenerator.registerSequential(id);
            const source = { ...(context.source || {}), kind: 'quest-reward', benefitId: id, ...(raw.reason ? { reason: raw.reason } : {}) };
            const command = Grants.prepare(raw, { ...context, providerKind, source });
            return this.normalize({ id, type, [providerKey]: command.providerId, beneficiaryCharacterId: command.beneficiaryCharacterId, targetId: command.favorId, label: raw.label || command.prepared.definition.name, description: raw.description || null, prepared: { ...command.prepared, source: command.source } });
        },
        normalize(entry) {
            for (const key of Object.keys(entry)) if (!['id', 'type', providerKey, 'beneficiaryCharacterId', 'targetId', 'label', 'description', 'prepared'].includes(key)) throw new Error(`Quest ${type} reward.${key} is unknown; reprepare using existingFavor/newFavor rather than editing server-owned receipts.`);
            const result = { id: text(entry.id, `${type}.id`), type, [providerKey]: text(entry[providerKey], `${type}.${providerKey}`), beneficiaryCharacterId: text(entry.beneficiaryCharacterId, `${type}.beneficiaryCharacterId`), targetId: text(entry.targetId, `${type}.targetId`), label: text(entry.label, `${type}.label`), description: entry.description === undefined || entry.description === null || (typeof entry.description === 'string' && !entry.description.trim()) ? null : text(entry.description, `${type}.description`), prepared: clone(entry.prepared) };
            if (!result.prepared || !['existing', 'new'].includes(result.prepared.mode) || !result.prepared.definition || result.prepared.definition.id !== result.targetId) throw new Error(`${type}.prepared requires mode existing/new and the exact reserved definition; intentionally prepare the promise before saving.`);
            for (const key of Object.keys(result.prepared)) if (!['mode', 'definition', 'mechanicalFingerprint', 'source'].includes(key)) throw new Error(`${type}.prepared.${key} is unknown.`);
            if (Grants.mechanicalFingerprint(result.prepared.definition) !== result.prepared.mechanicalFingerprint) throw new Error(`${type}.prepared.mechanicalFingerprint does not match the promised mechanics; intentionally reprepare this reward.`);
            if (providerKind === 'individual' && result.prepared.definition.providerCharacterId !== result.providerCharacterId) throw new Error(`${type}.providerCharacterId must match the exact prepared provider.`);
            if (!result.prepared.source || typeof result.prepared.source !== 'object' || Array.isArray(result.prepared.source)) throw new Error(`${type}.prepared.source must retain its established commitment evidence.`);
            IdGenerator.registerSequential(result.id); IdGenerator.register('favor', result.targetId);
            Identity.reserve({ providerKind, providerId: result[providerKey], favorId: result.targetId, name: result.prepared.definition.name, path: `quest-benefit:${result.id}` });
            return result;
        },
        command(entry, context) {
            const questId = text(context.quest?.id || context.questId, `${type} context.quest.id`);
            const source = { ...entry.prepared.source, questId, benefitId: entry.id };
            const { source: ignored, ...prepared } = entry.prepared;
            const request = { providerKind, providerId: entry[providerKey], beneficiaryCharacterId: entry.beneficiaryCharacterId, favorId: entry.targetId, prepared, source };
            return { version: 1, ...request, operationId: `quest:${questId}:benefit:${entry.id}:favor-grant`, requestFingerprint: Grants.fingerprint(request) };
        },
        receipt(entry, context) {
            if (!context.quest?.id && !context.questId) return null;
            const command = this.command(entry, context);
            return Grants.getReceipt(command.operationId, command.requestFingerprint);
        },
        project(entry, result, context) {
            const record = { version: 1, benefitId: entry.id, type, questId: context.quest.id, actorId: context.player.id, requestFingerprint: result.requestFingerprint, operation: { domain: 'favor-grant', operationId: result.operationId }, outcome: result.outcome === 'already-unlocked' ? 'already-satisfied' : 'applied', display: { label: entry.label, summary: `${result.outcome === 'already-unlocked' ? 'Already unlocked' : 'Permanent favor access granted'}: ${result.providerName} — ${result.favorName}.`, provider: { kind: providerKind, id: result.providerId, name: result.providerName }, favorId: result.favorId, favorName: result.favorName, recipient: { id: result.beneficiaryCharacterId, name: result.beneficiaryName }, domainOutcome: result.outcome, refresh: { player: true, quests: true, factions: providerKind === 'faction', favors: true, actorIds: [result.beneficiaryCharacterId, ...(providerKind === 'individual' ? [result.providerId] : [])] } } };
            return Results.set(context.quest, record);
        },
        validate(entry, context = {}) {
            const receipt = this.receipt(entry, context);
            if (receipt) { this.project(entry, receipt.result, context); return receipt; }
            // Before a quest ID exists the already normalized candidate remains detached.
            if (!context.quest?.id && !context.questId) {
                const { source, ...prepared } = entry.prepared;
                const request = { providerKind, providerId: entry[providerKey], beneficiaryCharacterId: entry.beneficiaryCharacterId, favorId: entry.targetId, prepared, source };
                return Grants.validate({ version: 1, ...request, requestFingerprint: Grants.fingerprint(request) }, context);
            }
            return Grants.validate(this.command(entry, context), context);
        },
        isSatisfied(entry, context = {}) { return Boolean(this.receipt(entry, context)); },
        apply(entry, context = {}) {
            const old = Results.get(context.quest, entry.id);
            return Grants.commit(this.command(entry, context), { ...context, writeResult: result => this.project(entry, result, context), restoreResult: () => { const map = context.quest.rewardBenefitResults; if (old) map[entry.id] = old; else delete map[entry.id]; context.quest.rewardBenefitResults = map; } });
        },
        preview(entry) {
            const definition = entry.prepared.definition;
            const providerName = entry.prepared.source.providerName || (providerKind === 'individual' ? definition.providerIdentity.name : null);
            return { id: entry.id, type, [providerKey]: entry[providerKey], beneficiaryCharacterId: entry.beneficiaryCharacterId, targetId: entry.targetId, label: entry.label, description: entry.description, providerKind, ...(providerName ? { providerName, ...(providerKind === 'faction' ? { factionName: providerName } : {}) } : {}), favorName: definition.name, favorDescription: definition.description, cooldownMinutes: definition.cooldownMinutes, presence: definition.presence, requiresTarget: definition.requiresTarget, targetPrompt: definition.targetPrompt, effect: clone(definition.effect), availability: definition.availability ? clone(definition.availability) : null, requirementText: 'Permanent favor access; no reputation required' };
        },
        summarize(entry, result = {}, context = {}) {
            const receipt = this.receipt(entry, context);
            const saved = receipt?.result || result;
            const projection = context.quest ? Results.get(context.quest, entry.id) : null;
            return { ...this.preview(entry), alreadySatisfied: saved.outcome === 'already-unlocked', rewardLine: projection?.display?.summary || `${entry.label}: permanent repeatable favor access`, refresh: projection?.display?.refresh || { player: true, quests: true, favors: true, factions: providerKind === 'faction' } };
        }
    };
    // Registry freezes copied handlers; bind shared methods to retain internal helpers.
    for (const key of Object.keys(handler)) handler[key] = handler[key].bind(handler);
    return handler;
}
module.exports = createHandler;
