'use strict';
const fs = require('node:fs');
const path = require('node:path');
const IndividualFavor = require('./IndividualFavor.js');
const Grants = require('./IndividualFavorGrants.js');
const FavorService = require('./FavorService.js');
const Identity = require('./FavorIdentityRegistry.js');
const IdGenerator = require('./IdGenerator.js');
const Ownership = require('./CharacterOwnershipState.js');
const { normalizeFavorList } = require('./FactionFavor.js');
const Quest = require('./Quest.js');
const Results = require('./QuestRewardResults.js');
const Large = require('./QuestLargeItemRewardService.js');
const files = Object.freeze({ individualFavors: 'individual-favors.json', favorGrants: 'favor-grants.json', favorActivations: 'favor-activations.json' });
const entries = value => value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
const array = value => Array.isArray(value) ? value : [];
const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
const referenceTypes = Object.freeze({ actorId: 'character', playerId: 'character', beneficiaryCharacterId: 'character', recipientCharacterId: 'character', providerCharacterId: 'character', beforeOwnerCharacterId: 'character', afterOwnerCharacterId: 'character', expectedOwnerCharacterId: 'character', questId: 'quest', factionId: 'faction', favorId: 'favor', techniqueId: 'technique', disciplineId: 'discipline', itemId: 'thing', ammoItemId: 'thing', thingId: 'thing', locationId: 'location', regionId: 'region' });
function reserve(id, type = null) { if (typeof id !== 'string' || !id.trim()) return; if (type) IdGenerator.register(type, id); else IdGenerator.registerSequential(id); }
function reserveReferences(value, field = '') {
    if (typeof value === 'string') {
        if (referenceTypes[field]) reserve(value, referenceTypes[field]);
        else if (['operationId', 'benefitId', 'rewardId', 'deliveryId'].includes(field)) reserve(value);
        else if (field === 'id') {
            const types = [['technique_', 'technique'], ['discipline_', 'discipline'], ['favor_', 'favor'], ['status_', 'status'], ['techgrant_', 'techniqueGrant']];
            const match = types.find(([prefix]) => value.startsWith(prefix));
            if (match) reserve(value, match[1]);
        }
        return;
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { for (const row of value) reserveReferences(row, field); return; }
    for (const [key, child] of Object.entries(value)) reserveReferences(child, key);
}
function quests(serialized) {
    const result = [];
    for (const [actorId, actor] of entries(serialized.players)) for (const quest of array(actor?.quests)) result.push({ quest, actorId, path: `players.${actorId}.quests.${quest?.id || '?'}` });
    for (const [index, confirmation] of array(serialized.pendingQuestConfirmations).entries()) if (confirmation?.quest) result.push({ quest: confirmation.quest, actorId: confirmation.playerId || confirmation.characterId || null, path: `pendingQuestConfirmations[${index}].quest` });
    return result;
}
function ownershipRecords(serialized) {
    return [['locations', serialized.gameWorld?.locations], ['regions', serialized.gameWorld?.regions], ['pendingRegionStubs', serialized.pendingRegionStubs]]
        .flatMap(([kind, records]) => entries(records).filter(([, record]) => own(record, 'characterOwnership')).map(([id, record]) => ({ kind, id, record, path: `${kind}.${id}.characterOwnership` })));
}
/** Strict save boundary for receipt-backed reward/favor state; missing legacy fields alone default empty. */
class RewardStatePersistence {
    static capture() { return { individualFavors: IndividualFavor.serialize(), favorGrants: Grants.serialize(), favorActivations: FavorService.serialize() }; }
    static read(saveDir) {
        const result = {};
        for (const [key, filename] of Object.entries(files)) {
            const target = path.join(saveDir, filename);
            try { result[key] = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) : undefined; }
            catch (cause) { throw new Error(`Failed to read reward state ${target}: ${cause.message}`, { cause }); }
        }
        return result;
    }
    static sideFiles(serialized) {
        return [[files.individualFavors, IndividualFavor.validateState(serialized.individualFavors)], [files.favorGrants, this.#validateGrantsIsolated(serialized.favorGrants)], [files.favorActivations, FavorService.validateState(serialized.favorActivations)]];
    }
    static #validateGrantsIsolated(value) {
        const previous = Identity.snapshot();
        try { Identity.clear(); return Grants.validateState(value); }
        finally { Identity.restore(previous); }
    }
    static validate(serialized) {
        return IdGenerator.withIsolatedState(() => { this.reserve(serialized); return this.#validate(serialized); });
    }
    static #validate(serialized) {
        const previous = Identity.snapshot();
        try {
            Identity.clear();
            const requireMap = (value, field) => { if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error(`${field} must be an object map; omit a missing legacy field or restore its saved records.`); };
            for (const field of ['players', 'factions', 'gameWorld', 'pendingRegionStubs']) requireMap(serialized[field], field);
            for (const field of ['locations', 'regions', 'locationExits']) requireMap(serialized.gameWorld?.[field], `gameWorld.${field}`);
            if (serialized.pendingQuestConfirmations !== undefined && !Array.isArray(serialized.pendingQuestConfirmations)) throw new Error('pendingQuestConfirmations must be an array.');
            for (const [index, confirmation] of array(serialized.pendingQuestConfirmations).entries()) if (!confirmation || typeof confirmation !== 'object' || Array.isArray(confirmation) || !confirmation.quest || typeof confirmation.quest !== 'object' || Array.isArray(confirmation.quest)) throw new Error(`pendingQuestConfirmations[${index}].quest must contain its saved detached quest candidate.`);
            const individualFavors = IndividualFavor.validateState(serialized.individualFavors);
            const favorGrants = Grants.validateState(serialized.favorGrants);
            const favorActivations = FavorService.validateState(serialized.favorActivations);
            const Player = require('./Player.js');
            for (const [id, actor] of entries(serialized.players)) if (actor && typeof actor === 'object') {
                Player.validateFavorState(actor);
                if (actor.quests !== undefined && !Array.isArray(actor.quests)) throw new Error(`players.${id}.quests must be an array.`);
            }
            const factions = [];
            for (const [id, faction] of entries(serialized.factions)) {
                if (!faction || !own(faction, 'favors')) continue;
                const favors = normalizeFavorList(faction.favors, { tiers: faction.reputationTiers || [], factionName: faction.name || id, register: false });
                for (const favor of array(faction.favors)) if (own(favor, 'id') && (typeof favor.id !== 'string' || !favor.id.trim())) throw new Error(`factions.${id}.favors.id must preserve its nonblank saved ID; do not allocate a replacement for malformed identity data.`);
                factions.push({ id: faction.id || id, favors: favors.filter(favor => favor.id) });
            }
            Identity.rebuild({ factions, individualFavors: individualFavors.definitions, reservations: favorGrants.reservations });
            for (const [index, entry] of array(serialized.chatHistory).entries()) {
                if (own(entry?.metadata, 'rewardToolOperation')) {
                    const saved = require('./RewardToolOperations.js').validateSaved(entry.metadata.rewardToolOperation);
                    if (saved.command.providerKind) Identity.reserve({ providerKind: saved.command.providerKind, providerId: saved.command.providerId, favorId: saved.command.favorId, name: saved.command.prepared.definition.name, path: `chatHistory[${index}].metadata.rewardToolOperation.command` });
                }
                if (own(entry?.metadata, 'favorActivationOperation')) {
                    const saved = entry.metadata.favorActivationOperation;
                    const at = `chatHistory[${index}].metadata.favorActivationOperation`;
                    requireMap(saved, at);
                    for (const key of Object.keys(saved)) if (!['requestId', 'playerId', 'operationId', 'requestFingerprint', 'request', 'result'].includes(key)) throw new Error(`${at}.${key} is unknown; preserve only the server-owned accepted activation identity/request/result.`);
                    for (const key of ['requestId', 'playerId', 'operationId', 'requestFingerprint']) if (typeof saved[key] !== 'string' || !saved[key].trim()) throw new Error(`${at}.${key} is required.`);
                    const request = FavorService.normalizeActivationRequest(saved.request);
                    if (!request || Grants.fingerprint({ playerId: saved.playerId, request }) !== saved.requestFingerprint) throw new Error(`${at}.requestFingerprint does not match its canonical player and normalized activation request; restore the exact accepted command.`);
                    if (saved.result !== undefined) {
                        const receipt = favorActivations.activations.find(record => record.operationId === saved.operationId);
                        if (!receipt || receipt.request.actorId !== saved.playerId || Grants.fingerprint(receipt.request.request) !== Grants.fingerprint(request) || Grants.fingerprint(saved.result) !== Grants.fingerprint(receipt.result.metadata)) throw new Error(`${at}.result must match the exact authoritative activation receipt; restore its saved operation/request/result instead of inventing completion.`);
                    }
                }
            }
            const deliveryIds = new Set();
            for (const { quest, actorId, path: questPath } of quests(serialized)) {
                if (!quest || typeof quest !== 'object' || Array.isArray(quest)) throw new Error(`${questPath} must be a saved quest object.`);
                const benefits = Quest.normalizeRewardBenefits(quest.rewardBenefits);
                const results = Results.normalizeMap(quest.rewardBenefitResults, { questId: quest.id, ...(actorId ? { actorId } : {}), benefits });
                for (const benefit of benefits) {
                    const result = results[benefit.id];
                    if (!result) continue;
                    if (['faction-favor', 'individual-favor'].includes(benefit.type)) {
                        const adapter = require(benefit.type === 'faction-favor' ? './QuestFactionFavorRewards.js' : './QuestIndividualFavorRewards.js');
                        const command = adapter.command(benefit, { quest });
                        if (result.requestFingerprint !== command.requestFingerprint || result.operation.domain !== 'favor-grant' || result.operation.operationId !== command.operationId || result.display.favorId !== benefit.targetId || result.display.provider.id !== command.providerId || result.display.recipient.id !== benefit.beneficiaryCharacterId) throw new Error(`${questPath}.rewardBenefitResults.${benefit.id} does not match its immutable provider/favor/recipient promise; restore the matching authoritative grant projection.`);
                        const receipt = favorGrants.receipts.find(row => row.operationId === command.operationId);
                        if (!receipt || receipt.requestFingerprint !== command.requestFingerprint) throw new Error(`${questPath}.rewardBenefitResults.${benefit.id} has no matching durable favor grant receipt; restore favor-grants.json rather than inventing a grant from presentation data.`);
                    }
                    if (benefit.type.startsWith('technique-')) {
                        const adapter = require('./QuestTechniqueRewards.js');
                        if (result.requestFingerprint !== adapter.requestFingerprint(benefit) || result.display.technique.id !== benefit.targetId || result.display.technique.disciplineId !== benefit.prepared.disciplineId) throw new Error(`${questPath}.rewardBenefitResults.${benefit.id} does not match its immutable technique promise.`);
                    }
                    if (benefit.type === 'property' && benefit.prepared && (result.requestFingerprint !== benefit.prepared.fingerprint || result.operation.operationId !== benefit.prepared.operationId || result.display.property?.id !== benefit.targetId || result.display.recipient?.id !== benefit.recipientCharacterId)) throw new Error(`${questPath}.rewardBenefitResults.${benefit.id} does not match its immutable property/recipient promise.`);
                }
                const rewards = Large.normalizeRewardLargeItems(quest.rewardLargeItems, { allocateIds: false });
                const deliveries = Large.normalizeDeliveries(quest.largeItemDeliveries, { questId: quest.id, rewardLargeItems: rewards });
                for (const receipt of Object.values(deliveries)) {
                    if (actorId && receipt.playerId !== actorId) throw new Error(`${questPath}.largeItemDeliveries.${receipt.rewardId}.playerId must match its canonical quest owner ${actorId}.`);
                    if (deliveryIds.has(receipt.id)) throw new Error(`${questPath}.largeItemDeliveries.${receipt.rewardId}.id duplicates another canonical delivery; preserve distinct saved entitlement IDs.`);
                    deliveryIds.add(receipt.id);
                }
            }
            for (const { kind, id, record, path: ownershipPath } of ownershipRecords(serialized)) {
                const state = Ownership.normalize(record.characterOwnership, ownershipPath);
                for (const receipt of Object.values(state.operations)) if (receipt.targetKind !== (kind === 'locations' ? 'location' : 'region') || receipt.targetId !== (record.id || id)) throw new Error(`${ownershipPath}.operations.${receipt.operationId} must reference this exact canonical ${kind === 'locations' ? 'location' : 'region'} identity.`);
            }
            const pendingGroups = new Map();
            for (const [id, pending] of entries(serialized.pendingRegionStubs)) if (own(pending, 'characterOwnership')) {
                const name = String(pending.name || pending.originalName || pending.targetRegionName || id).trim().toLowerCase();
                const old = pendingGroups.get(name);
                pendingGroups.set(name, old === undefined ? Ownership.normalize(pending.characterOwnership) : Ownership.mergePending(old, pending.characterOwnership));
            }
            const regionOwnership = {};
            for (const [id, pending] of entries(serialized.pendingRegionStubs)) {
                if (!own(pending, 'characterOwnership')) continue;
                const region = serialized.gameWorld?.regions?.[id];
                if (!region) continue;
                regionOwnership[id] = own(region, 'characterOwnership')
                    ? Ownership.mergePending(region.characterOwnership, pending.characterOwnership)
                    : Ownership.normalize(pending.characterOwnership);
            }
            return { individualFavors, favorGrants, favorActivations, regionOwnership, reservations: Identity.snapshot() };
        } finally { Identity.restore(previous); }
    }
    static reserve(serialized) {
        for (const { quest } of quests(serialized)) {
            reserveReferences(quest?.rewardBenefits); reserveReferences(quest?.rewardBenefitResults); reserveReferences(quest?.rewardLargeItems); reserveReferences(quest?.largeItemDeliveries);
            for (const benefit of array(quest?.rewardBenefits)) {
                reserve(benefit?.id);
                reserve(benefit?.beneficiaryCharacterId, 'character'); reserve(benefit?.recipientCharacterId, 'character'); reserve(benefit?.providerCharacterId, 'character'); reserve(benefit?.factionId, 'faction');
                if (benefit?.type?.startsWith('technique-')) {
                    reserve(benefit.targetId, 'technique'); reserve(benefit.prepared?.disciplineId, 'discipline');
                    reserve(benefit.prepared?.candidate?.id, 'technique'); reserve(benefit.prepared?.candidateDiscipline?.id, 'discipline');
                }
                if (['faction-favor', 'individual-favor'].includes(benefit?.type)) { reserve(benefit.targetId, 'favor'); reserve(benefit.prepared?.definition?.id, 'favor'); }
                if (benefit?.type === 'property') {
                    if (['location', 'region'].includes(benefit.subtype || benefit.targetKind)) reserve(benefit.targetId, benefit.subtype || benefit.targetKind);
                    reserve(benefit.prepared?.operationId);
                    reserve(benefit.prepared?.recipientCharacterId, 'character'); reserve(benefit.prepared?.expectedOwnerCharacterId, 'character');
                }
            }
            for (const result of Object.values(quest?.rewardBenefitResults || {})) {
                reserve(result?.benefitId); reserve(result?.actorId, 'character'); reserve(result?.operation?.operationId);
                reserve(result?.display?.recipient?.id, 'character');
                reserve(result?.display?.provider?.id, result?.display?.provider?.kind === 'faction' ? 'faction' : 'character');
                reserve(result?.display?.favorId, 'favor'); reserve(result?.display?.technique?.id, 'technique'); reserve(result?.display?.technique?.disciplineId, 'discipline');
            }
            for (const reward of array(quest?.rewardLargeItems)) reserve(reward?.id);
            for (const delivery of Object.values(quest?.largeItemDeliveries || {})) {
                reserve(delivery?.id); reserve(delivery?.rewardId); reserve(delivery?.playerId, 'character'); reserve(delivery?.questId, 'quest');
                reserve(delivery?.locationId, 'location'); reserve(delivery?.result?.thingId, 'thing'); reserve(delivery?.result?.locationId, 'location'); reserve(delivery?.result?.regionId, 'region');
            }
        }
        for (const { record } of ownershipRecords(serialized)) Ownership.reserve(record.characterOwnership);
        for (const [, actor] of entries(serialized.players)) {
            for (const [id, grant] of entries(actor?.factionFavorGrants)) { reserve(id, 'favor'); reserve(grant.factionId, 'faction'); reserve(grant.questId, 'quest'); reserve(grant.benefitId); reserve(grant.operationId); }
            for (const [id, grant] of entries(actor?.individualFavorGrants)) { reserve(id, 'favor'); reserve(grant.providerCharacterId, 'character'); reserve(grant.questId, 'quest'); reserve(grant.benefitId); reserve(grant.operationId); }
        }
        for (const definition of array(serialized.individualFavors?.definitions)) { reserve(definition?.id, 'favor'); reserve(definition?.providerCharacterId, 'character'); }
        for (const row of array(serialized.favorGrants?.reservations)) { reserve(row?.favorId, 'favor'); reserve(row?.providerId, row?.providerKind === 'faction' ? 'faction' : 'character'); }
        for (const row of array(serialized.favorGrants?.receipts)) {
            reserve(row?.operationId); reserve(row?.command?.favorId, 'favor'); reserve(row?.command?.providerId, row?.command?.providerKind === 'faction' ? 'faction' : 'character'); reserve(row?.command?.beneficiaryCharacterId, 'character'); reserve(row?.command?.source?.questId, 'quest'); reserve(row?.command?.source?.benefitId);
        }
        for (const row of array(serialized.favorActivations?.activations)) {
            reserve(row?.operationId); reserve(row?.request?.actorId, 'character'); reserve(row?.result?.metadata?.favorId, 'favor'); reserve(row?.result?.metadata?.providerId, row?.result?.providerKind === 'faction' ? 'faction' : 'character'); reserve(row?.result?.metadata?.chargeReceipt?.operationId);
            reserve(row?.result?.metadata?.itemId, 'thing');
        }
        for (const row of array(serialized.itemCharges?.operations)) {
            reserve(row?.operationId); reserve(row?.request?.actorId, 'character'); reserve(row?.request?.itemId, 'thing'); reserve(row?.request?.ammoItemId, 'thing');
        }
        reserveReferences(serialized.techniques?.receipts); reserveReferences(serialized.favorGrants); reserveReferences(serialized.favorActivations);
        for (const entry of array(serialized.chatHistory)) {
            const delivery = entry?.type === 'quest-large-item-delivery' ? entry.metadata?.delivery || entry.delivery : null;
            if (delivery) {
                reserve(delivery.id); reserve(delivery.rewardId); reserve(delivery.questId, 'quest'); reserve(delivery.playerId, 'character');
                reserve(delivery.chatEntryId); reserve(delivery.parentId); reserveReferences(delivery);
                reserve(delivery.result?.deliveryId); reserve(delivery.result?.rewardId);
            }
            const activation = entry?.metadata?.favorActivationOperation;
            if (activation) {
                reserve(activation.operationId); reserve(activation.requestId); reserve(activation.playerId, 'character');
                reserve(activation.request?.providerId, activation.request?.providerKind === 'individual' ? 'character' : 'faction');
                reserve(activation.request?.fastTravelLocationId, 'location'); reserveReferences(activation.request); reserveReferences(activation.result);
            }
            const tool = entry?.metadata?.rewardToolOperation;
            if (tool) {
                reserve(tool.source?.playerId, 'character'); reserve(tool.source?.roundKey); reserveReferences(tool.command);
                if (['location', 'region'].includes(tool.command?.targetKind)) reserve(tool.command.targetId, tool.command.targetKind);
                if (['faction', 'individual'].includes(tool.command?.providerKind)) reserve(tool.command.providerId, tool.command.providerKind === 'faction' ? 'faction' : 'character');
            }
            const replay = entry?.metadata?.eventReplay;
            if (replay) {
                reserve(replay.playerId, 'character');
                for (const pass of array(replay.passes)) {
                    reserve(pass?.sourceEntryId); reserve(pass?.locationId, 'location');
                    for (const [, accepted] of entries(pass?.domainCommands)) for (const command of array(accepted?.commands)) {
                        reserveReferences(command);
                        if (['location', 'region'].includes(command?.targetKind)) reserve(command.targetId, command.targetKind);
                        if (['faction', 'individual'].includes(command?.providerKind)) reserve(command.providerId, command.providerKind === 'faction' ? 'faction' : 'character');
                    }
                }
            }
        }
    }
    static clear() { IndividualFavor.clear(); Grants.clear(); FavorService.clear(); Identity.clear(); }
    static installReservations(validated) { Identity.restore(validated.reservations); }
    static hydrate(validated, { factions, players } = {}) {
        IndividualFavor.hydrate(validated.individualFavors); Grants.hydrate(validated.favorGrants); FavorService.hydrate(validated.favorActivations);
        Identity.rebuild({ factions: factions?.values ? factions.values() : [], individualFavors: IndividualFavor.all(), reservations: Identity.snapshot() });
        return this.reconcile(players);
    }
    static reconcile(players) {
        const Faction = require('./Faction.js');
        const validIds = new Set([...Faction.getAll().flatMap(faction => faction.favors.map(favor => favor.id)), ...IndividualFavor.all().map(favor => favor.id)]);
        const counts = { factionFavorGrants: 0, individualFavorGrants: 0, favorUsage: 0 };
        for (const actor of players?.values ? players.values() : []) {
            for (const [id, grant] of Object.entries(actor.factionFavorGrants)) if (!Faction.getById(grant.factionId)?.getFavor(id) && actor.removeFactionFavorGrant(id)) counts.factionFavorGrants++;
            for (const [id, grant] of Object.entries(actor.individualFavorGrants)) if (IndividualFavor.get(id)?.providerCharacterId !== grant.providerCharacterId && actor.removeIndividualFavorGrant(id)) counts.individualFavorGrants++;
            for (const id of Object.keys(actor.getFavorUsageMap())) if (!validIds.has(id) && actor.removeFavorUsage(id)) counts.favorUsage++;
        }
        return counts;
    }
}
module.exports = RewardStatePersistence;
