'use strict';

const Thing = require('./Thing.js');
const Player = require('./Player.js');
const ItemCatalogue = require('./ItemCatalogue.js');
const clone = value => JSON.parse(JSON.stringify(value));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function assertHolder(source, context) {
    const { owner, container, location } = context;
    if (owner && container) throw new Error('separation.holder: Source resolves to both actor and container ownership; repair its real holder before separating.');
    if (owner ? !(context.holder?.type === 'barter' ? owner.hasBarterInventoryItem(source.id) : owner.hasInventoryItem(source.id)) : container ? !container.hasInventoryItem(source.id) : !location?.thingIds?.includes(source.id)) {
        throw new Error('separation.holder: Source is absent from its authoritative holder ledger; repair membership before separating.');
    }
}

/** Synchronous native commit/rollback after every generated candidate is prepared. */
function commitItemSeparation({ source, original, context, preparedEntries = [], physicalSplit = false,
    session = null, mutationService, things, deleteSource, bindFamilies, getEpoch, expectedEpoch } = {}) {
    if (!(source instanceof Thing) || !context || typeof mutationService?.validateCandidate !== 'function'
        || !(things instanceof Map) || typeof deleteSource !== 'function' || typeof getEpoch !== 'function') {
        throw new TypeError('Item separation needs native source, holder, detached candidates and transaction adapters.');
    }
    if (getEpoch() !== expectedEpoch || Thing.getById(source.id) !== source || !equal(source.toJSON(), original)) {
        throw new Error('separation.source: The active game or original item changed during preparation. Refresh it and separate again; nothing was changed.');
    }
    assertHolder(source, context);
    if (source.chargePool || (!physicalSplit && source.isEquipped) || source.installedModuleIds?.length || source.moduleInstalledOnItemId
        || source.isContainer && (source.containedThingIds?.length || source.containerContents?.length)) throw new Error('separation.source: Charge, equipment, installed modules or nonempty contents must be resolved explicitly before separation.');
    if (physicalSplit && (!Number.isSafeInteger(source.count) || source.count <= 1)) throw new Error('separation.count: A physical separation requires an unchanged stack count greater than one.');
    if (!physicalSplit && (!session || typeof session.commit !== 'function' || typeof bindFamilies !== 'function')) throw new TypeError('Generated separation requires its prepared canonical-family session and binding adapter.');
    preparedEntries.forEach(entry => mutationService.validateCandidate(entry.candidate, { operation: 'separate-preflight' }));
    if ((context.owner || context.container) && preparedEntries.some(entry => entry.candidate.thingType !== 'item')) throw new Error('separation.outputs: Inventory-bound sources can produce portable items only.');
    const barterBefore = context.holder?.type === 'barter' ? context.owner.getBarterInventoryItems() : null;
    const sourceContainerBefore = context.container?.toJSON();
    const sourceLocationBefore = !context.owner && !context.container ? context.location?.toJSON() : null;
    const catalogueBefore = ItemCatalogue.captureTransactionalState();
    const restoreRegistration = source.captureDeletionRollback();
    const created = [];
    let sourceDeleted = false;
    const place = thing => {
        if (context.holder?.type === 'barter') {
            if (!context.owner.addBarterInventoryItem(thing) || !context.owner.hasBarterInventoryItem(thing.id)) throw new Error(`separation.outputs.${thing.id}: Could not place output in the original barter stock.`);
        } else if (context.owner) {
            if (!context.owner.addInventoryItem(thing, { suppressNpcEquip: true, mergeStacks: false })) throw new Error(`separation.outputs.${thing.id}: Could not place the output in its original actor holder.`);
        } else if (context.container) {
            context.container.addInventoryItem(thing, { mergeStacks: false });
            if (!context.container.hasInventoryItem(thing.id)) throw new Error(`separation.outputs.${thing.id}: Container did not retain the separated item.`);
        } else {
            context.location.addThingId(thing.id, { mergeStacks: false });
            if (!context.location.thingIds.includes(thing.id)) throw new Error(`separation.outputs.${thing.id}: Location did not retain the separated output.`);
        }
    };
    const mutate = () => {
        try {
            if (physicalSplit) {
                // Native copies allocate their own grant/source IDs while retaining
                // the exact family, level, raw/observed mechanics and current state.
                const sourceCandidate = Thing.fromJSON({ ...clone(original), count: 1,
                    metadata: { ...(original.metadata || {}), count: 1 } }, { register: false });
                mutationService.validateCandidate(sourceCandidate, { operation: 'physical-separate-preflight' });
                for (let index = 1; index < original.count; index++) {
                    const copy = source.copy({ count: 1, metadataOverrides: { count: 1 } });
                    created.push(copy); things.set(copy.id, copy);
                    mutationService.validateCandidate(copy, { operation: 'physical-separate-copy' });
                }
                mutationService.commitUpdate(source, { before: original, candidate: sourceCandidate }, { operation: 'physical-separate-source' });
                created.forEach(place);
                return [source, ...created];
            }
            session.assertCurrent(); session.commit();
            for (const prepared of preparedEntries) created.push(mutationService.commitCreate(prepared, { runtimeRegistry: things }).thing);
            bindFamilies(created);
            const deleted = deleteSource(source.id);
            sourceDeleted = Thing.getById(source.id) !== source;
            if (!deleted?.success) throw new Error(deleted?.error || 'separation.source: Could not remove the consumed original item.');
            const outputContainer = created.find(thing => thing.isContainer) || null;
            for (const thing of created) {
                if (outputContainer && thing !== outputContainer && thing.thingType === 'item') {
                    outputContainer.addInventoryItem(thing, { mergeStacks: false });
                    if (!outputContainer.hasInventoryItem(thing.id)) throw new Error(`separation.outputs.${thing.id}: Could not nest the separated portable item in its returned container.`);
                } else place(thing);
            }
            return created;
        } catch (error) {
            const failures = [];
            // Empty only our created containers before disposing our own outputs.
            for (const thing of created) if (thing.isContainer && thing.containedThingIds?.length) {
                try { thing.setInventory([]); } catch (cause) { failures.push(cause); }
            }
            for (const thing of [...created].reverse()) {
                try { if (Thing.getById(thing.id) === thing) thing.delete({ remember: false }); things.delete(thing.id); }
                catch (cause) { failures.push(cause); }
            }
            try {
                if (sourceDeleted || Thing.getById(source.id) !== source) restoreRegistration();
                source.replaceStateFrom(Thing.fromJSON(original, { register: false }), { preserveCreatedAt: false, restoreLastUpdated: true });
                things.set(source.id, source);
            } catch (cause) { failures.push(cause); }
            if (barterBefore) {
                try { context.owner.setBarterInventory(barterBefore); } catch (cause) { failures.push(cause); }
            }
            if (sourceContainerBefore) {
                try { context.container.replaceStateFrom(Thing.fromJSON(sourceContainerBefore, { register: false }), { preserveCreatedAt: false, restoreLastUpdated: true }); }
                catch (cause) { failures.push(cause); }
            }
            if (sourceLocationBefore) {
                try { context.location.setThingIds(sourceLocationBefore.thingIds); context.location.restoreSavedTimestamps(sourceLocationBefore); }
                catch (cause) { failures.push(cause); }
            }
            try { ItemCatalogue.restoreTransactionalState(catalogueBefore); } catch (cause) { failures.push(cause); }
            if (failures.length) throw new AggregateError([error, ...failures], `Item separation failed and rollback was incomplete: ${error.message}`, { cause: error });
            throw error;
        }
    };
    return Player.withNeedBarWorldMutation(mutate, { settle: false });
}

module.exports = { commitItemSeparation };
