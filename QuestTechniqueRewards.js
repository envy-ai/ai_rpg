'use strict';

const Technique = require('./Technique.js');
const BalancePolicy = require('./TechniqueBalancePolicy.js');
const Ids = require('./RewardIdAllocator.js');
const Results = require('./QuestRewardResults.js');
const { createHash } = require('node:crypto');
const clone = Technique.clone;
const keys = Technique.assertKeys;
const text = Technique.text;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const fingerprint = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const same = (a, b) => fingerprint(a) === fingerprint(b);
const serviceFor = context => context?.techniqueService || require('./TechniqueService.js');
const optional = (value, path) => value === undefined || value === null || (typeof value === 'string' && !value.trim()) ? null : text(value, path);

/** Detached promises and receipt-first quest adapter. No catalogue writes occur in prepare. */
class QuestTechniqueRewards {
    static fingerprint = fingerprint;
    static operationId(quest, benefit, player) {
        return `quest-technique:${JSON.stringify([text(quest.id, 'quest.id'), text(benefit.id, 'benefit.id'), text(player.id, 'player.id')])}`;
    }
    static requestFingerprint(entry) {
        const normalized = this.normalize(entry);
        return fingerprint({ type: normalized.type, targetId: normalized.targetId, prepared: normalized.prepared });
    }
    static recipeFingerprint(mechanics) {
        const balance = mechanics.balance;
        if (!balance) throw new Error('prepared.mode managed-step requires a managed learned technique; select a custom-change for custom mechanics.');
        return fingerprint({ schemaVersion: balance.schemaVersion, recipeId: balance.recipeId, selections: balance.selections });
    }
    static normalizeImprovement(value, path = 'improvement') {
        keys(value, ['stepId', 'effectId', 'reason'], path);
        const result = { stepId: text(value.stepId, `${path}.stepId`) };
        for (const key of ['effectId', 'reason']) {
            const field = optional(value[key], `${path}.${key}`);
            if (field !== null) result[key] = field;
        }
        return result;
    }
    static normalizeCustomChange(value, path = 'customChange') {
        keys(value, ['kind', 'effectId', 'costIndex', 'amount'], path);
        if (!['effect-magnitude', 'fixed-cost'].includes(value.kind)) throw new Error(`${path}.kind must be effect-magnitude or fixed-cost; choose an existing fixed numeric effect or cost.`);
        const result = { kind: value.kind, amount: Technique.number(value.amount, `${path}.amount`, { minimum: 0 }) };
        if (value.kind === 'effect-magnitude') {
            result.effectId = text(value.effectId, `${path}.effectId`);
            if (value.costIndex !== undefined) throw new Error(`${path}.costIndex belongs to fixed-cost; omit it for effect-magnitude.`);
        } else {
            result.costIndex = Technique.number(value.costIndex, `${path}.costIndex`, { integer: true, minimum: 0 });
            if (value.effectId !== undefined) throw new Error(`${path}.effectId belongs to effect-magnitude; omit it for fixed-cost.`);
        }
        return result;
    }
    static customRevision(base, change) {
        if (base.balance) throw new Error('customChange requires custom personal mechanics; select a saved managed improvement step instead.');
        const normalized = this.normalizeCustomChange(change);
        const revision = clone(base);
        revision.revision += 1;
        if (normalized.kind === 'effect-magnitude') {
            const effect = revision.effects.find(row => row.id === normalized.effectId);
            if (!effect || !['damage', 'healing'].includes(effect.kind) || typeof effect.amount !== 'number') throw new Error(`customChange.effectId ${normalized.effectId} must select an existing damage/healing effect with a fixed numeric amount; use a managed step for other effects.`);
            if (normalized.amount <= effect.amount) throw new Error('customChange.amount must strictly increase the selected fixed damage/healing amount; retain every unrelated mechanic.');
            effect.amount = normalized.amount;
        } else {
            const cost = revision.costs[normalized.costIndex];
            if (!cost || typeof cost.amount !== 'number' || normalized.amount >= cost.amount) throw new Error(`customChange.costIndex ${normalized.costIndex} must select an existing fixed cost and amount must strictly decrease it; choose a valid numeric cost.`);
            cost.amount = normalized.amount;
        }
        return Technique.normalizeRevision(revision);
    }
    static normalize(entry) {
        keys(entry, ['id', 'type', 'targetId', 'label', 'description', 'prepared'], 'technique reward');
        if (!['technique-learn', 'technique-upgrade'].includes(entry.type)) throw new Error('technique reward.type must be technique-learn or technique-upgrade.');
        const result = { id: text(entry.id, 'technique reward.id'), type: entry.type, targetId: text(entry.targetId, 'technique reward.targetId'), label: text(entry.label, 'technique reward.label'), description: optional(entry.description, 'technique reward.description') };
        Ids.reserve(result.id);
        Ids.reserve(result.targetId, 'technique');
        const p = entry.prepared;
        const shared = ['version', 'disciplineId', 'display'];
        const learn = ['definitionRevision', 'mechanicsFingerprint', 'candidate', 'candidateDiscipline'];
        const upgrade = ['mode', 'policyDigest', 'recipeSchemaVersion', 'recipeFingerprint', 'definitionRevision', 'personalRevision', 'baseFingerprint', 'improvement', 'customChange', 'mechanics'];
        keys(p, [...shared, ...(entry.type === 'technique-learn' ? learn : upgrade)], 'technique reward.prepared');
        if (p.version !== 1) throw new Error('technique reward.prepared.version must be 1; prepare a supported reward before offering it.');
        const prepared = { version: 1, disciplineId: text(p.disciplineId, 'prepared.disciplineId') };
        Ids.reserve(prepared.disciplineId, 'discipline');
        keys(p.display, ['techniqueName', 'disciplineName', 'description', 'shortDescription'], 'prepared.display');
        prepared.display = { techniqueName: text(p.display.techniqueName, 'prepared.display.techniqueName'), disciplineName: text(p.display.disciplineName, 'prepared.display.disciplineName'), description: text(p.display.description, 'prepared.display.description'), shortDescription: optional(p.display.shortDescription, 'prepared.display.shortDescription') || '' };
        prepared.definitionRevision = Technique.number(p.definitionRevision, 'prepared.definitionRevision', { integer: true, minimum: 1 });
        if (entry.type === 'technique-learn') {
            prepared.mechanicsFingerprint = text(p.mechanicsFingerprint, 'prepared.mechanicsFingerprint');
            if (p.candidate !== undefined) {
                const candidate = new Technique(p.candidate);
                if (candidate.id !== result.targetId || candidate.disciplineId !== prepared.disciplineId || fingerprint(candidate.getRevision(prepared.definitionRevision)) !== prepared.mechanicsFingerprint) throw new Error('prepared.candidate identity/mechanics differ from the pinned promise; prepare and review a fresh candidate.');
                prepared.candidate = candidate.toJSON();
            }
            if (p.candidateDiscipline !== undefined) {
                prepared.candidateDiscipline = Technique.normalizeDiscipline(p.candidateDiscipline);
                if (prepared.candidateDiscipline.id !== prepared.disciplineId || entry.type !== 'technique-learn') throw new Error('prepared.candidateDiscipline must match the selected learning discipline.');
            }
        } else {
            prepared.personalRevision = Technique.number(p.personalRevision, 'prepared.personalRevision', { integer: true, minimum: 1 });
            if (!['managed-step', 'custom-revision'].includes(p.mode)) throw new Error('prepared.mode must be managed-step or custom-revision.');
            prepared.mode = p.mode;
            prepared.baseFingerprint = text(p.baseFingerprint, 'prepared.baseFingerprint');
            if (p.mode === 'managed-step') {
                if (p.customChange !== undefined || p.mechanics !== undefined) throw new Error('prepared managed-step cannot include customChange or mechanics; choose one upgrade branch.');
                prepared.policyDigest = text(p.policyDigest, 'prepared.policyDigest');
                prepared.recipeSchemaVersion = Technique.number(p.recipeSchemaVersion, 'prepared.recipeSchemaVersion', { integer: true, minimum: 1 });
                prepared.recipeFingerprint = text(p.recipeFingerprint, 'prepared.recipeFingerprint');
                prepared.improvement = this.normalizeImprovement(p.improvement, 'prepared.improvement');
            } else {
                if (p.improvement !== undefined || p.policyDigest !== undefined || p.recipeSchemaVersion !== undefined || p.recipeFingerprint !== undefined) throw new Error('prepared custom-revision cannot include managed policy fields; choose one upgrade branch.');
                prepared.customChange = this.normalizeCustomChange(p.customChange, 'prepared.customChange');
                prepared.mechanics = Technique.normalizeRevision(p.mechanics, 'prepared.mechanics');
                if (prepared.mechanics.balance) throw new Error('prepared.mechanics must remain custom; managed rewards require a saved step.');
            }
        }
        result.prepared = prepared;
        return clone(result);
    }
    static prepare(entry, context = {}) {
        if (entry.prepared !== undefined) return this.normalize(entry);
        keys(entry, ['id', 'type', 'targetId', 'techniqueId', 'disciplineId', 'definitionRevision', 'candidate', 'candidateDiscipline', 'improvement', 'customChange', 'label', 'description'], 'technique reward proposal');
        const service = serviceFor(context);
        const actor = context.player;
        if (!actor) throw new Error('Technique reward preparation requires the canonical player.');
        const id = entry.id ? Ids.reserve(entry.id) : Ids.allocate('quest_reward_benefit');
        let targetId = entry.targetId || entry.techniqueId;
        let prepared;
        if (entry.type === 'technique-learn') {
            if (entry.improvement !== undefined || entry.customChange !== undefined) throw new Error('technique-learn cannot contain improvement/customChange; choose technique-upgrade for a learned target.');
            const plan = service.prepareQuestLearning({ actor, techniqueId: targetId, disciplineId: entry.disciplineId, definitionRevision: entry.definitionRevision, candidate: entry.candidate, candidateDiscipline: entry.candidateDiscipline, disciplines: context.stagedDisciplines, definitions: context.stagedDefinitions });
            targetId = plan.definition.id;
            prepared = { version: 1, disciplineId: plan.discipline.id, definitionRevision: plan.revision.revision, mechanicsFingerprint: fingerprint(plan.revision), display: this.#display(plan.definition, plan.discipline), ...(plan.candidate ? { candidate: plan.candidate } : {}), ...(plan.candidateDiscipline ? { candidateDiscipline: plan.candidateDiscipline } : {}) };
        } else if (entry.type === 'technique-upgrade') {
            if (entry.candidate !== undefined || entry.candidateDiscipline !== undefined || entry.disciplineId !== undefined || entry.definitionRevision !== undefined) throw new Error('technique-upgrade requires an already learned exact target; omit candidate, disciplineId and definitionRevision.');
            const definition = service.getDefinition(targetId);
            const learned = actor.techniques.find(row => row.techniqueId === targetId);
            if (!definition || !learned) throw new Error(`technique-upgrade.targetId ${targetId} must be an already learned technique; equipment/status access alone is insufficient.`);
            const discipline = service.getDiscipline(definition.disciplineId);
            if (!discipline) throw new Error(`Technique ${targetId} references missing discipline ${definition.disciplineId}.`);
            prepared = { version: 1, disciplineId: definition.disciplineId, definitionRevision: learned.definitionRevision, personalRevision: learned.personalRevision, baseFingerprint: fingerprint(learned.mechanics), display: this.#display(definition, discipline) };
            if ((entry.improvement !== undefined) === (entry.customChange !== undefined)) throw new Error('technique-upgrade requires exactly one improvement or customChange branch.');
            if (entry.improvement) {
                const improvement = this.normalizeImprovement(entry.improvement);
                const revision = BalancePolicy.compilePersonalImprovement({ learned, proposal: improvement, actor });
                this.#meaningful(learned.mechanics, revision);
                prepared = { ...prepared, mode: 'managed-step', policyDigest: learned.mechanics.balance.policy.digest, recipeSchemaVersion: learned.mechanics.balance.schemaVersion, recipeFingerprint: this.recipeFingerprint(learned.mechanics), improvement };
            } else {
                const change = this.normalizeCustomChange(entry.customChange);
                const revision = this.customRevision(learned.mechanics, change);
                Technique.validateRevisionAmounts(revision, actor);
                prepared = { ...prepared, mode: 'custom-revision', customChange: change, mechanics: revision };
            }
        } else throw new Error('Technique reward proposal.type must be technique-learn or technique-upgrade.');
        const normalized = this.normalize({ id, type: entry.type, targetId, label: entry.label || prepared.display.techniqueName, description: entry.description, prepared });
        service.validateQuestReward({ actor, entry: normalized });
        return normalized;
    }
    static prepareAll(entries, context = {}) {
        if (!Array.isArray(entries)) throw new TypeError('rewardBenefits must be an array.');
        // Reserve all supplied identities before allocating missing IDs in the batch.
        for (const entry of entries) {
            if (entry.id) Ids.reserve(entry.id);
            if (entry.candidate?.id) Ids.reserve(entry.candidate.id, 'technique');
            if (entry.candidateDiscipline?.id) Ids.reserve(entry.candidateDiscipline.id, 'discipline');
        }
        const seen = new Set();
        const stagedDisciplines = new Map(serviceFor(context).getDisciplines().map(row => [row.id, row]));
        const stagedDefinitions = new Map(serviceFor(context).getDefinitions().map(row => [row.id, row]));
        return entries.map(entry => {
            if (!entry.type?.startsWith('technique-')) return clone(entry);
            const result = this.prepare(entry, { ...context, stagedDisciplines, stagedDefinitions });
            if (seen.has(result.targetId)) throw new Error(`rewardBenefits contains duplicate technique target ${result.targetId}; choose only one learning or upgrade promise per technique.`);
            seen.add(result.targetId);
            if (result.prepared.candidateDiscipline) stagedDisciplines.set(result.prepared.disciplineId, result.prepared.candidateDiscipline);
            if (result.prepared.candidate) stagedDefinitions.set(result.targetId, result.prepared.candidate);
            return result;
        });
    }
    static #display(definition, discipline) {
        return { techniqueName: definition.name, disciplineName: discipline.name, description: definition.description, shortDescription: definition.shortDescription || '' };
    }
    static #meaningful(before, after) {
        if (same({ costs: before.costs, failureCosts: before.failureCosts, effects: before.effects }, { costs: after.costs, failureCosts: after.failureCosts, effects: after.effects })) throw new Error('prepared.improvement does not change a selected mechanic; choose a meaningful available step.');
    }
    static resolveUpgrade(actor, entry) {
        const p = entry.prepared;
        const learned = actor.techniques.find(row => row.techniqueId === entry.targetId);
        if (!learned) throw new Error(`Quest reward ${entry.id}: technique ${entry.targetId} is no longer learned; review the pending reward.`);
        if (learned.definitionRevision !== p.definitionRevision) throw new Error(`Quest reward ${entry.id}: prepared.definitionRevision conflicts with a rebase; explicitly review and prepare the reward again.`);
        let revision;
        if (p.mode === 'managed-step') {
            const balance = learned.mechanics.balance;
            if (!balance || balance.policy.digest !== p.policyDigest || balance.schemaVersion !== p.recipeSchemaVersion || this.recipeFingerprint(learned.mechanics) !== p.recipeFingerprint) throw new Error(`Quest reward ${entry.id}: saved policy/recipe/component identity changed; review and reprepare this reward without substituting another step.`);
            revision = Technique.normalizeRevision(BalancePolicy.compilePersonalImprovement({ learned, proposal: p.improvement, actor }));
            this.#meaningful(learned.mechanics, revision);
        } else {
            if (fingerprint(learned.mechanics) !== p.baseFingerprint) throw new Error(`Quest reward ${entry.id}: prepared.baseFingerprint is stale after a personal change; review and explicitly reprepare the custom improvement.`);
            revision = this.customRevision(learned.mechanics, p.customChange);
            if (!same(revision, p.mechanics)) throw new Error(`Quest reward ${entry.id}: prepared.mechanics differs from its verifiable custom change; prepare a valid supported improvement.`);
        }
        return { learned, revision };
    }
    static getReceipt(entry, context) {
        const operationId = this.operationId(context.quest, entry, context.player);
        const receipt = serviceFor(context).getReceipt(operationId);
        if (!receipt) return null;
        const expected = { questId: context.quest.id, benefitId: entry.id, actorId: context.player.id, type: entry.type, requestFingerprint: this.requestFingerprint(entry) };
        const result = Results.normalize(receipt.questRewardResult, expected);
        if (receipt.actorId !== expected.actorId || receipt.techniqueId !== entry.targetId || receipt.operationId !== result.operation.operationId || !same(receipt.request.questReward, { questId: expected.questId, benefitId: expected.benefitId, requestFingerprint: expected.requestFingerprint, rewardType: entry.type, promise: { type: entry.type, targetId: entry.targetId, prepared: entry.prepared } })) throw new Error(`Quest reward ${entry.id}: committed technique receipt has different intent; retain its original target and prepared promise.`);
        return receipt;
    }
    static validate(entry, context) {
        const normalized = this.normalize(entry);
        if (context?.quest && this.getReceipt(normalized, context)) return normalized;
        serviceFor(context).validateQuestReward({ actor: context.player, entry: normalized });
        return normalized;
    }
    static isSatisfied(entry, context) { return Boolean(this.getReceipt(entry, context)); }
    static apply(entry, context) {
        const normalized = this.normalize(entry);
        let receipt = this.getReceipt(normalized, context);
        if (!receipt) {
            if (typeof context.assertCurrent === 'function') context.assertCurrent();
            receipt = serviceFor(context).applyQuestReward({ actor: context.player, quest: context.quest, entry: normalized });
        } else {
            serviceFor(context).retryReceiptNotification(receipt.operationId);
        }
        Results.set(context.quest, receipt.questRewardResult);
        return clone(receipt);
    }
    static summarize(entry, result, context) {
        const receipt = this.getReceipt(entry, context);
        if (!receipt) throw new Error(`Quest reward ${entry.id}: applied bookkeeping has no matching committed technique receipt; restore the receipt before retrying.`);
        const record = Results.set(context.quest, receipt.questRewardResult);
        const technique = record.display.technique;
        return { id: entry.id, type: entry.type, targetId: entry.targetId, label: record.display.label, description: entry.description, targetName: technique.name, disciplineId: technique.disciplineId, disciplineName: technique.disciplineName, alreadySatisfied: record.outcome === 'already-satisfied', rewardLine: record.display.summary, technique: clone(technique), operationId: receipt.operationId, refresh: clone(record.display.refresh) };
    }
    static preview(entry) {
        const e = this.normalize(entry), p = e.prepared;
        return { id: e.id, type: e.type, targetId: e.targetId, label: e.label, description: e.description, techniqueName: p.display.techniqueName, disciplineId: p.disciplineId, disciplineName: p.display.disciplineName, automaticDisciplineAccess: true, detached: Boolean(p.candidate), promisedChange: e.type === 'technique-learn' ? 'Permanent learning' : p.mode === 'managed-step' ? `One additional ${p.improvement.stepId} increment${p.improvement.effectId ? ` (${p.improvement.effectId})` : ''}` : p.customChange.kind === 'effect-magnitude' ? `Increase ${p.customChange.effectId} to ${p.customChange.amount}` : `Reduce cost ${p.customChange.costIndex + 1} to ${p.customChange.amount}` };
    }
    static assertEditable(previous, proposed, context) {
        const next = new Map(proposed.map(entry => [entry.id, entry]));
        for (const entry of previous.filter(value => value.type?.startsWith('technique-'))) {
            if (!context.quest.appliedRewardBenefitIds.includes(entry.id) && !this.getReceipt(entry, context)) continue;
            const replacement = next.get(entry.id);
            if (!replacement || this.requestFingerprint(replacement) !== this.requestFingerprint(entry)) throw new Error(`Quest reward ${entry.id} is mechanically committed; preserve its stable ID, target and prepared promise.`);
        }
    }
}
module.exports = QuestTechniqueRewards;
module.exports.QuestTechniqueRewards = QuestTechniqueRewards;
