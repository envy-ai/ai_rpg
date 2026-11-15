'use strict';

const { createHash, timingSafeEqual } = require('crypto');
const holderTypes = new Set(['player', 'npc', 'barter', 'container', 'location']);
const fail = (field, message, fix) => {
    const error = new Error(`${field}: ${message} ${fix}`);
    error.field = field; error.fix = fix;
    throw error;
};
const freeze = value => {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
    }
    return value;
};
const sameHolder = (a, b) => a.type === b.type && a.id === b.id;

/** Read-only native-ledger preflight. The host owns the atomic move/rollback. */
class ItemBulkTransferPlan {
    static holder(value, field) {
        if (!value || !holderTypes.has(value.type) || typeof value.id !== 'string' || !value.id.trim()) {
            fail(field, 'A real player, NPC, barter, container or location holder is required.', 'Use the holder identity supplied by this collection; expand the group for single-item targets.');
        }
        return { type: value.type, id: value.id };
    }

    static snapshot({ sourceHolder, members, epoch, resolveHolder, resolveThing } = {}) {
        const source = this.holder(sourceHolder, 'sourceHolder');
        if (!Number.isSafeInteger(epoch) || epoch < 0) fail('gameEpoch', 'The current runtime epoch must be a nonnegative safe integer.', 'Use the server’s current loaded-game epoch.');
        if (typeof resolveHolder !== 'function' || typeof resolveThing !== 'function') {
            fail('resolver', 'Authoritative holder and Thing resolvers are required.', 'Resolve the native holder ledger and its real Things on the server.');
        }
        if (!Array.isArray(members) || !members.length) fail('members', 'The exact visible member list is required.', 'Capture at least one eligible Thing ID and quantity when starting the drag.');
        const ledger = this.ledger(source, resolveHolder, resolveThing);
        const ids = new Set();
        const selected = members.map((member, index) => {
            const field = `members[${index}]`;
            if (!member || typeof member.thingId !== 'string' || !member.thingId.trim()) fail(`${field}.thingId`, 'A real Thing ID is required.', 'Use the exact visible collection record.');
            if (ids.has(member.thingId)) fail(`${field}.thingId`, `Thing ${member.thingId} repeats.`, 'Include each record once with its complete selected quantity.');
            ids.add(member.thingId);
            if (!Number.isSafeInteger(member.count) || member.count <= 0) fail(`${field}.count`, 'Count must be a positive safe integer.', 'Use the selected record’s visible eligible quantity.');
            const record = ledger.get(member.thingId);
            if (!record) fail(`${field}.thingId`, `Thing ${member.thingId} is no longer in the source holder.`, 'Refresh the collection and start a new drag.');
            if (member.count > record.count) fail(`${field}.count`, `Requested ${member.count} from ${member.thingId}, but only ${record.count} remain.`, 'Refresh the collection and start a new drag; no members were moved.');
            return { thingId: member.thingId, count: member.count };
        });
        const state = { gameEpoch: epoch, sourceHolder: source,
            sourceLedger: [...ledger.values()].map(({ thingId, count, checksum }) => ({ thingId, count, checksum }))
                .sort((a, b) => a.thingId < b.thingId ? -1 : a.thingId > b.thingId ? 1 : 0),
            members: [...selected].sort((a, b) => a.thingId < b.thingId ? -1 : a.thingId > b.thingId ? 1 : 0) };
        return { state, members: selected, ledger, sourceHolder: source };
    }

