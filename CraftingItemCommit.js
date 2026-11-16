'use strict';

const Thing = require('./Thing.js');
const ItemCatalogue = require('./ItemCatalogue.js');
const Globals = require('./Globals.js');

const contextOperations = new WeakMap();
let nextContextOperation = 0;

/** One synchronous native consumption/output transaction after detached preparation. */
function commitCraftingItems({ player, location, things, consumedThings, consumedQuantities,
    batch, session, mutationService, consume, resolveContext, assertCurrent,
    markProvenance, bindFamilies } = {}) {
    if (!player || typeof player.withNeedBarMutation !== 'function' || !(things instanceof Map)
        || !Array.isArray(consumedThings) || !(consumedQuantities instanceof Map)
        || !Array.isArray(batch?.preparedEntries) || !session || !mutationService
        || [consume, resolveContext, assertCurrent, markProvenance, bindFamilies].some(callback => typeof callback !== 'function')) {
        throw new TypeError('Craft commit requires detached outputs, exact inputs, native holder/mutation adapters and freshness preflight.');
    }
    let operation = contextOperations.get(batch);
    if (!operation) {
        operation = { operationId: `craft_items:${++nextContextOperation}`,
            operationVersion: '1', nativeCommitted: false, committed: false,
            result: null, runtimeGeneration: null,
            session, player };
        contextOperations.set(batch, operation);
    }
    if (operation.session !== session || operation.player !== player) {
        throw new Error('A prepared craft batch cannot be replayed with another session or player.');
    }
    const runtimeGeneration = Globals.contextPublicationReady
        ? Globals.getTurnPromptContext()?.runtimeGeneration : null;
    if (Globals.contextPublicationReady && runtimeGeneration === undefined) {
        throw new Error('Craft context staging requires an installed native runtime.');
    }
    if ((operation.committed || operation.runtimeGeneration !== null)
        && operation.runtimeGeneration !== runtimeGeneration) {
        throw new Error('A prepared craft batch cannot commit across a replaced world runtime.');
    }
    if (operation.nativeCommitted) {
        if (!operation.committed && Globals.contextPublicationReady) {
            Globals.retryStagedContextUpdates({ runtimeGeneration,
                operationId: operation.operationId, operationVersion: operation.operationVersion });
        }
        operation.committed = true;
        return operation.result;
    }
    operation.runtimeGeneration = runtimeGeneration;
    const runNativeTransaction = () => {
    assertCurrent(); session.assertCurrent();
    const sourceSnapshots = consumedThings.map(thing => ({ thing, data: thing.toJSON(),
        revive: thing.captureDeletionRollback(), context: resolveContext(thing) }));
    const containers = new Map(), locations = new Map();
    const captureLocation = record => { if (record && !locations.has(record.id)) locations.set(record.id, { record, data: record.toJSON() }); };
    captureLocation(location);
    for (const source of sourceSnapshots) {
        const { container, location: sourceLocation, owner } = source.context;
        if (owner && owner !== player) throw new Error(`Craft source ${source.thing.id} belongs to another actor; select a current player or local source.`);
        if (container && !containers.has(container.id)) containers.set(container.id, { record: container, data: container.toJSON() });
        captureLocation(sourceLocation);
    }
    const catalogueBefore = ItemCatalogue.captureTransactionalState();
    const created = [];
    try {
        const accepted = player.withNeedBarMutation(() => {
            assertCurrent(); session.assertCurrent();
            session.commit();
            const committed = mutationService.commitCreateBatch(batch.preparedEntries, { runtimeRegistry: things });
            created.push(...committed.map(entry => entry.thing));
            for (const source of sourceSnapshots) consume(source.thing.id, consumedQuantities.get(source.thing.id));
            created.forEach((thing, index) => {
                if (thing.thingType === 'scenery') {
                    if (!location || !location.addThingId(thing.id, { mergeStacks: false })) throw new Error(`Could not place crafted scenery ${thing.id} in the current location.`);
                } else if (!player.addInventoryItem(thing, { suppressNpcEquip: true, mergeStacks: false })) {
                    throw new Error(`Could not place crafted output ${thing.id} in the player inventory.`);
                }
                markProvenance(thing, batch.resolvedEntries[index]);
            });
            bindFamilies(created);
            return { things: created, consumedThingIds: sourceSnapshots.map(source => source.thing.id) };
        });
        operation.result = accepted;
        operation.nativeCommitted = true;
        return accepted;
    } catch (error) {
        const failures = [];
        for (const thing of created.slice().reverse()) {
            try { if (Thing.getById(thing.id) === thing) thing.delete({ remember: false }); things.delete(thing.id); }
            catch (cause) { failures.push(cause); }
        }
        for (const source of sourceSnapshots) {
            try {
                source.revive();
                source.thing.replaceStateFrom(Thing.fromJSON(source.data, { register: false }), { preserveCreatedAt: false, restoreLastUpdated: true });
            } catch (cause) { failures.push(cause); }
        }
        for (const { record, data } of containers.values()) {
            try { record.replaceStateFrom(Thing.fromJSON(data, { register: false }), { preserveCreatedAt: false, restoreLastUpdated: true }); }
            catch (cause) { failures.push(cause); }
        }
        for (const { record, data } of locations.values()) {
            try { record.setThingIds(data.thingIds); record.restoreSavedTimestamps(data); }
            catch (cause) { failures.push(cause); }
        }
        try { ItemCatalogue.restoreTransactionalState(catalogueBefore); } catch (cause) { failures.push(cause); }
        if (failures.length) throw new AggregateError([error, ...failures], 'Craft item transaction failed and rollback was incomplete.', { cause: error });
        throw error;
    }
    };
    const result = Globals.contextPublicationReady
        ? Globals.withStagedContextUpdates({ runtimeGeneration, operationId: operation.operationId,
            operationVersion: operation.operationVersion }, runNativeTransaction)
        : runNativeTransaction();
    operation.result = result;
    operation.committed = true;
    return result;
}

module.exports = { commitCraftingItems };
