'use strict';
const State=require('./CharacterOwnershipState.js');
const Xml=require('./FactionFavorXml.js');
const Reprocessor=require('./EventReprocessor.js');
function ownership(node) {
    const path=node.tagName,values=Xml.fields(node,['targetKind','targetId','recipientCharacterId','authority','reason','ownershipReceipt'],path);
    const result={command:path==='gainOwnership'?'gain':'transfer'};
    for (const key of ['targetKind','targetId','recipientCharacterId','authority','reason']) {const value=Xml.scalar(values[key],`${path}.${key}`);if (value) result[key]=value;}
    for (const key of ['targetKind','targetId','recipientCharacterId','reason']) State.text(result[key],`${path}.${key}`);
    if (!['location','region'].includes(result.targetKind)) throw new Error(`${path}.targetKind must be location or region; select an exact existing property.`);
    if (result.command==='transfer'&&!result.authority) throw new Error(`${path}.authority requires owner-consent, delegated-authority, adjudication or explicit-seizure supported by the source passage.`);
    if (result.command==='gain'&&result.authority) throw new Error(`${path}.authority belongs to transferOwnership; omit it for an unowned gain.`);
    if (values.ownershipReceipt) {const fields=Xml.fields(values.ownershipReceipt,['operationId','fingerprint'],`${path}.ownershipReceipt`);result.ownershipReceipt={operationId:State.text(Xml.scalar(fields.operationId,`${path}.ownershipReceipt.operationId`),`${path}.ownershipReceipt.operationId`),fingerprint:State.text(Xml.scalar(fields.fingerprint,`${path}.ownershipReceipt.fingerprint`),`${path}.ownershipReceipt.fingerprint`)};}
    return result;
}
function parseRaw(raw,kind) {
    if (!raw||['n/a','na','none','nothing'].includes(raw.trim().toLowerCase())) return [];
    const prefix=kind==='ownership'?'@ownership:':'@favorgrant:';
    if (raw.startsWith(prefix)) return raw.split(' | ').map(value=>JSON.parse(Buffer.from(value.trim().slice(prefix.length),'base64').toString('utf8')));
    const doc=require('./Utils.js').parseXmlDocumentStrict(raw),root=doc.documentElement;
    if (root.tagName!=='events'||root.attributes.length||Array.from(root.childNodes).some(node=>[3,4].includes(node.nodeType)&&node.nodeValue.trim())) throw new Error(`${kind} grouped events require a child-only events root.`);
    return Array.from(root.childNodes).filter(node=>node.nodeType===1).map(node=>{if (kind==='ownership') {if (!['gainOwnership','transferOwnership'].includes(node.tagName)) throw new Error('ownership_change accepts gainOwnership and transferOwnership only.');return ownership(node);}if (node.tagName!=='individualFavor') throw new Error('individual_favor accepts individualFavor only.');return Xml.parseGrantNode(node,{providerKind:'individual',event:true});});
}
function contextFor(context) {return {player:context.player||require('./Globals.js').currentPlayer,findActorById:id=>require('./Player.js').getById(id),findFactionById:id=>require('./Faction.js').getById(id)};}
function applyOwnership(entries,context={}) {
    const service=require('./Globals.js').characterOwnershipService;
    if (!service) throw new Error('Ownership events require the canonical character ownership service.');
    const identity=Reprocessor.getCurrentPassIdentity(),pass=Reprocessor.getCurrentPass();
    if (!identity||!pass) throw new Error('Ownership events require a saved source event pass before applying changes.');
    const scope=context.chargeEventScope||identity;
    const accepted=Reprocessor.acceptDomainCommands(`ownership:${State.fingerprint(scope)}`,entries,candidates=>service.prepareSequence(candidates.map((entry,index)=>{
        if (entry.ownershipReceipt) {const entity=service.resolveTarget(entry.targetKind,entry.targetId),receipt=service.read(entity).operations[entry.ownershipReceipt.operationId];if (!receipt||receipt.fingerprint!==entry.ownershipReceipt.fingerprint||receipt.targetId!==entry.targetId||receipt.targetKind!==entry.targetKind||receipt.afterOwnerCharacterId!==entry.recipientCharacterId) throw new Error('ownershipReceipt must match the exact committed property and recipient mutation.');return { ...entry,operationId:receipt.operationId,expectedOwnerCharacterId:receipt.beforeOwnerCharacterId,expectedRevision:receipt.beforeRevision,source:receipt.source};}
        const {reason,authority,...command}=entry;
        return {...command,operationId:`event-ownership:${State.fingerprint({scope,index})}`,source:{source:'event',reason,...(authority?{authority}:{}),entryId:identity.sourceEntryId,section:identity.eventSectionKind,passage:pass.textToCheck||pass.sourceContent}};
    })));
    context.ownershipChanges ||= [];
    for (const command of accepted) { require('./Globals.js').assertRewardGameplayCurrent?.();const result=service.commit(command);context.ownershipChanges.push(result);require('./Globals.js').emitToClient(null,'character_ownership_updated',{receipt:require('./RewardEventPresentation.js').safeOwnership(result)});require('./Globals.js').emitToClient(null,'chat_history_updated',{reason:'ownership_change',locationRefreshRequested:true,relationshipGraphRefreshRequested:true,ownershipRefreshRequested:true}); }
    return context.ownershipChanges;
}
function applyIndividualFavors(entries,context={}) {
    const identity=Reprocessor.getCurrentPassIdentity();if (!identity) throw new Error('Individual favor events require a saved source event pass.');
    const Grants=require('./IndividualFavorGrants.js'),deps=contextFor(context);
    const notificationReceipts=new Map();
    for (const [index,raw] of entries.entries()) if (raw.grantReceipt) {
        const receipt=Grants.getReceipt(raw.grantReceipt.operationId,raw.grantReceipt.requestFingerprint);
        if (!receipt||receipt.result.providerKind!=='individual'||receipt.result.providerId!==raw.providerCharacterId||receipt.result.favorId!==raw.existingFavor?.favorId||receipt.result.beneficiaryCharacterId!==(raw.beneficiaryCharacterId||deps.player?.id)) throw new Error('individualFavor.grantReceipt must identify the exact committed provider, favor, beneficiary and request fingerprint; use its existingFavor reference or omit the receipt for an independent grant.');
        notificationReceipts.set(index,receipt);
    }
    const scope=context.chargeEventScope||identity;
    const commands=Reprocessor.acceptDomainCommands(`individual-favors:${State.fingerprint(scope)}`,entries,candidates=>candidates.map((raw,index)=>{
        if (raw.grantReceipt) {
            return notificationReceipts.get(index).command;
        }
        return Grants.prepare(raw,{...deps,providerKind:'individual',operationId:`event-individual-favor:${State.fingerprint({scope,index})}`,source:{kind:'event',...identity,reason:raw.reason}});
    }));
    context.individualFavorChanges ||= [];
    for (const [index,command] of commands.entries()) {
        if (entries[index].grantReceipt) {
            const receipt=notificationReceipts.get(index);
            if (command.operationId!==receipt.operationId||command.requestFingerprint!==receipt.requestFingerprint) throw new Error('Saved individual favor notification differs from its exact authoritative grant receipt; restore the accepted source command.');
            continue;
        }
        require('./Globals.js').assertRewardGameplayCurrent?.();
        const result=Grants.commit(command,deps);context.individualFavorChanges.push(result);
        require('./Globals.js').emitToClient(null,'factions_updated',{reason:'individual_favor_granted',providerKind:'individual',providerId:result.providerId,actorIds:[result.beneficiaryCharacterId]});
    }
    return context.individualFavorChanges;
}
module.exports={parseOwnership:ownership,parseRaw,applyOwnership,applyIndividualFavors};
