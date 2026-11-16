'use strict';
const State = require('./CharacterOwnershipState.js');
const Globals = require('./Globals.js');
class CharacterOwnershipService {
    #pendingContextNotifications = new Map();
    #publishContextNotification(operationId) {
        const pending = this.#pendingContextNotifications.get(operationId);
        if (!pending) return false;
        try {
            Globals.queueContextUpdate(pending.input);
            Globals.releaseContextBeforeChange(pending.capture);
            Globals.releaseSettledContextOperationReceipt(pending.input);
            this.#pendingContextNotifications.delete(operationId);
        } catch (cause) {
            const error = new Error(`Ownership operation ${operationId} committed, but its context notification failed: ${cause.message}`, {cause});
            error.committedOperationId = operationId;
            throw error;
        }
        return true;
    }
    constructor({ getLocation, getRegion, getCharacter, getPendingRegion, listLocations, listRegions, listPendingRegions, allocateOperationId, now, authorize } = {}) {
        this.getLocation = getLocation || (id => require('./Location.js').get(id));
        this.getRegion = getRegion || (id => require('./Region.js').get(id));
        this.getCharacter = getCharacter || (id => require('./Player.js').getById(id));
        this.getPendingRegion = getPendingRegion || (id => require('./Globals.js').characterOwnershipService?.getPendingRegion(id) || null);
        this.listLocations = listLocations || (() => require('./Location.js').getAll());
        this.listRegions = listRegions || (() => require('./Region.js').getAll());
        this.listPendingRegions = listPendingRegions || (() => []);
        this.allocateOperationId = allocateOperationId || (() => require('./RewardIdAllocator.js').allocate('ownership_operation'));
        this.now = now || (() => new Date().toISOString());
        this.authorize = authorize || null;
    }
    resolveTarget(kind, id) {
        if (!['location','region'].includes(kind)) throw new Error('ownership.targetKind must be location or region; vehicles use their native entity type.');
        State.text(id, 'ownership.targetId');
        const entity = kind === 'location' ? this.getLocation(id) : (this.getRegion(id) || this.getPendingRegion(id));
        if (!entity) throw new Error(`ownership.targetId ${id} is not an existing ${kind}; select an exact existing ID.`);
        return entity;
    }
    read(entity) { return State.normalize(entity.characterOwnership); }
    write(entity, state, revision) { if (typeof entity._commitCharacterOwnership === 'function') entity._commitCharacterOwnership(state, revision); else { if (this.read(entity).revision !== revision) throw new Error('characterOwnership.revision changed; refresh and retry.'); entity.characterOwnership = State.normalize(state); } }
    restore(entity, state) { if (typeof entity._restoreCharacterOwnership === 'function') entity._restoreCharacterOwnership(state); else entity.characterOwnership = State.clone(state); }
    recipient(id) { const actor = this.getCharacter(State.text(id,'ownership.recipientCharacterId')); if (!actor || actor.id !== id) throw new Error(`ownership.recipientCharacterId ${id} must identify an existing canonical character.`); if (actor.isDead === true || (typeof actor.health === 'number' && actor.health <= 0)) throw new Error(`ownership.recipientCharacterId ${id} is deceased; select a living recipient.`); return { name: State.text(actor.name,'ownership.recipient.name'), isNPC: Boolean(actor.isNPC) }; }
    prepareGain(input) { return this.prepare('gain', input); }
    prepareTransfer(input) { return this.prepare('transfer', input); }
    prepareRelease(input) { return this.prepare('release', input); }
    prepare(command, input) {
        if (!['gain','transfer','release'].includes(command)) throw new Error('ownership.command must be gain, transfer or release.');
        const entity = this.resolveTarget(input.targetKind, input.targetId), state = this.read(entity);
        const source = State.source(input.source);
        if (command === 'release' && source.source !== 'admin') throw new Error('ownership.release requires an explicit administrative action.');
        if (command === 'transfer' && !source.authority) throw new Error('ownership.source.authority is required for a transfer; use owner-consent, delegated-authority, adjudication or explicit-seizure supported by established evidence.');
        if (source.source === 'event' && !source.passage) throw new Error('ownership.source.passage is required for an event; provide the source passage establishing the completed change.');
        const recipientCharacterId = command === 'release' ? null : State.text(input.recipientCharacterId,'ownership.recipientCharacterId');
        const expectedOwnerCharacterId = input.expectedOwnerCharacterId === undefined ? state.ownerCharacterId : input.expectedOwnerCharacterId;
        const expectedRevision = input.expectedRevision === undefined ? state.revision : State.revision(input.expectedRevision,'ownership.expectedRevision');
        const operationId = input.operationId ? State.text(input.operationId,'ownership.operationId') : this.allocateOperationId();
        const prepared = { version: 1, command, targetKind: input.targetKind, targetId: input.targetId, recipientCharacterId, expectedOwnerCharacterId, expectedRevision, operationId, source };
        prepared.fingerprint = State.fingerprint(prepared);
        // Replay and independent satisfaction precede stale-owner and recipient checks.
        const receipt = state.operations[operationId];
        if (receipt) { if (receipt.fingerprint !== prepared.fingerprint) throw new Error(`ownership.operationId ${operationId} was used with different input.`); return prepared; }
        if (recipientCharacterId !== null) this.recipient(recipientCharacterId);
        this.validatePreconditions(prepared, state);
        if (this.authorize) this.authorize(State.clone(prepared), entity);
        return prepared;
    }
    validatePrepared(input) {
        State.keys(input,['version','command','targetKind','targetId','recipientCharacterId','expectedOwnerCharacterId','expectedRevision','operationId','source','fingerprint'],'preparedOwnership');
        const prepared = State.clone(input);
        if (prepared.version !== 1 || !['gain','transfer','release'].includes(prepared.command)) throw new Error('preparedOwnership must be a version 1 gain, transfer or release command.');
        for (const key of ['targetId','operationId','fingerprint']) State.text(prepared[key],`preparedOwnership.${key}`);
        if (!['location','region'].includes(prepared.targetKind)) throw new Error('preparedOwnership.targetKind must be location or region.');
        if (prepared.recipientCharacterId !== null) State.text(prepared.recipientCharacterId,'preparedOwnership.recipientCharacterId');
        if (prepared.expectedOwnerCharacterId !== null) State.text(prepared.expectedOwnerCharacterId,'preparedOwnership.expectedOwnerCharacterId');
        State.revision(prepared.expectedRevision,'preparedOwnership.expectedRevision');
        prepared.source = State.source(prepared.source);
        const { fingerprint, ...request } = prepared;
        if (State.fingerprint(request) !== fingerprint) throw new Error('preparedOwnership.fingerprint does not match the immutable prepared request; explicitly reprepare changed terms.');
        if (prepared.command === 'release' && (prepared.source.source !== 'admin' || prepared.recipientCharacterId !== null)) throw new Error('preparedOwnership.release requires an administrative source and null recipient.');
        if (prepared.command !== 'release' && prepared.recipientCharacterId === null) throw new Error('preparedOwnership.recipientCharacterId is required.');
        if (prepared.command === 'transfer' && !prepared.source.authority) throw new Error('preparedOwnership.source.authority is required for transfer.');
        return prepared;
    }
    validatePreconditions(prepared, state) {
        if (state.ownerCharacterId === prepared.recipientCharacterId) return;
        if (state.revision !== prepared.expectedRevision || state.ownerCharacterId !== prepared.expectedOwnerCharacterId) throw new Error(`ownership ${prepared.targetKind} ${prepared.targetId} changed owner/revision; refresh and explicitly reprepare the intended change.`);
        if (prepared.command === 'gain' && state.ownerCharacterId !== null) throw new Error('ownership.gain requires an unowned target; use transfer with its stated owner and established authority.');
        if (prepared.command === 'transfer' && state.ownerCharacterId === null) throw new Error('ownership.transfer requires a stated current owner; use gain for an unowned target.');
    }
    getOperationReceipt(prepared) {
        const p = this.validatePrepared(prepared);
        const entity = p.targetKind === 'location' ? this.getLocation(p.targetId) : (this.getRegion(p.targetId) || this.getPendingRegion(p.targetId));
        if (!entity) return null;
        const receipt = this.read(entity).operations[p.operationId];
        if (receipt && receipt.fingerprint !== p.fingerprint) throw new Error(`ownership.operationId ${p.operationId} was used with different input.`);
        return receipt ? State.clone(receipt) : null;
    }
    commit(input, { writeResult = null, restoreResult = null } = {}) {
        const p = this.validatePrepared(input), entity = this.resolveTarget(p.targetKind,p.targetId), before = this.read(entity), replay = before.operations[p.operationId];
        if (replay) { if (replay.fingerprint !== p.fingerprint) throw new Error(`ownership.operationId ${p.operationId} was used with different input.`); if (writeResult) writeResult(State.clone(replay)); this.#publishContextNotification(p.operationId); return State.clone(replay); }
        const recipientIdentity = p.recipientCharacterId === null ? null : this.recipient(p.recipientCharacterId);
        this.validatePreconditions(p,before);
        if (this.authorize) this.authorize(State.clone(p),entity);
        const changed = before.ownerCharacterId !== p.recipientCharacterId;
        const result = State.normalizeReceipt({ version:1, operationId:p.operationId, fingerprint:p.fingerprint, command:p.command, targetKind:p.targetKind, targetId:p.targetId, targetName:entity.name, beforeOwnerCharacterId:before.ownerCharacterId, afterOwnerCharacterId:p.recipientCharacterId, beforeOwnerIdentity:before.ownerIdentity, afterOwnerIdentity:recipientIdentity, beforeRevision:before.revision, afterRevision:before.revision+(changed?1:0), outcome:changed?'applied':'already-satisfied', source:p.source, committedAt:this.now() });
        const next = State.clone(before);
        next.ownerCharacterId = p.recipientCharacterId; next.ownerIdentity = recipientIdentity; next.revision = result.afterRevision;
        Object.defineProperty(next.operations,p.operationId,{value:result,enumerable:true,writable:true,configurable:true});
        if (changed) next.lastChange = {operationId:p.operationId,source:p.source.source,...Object.fromEntries(['questId','benefitId','worldMinutes'].filter(k=>p.source[k]!==undefined).map(k=>[k,p.source[k]]))};
        State.normalize(next);
        const contextChange = changed && Globals.contextPublicationReady && Globals.characterOwnershipService === this
            ? { type:'entity', projection:'rights', id:Globals.currentPlayer.id,
                set:[{ path:'owners', value:[] }] }
            : null;
        const contextInput = contextChange && { runtimeGeneration:Globals.getTurnPromptContext().runtimeGeneration,
            operationId:p.operationId, operationVersion:String(result.afterRevision), changes:[contextChange] };
        const capture = contextInput && Globals.captureContextBeforeChange(contextInput);
        let committed = false;
        try { this.write(entity,next,before.revision); if (writeResult) writeResult(State.clone(result)); committed = true; }
        catch (error) { const errors=[error]; try { this.restore(entity,before); } catch (rollback) { errors.push(rollback); } if (restoreResult) try { restoreResult(); } catch (rollback) { errors.push(rollback); } if (errors.length>1) throw new AggregateError(errors,'Ownership commit and rollback failed.',{cause:error}); throw error; }
        finally { if (!committed) Globals.releaseContextBeforeChange(capture); }
        if (contextInput) this.#pendingContextNotifications.set(p.operationId, {input:contextInput, capture});
        this.#publishContextNotification(p.operationId);
        return State.clone(result);
    }
    prepareSequence(commands) {
        if (!Array.isArray(commands)) throw new TypeError('ownership commands must be an ordered list.');
        const snapshots=new Map();
        const target=(kind,id)=>{ const key=`${kind}:${id}`; if (!snapshots.has(key)) { const live=this.resolveTarget(kind,id); snapshots.set(key,{id:live.id||id,name:live.name,characterOwnership:this.read(live)}); } return snapshots.get(key); };
        const simulation=new CharacterOwnershipService({getLocation:id=>target('location',id),getRegion:id=>target('region',id),getCharacter:this.getCharacter,allocateOperationId:this.allocateOperationId,now:this.now,authorize:this.authorize});
        return commands.map((command,index)=>{ try { const prepared=simulation.prepare(command.command,command); simulation.commit(prepared); return prepared; } catch (error) { throw new Error(`ownership commands[${index}]: ${error.message}`,{cause:error}); } });
    }
    projectOwner(entity) { const state=this.read(entity); if (!state.ownerCharacterId) return { ...state, ownerDisplay:null }; const actor=this.getCharacter(state.ownerCharacterId); return {...state,ownerDisplay:{id:state.ownerCharacterId,name:actor?.name||state.ownerIdentity.name,isNPC:actor?Boolean(actor.isNPC):state.ownerIdentity.isNPC,status:actor?(actor.isDead?'deceased':'living'):'archived owner'}}; }
    queryOwned(characterId) { State.text(characterId,'characterId'); return [...this.listLocations().map(entity=>({kind:'location',entity})),...this.listRegions().map(entity=>({kind:'region',entity})),...this.listPendingRegions().map(entity=>({kind:'region',entity}))].filter(({entity})=>this.read(entity).ownerCharacterId===characterId).map(({kind,entity})=>({kind,id:entity.id,name:entity.name,isStub:Boolean(entity.isStub),regionId:entity.regionId||null})); }
}
module.exports = CharacterOwnershipService;
