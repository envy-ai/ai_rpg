'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const Plan = require('../ItemBulkTransferPlan.js');
test.afterEach(() => Thing.clear());
function fixture() {
    Thing.clear();
    const one = new Thing({ id: 'bulk_one', name: 'Lamp', description: 'A lamp.', thingType: 'item', count: 2 });
    const two = new Thing({ id: 'bulk_two', name: 'Lamp', description: 'A lamp.', thingType: 'item', count: 1, level: 2 });
    const ledger = { source: [one.id, two.id], destination: [] };
    const options = { sourceHolder: { type: 'player', id: 'source' }, destinationHolder: { type: 'container', id: 'destination' },
        members: [{ thingId: one.id, count: 2 }, { thingId: two.id, count: 1 }], epoch: 7,
        resolveHolder: holder => ({ thingIds: ledger[holder.id] }), resolveThing: id => Thing.getById(id),
        assertCanTransfer: () => true, assertDestination: () => true };
    return { one, two, ledger, options };
}

test('preview pins exact holder ledger, counts and mechanics; images do not invalidate it', () => {
    const { one, two, ledger, options } = fixture();
    const token = Plan.preview(options);
    assert.ok(Object.isFrozen(token)); assert.ok(Object.isFrozen(token.members));
    one.imageId = 'new-art';
    const plan = Plan.validateCommit(options, token);
    assert.deepEqual(plan.members, options.members);
    assert.ok(Object.isFrozen(plan.operations[0]));
    const original = [one.toJSON(), two.toJSON(), structuredClone(ledger)];
    one.count = 1;
    assert.throws(() => Plan.validateCommit(options, token), /count|freshness/i);
    one.count = 2;
    two.description = 'Changed mechanics';
    assert.throws(() => Plan.validateCommit(options, token), /freshness|mechanics/i);
    two.description = 'A lamp.';
    ledger.source.push('missing');
    assert.throws(() => Plan.validateCommit(options, token), /missing/i);
    ledger.source.pop();
    assert.throws(() => Plan.validateCommit({ ...options, epoch: 8 }, token), /different loaded game|epoch/i);
    const stable = value => { const copy = structuredClone(value); delete copy.lastUpdated; return copy; };
    assert.deepEqual([stable(one.toJSON()), stable(two.toJSON()), ledger], [stable(original[0]), stable(original[1]), original[2]]);
});

test('duplicate, shortage, missing IDs and destination failures reject before moving any member', () => {
    const { one, two, ledger, options } = fixture();
    const before = [one.toJSON(), two.toJSON(), structuredClone(ledger)];
    assert.throws(() => Plan.preview({ ...options, members: [options.members[0], options.members[0]] }), /repeats/i);
    assert.throws(() => Plan.preview({ ...options, members: [{ thingId: one.id, count: 3 }] }), /only 2/i);
    assert.throws(() => Plan.preview({ ...options, members: [{ thingId: 'outside', count: 1 }] }), /source holder/i);
    const token = Plan.preview(options); let checked = 0;
    assert.throws(() => Plan.validateCommit({ ...options, assertCanTransfer: () => { if (++checked === 2) throw new Error('second item protected'); } }, token), /second item protected/);
    assert.equal(checked, 2);
    assert.throws(() => Plan.validateCommit({ ...options, assertDestination: () => { throw new Error('aggregate capacity exceeded'); } }, token), /aggregate capacity/i);
    assert.throws(() => Plan.validateCommit({ ...options, destinationHolder: { type: 'barter', id: 'destination' } }, token), /barter/i);
    assert.deepEqual([one.toJSON(), two.toJSON(), ledger], before);
});
