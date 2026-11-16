'use strict';
const State=require('./CharacterOwnershipState.js');
const Property=require('./QuestPropertyRewards.js');
const Large=require('./QuestLargeItemRewardService.js');
const Ids=require('./RewardIdAllocator.js');
function register(scope,{withMutation}={}) {
    if (typeof withMutation!=='function') throw new Error('QuestRewardApi requires the shared gameplay admission wrapper.');
    const {app,characterOwnershipService:ownership,questLargeItemRewardService:large}=scope;
    if (!ownership||!large) throw new Error('QuestRewardApi requires canonical ownership and large-item services.');
    const player=()=>{ if (!scope.currentPlayer) throw Object.assign(new Error('No current player is loaded.'),{status:404}); return scope.currentPlayer; };
    const fail=(res,error)=>res.status(error.status||(['GAMEPLAY_BUSY','QUEST_LARGE_ITEM_DELIVERY_REQUIRED','QUEST_LARGE_ITEM_DELIVERY_STALE_SELECTION','QUEST_LARGE_ITEM_DELIVERY_ALREADY_RESOLVED','STALE_GAMEPLAY_OPERATION'].includes(error.code)?409:400)).json({success:false,code:error.code,error:error.message,stack:error.stack,...(error.choices?{choices:error.choices}:{}),...(error.result?{delivery:error.result}:{})});
    const route=fn=>async(req,res)=>{try{return await fn(req,res);}catch(error){return fail(res,error);}};
    const changed=payload=>scope.Globals?scope.Globals.emitToClient(null,'character_ownership_updated',payload):require('./Globals.js').emitToClient(null,'character_ownership_updated',payload);
    const publicOwner=entity=>require('./CharacterOwnershipPresentation.js').ownership(entity,{findCharacter:ownership.getCharacter});
    const properties=()=>[...ownership.listLocations().map(entity=>({kind:'location',entity})),...ownership.listRegions().map(entity=>({kind:'region',entity})),...(scope.pendingRegionStubs instanceof Map?[...scope.pendingRegionStubs.entries()].filter(([id])=>!ownership.getRegion(id)).map(([id,entity])=>({kind:'region',entity:{...entity,id,isStub:true}})):[])].map(({kind,entity})=>({kind,id:entity.id,name:entity.name||entity.regionName||entity.id,isStub:Boolean(entity.isStub),regionId:entity.regionId||null,owner:publicOwner(entity)}));
    const characters=()=>[...scope.players.values()].map(actor=>({id:actor.id,name:actor.name,isNPC:Boolean(actor.isNPC),isDead:Boolean(actor.isDead)}));
    const pending=()=>large.pendingGateDetails(player());
    scope.assertNoPendingLargeItemDelivery=()=>{const details=pending();if (details) {const error=new Error(details.message);Object.assign(error,details,{status:409});throw error;}};
    let reconciliationCache=null;
    scope.markLargeItemDeliveryChatDirty=()=>large.markChatHistoryChanged();
    scope.detachTerminalLargeItemDeliveryChatEntries=deletedIds=>large.detachTerminalChatEntries(deletedIds,{player:player()});
    scope.forgetQuestLargeItemDeliveries=quest=>large.forgetQuest(quest,{player:player()});
    scope.reconcileLargeItemDeliveryChat=()=>{
        const actor=player(),history=scope.chatHistory;
        if (reconciliationCache?.player===actor&&reconciliationCache.history===history&&reconciliationCache.revision===large.chatRevision) return State.clone(reconciliationCache.result);
        const previousLength=history.length;
        const result=large.reconcileChat({player:actor,entries:history,createEntry:payload=>scope.pushChatEntry({role:'assistant',type:'quest-large-item-delivery',deliveryId:payload.deliveryId,content:`${payload.delivery.reward.name} is available for delivery.`,parentId:payload.parentId,locationId:payload.locationId,metadata:{excludeFromPrompt:true,excludeFromBaseContextHistory:true,deliveryId:payload.deliveryId,delivery:payload.delivery}})});
        reconciliationCache={player:actor,history,revision:large.chatRevision,result:State.clone(result)};
        if (history.length!==previousLength) require('./Globals.js').emitToClient(null,'chat_history_updated',{reason:'quest_large_item_delivery_pending'});
        return result;
    };
    const preparedBenefits=new Map(),preparedLargeItems=new Map();
    let preparationGeneration=large.getRuntimeGeneration();
    const resetPreparedStagesForRuntime=()=>{
        const generation=large.getRuntimeGeneration();
        if (generation!==preparationGeneration) {preparedBenefits.clear();preparedLargeItems.clear();preparationGeneration=generation;}
        return generation;
    };
    const same=(a,b)=>State.fingerprint(a)===State.fingerprint(b);
    function resolvePrepared(entry,quest,largeItem=false) {
        resetPreparedStagesForRuntime();
        State.object(entry,largeItem?'rewardLargeItems entry':'rewardBenefits entry');
        const canonical=(largeItem?quest.rewardLargeItems:quest.rewardBenefits).find(value=>value.id===entry.id);
        const preview=require('./QuestRewardPreview.js');
        if (canonical) {
            if (entry.prepared!==undefined && same(entry,canonical)) return State.clone(canonical);
            if (entry.prepared===undefined) {
                const visible=largeItem?preview.largeItem(canonical):preview.benefit(canonical);
                for (const [key,value] of Object.entries(entry)) {
                    if (['label','description','sourceLocationName','destinationLocationName'].includes(key)&&!largeItem) continue;
                    if (!Object.hasOwn(visible,key)||!same(value,visible[key])) throw new Error(`Quest reward ${entry.id}.${key} changes its prepared promise; explicitly prepare the edited reward before saving.`);
                }
                return {...State.clone(canonical),...(!largeItem&&Object.hasOwn(entry,'label')?{label:entry.label}:{}),...(!largeItem&&Object.hasOwn(entry,'description')?{description:entry.description}:{})};
            }
        }
        if (!largeItem && ['party-member','knowledge'].includes(entry.type)) return State.clone(entry);
        const staged=(largeItem?preparedLargeItems:preparedBenefits).get(entry.id);
        if (!staged||staged.generation!==large.getRuntimeGeneration()||!same(staged.entry,entry)) throw new Error(`Quest reward ${entry.id||'missing ID'} must exactly match a server-prepared reward from this runtime; prepare changed content before saving.`);
        return State.clone(staged.entry);
    }
    scope.resolveQuestRewardBenefitsInput=(entries,quest)=>{if (!Array.isArray(entries)) throw new Error('rewardBenefits must be an array.');return entries.map(entry=>resolvePrepared(entry,quest));};
    scope.resolveQuestRewardLargeItemsInput=(entries,quest)=>{if (!Array.isArray(entries)) throw new Error('rewardLargeItems must be an array.');return entries.map(entry=>resolvePrepared(entry,quest,true));};
    const globals=require('./Globals.js'); globals.reconcileLargeItemDeliveryChat=scope.reconcileLargeItemDeliveryChat;
    globals.assertNoPendingLargeItemDelivery=scope.assertNoPendingLargeItemDelivery;
    const broadcast=record=>{ const row=scope.chatHistory.find(entry=>entry.id===record.chatEntryId); if (row) {row.metadata={...row.metadata,delivery:record};row.content=record.result?.display.summary||`${record.reward.name} is available for delivery.`;} globals.emitToClient(null,'quest_large_item_delivery_updated',{delivery:record,chatEntry:row||null}); };
    app.get('/api/quests/large-item-deliveries',route((_req,res)=>res.json({success:true,deliveries:[...large.index].filter(([,v])=>v.player===player()).map(([id])=>large.get(id,player())),pending:large.listPending(player())})));
    app.get('/api/quests/large-item-deliveries/:id/regions',route((req,res)=>res.json({success:true,...large.getRegionOptions(req.params.id,player())})));
    app.get('/api/quests/large-item-deliveries/:id/locations',route((req,res)=>res.json({success:true,...large.getLocationOptions(req.params.id,player(),req.query.regionId)})));
    app.post('/api/quests/large-item-deliveries/:id/decide',withMutation(route((req,res)=>{
        const body=req.body||{};
        State.keys(body,['decision','revision','runtimeGeneration','regionId','locationId','optionsToken','clientId'],'delivery decision');
        scope.assertRewardGameplayCurrent();
        const delivery=large.decide({deliveryId:req.params.id,player:player(),...body});broadcast(delivery);
        globals.emitToClient(null,'quests_updated',{reason:'large_item_decision',questId:delivery.questId});
        if (delivery.status==='delivered') globals.emitToClient(null,'location_updated',{locationId:delivery.result.locationId});
        res.json({success:true,delivery});
    }),{allowPending:true,decision:true}));
    app.get('/api/character-ownership/options',route((_req,res)=>res.json({success:true,characters:characters(),properties:properties()})));
    app.get('/api/character-ownership/:kind/:id',route((req,res)=>res.json({success:true,ownership:publicOwner(ownership.resolveTarget(req.params.kind,req.params.id))})));
    app.get('/api/characters/:id/owned-properties',route((req,res)=>res.json({success:true,properties:ownership.queryOwned(req.params.id)})));
    app.post('/api/character-ownership/:kind/:id',withMutation(route((req,res)=>{
        const body=req.body||{};State.keys(body,['command','recipientCharacterId','expectedRevision','expectedOwnerCharacterId','reason'],'ownership edit');
        if (!Object.hasOwn(body,'expectedOwnerCharacterId')) throw new Error('ownership edit.expectedOwnerCharacterId is required; submit the inspected owner ID or null.');
        State.revision(body.expectedRevision,'ownership edit.expectedRevision');
        const command=ownership.prepare(body.command,{targetKind:req.params.kind,targetId:req.params.id,recipientCharacterId:body.recipientCharacterId,expectedRevision:body.expectedRevision,expectedOwnerCharacterId:body.expectedOwnerCharacterId,source:{source:'admin',authority:'administrative',reason:State.text(body.reason,'ownership edit.reason'),worldMinutes:globals.getTotalWorldMinutes()}});
        scope.assertRewardGameplayCurrent();const receipt=require('./RewardEventPresentation.js').safeOwnership(ownership.commit(command)),projection=publicOwner(ownership.resolveTarget(req.params.kind,req.params.id));changed({receipt,ownership:projection});res.json({success:true,ownership:projection,receipt});
    })));
    app.get('/api/quests/reward-benefit-options',route((_req,res)=>{
        const actor=player(),service=require('./TechniqueService.js');
        const techniques=service.getDefinitions().map(def=>{const learned=actor.techniques.find(row=>row.techniqueId===def.id);const discipline=service.getDiscipline(def.disciplineId);return {id:def.id,name:def.name,disciplineId:def.disciplineId,disciplineName:discipline?.name||def.disciplineId,known:Boolean(learned),learnable:true,...(learned?{upgrade:{managed:Boolean(learned.mechanics.balance),steps:Object.entries({...learned.mechanics.balance?.policy?.snapshot?.improvementSteps,...learned.mechanics.balance?.policy?.snapshot?.statusImprovementSteps}).map(([id,value])=>({id,...value})),effects:learned.mechanics.effects.map(effect=>({id:effect.id,kind:effect.kind,amount:effect.amount})),costs:learned.mechanics.costs.map((cost,costIndex)=>({costIndex,...cost}))}}:{})};});
        const routeKnowledge=[];
        for (const source of ownership.listLocations()) if (!source.isStub&&typeof source.getAvailableDirections==='function') for (const direction of source.getAvailableDirections()) {const exit=source.getExit(direction);if (exit?.hiddenFromPlayer!==true) continue;const target=ownership.getLocation(exit.destination);if (!target) throw new Error(`Hidden route ${exit.id} references missing destination ${exit.destination}.`);routeKnowledge.push({sourceLocationId:source.id,sourceLocationName:source.name,targetId:exit.id,direction,destinationLocationId:target.id,destinationLocationName:target.name,label:String(exit.name||exit.description||`${source.name} to ${target.name}`).trim()});}
        res.json({success:true,routeKnowledge,techniques,factions:[...scope.factions.values()].map(faction=>({id:faction.id,name:faction.name,favors:faction.favors})),individualProviders:characters().map(actor=>({...actor,favors:require('./IndividualFavor.js').forProvider(actor.id)})),properties:properties(),recipients:characters()});
    }));
    app.post('/api/quests/reward-benefits/prepare',withMutation(route((req,res)=>{
        const raw=State.clone(req.body),actor=player();State.object(raw,'reward benefit proposal');let benefit;
        if (raw.type==='property') {const {authority,reason,...entry}=raw;entry.id ||= Ids.allocate('quest_reward_benefit');benefit=Property.prepareEntry(entry,{player:actor,ownershipService:ownership,ownershipSource:{source:'quest',reason:reason||entry.description||entry.label||'Quest property commitment',...(authority?{authority}:{})}});}
        else if (['faction-favor','individual-favor'].includes(raw.type)) {const {type,...entry}=raw;benefit=require(type==='faction-favor'?'./QuestFactionFavorRewards.js':'./QuestIndividualFavorRewards.js').prepare(entry,{player:actor,findActorById:ownership.getCharacter,findFactionById:id=>scope.factions.get(id)||null,source:{...(entry.reason?{reason:entry.reason}:type==='faction-favor'?{reason:entry.description||'Quest favor commitment'}:{})}});}
        else if (['technique-learn','technique-upgrade'].includes(raw.type)) {if (raw.disciplineXml!==undefined) {if (raw.type!=='technique-learn') throw new Error('disciplineXml belongs only to a new technique learning reward.');const doc=scope.Utils.parseXmlDocumentStrict(raw.disciplineXml);const group=require('./TechniqueXml.js').parseTechniqueDisciplineGroupXml(doc.documentElement,{maxTechniques:1});delete raw.disciplineXml;Object.assign(raw,group.techniques[0]);}benefit=require('./QuestTechniqueRewards.js').prepare(raw,{player:actor});}
        else throw new Error('Prepare supports technique-learn, technique-upgrade, faction-favor, individual-favor and property.');
        const handler=require('./QuestRewardBenefitRegistry.js').questRewardBenefitRegistry.get(benefit.type);
        const preview=benefit.type==='property'?Property.preview(benefit):benefit.type.startsWith('technique-')?require('./QuestTechniqueRewards.js').preview(benefit):require(benefit.type==='faction-favor'?'./QuestFactionFavorRewards.js':'./QuestIndividualFavorRewards.js').preview(benefit);
        handler.validate(benefit,{player:actor,findActorById:ownership.getCharacter,findFactionById:id=>scope.factions.get(id)||null,findLocationById:ownership.getLocation,ownershipService:ownership});scope.assertRewardGameplayCurrent();preparedBenefits.set(benefit.id,{generation:resetPreparedStagesForRuntime(),entry:State.clone(benefit)});res.json({success:true,benefit,preview});
    })));
    app.post('/api/quests/large-item-rewards/prepare',withMutation(route(async(req,res)=>{
        State.keys(req.body,['seed'],'large-item preparation');const reward=await large.prepareReward(req.body.seed,{player:player()});scope.assertRewardGameplayCurrent();preparedLargeItems.set(reward.id,{generation:resetPreparedStagesForRuntime(),entry:State.clone(reward)});res.json({success:true,reward,preview:Large.previewReward(reward)});
    })));
    return {pending,reconcile:scope.reconcileLargeItemDeliveryChat,broadcast};
}
module.exports={register};
