'use strict';
const State = require('./CharacterOwnershipState.js');
const Ids = require('./RewardIdAllocator.js');
const clone=State.clone;
function optional(value,path) { return value===undefined||value===null||(typeof value==='string'&&!value.trim())?null:State.text(value,path); }
function timestamp(value,path) { const result=State.text(value,path); if (!Number.isFinite(Date.parse(result))) throw new Error(`${path} must be an ISO timestamp.`); return result; }
function mutation(options={}) { return options.thingMutationService || new (require('./ThingMutationService.js'))(); }
function preparedDefinition(value, options={}) {
    State.object(value,'rewardLargeItems.prepared');
    if ((value.thingType||value.itemOrScenery)!=='scenery') throw new Error('rewardLargeItems.prepared.thingType must be scenery; portable rewards belong in rewardItems.');
    if (value.id || value.createdAt || value.lastUpdated) throw new Error('rewardLargeItems.prepared must be detached; omit Thing IDs and timestamps.');
    if (value.count!==undefined && value.count!==1) throw new Error('rewardLargeItems.prepared.count must be 1; use separate reward entries for separate objects.');
    if (!Number.isFinite(value.level)||value.level<1) throw new Error('rewardLargeItems.prepared.level must be the frozen positive absolute level captured during authoring; prepare the definition before offering it.');
    if (value.containedThingIds?.length) throw new Error('rewardLargeItems.prepared.containedThingIds must be empty; retain pending containerContents seeds instead.');
    const service=mutation(options);
    const data=clone(value);
    if (data.itemOrScenery) { data.thingType=data.itemOrScenery; delete data.itemOrScenery; }
    // Native persisted fields plus registered extension fields only. Metadata retains native scaling/seeds.
    const fields=service.fields?.getFields?.()||[];
    const allowed=new Set([...fields.map(f=>f.fieldName),'flags','metadata','previouslyHarvestedItems','lastHarvested','causeStatusEffect','causeStatusEffects']);
    if (fields.length) for (const key of Object.keys(data)) if (!allowed.has(key)) throw new Error(`rewardLargeItems.prepared.${key} is unsupported; use a native Thing field or registered mod field.`);
    const candidate=service.prepareCreate({...data,count:1},{constraints:{thingType:'scenery',count:1}}).candidate;
    if (candidate.thingType!=='scenery'||candidate.count!==1) throw new Error('rewardLargeItems.prepared must describe exactly one scenery object.');
    const result=clone(candidate.toJSON());
    for (const key of ['id','createdAt','lastUpdated']) delete result[key];
    // Prevent latent inventory/container attachment from being smuggled into a promise.
    for (const key of ['ownerId','ownerID','owner_id','owner','playerId','inventoryOwnerId','containerId','containerID','container_id','locationId','locationID','location_id']) if (result.metadata?.[key]!==undefined) throw new Error(`rewardLargeItems.prepared.metadata.${key} must be omitted; delivery chooses placement explicitly.`);
    return result;
}
function normalizeRewardLargeItems(value, options={}) {
    if (value===undefined) return [];
    if (!Array.isArray(value)) throw new TypeError('rewardLargeItems must be an array; omit the legacy field for no rewards.');
    const ids=new Set();
    for (const entry of value) if (entry?.id!==undefined) { const id=State.text(entry.id,'rewardLargeItems.id'); if (ids.has(id)) throw new Error(`rewardLargeItems.id ${id} is duplicated; separate objects need separate reward identities.`); ids.add(id); Ids.reserve(id); }
    const normalized=value.map((entry,index)=>{ const path=`rewardLargeItems[${index}]`; State.keys(entry,['id','name','description','prepared','count'],path); if (entry.count!==undefined&&entry.count!==1) throw new Error(`${path}.count must be 1; use one entry per object.`); const prepared=preparedDefinition(entry.prepared,options); const name=State.text(entry.name,`${path}.name`), description=State.text(entry.description,`${path}.description`); if (prepared.name!==name) throw new Error(`${path}.prepared.name must match the promised name; explicitly reprepare changed definitions.`); return {id:entry.id?entry.id.trim():null,name,description,prepared}; });
    for (const entry of normalized) if (!entry.id) { if (options.allocateIds===false) throw new Error('rewardLargeItems.id is required for hydration; preserve the saved reward identity.'); entry.id=Ids.allocate('quest_large_item_reward'); }
    return normalized;
}
function normalizeDeliveries(value,{questId,rewardLargeItems}={}) {
    if (value===undefined) return {};
    State.object(value,'largeItemDeliveries'); const result={}, ids=new Set();
    for (const [rewardId,record] of Object.entries(value)) {
        const path=`largeItemDeliveries.${rewardId}`;
        State.keys(record,['version','id','playerId','questId','rewardId','definitionFingerprint','chatEntryId','parentId','locationId','createdAt','revision','status','result'],path);
        if (record.version!==1) throw new Error(`${path}.version must be 1.`);
        const normalized={version:1};
        for (const key of ['id','playerId','questId','rewardId','definitionFingerprint']) normalized[key]=State.text(record[key],`${path}.${key}`);
        if (normalized.rewardId!==rewardId || (questId&&normalized.questId!==questId)) throw new Error(`${path} does not match its canonical quest/reward identity.`);
        if (ids.has(normalized.id)) throw new Error(`${path}.id duplicates another delivery identity.`); ids.add(normalized.id); Ids.reserve(normalized.id); Ids.reserve(rewardId);
        for (const key of ['chatEntryId','parentId','locationId']) normalized[key]=optional(record[key],`${path}.${key}`);
        normalized.createdAt=timestamp(record.createdAt,`${path}.createdAt`); normalized.revision=State.revision(record.revision,`${path}.revision`);
        if (!['pending','delivered','declined'].includes(record.status)) throw new Error(`${path}.status must be pending, delivered or declined.`); normalized.status=record.status;
        if (record.status==='pending') { if (record.result!==null||record.revision!==0) throw new Error(`${path} pending records require result:null and revision:0.`); normalized.result=null; }
        else {
            const r=record.result; State.keys(r,['decision','deliveryId','playerId','questId','rewardId','definitionFingerprint','regionId','locationId','thingId','display','resolvedAt','resolvedByClientId'],`${path}.result`);
            normalized.result={};
            if (r.decision!==record.status || record.revision!==1) throw new Error(`${path}.result must match its terminal status and revision 1.`);
            normalized.result.decision=r.decision;
            for (const key of ['deliveryId','playerId','questId','rewardId','definitionFingerprint']) { const expected=key==='deliveryId'?record.id:record[key]; normalized.result[key]=State.text(r[key],`${path}.result.${key}`); if (r[key]!==expected) throw new Error(`${path}.result.${key} does not match its immutable entitlement.`); }
            for (const key of ['regionId','locationId','thingId']) normalized.result[key]=optional(r[key],`${path}.result.${key}`);
            if (r.decision==='delivered'&&['regionId','locationId','thingId'].some(k=>!normalized.result[k])) throw new Error(`${path}.result requires exact regionId, locationId and thingId for delivery.`);
            if (r.decision==='declined'&&['regionId','locationId','thingId'].some(k=>normalized.result[k]!==null)) throw new Error(`${path}.result declined decisions cannot name a destination or Thing.`);
            State.keys(r.display,['name','description','rarity','level','capabilities','regionName','locationName','summary'],`${path}.result.display`);
            normalized.result.display=clone(r.display);
            for (const key of ['name','description','rarity','summary']) State.text(r.display[key],`${path}.result.display.${key}`);
            if (!Number.isFinite(r.display.level)||r.display.level<1) throw new Error(`${path}.result.display.level must be the promised positive level.`);
            if (!Array.isArray(r.display.capabilities)||r.display.capabilities.some(v=>typeof v!=='string'||!v.trim())) throw new Error(`${path}.result.display.capabilities must list native capability names.`);
            for (const key of ['regionName','locationName']) { const label=optional(r.display[key],`${path}.result.display.${key}`); normalized.result.display[key]=label; if ((r.decision==='delivered')!==(label!==null)) throw new Error(`${path}.result.display.${key} is required only for delivered rewards.`); }
            normalized.result.resolvedAt=timestamp(r.resolvedAt,`${path}.result.resolvedAt`); normalized.result.resolvedByClientId=optional(r.resolvedByClientId,`${path}.result.resolvedByClientId`);
        }
        if (rewardLargeItems) { const reward=rewardLargeItems.find(r=>r.id===rewardId); if (!reward) throw new Error(`${path} has no reward definition; retain all entitled rewards.`); if (State.fingerprint(reward.prepared)!==normalized.definitionFingerprint) throw new Error(`${path}.definitionFingerprint differs from its promised definition; retain the original reward.`); }
        Object.defineProperty(result,rewardId,{value:normalized,enumerable:true,writable:true,configurable:true});
    }
    return result;
}
const capabilities=prepared=>['isCraftingStation','isProcessingStation','isHarvestable','isContainer','requiresCheckToOpen','isSalvageable','isVehicle'].filter(k=>prepared[k]===true);
function previewReward(reward) { State.object(reward,'large reward'); return {id:reward.id,name:reward.name,description:reward.description,rarity:reward.prepared.rarity,level:reward.prepared.level,capabilities:capabilities(reward.prepared),deliveryNote:'Choose delivery location on completion.'}; }
class QuestLargeItemRewardService {
    #chatRevision = 0;
    get chatRevision() { return this.#chatRevision; }
    markChatHistoryChanged() {
        if (this.#chatRevision === Number.MAX_SAFE_INTEGER) throw new Error('Delivery chat revision counter is exhausted; replace the runtime before further linkage changes.');
        this.#chatRevision += 1;
        return this.#chatRevision;
    }
    constructor({getPlayer,listPlayers,listQuests,getLocation,listLocations,getRegion,listRegions,thingMutationService,runtimeRegistry,getRuntimeGeneration,now,prepareDetached,onResolved}={}) {
        this.getPlayer=getPlayer||(id=>require('./Player.js').getById(id)); this.listPlayers=listPlayers||(()=>require('./Player.js').getAll());
        this.listQuests=listQuests||(player=>[...player.getCurrentQuests(),...player.getCompletedQuests()]);
        this.getLocation=getLocation||(id=>require('./Location.js').get(id)); this.listLocations=listLocations||(()=>require('./Location.js').getAll()); this.getRegion=getRegion||(id=>require('./Region.js').get(id)); this.listRegions=listRegions||(()=>require('./Region.js').getAll());
        this.things=thingMutationService||mutation(); this.runtimeRegistry=runtimeRegistry||null; this.getRuntimeGeneration=getRuntimeGeneration||(()=>0); this.now=now||(()=>new Date().toISOString()); this.prepareDetached=prepareDetached||null; this.onResolved=onResolved||null;
        this.index=new Map(); this.choiceTokens=new Map(); this.choiceSequence=0;
    }
    static normalizeRewardLargeItems(value,options) { return normalizeRewardLargeItems(value,options); }
    static normalizeDeliveries(value,options) { return normalizeDeliveries(value,options); }
    static previewReward(reward) { return previewReward(reward); }
    async prepareReward(seed,context={}) {
        State.object(seed,'large item seed');
        let prepared;
        if (seed.prepared) prepared=preparedDefinition(seed.prepared,{thingMutationService:this.things});
        else { if (!this.prepareDetached) throw new Error('Large-item authoring requires the native detached named-Thing preparation operation; inject prepareDetached or provide a complete validated prepared scenery definition.'); prepared=await this.prepareDetached({...clone(seed),thingType:'scenery',count:1},context); prepared=prepared?.candidate?.toJSON?prepared.candidate.toJSON():prepared; prepared=clone(prepared); for (const k of ['id','createdAt','lastUpdated']) delete prepared[k]; prepared=preparedDefinition(prepared,{thingMutationService:this.things}); }
        // Every explicit native seed constraint is a hard promise, including combined roles.
        for (const key of ['name','rarity','level','isCraftingStation','isProcessingStation','isHarvestable','isContainer','requiresCheckToOpen','isSalvageable','isVehicle']) if (seed[key]!==undefined&&prepared[key]!==seed[key]) throw new Error(`large item seed.${key} was not preserved by native generation; correct the definition before offering it.`);
        return normalizeRewardLargeItems([{...(seed.id?{id:seed.id}:{}),name:seed.name||prepared.name,description:seed.description||prepared.description,prepared}],{thingMutationService:this.things})[0];
    }
    canonicalPlayer(playerOrId) { const id=typeof playerOrId==='string'?playerOrId:playerOrId?.id; const player=this.getPlayer(State.text(id,'delivery.playerId')); if (!player||(typeof playerOrId==='object'&&player!==playerOrId)) throw new Error('delivery.playerId must identify the current canonical player.'); return player; }
    canonicalQuest(player,quest) { if (!this.listQuests(player).includes(quest)) throw new Error('delivery.questId must identify a quest on the canonical player.'); return quest; }
    upsertEntitlements({player,quest,parentId=null,locationId=null}={}) {
        player=this.canonicalPlayer(player); this.canonicalQuest(player,quest);
        const rewards=normalizeRewardLargeItems(quest.rewardLargeItems,{thingMutationService:this.things,allocateIds:false});
        const map=normalizeDeliveries(quest.largeItemDeliveries,{questId:quest.id,rewardLargeItems:rewards});
        for (const record of Object.values(map)) if (record.playerId!==player.id) throw new Error(`delivery ${record.id}.playerId belongs to another player.`);
        const hasNewRewards=rewards.some(reward=>!map[reward.id]);
        for (const reward of rewards) if (!map[reward.id]) map[reward.id]={version:1,id:Ids.allocate('quest_large_item_delivery'),playerId:player.id,questId:quest.id,rewardId:reward.id,definitionFingerprint:State.fingerprint(reward.prepared),chatEntryId:null,parentId:optional(parentId,'delivery.parentId'),locationId:optional(locationId,'delivery.locationId'),createdAt:this.now(),revision:0,status:'pending',result:null};
        const normalized=normalizeDeliveries(map,{questId:quest.id,rewardLargeItems:rewards});
        for (const record of Object.values(normalized)) { const existing=this.index.get(record.id); if (existing&&(existing.quest!==quest||existing.player!==player)) throw new Error(`delivery.id ${record.id} is already used by another quest/player.`); }
        quest.largeItemDeliveries=normalized;
        for (const record of Object.values(normalized)) this.index.set(record.id,{player,quest,rewardId:record.rewardId});
        if (hasNewRewards) this.markChatHistoryChanged();
        return Object.values(normalized).map(r=>this.publicRecord(r,rewards.find(reward=>reward.id===r.rewardId)));
    }
    rebuildIndex(players=this.listPlayers()) {
        const next=new Map();
        for (const player of players) for (const quest of this.listQuests(player)) { const rewards=normalizeRewardLargeItems(quest.rewardLargeItems,{thingMutationService:this.things,allocateIds:false}); const records=normalizeDeliveries(quest.largeItemDeliveries,{questId:quest.id,rewardLargeItems:rewards}); for (const record of Object.values(records)) { if (record.playerId!==player.id) throw new Error(`delivery ${record.id}.playerId differs from its quest owner.`); if (next.has(record.id)) throw new Error(`delivery.id ${record.id} duplicates another entitlement.`); next.set(record.id,{player,quest,rewardId:record.rewardId}); } }
        this.index=next; this.choiceTokens.clear(); this.markChatHistoryChanged(); return this.index.size;
    }
    lookup(deliveryId,playerOrId) { const player=this.canonicalPlayer(playerOrId); const indexed=this.index.get(State.text(deliveryId,'delivery.id')); if (!indexed||indexed.player!==player) throw new Error(`delivery.id ${deliveryId} is not an entitlement of this player.`); this.canonicalQuest(player,indexed.quest); const record=indexed.quest.largeItemDeliveries?.[indexed.rewardId],reward=indexed.quest.rewardLargeItems.find(r=>r.id===indexed.rewardId); if (!record||record.id!==deliveryId||!reward) throw new Error(`delivery.id ${deliveryId} no longer matches its canonical quest/reward.`); return {player,quest:indexed.quest,reward,record:clone(record)}; }
    publicRecord(record,reward) { return {...clone(record),reward:previewReward(reward),runtimeGeneration:this.getRuntimeGeneration()}; }
    get(deliveryId,player) { const found=this.lookup(deliveryId,player); return this.publicRecord(found.record,found.reward); }
    listPending(playerOrId) { const player=this.canonicalPlayer(playerOrId); const result=[]; for (const [id,indexed] of this.index) if (indexed.player===player) { const found=this.lookup(id,player); if (found.record.status==='pending') result.push(this.publicRecord(found.record,found.reward)); } return result.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)); }
    pendingGateDetails(player) { const pending=this.listPending(player); return pending.length?{code:'QUEST_LARGE_ITEM_DELIVERY_REQUIRED',message:'Choose a delivery location or decline each pending large item before continuing.',pending,chatEntryIds:pending.map(r=>r.chatEntryId).filter(Boolean)}:null; }
    assertQuestDeletable(quest) { const pending=Object.values(quest.largeItemDeliveries||{}).filter(r=>r.status==='pending'); if (pending.length) { const error=new Error('Resolve pending large-item deliveries before deleting this quest.'); error.code='QUEST_LARGE_ITEM_DELIVERY_REQUIRED'; error.pending=clone(pending); throw error; } }
    forgetQuest(quest,{player}={}) {
        this.assertQuestDeletable(quest);
        player=this.canonicalPlayer(player);
        this.canonicalQuest(player,quest);
        const records=normalizeDeliveries(quest.largeItemDeliveries,{questId:quest.id,rewardLargeItems:quest.rewardLargeItems});
        const recordIds=new Set();
        for (const record of Object.values(records)) {
            if (record.playerId!==player.id) throw new Error(`delivery ${record.id}.playerId differs from its awarding quest owner.`);
            const indexed=this.index.get(record.id);
            if (indexed&&(indexed.player!==player||indexed.quest!==quest||indexed.rewardId!==record.rewardId)) throw new Error(`delivery ${record.id} is indexed to a different canonical quest/player.`);
            recordIds.add(record.id);
        }
        const indexedIds=[];
        for (const [id,indexed] of this.index) if (indexed.quest===quest) {
            if (indexed.player!==player||!recordIds.has(id)) throw new Error(`delivery ${id} has an inconsistent awarding quest index.`);
            indexedIds.push(id);
        }
        let changed=indexedIds.length>0;
        for (const id of indexedIds) this.index.delete(id);
        for (const [token,value] of this.choiceTokens) if (recordIds.has(value.deliveryId)) {this.choiceTokens.delete(token);changed=true;}
        if (changed) this.markChatHistoryChanged();
        return Object.values(records).map(record=>this.publicRecord(record,quest.rewardLargeItems.find(reward=>reward.id===record.rewardId)));
    }
    historicalTerminalRow(row,player,liveQuestIds) {
        const path=`delivery chat row ${row.id||'?'} metadata.delivery`;
        State.text(row.id,'delivery chat row.id');
        const publicRecord=State.object(row.metadata?.delivery,path);
        const {reward,runtimeGeneration,...stored}=publicRecord;
        if (stored.status==='pending') throw new Error(`delivery ${stored.id||'?'} has an orphan pending chat row; restore its canonical awarding quest/entitlement.`);
        if (!['delivered','declined'].includes(stored.status)) throw new Error(`${path}.status must be a saved terminal delivered or declined result.`);
        const rewardId=State.text(stored.rewardId,`${path}.rewardId`);
        const normalized=normalizeDeliveries({[rewardId]:stored})[rewardId];
        if (normalized.playerId!==player.id) throw new Error(`${path}.playerId does not match the canonical history owner.`);
        if (liveQuestIds.has(normalized.questId)) throw new Error(`delivery ${normalized.id} has no index entry despite a live awarding quest ${normalized.questId}; rebuild or reconcile the canonical quest state.`);
        if (normalized.chatEntryId!==row.id) throw new Error(`${path}.chatEntryId must match the exact historical row ID.`);
        const topId=row.deliveryId,metadataId=row.metadata?.deliveryId;
        if ((!topId&&!metadataId)||(topId!==undefined&&topId!==normalized.id)||(metadataId!==undefined&&metadataId!==normalized.id)) throw new Error(`${path}.id does not match its exact saved row delivery linkage.`);
        if (optional(row.parentId,'delivery chat row.parentId')!==normalized.parentId) throw new Error(`${path}.parentId does not match its saved historical row parent.`);
        if (optional(row.locationId,'delivery chat row.locationId')!==normalized.locationId) throw new Error(`${path}.locationId does not match its saved historical source location.`);
        State.keys(reward,['id','name','description','rarity','level','capabilities','deliveryNote'],`${path}.reward`);
        if (reward.id!==normalized.rewardId) throw new Error(`${path}.reward.id must match the settled reward ID.`);
        const display=normalized.result.display;
        for (const key of ['name','description','rarity','level','capabilities']) if (State.fingerprint(reward[key])!==State.fingerprint(display[key])) throw new Error(`${path}.reward.${key} differs from its immutable terminal result display.`);
        const allowedCapabilities=['isCraftingStation','isProcessingStation','isHarvestable','isContainer','requiresCheckToOpen','isSalvageable','isVehicle'];
        if (reward.capabilities.some(value=>!allowedCapabilities.includes(value))||new Set(reward.capabilities).size!==reward.capabilities.length) throw new Error(`${path}.reward.capabilities must contain distinct native scenery capability names.`);
        if (reward.deliveryNote!=='Choose delivery location on completion.') throw new Error(`${path}.reward.deliveryNote must retain its saved native delivery preview text.`);
        if (!(Number.isSafeInteger(runtimeGeneration)&&runtimeGeneration>=0)&&!(typeof runtimeGeneration==='string'&&runtimeGeneration.trim())) throw new Error(`${path}.runtimeGeneration must retain its saved native runtime token.`);
        return {...normalized,reward:clone(reward),runtimeGeneration};
    }
    eligibleLocation(location,regionId) { if (!location||location.isStub||typeof location.name!=='string'||!location.name.trim()||this.getLocation(location.id)!==location) return false; const region=this.getRegion(location.regionId); return Boolean(region&&this.listRegions().includes(region)&&region.id===regionId&&Array.isArray(region.locationIds)&&region.locationIds.includes(location.id)); }
    regionLabel(region) { const names=[region.name],seen=new Set([region.id]); let parent=region.parentRegionId; while (parent) { if (seen.has(parent)) throw new Error(`region ${region.id}.parentRegionId contains a cycle.`); seen.add(parent); const entity=this.getRegion(parent); if (!entity) throw new Error(`region ${region.id}.parentRegionId references missing ${parent}.`); names.unshift(entity.name); parent=entity.parentRegionId; } return `${names.join(' / ')} (${region.id})`; }
    getRegionOptions(deliveryId,player) { const found=this.lookup(deliveryId,player); const regions=this.listRegions().filter(region=>this.listLocations().some(location=>this.eligibleLocation(location,region.id))).map(region=>({id:region.id,name:region.name,label:this.regionLabel(region)})); return {deliveryId,revision:found.record.revision,runtimeGeneration:this.getRuntimeGeneration(),regions}; }
    getLocationOptions(deliveryId,player,regionId) { const found=this.lookup(deliveryId,player); const region=this.getRegion(State.text(regionId,'delivery.regionId')); if (!region||!this.listRegions().includes(region)) throw this.stale('Selected region no longer exists.',deliveryId,player); const locations=this.listLocations().filter(location=>this.eligibleLocation(location,region.id)); const token=`delivery-choice:${this.getRuntimeGeneration()}:${++this.choiceSequence}`; this.choiceTokens.set(token,{deliveryId,revision:found.record.revision,generation:this.getRuntimeGeneration(),region,locations:new Map(locations.map(l=>[l.id,l]))}); return {deliveryId,regionId,revision:found.record.revision,runtimeGeneration:this.getRuntimeGeneration(),optionsToken:token,locations:locations.map(location=>({id:location.id,name:location.name,label:`${location.name} (${location.id})`,regionId,visited:Boolean(location.visited),isVehicle:Boolean(location.isVehicle)}))}; }
    stale(message,deliveryId,player) { const error=new Error(`${message} Refresh the delivery choices and select a location explicitly.`); error.code='QUEST_LARGE_ITEM_DELIVERY_STALE_SELECTION'; error.choices=this.getRegionOptions(deliveryId,player); return error; }
    decide({deliveryId,player,decision,revision,runtimeGeneration,regionId=null,locationId=null,optionsToken=null,clientId=null}={}) {
        const found=this.lookup(deliveryId,player),{quest,reward,record}=found;
        // Historical terminal results win even after scenery, destinations or providers disappear.
        if (record.status!=='pending') {
            if (decision!==record.status || (decision==='delivered' && (regionId!==record.result.regionId || locationId!==record.result.locationId))) { const error=new Error('This large-item delivery is final; repeat its exact committed decision and destination.'); error.code='QUEST_LARGE_ITEM_DELIVERY_ALREADY_RESOLVED'; error.result=this.publicRecord(record,reward); throw error; }
            return this.publicRecord(record,reward);
        }
        if (!['delivered','declined'].includes(decision)) throw new Error('delivery.decision must be delivered or declined.');
        if (revision!==record.revision) throw this.stale('The delivery revision changed.',deliveryId,found.player);
        if (runtimeGeneration!==this.getRuntimeGeneration()) throw this.stale('The game runtime changed.',deliveryId,found.player);
        if (State.fingerprint(reward.prepared)!==record.definitionFingerprint) throw new Error(`delivery ${deliveryId}.definitionFingerprint changed; restore the promised definition.`);
        let region=null,location=null,prepared=null;
        if (decision==='delivered') {
            State.text(regionId,'delivery.regionId'); State.text(locationId,'delivery.locationId');
            const token=this.choiceTokens.get(optionsToken);
            region=this.getRegion(regionId); location=this.getLocation(locationId);
            if (!token||token.deliveryId!==deliveryId||token.generation!==runtimeGeneration||token.revision!==revision||token.region!==region||token.locations.get(locationId)!==location||!this.eligibleLocation(location,regionId)) throw this.stale('The selected location is stale or ineligible.',deliveryId,found.player);
            const data=preparedDefinition(reward.prepared,{thingMutationService:this.things});
            data.metadata={...data.metadata,questId:quest.id,questRewardId:reward.id,questLargeItemDeliveryId:record.id};
            prepared=this.things.prepareCreate(data,{constraints:{thingType:'scenery',count:1}});
        } else if (regionId!==null||locationId!==null) throw new Error('Declining a large item cannot include a destination.');
        const preview=previewReward(reward);
        const result={decision,deliveryId:record.id,playerId:record.playerId,questId:record.questId,rewardId:record.rewardId,definitionFingerprint:record.definitionFingerprint,regionId:region?.id||null,locationId:location?.id||null,thingId:decision==='delivered'?'pending-native-id':null,display:{name:preview.name,description:preview.description,rarity:preview.rarity,level:preview.level,capabilities:preview.capabilities,regionName:region?.name||null,locationName:location?.name||null,summary:decision==='delivered'?`${reward.name} delivered to ${location.name}.`:`${reward.name} permanently declined.`},resolvedAt:this.now(),resolvedByClientId:optional(clientId,'delivery.clientId')};
        const next={...record,status:decision,revision:1,result};
        normalizeDeliveries({[record.rewardId]:next},{questId:quest.id,rewardLargeItems:quest.rewardLargeItems});
        const before=clone(quest.largeItemDeliveries),originalThingIds=location?.thingIds?.slice(),originalTimes=location?{createdAt:location.createdAt instanceof Date?location.createdAt.toISOString():location.createdAt,lastUpdated:location.lastUpdated instanceof Date?location.lastUpdated.toISOString():location.lastUpdated}:null;
        let created=null;
        try {
            if (runtimeGeneration!==this.getRuntimeGeneration()) throw new Error('Delivery runtime changed before commit.');
            if (quest.largeItemDeliveries[record.rewardId].revision!==revision) throw new Error('Delivery revision changed before commit.');
            if (prepared) {
                const committed=this.things.commitCreateBatch([prepared],{runtimeRegistry:this.runtimeRegistry}); created=committed[0].thing;
                if (location.addThingId(created.id,{mergeStacks:false})===false||!location.thingIds.includes(created.id)||created.metadata.locationId!==location.id) throw new Error(`Delivery placement failed for Thing ${created.id} at ${location.id}.`);
                if (['questId','questRewardId','questLargeItemDeliveryId'].some(key=>created.metadata[key]!==prepared.candidate.metadata[key])) throw new Error('Delivery placement changed its exact quest/reward/delivery metadata.');
                result.thingId=created.id;
            }
            const updated={...before,[record.rewardId]:next};
            quest.largeItemDeliveries=normalizeDeliveries(updated,{questId:quest.id,rewardLargeItems:quest.rewardLargeItems});
        } catch (error) {
            const errors=[error];
            if (created) { try { if (location.thingIds.includes(created.id)) location.removeThingId(created.id); if (this.runtimeRegistry instanceof Map) this.runtimeRegistry.delete(created.id); created.delete({remember:false}); if (originalThingIds&&JSON.stringify(location.thingIds)!==JSON.stringify(originalThingIds)) throw new Error('Delivery rollback did not restore exact original location membership.'); if (originalTimes&&typeof location.restoreSavedTimestamps==='function') location.restoreSavedTimestamps(originalTimes); } catch (rollback) {errors.push(rollback);} }
            try { quest.largeItemDeliveries=before; } catch (rollback) {errors.push(rollback);}
            if (errors.length>1) throw new AggregateError(errors,'Large-item delivery commit and rollback failed.',{cause:error}); throw error;
        }
        this.markChatHistoryChanged();
        for (const [token,value] of this.choiceTokens) if (value.deliveryId===deliveryId) this.choiceTokens.delete(token);
        const publicRecord=this.publicRecord(next,reward);
        if (this.onResolved) this.onResolved(publicRecord,created); // Image/presentation work is outside the rollback boundary.
        return publicRecord;
    }
    attachChatEntry(deliveryId,{player,chatEntryId,parentId=null,locationId=null}={}) {
        const found=this.lookup(deliveryId,player),record=found.record; const id=State.text(chatEntryId,'delivery.chatEntryId');
        if (record.chatEntryId&&record.chatEntryId!==id) throw new Error(`delivery ${deliveryId}.chatEntryId already links another row; reconcile the duplicate explicitly.`);
        const next={...record,chatEntryId:id,parentId:optional(parentId,'delivery.parentId')||record.parentId,locationId:optional(locationId,'delivery.locationId')||record.locationId};
        found.quest.largeItemDeliveries=normalizeDeliveries({...found.quest.largeItemDeliveries,[record.rewardId]:next},{questId:found.quest.id,rewardLargeItems:found.quest.rewardLargeItems});
        if (State.fingerprint(next)!==State.fingerprint(record)) this.markChatHistoryChanged();
        return this.publicRecord(next,found.reward);
    }
    detachTerminalChatEntries(deletedIds,{player}={}) {
        player=this.canonicalPlayer(player);
        const ids=deletedIds instanceof Set?[...deletedIds]:deletedIds;
        if (!Array.isArray(ids)) throw new TypeError('Deleted delivery chat IDs must be an array or Set of exact entry IDs.');
        const deleted=new Set(ids.map(id=>State.text(id,'deleted delivery chat entry ID')));
        const changes=new Map(),detached=[];
        for (const [deliveryId,indexed] of this.index) {
            if (indexed.player!==player) continue;
            const found=this.lookup(deliveryId,player),record=found.record;
            const removesChat=Boolean(record.chatEntryId&&deleted.has(record.chatEntryId));
            const removesParent=Boolean(record.parentId&&deleted.has(record.parentId));
            if (!removesChat&&!removesParent) continue;
            if (record.status==='pending') {
                const error=new Error(`Pending large-item delivery ${deliveryId} must be resolved before its linked chat row or parent can be deleted.`);
                error.code='QUEST_LARGE_ITEM_DELIVERY_REQUIRED';
                error.pending=[this.publicRecord(record,found.reward)];
                throw error;
            }
            if (!changes.has(found.quest)) changes.set(found.quest,{before:clone(found.quest.largeItemDeliveries),after:clone(found.quest.largeItemDeliveries)});
            const next={...record,...(removesChat?{chatEntryId:null}:{}),...(removesParent?{parentId:null}:{})};
            changes.get(found.quest).after[record.rewardId]=next;
            detached.push(this.publicRecord(next,found.reward));
        }
        for (const [quest,change] of changes) change.after=normalizeDeliveries(change.after,{questId:quest.id,rewardLargeItems:quest.rewardLargeItems});
        const written=[];
        try {for (const [quest,change] of changes) {written.push(quest);quest.largeItemDeliveries=change.after;}}
        catch (error) {
            const errors=[error];
            for (const quest of written.reverse()) try {quest.largeItemDeliveries=changes.get(quest).before;} catch (rollback) {errors.push(rollback);}
            if (errors.length>1) throw new AggregateError(errors,'Delivery chat detachment and rollback failed.',{cause:error});
            throw error;
        }
        if (changes.size) this.markChatHistoryChanged();
        return detached;
    }
    reconcileChat({player,entries,createEntry}={}) {
        player=this.canonicalPlayer(player);
        if (!Array.isArray(entries)) throw new TypeError('delivery chat reconciliation requires canonical history entries.');
        const rows=new Map(),historical=[];
        const liveQuestIds=new Set(this.listQuests(player).map(quest=>quest.id));
        for (const row of entries) if (row.type==='quest-large-item-delivery') {
            const id=State.text(row.deliveryId||row.metadata?.deliveryId,'delivery chat row.deliveryId');
            if (rows.has(id)) throw new Error(`delivery ${id} has duplicate chat rows.`);
            if ((row.deliveryId!==undefined&&row.deliveryId!==id)||(row.metadata?.deliveryId!==undefined&&row.metadata.deliveryId!==id)) throw new Error(`delivery ${id} has inconsistent row/metadata delivery IDs.`);
            rows.set(id,row);
            if (!this.index.has(id)) {historical.push(this.historicalTerminalRow(row,player,liveQuestIds));continue;}
            const found=this.lookup(id,player);
            if (found.record.chatEntryId&&found.record.chatEntryId!==row.id) throw new Error(`delivery ${id} links a different chat entry.`);
        }
        const result=[...historical];
        for (const [id,indexed] of this.index) if (indexed.player===player) {
            const found=this.lookup(id,player),row=rows.get(id);
            if (found.record.chatEntryId) {
                const exact=entries.find(entry=>entry.id===found.record.chatEntryId);
                if (!exact||exact!==row) throw new Error(`delivery ${id} is linked to a missing or unrelated chat row.`);
                result.push(this.publicRecord(found.record,found.reward));
            } else if (row) result.push(this.attachChatEntry(id,{player,chatEntryId:row.id,parentId:row.parentId,locationId:row.locationId}));
            else if (found.record.status==='pending') {
                if (typeof createEntry!=='function') throw new Error(`delivery ${id} requires a saved prompt-excluded chat row; supply createEntry.`);
                const created=createEntry({type:'quest-large-item-delivery',deliveryId:id,excludeFromPrompt:true,parentId:found.record.parentId,locationId:found.record.locationId,delivery:this.publicRecord(found.record,found.reward)});
                if (created?.then) throw new Error('delivery createEntry must synchronously append a saved history row.');
                if (!created?.id) throw new Error(`delivery ${id} chat creation returned no exact entry ID.`);
                result.push(this.attachChatEntry(id,{player,chatEntryId:created.id}));
            }
        }
        return result;
    }
}
module.exports=QuestLargeItemRewardService;
module.exports.normalizeRewardLargeItems=normalizeRewardLargeItems;
module.exports.normalizeDeliveries=normalizeDeliveries;
module.exports.previewReward=previewReward;
module.exports.preparedDefinition=preparedDefinition;
