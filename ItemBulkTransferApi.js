'use strict';

const Thing = require('./Thing.js');
const Player = require('./Player.js');
const Location = require('./Location.js');
const Globals = require('./Globals.js');
const ItemBulkTransferPlan = require('./ItemBulkTransferPlan.js');
const { assertThingVisibleToPlayerForInteraction } = require('./HiddenDiscovery.js');
const { resolveItemFamilyMigrationHolder } = require('./ItemFamilyMigrationApi.js');

function resolveItemBulkHolder(holder) {
    const { type, id } = ItemBulkTransferPlan.holder(holder, 'holder');
    if (type === 'player' || type === 'npc' || type === 'barter') {
        const actor = Player.getById(id);
        if (!actor) throw new Error(`Holder ${type}:${id} no longer exists; refresh the collection.`);
        if (type === 'player' && actor.id !== Globals.currentPlayer?.id) {
            throw new Error(`holder.type: ${id} is not the current player; use its authoritative actor holder type.`);
        }
        if (type === 'npc' && actor.id === Globals.currentPlayer?.id) {
            throw new Error(`holder.type: ${id} is the current player; use player instead of npc.`);
        }
        const items = type === 'barter' ? actor.getBarterInventoryItems() : actor.getInventoryItems();
        return { type, id, record: actor, thingIds: items.map(thing => thing.id) };
    }
    if (type === 'container') {
        const container = Thing.getById(id);
        if (!container?.isContainer) throw new Error(`Holder container:${id} no longer exists as a container; refresh the collection.`);
        return { type, id, record: container, thingIds: container.getInventoryItems().map(thing => thing.id) };
    }
    const location = Location.get(id);
    if (!location) throw new Error(`Holder location:${id} no longer exists; refresh the collection.`);
    return { type, id, record: location, thingIds: location.thingIds };
}

function addToHolder(thing, holder) {
    const target = resolveItemBulkHolder(holder);
    let added;
    if (target.type === 'player' || target.type === 'npc') {
        added = target.record.addInventoryItem(thing, { suppressNpcEquip: true, mergeStacks: false });
    } else if (target.type === 'container') {
        added = target.record.addInventoryItem(thing, { mergeStacks: false });
    } else if (target.type === 'location') {
        added = target.record.addThingId(thing.id, { mergeStacks: false });
    } else {
        throw new Error('Barter stock must move through its native priced transaction.');
    }
    if (!added || Thing.getById(thing.id) !== thing || !resolveItemBulkHolder(holder).thingIds.includes(thing.id)) {
        throw new Error(`Bulk transfer failed to place Thing ${thing.id} in ${holder.type}:${holder.id}; the batch will be rolled back.`);
    }
}

function registerItemBulkTransferApiRoutes(app, { getEpoch } = {}) {
    if (!app || typeof app.post !== 'function' || typeof getEpoch !== 'function') throw new TypeError('Bulk transfer API needs an Express app and runtime epoch getter.');
    const base = body => ({
        sourceHolder: body?.sourceHolder, members: body?.members, epoch: getEpoch(),
        resolveHolder: resolveItemBulkHolder, resolveThing: id => Thing.getById(id)
    });
    const fail = (res, error) => res.status(error?.field ? 400 : 500).json({ success: false,
        error: error?.message || String(error), ...(error?.field ? { field: error.field } : {}),
        ...(error?.fix ? { fix: error.fix } : {}), stack: error?.stack });
    app.post('/api/things/bulk-transfer/preview', (req, res) => {
        res.set('Cache-Control', 'no-store');
        try { res.json({ success: true, ...ItemBulkTransferPlan.preview(base(req.body)) }); }
        catch (error) { fail(res, error); }
    });
    app.post('/api/things/bulk-transfer', (req, res) => {
        res.set('Cache-Control', 'no-store');
        const moved = [];
        try {
            const plan = ItemBulkTransferPlan.validateCommit({ ...base(req.body), destinationHolder: req.body?.destinationHolder,
                assertCanTransfer: ({ thing, count, sourceHolder, destinationHolder }) => {
                    if (count !== thing.count) throw new Error(`members.${thing.id}.count: collapsed group drag moves this full stack of ${thing.count}; expand it for a partial transfer.`);
                    if (thing.thingType !== 'item') throw new Error(`members.${thing.id}: only portable items can move in a grouped drag.`);
                    assertThingVisibleToPlayerForInteraction(thing, { action: 'bulk transfer' });
                    if (thing.isEquipped || thing.equippedSlot || thing.moduleInstalledOnItemId || thing.installedModuleIds?.length) {
                        throw new Error(`members.${thing.id}: equipped items and installed module relationships need their individual native action; expand this group.`);
                    }
                    const actual = resolveItemFamilyMigrationHolder(thing);
                    if (actual.type !== sourceHolder.type || actual.id !== sourceHolder.id) {
                        throw new Error(`members.${thing.id}: real holder is ${actual.type}:${actual.id}, not ${sourceHolder.type}:${sourceHolder.id}; refresh the group.`);
                    }
                    if (destinationHolder.type === 'container') {
                        const target = Thing.getById(destinationHolder.id);
                        if (thing.id === target?.id || (thing.isContainer && thing.containsThingRecursive?.(target?.id))) {
                            throw new Error(`members.${thing.id}: a container cannot be moved into itself or its descendants; expand the group and choose another holder.`);
                        }
                    }
                    return true;
                },
                assertDestination: ({ destinationHolder }) => {
                    const destination = resolveItemBulkHolder(destinationHolder);
                    if (destination.type === 'barter') throw new Error('Bulk trade requires the native barter transaction.');
                    return true;
                }
            }, { gameEpoch: req.body?.gameEpoch, freshnessToken: req.body?.freshnessToken });
            for (const { thingId, count } of plan.operations) {
                const thing = Thing.getById(thingId);
                moved.push({ thing, before: thing.toJSON(), sourceThingId: thingId, count, survivingThingId: thing.id });
                addToHolder(thing, plan.destinationHolder);
            }
            res.json({ success: true, moved: moved.map(({ sourceThingId, count, survivingThingId }) => ({ sourceThingId, count, survivingThingId })),
                sourceHolder: plan.sourceHolder, destinationHolder: plan.destinationHolder,
                things: moved.map(({ thing }) => thing.toJSON()), message: `Moved ${moved.length} item stack${moved.length === 1 ? '' : 's'}.` });
        } catch (error) {
            const rollbackErrors = [];
            for (const { thing, before } of moved.slice().reverse()) {
                try {
                    if (!resolveItemBulkHolder(req.body.sourceHolder).thingIds.includes(thing.id)) {
                        addToHolder(thing, req.body.sourceHolder);
                    }
                    thing.replaceStateFrom(Thing.fromJSON(before, { register: false }), {
                        preserveCreatedAt: false, restoreLastUpdated: true
                    });
                }
                catch (cause) { rollbackErrors.push(cause); }
            }
            fail(res, rollbackErrors.length ? new AggregateError([error, ...rollbackErrors], 'Bulk transfer failed and holder rollback was incomplete.', { cause: error }) : error);
        }
    });
}

module.exports = { registerItemBulkTransferApiRoutes, resolveItemBulkHolder };