    static ledger(holder, resolveHolder, resolveThing) {
        const resolved = resolveHolder(holder);
        if (!resolved || !Array.isArray(resolved.thingIds)) fail('holder.thingIds', `Holder ${holder.type}:${holder.id} has no authoritative ledger.`, 'Resolve its native ledger before attempting a transfer.');
        const ledger = new Map();
        for (const thingId of resolved.thingIds) {
            if (typeof thingId !== 'string' || !thingId || ledger.has(thingId)) fail('holder.thingIds', `Holder ${holder.type}:${holder.id} has an invalid or repeated Thing ID.`, 'Repair the holder ledger before transferring.');
            const thing = resolveThing(thingId);
            if (!thing || thing.id !== thingId) fail('holder.thingIds', `Holder ${holder.type}:${holder.id} references missing Thing ${thingId}.`, 'Refresh or repair the holder before transferring.');
            if (!Number.isSafeInteger(thing.count) || thing.count < 0) fail(`things.${thingId}.count`, 'The stored count must be a nonnegative safe integer.', 'Repair the item count before transferring.');
            const checksum = thing.checksum;
            if (typeof checksum !== 'string' || !checksum) fail(`things.${thingId}.checksum`, 'A native mechanical checksum is required.', 'Resolve the actual server Thing rather than a client display record.');
            ledger.set(thingId, { thingId, count: thing.count, checksum, thing });
        }
        return ledger;
    }

    static preview(options) {
        const snapshot = this.snapshot(options);
        return freeze({ gameEpoch: snapshot.state.gameEpoch,
            freshnessToken: createHash('sha256').update(JSON.stringify(snapshot.state)).digest('hex'),
            members: snapshot.members });
    }

    static validateCommit(options, token) {
        const snapshot = this.snapshot(options);
        if (!token || token.gameEpoch !== options.epoch || !/^[a-f0-9]{64}$/.test(token.freshnessToken || '')) {
            fail('freshnessToken', 'The drag preview is missing, invalid or belongs to a different loaded game.', 'Refresh the collection and start a new drag.');
        }
        const expected = createHash('sha256').update(JSON.stringify(snapshot.state)).digest('hex');
        if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(token.freshnessToken, 'hex'))) {
            fail('freshnessToken', 'The source ledger, quantities or item mechanics changed after this drag began.', 'Refresh the collection and start a new drag; no members were moved.');
        }
        const destination = this.holder(options.destinationHolder, 'destinationHolder');
        if (sameHolder(snapshot.sourceHolder, destination)) fail('destinationHolder', 'Source and destination are the same holder.', 'Drop the group into another compatible holder.');
        if (snapshot.sourceHolder.type === 'barter' || destination.type === 'barter') fail('destinationHolder', 'Barter stock moves through the native priced trade transaction.', 'Stage the group in the trade columns, then confirm the trade.');
        const destinationLedger = this.ledger(destination, options.resolveHolder, options.resolveThing);
        if (typeof options.assertCanTransfer !== 'function' || typeof options.assertDestination !== 'function') {
            fail('preflight', 'Native member and aggregate destination checks are required.', 'Supply the operation’s eligibility, equipment/module, container and capacity preflight before moving any member.');
        }
        const check = (callback, value, field) => {
            const result = callback(value);
            if (result && typeof result.then === 'function') fail(field, 'Transfer preflight must finish synchronously before mutation.', 'Complete asynchronous preparation before validating and committing the move.');
            if (result === false) fail(field, 'The native transfer preflight rejected this group.', 'Expand the group and select eligible children, or choose a compatible destination.');
        };
        const things = snapshot.members.map(({ thingId }) => snapshot.ledger.get(thingId).thing);
        snapshot.members.forEach(member => {
            if (destinationLedger.has(member.thingId)) fail('destinationHolder', `Thing ${member.thingId} is already present in the destination ledger.`, 'Resolve the conflicting holder membership before moving this group.');
            check(options.assertCanTransfer, { ...member, thing: snapshot.ledger.get(member.thingId).thing,
                sourceHolder: snapshot.sourceHolder, destinationHolder: destination }, `members.${member.thingId}`);
        });
        check(options.assertDestination, { sourceHolder: snapshot.sourceHolder, destinationHolder: destination,
            members: snapshot.members.map(member => ({ ...member })), things }, 'destinationHolder');
        return freeze({ gameEpoch: options.epoch, freshnessToken: expected,
            sourceHolder: snapshot.sourceHolder, destinationHolder: destination,
            members: snapshot.members.map(member => ({ ...member })),
            operations: snapshot.members.map(member => ({ thingId: member.thingId, count: member.count,
                sourceHolder: { ...snapshot.sourceHolder }, destinationHolder: { ...destination } })) });
    }
}

module.exports = ItemBulkTransferPlan;
