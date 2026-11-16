'use strict';
const State=require('./CharacterOwnershipState.js');
const Ids=require('./RewardIdAllocator.js');
/** Accepted source commands are saved metadata; domain services remain mutation/replay authority. */
class RewardToolOperations {
    static validateSaved(value) {
        const path='metadata.rewardToolOperation';
        State.keys(value,['version','key','source','requestFingerprint','command'],path);
        if (value.version!==1) throw new Error(`${path}.version must be 1.`);
        State.keys(value.source,['playerId','toolName','toolCallId','roundKey'],`${path}.source`);
        const source={};
        for (const key of ['playerId','toolName','toolCallId','roundKey']) source[key]=State.text(value.source[key],`${path}.source.${key}`);
        if (State.fingerprint(source)!==value.key) throw new Error(`${path}.key does not match its immutable native tool source.`);
        if (typeof value.requestFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(value.requestFingerprint)) throw new Error(`${path}.requestFingerprint must retain the original exact request fingerprint.`);
        const ownershipTools=['changeCharacterOwnership','createRegionStub:ownership','createLocationStub:ownership','createExit:ownership'];
        let command;
        if (ownershipTools.includes(source.toolName)) {
            command=new (require('./CharacterOwnershipService.js'))().validatePrepared(value.command);
            if (!['gain','transfer'].includes(command.command)) throw new Error(`${path}.command cannot release ownership through a narrative tool.`);
            if (source.toolName!=='changeCharacterOwnership'&&command.command!=='gain') throw new Error(`${path}.command must be an initial checked gain for an ownership seed.`);
        } else if (source.toolName==='grantIndividualFavor') {
            command=require('./IndividualFavorGrants.js').normalizeCommand(value.command);
            if (command.providerKind!=='individual') throw new Error(`${path}.command.providerKind must be individual for grantIndividualFavor.`);
            State.keys(command.source,['kind','reason','entryId','section','passage','providerName'],`${path}.command.source`);
            if (command.source.kind!=='tool') throw new Error(`${path}.command.source.kind must retain the accepted native tool identity.`);
        } else throw new Error(`${path}.source.toolName is not a supported native reward command source.`);
        State.text(command.operationId,`${path}.command.operationId`);
        State.text(command.source.entryId,`${path}.command.source.entryId`);
        State.text(command.source.passage,`${path}.command.source.passage`);
        if (command.source.section!==`tool:${source.toolName}`) throw new Error(`${path}.command.source.section must match its exact native tool source.`);
        return {version:1,key:value.key,source,requestFingerprint:value.requestFingerprint,command};
    }
    constructor({getHistory,getPlayer,appendEntry,assertCurrent}={}) {
        for (const [name,callback] of Object.entries({getHistory,getPlayer,appendEntry,assertCurrent})) if (typeof callback!=='function') throw new TypeError(`RewardToolOperations requires ${name}().`);
        Object.assign(this,{getHistory,getPlayer,appendEntry,assertCurrent});
    }
    accept({toolName,toolCallId,roundKey,request,sourceText,category},prepare) {
        this.assertCurrent();
        const player=this.getPlayer();
        if (!player?.id) throw new Error('Reward mutation tool requires the canonical current player.');
        const source={playerId:player.id,toolName:State.text(toolName,'reward tool.name'),toolCallId:State.text(toolCallId,'reward tool.callId'),roundKey:State.text(roundKey,'reward tool.sourceRound')};
        const key=State.fingerprint(source),fingerprint=State.fingerprint(request);
        const history=this.getHistory();
        if (!Array.isArray(history)) throw new Error('Reward mutation tool requires canonical saved history.');
        const matches=history.filter(entry=>entry?.metadata?.rewardToolOperation?.key===key);
        if (matches.length>1) throw new Error(`Reward tool source ${source.toolName}/${source.toolCallId} has duplicate accepted command rows.`);
        if (matches.length) {
            const saved=RewardToolOperations.validateSaved(matches[0].metadata.rewardToolOperation);
            if (saved.version!==1||saved.requestFingerprint!==fingerprint||State.fingerprint(saved.source)!==key||!saved.command) throw new Error('This accepted reward tool source has different input or malformed preparation; retain its original exact request/command.');
            return State.clone(saved.command);
        }
        const original=history.find(entry=>entry?.role==='user'&&(entry.id===roundKey||entry.metadata?.requestId===roundKey));
        const passage=State.text(original?.content||sourceText,'reward tool.sourcePassage');
        const operationId=Ids.allocate(category);
        const command=prepare({operationId,source:{entryId:original?.id||`tool-source:${key}`,section:`tool:${source.toolName}`,passage}});
        if (!command||typeof command!=='object'||command.then) throw new Error('Reward tool preparation must synchronously return a validated native command before mutation.');
        this.assertCurrent();
        const accepted=RewardToolOperations.validateSaved({version:1,key,source,requestFingerprint:fingerprint,command:State.clone(command)});
        const entry=this.appendEntry({role:'system',type:'reward-tool-operation',content:'',parentId:original?.id||null,metadata:{hiddenFromClient:true,excludeFromBaseContextHistory:true,rewardToolOperation:accepted}});
        if (!entry?.id) throw new Error('Reward tool accepted command was not saved to an exact native history entry; mutation was stopped.');
        return State.clone(command);
    }
}
module.exports=RewardToolOperations;
