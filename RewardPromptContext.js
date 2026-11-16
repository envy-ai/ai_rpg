'use strict';
const Presentation=require('./CharacterOwnershipPresentation.js');
function compactProperty(kind,entity,id=entity?.id,{findCharacter=null}={}) {
    if (!['location','region'].includes(kind)) throw new Error('Reward context property kind must be location or region.');
    if (!entity||typeof id!=='string'||!id.trim()) throw new Error('Reward context property requires its canonical exact ID.');
    const characterOwnership=Presentation.ownership(entity,{findCharacter});
    return {kind,id,name:entity.name||entity.originalName||id,isStub:Boolean(entity.isStub),ownerCharacterId:characterOwnership.ownerCharacterId,characterOwnership};
}
function build({player,location=null,region=null,regions=new Map(),pendingRegions=new Map(),characters=[],findCharacter=null}={}) {
    const actors=characters instanceof Map?[...characters.values()]:characters;
    if (!Array.isArray(actors)) throw new Error('Reward context characters must be canonical actor records.');
    const actorById=findCharacter?{get:findCharacter}:new Map(actors.map(actor=>[actor.id,actor]));
    const relevantIds=new Set([player?.id,...(player?.getPartyMembers?.()||[])].filter(Boolean));
    for (const id of location?.npcIds||[]) {const actor=actorById.get(id);if (actor&&actor.hiddenFromPlayer!==true) relevantIds.add(id);}
    const recipients=[...relevantIds].map(id=>actorById.get(id)).filter(actor=>actor&&!actor.isDead&&actor.health>0).map(actor=>({id:actor.id,name:actor.name,isNPC:Boolean(actor.isNPC)}));
    const properties=[];
    if (location) properties.push(compactProperty('location',location,location.id,{findCharacter}));
    const containing=region||(location?.regionId?(regions.get(location.regionId)||pendingRegions.get(location.regionId)):null);
    if (containing) {const id=containing.id||location.regionId;properties.push(compactProperty('region',regions.has(id)?containing:{...containing,isStub:true},id,{findCharacter}));}
    const targetId=location?.stubMetadata?.targetRegionId;
    if (targetId&&targetId!==containing?.id) {const target=regions.get(targetId)||pendingRegions.get(targetId);if (target) properties.push(compactProperty('region',regions.has(targetId)?target:{...target,isStub:true},targetId,{findCharacter}));}
    const Individual=require('./IndividualFavor.js');
    const grantMap=player?.individualFavorGrants||{};
    const entitlements=Object.keys(grantMap).map(favorId=>{
        const definition=Individual.get(favorId);
        if (!definition) throw new Error(`Current individual entitlement ${favorId} has no canonical definition; reconcile the saved favor catalogue.`);
        const provider=actorById.get(definition.providerCharacterId);
        relevantIds.add(definition.providerCharacterId);
        return {favorId,providerCharacterId:definition.providerCharacterId,providerName:provider?.name||definition.providerIdentity.name,name:definition.name,description:definition.description,presence:definition.presence,cooldownMinutes:definition.cooldownMinutes,requiresTarget:definition.requiresTarget,targetPrompt:definition.targetPrompt||null,effect:definition.effect,providerStatus:provider?(provider.isDead?'deceased':'living'):'archived provider'};
    });
    const providers=[...relevantIds].map(id=>{
        const actor=actorById.get(id),definitions=Individual.forProvider(id);
        if (!actor&&!definitions.length) return null;
        return {id,name:actor?.name||definitions[0].providerIdentity.name,isDead:Boolean(actor?.isDead),status:actor?(actor.isDead?'deceased':'living'):'archived provider',favors:definitions.map(favor=>({id:favor.id,name:favor.name,shortDescription:favor.shortDescription,presence:favor.presence,cooldownMinutes:favor.cooldownMinutes,requiresTarget:favor.requiresTarget,targetPrompt:favor.targetPrompt||null,effect:favor.effect}))};
    }).filter(Boolean);
    return {properties,recipients,individualEntitlements:entitlements,individualProviders:providers,lookupTools:['listOwnershipCandidates','getCharacterOwnership','listIndividualFavorProviders']};
}
module.exports={build,compactProperty};
