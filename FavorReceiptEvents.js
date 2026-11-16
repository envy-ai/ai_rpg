'use strict';
const Xml=require('./FactionFavorXml.js');
const State=require('./CharacterOwnershipState.js');
function suppress(node,tagName=node.tagName) {
    const references=Array.from(node?.childNodes||[]).filter(child=>child.nodeType===1&&child.tagName==='favorReceipt');
    if (!references.length) return false;
    if (tagName!=='healRecover') throw new Error(`${tagName}.favorReceipt is unsupported; use the native chargeReceipt for refill-item or an exact healRecover reference.`);
    const fields=Xml.fields(node,['characterName','magnitude','reason','favorReceipt'],tagName);
    const reference=Xml.fields(fields.favorReceipt,['operationId','mutationId','actorId','amount'],`${tagName}.favorReceipt`);
    const read=key=>State.text(Xml.scalar(reference[key],`${tagName}.favorReceipt.${key}`),`${tagName}.favorReceipt.${key}`);
    const amount=Number(read('amount'));
    if (!Number.isFinite(amount)) throw new Error('healRecover.favorReceipt.amount must be the exact finite actual health delta from the committed activation.');
    const actorId=read('actorId');
    require('./FavorService.js').assertHealingReceipt({operationId:read('operationId'),mutationId:read('mutationId'),actorId,amount});
    const target=Xml.scalar(fields.characterName,'healRecover.characterName'),actor=require('./Player.js').getById(actorId);
    const names=[actorId,actor?.name,...(actorId===require('./Globals.js').currentPlayer?.id?['player','the player','you']:[])].filter(Boolean);
    if (!names.some(name=>name.toLowerCase()===target.toLowerCase())) throw new Error('healRecover.characterName differs from the committed favor beneficiary; reference its exact actor.');
    return true;
}
function parseGrouped(raw,parseLegacy) {
    if (!String(raw).trim().startsWith('<')) return parseLegacy(raw);
    const root=require('./Utils.js').parseXmlDocumentStrict(raw).documentElement;
    if (root.tagName!=='events'||root.attributes.length) throw new Error('Grouped healing requires an attribute-free events root.');
    return Array.from(root.childNodes||[]).filter(node=>node.nodeType===1).map(node=>{
        if (node.tagName!=='healRecover') throw new Error('Grouped healing accepts only healRecover children.');
        if (suppress(node)) return null;
        const fields=Xml.fields(node,['characterName','magnitude','reason'],'healRecover');
        return {character:State.text(Xml.scalar(fields.characterName,'healRecover.characterName'),'healRecover.characterName'),magnitude:State.text(Xml.scalar(fields.magnitude,'healRecover.magnitude'),'healRecover.magnitude'),reason:Xml.scalar(fields.reason,'healRecover.reason')};
    }).filter(Boolean);
}
module.exports={suppress,parseGrouped};
