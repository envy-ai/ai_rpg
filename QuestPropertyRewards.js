'use strict';
const State = require('./CharacterOwnershipState.js');
const Ownership = require('./CharacterOwnershipService.js');
const Results = require('./QuestRewardResults.js');
function normalizeEntry(entry, context = {}) {
    State.keys(entry,['id','type','subtype','targetId','recipientCharacterId','label','description','prepared'],'property reward');
    if (entry.type !== 'property') throw new Error('property reward.type must be property.');
    if (!['location','region'].includes(entry.subtype)) throw new Error('property reward.subtype must be location or region; vehicles use their native type.');
    const suppliedRecipient=entry.recipientCharacterId;
    const omitRecipient=suppliedRecipient===undefined||suppliedRecipient===null||(typeof suppliedRecipient==='string'&&!suppliedRecipient.trim());
    const result={id:State.text(entry.id,'property reward.id'),type:'property',subtype:entry.subtype,targetId:State.text(entry.targetId,'property reward.targetId'),recipientCharacterId:State.text(omitRecipient?(context.player?.id||context.actor?.id):suppliedRecipient,'property reward.recipientCharacterId')};
    for (const key of ['label','description']) if (entry[key] !== undefined && entry[key] !== null && !(typeof entry[key] === 'string' && !entry[key].trim())) result[key]=State.text(entry[key],`property reward.${key}`);
    if (entry.prepared !== undefined) { result.prepared=(context.ownershipService||new Ownership()).validatePrepared(entry.prepared); if (result.prepared.targetKind!==result.subtype||result.prepared.targetId!==result.targetId||result.prepared.recipientCharacterId!==result.recipientCharacterId) throw new Error('property reward.prepared does not match its target and recipient; explicitly reprepare changed terms.'); if (result.prepared.command==='release') throw new Error('property reward.prepared must grant or transfer ownership, not release it.'); }
    return result;
}
function prepareEntry(entry, context = {}) {
    const service=context.ownershipService||new Ownership();
    const normalized=normalizeEntry(entry,context);
    if (normalized.prepared) return normalized;
    const target=service.resolveTarget(normalized.subtype,normalized.targetId), state=service.read(target);
    const source=State.source(context.ownershipSource || {source:'quest',reason:normalized.description||normalized.label||'Quest property reward',...(context.authority?{authority:context.authority}:{})});
    const questId=context.quest?.id||context.questId;
    if (questId) source.questId=questId;
    source.benefitId=normalized.id;
    const operationId=context.operationId || (questId ? `quest:${questId}:benefit:${normalized.id}:ownership` : undefined);
    const command=state.ownerCharacterId===null?'gain':'transfer';
    normalized.prepared=service.prepare(command,{targetKind:normalized.subtype,targetId:normalized.targetId,recipientCharacterId:normalized.recipientCharacterId,source,operationId});
    return normalized;
}
function preview(entry) { const value=normalizeEntry(entry); return {id:value.id,type:value.type,subtype:value.subtype,targetId:value.targetId,recipientCharacterId:value.recipientCharacterId,label:value.label||'Property ownership',description:value.description||'Direct character ownership of the named property.'}; }
function createHandler({ownershipService = new Ownership()} = {}) {
    const service=ownershipService;
    function normalize(entry,context={}) { return normalizeEntry(entry,{...context,ownershipService:service}); }
    function operation(entry,context={}) { const value=normalize(entry,context); if (!value.prepared) throw new Error(`property reward ${value.id}.prepared is required; prepare and confirm its exact gain/transfer terms before offering the quest.`); return value.prepared; }
    function saved(entry,context={}) { if (!context.quest) return null; const result=Results.get(context.quest,entry.id); if (!result) return null; const p=operation(entry,context); return Results.normalize(result,{questId:context.quest.id,benefitId:entry.id,type:'property',actorId:context.player?.id||context.actor?.id||result.actorId,requestFingerprint:p.fingerprint}); }
    function projection(entry,receipt,context) { const actor=context.player||context.actor; const quest=context.quest; if (!actor?.id||!quest?.id) throw new Error('property reward application requires canonical player and quest context.'); const recipient=receipt.afterOwnerIdentity; return Results.normalize({version:1,benefitId:entry.id,type:'property',questId:quest.id,actorId:actor.id,requestFingerprint:entry.prepared.fingerprint,operation:{domain:'character-ownership',operationId:receipt.operationId},outcome:receipt.outcome,display:{label:entry.label||receipt.targetName,summary:`${recipient.name} ${receipt.outcome==='already-satisfied'?'already owns':'received ownership of'} ${receipt.targetName}.`,domainOutcome:receipt.outcome==='already-satisfied'?'already-owned':'ownership-granted',property:{kind:receipt.targetKind,id:receipt.targetId,name:receipt.targetName},recipient:{id:receipt.afterOwnerCharacterId,name:recipient.name},refresh:{properties:true,regionMap:true,worldMap:true,actorIds:[receipt.beforeOwnerCharacterId,receipt.afterOwnerCharacterId].filter(Boolean),[receipt.targetKind==='location'?'locationIds':'regionIds']:[receipt.targetId]}}}); }
    function repair(entry,context) { const existing=saved(entry,context); if (existing) return existing; const receipt=service.getOperationReceipt(operation(entry,context)); if (!receipt) return null; const record=projection(entry,receipt,context); if (context.quest) Results.set(context.quest,record); return record; }
    return {
        normalize,
        validate(entry,context={}) { if (saved(entry,context)) return; const p=operation(entry,context); if (service.getOperationReceipt(p)) return; const entity=service.resolveTarget(p.targetKind,p.targetId); service.recipient(p.recipientCharacterId); service.validatePreconditions(p,service.read(entity)); },
        isSatisfied(entry,context={}) { return Boolean(repair(entry,context)); },
        apply(entry,context={}) { const normalized=normalize(entry,context), previous=repair(normalized,context); if (previous) return previous; const p=operation(normalized,context); const before=State.clone(context.quest.rewardBenefitResults); let record; service.commit(p,{writeResult:receipt=>{record=projection(normalized,receipt,context);Results.set(context.quest,record);},restoreResult:()=>{context.quest.rewardBenefitResults=before;}}); return record; },
        summarize(entry,result={},context={}) { const record=repair(entry,context) || (result?.version===1?Results.normalize(result):null); if (!record) throw new Error(`property reward ${entry.id} has no committed fulfillment receipt.`); return State.clone(record.display); }
    };
}
module.exports={normalizeEntry,prepareEntry,preview,createHandler};
