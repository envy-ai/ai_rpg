'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(things, actors = [{ id: 'exis', name: 'Exis', locationId: 'remote', inventory: [{ id: 'bag' }, { id: 'crate' }] }]) {
    const source = fs.readFileSync(require.resolve('../views/index.njk'), 'utf8');
    const start = source.indexOf('        function resolveSummonThingOrigin(');
    const end = source.indexOf('        async function applySummonLocationUpdate(', start);
    assert.ok(start >= 0 && end > start, 'summon origin helpers must be present');
    const sandbox = { getLocationMenuContext: () => ({ id: 'here' }),
        gatherSummonResources: async () => ({ actorDirectory: { list: actors, map: new Map(actors.map(actor => [actor.id, actor])), currentPlayerId: 'player' }, locationLabelMap: new Map([['here', 'Here'], ['remote', 'Docks']]) }),
        fetch: async () => ({ ok: true, json: async () => ({ success: true, things }) }),
        resolveThingBooleanFlag: (thing, key) => Boolean(thing[key] ?? thing.metadata?.[key]) };
    vm.createContext(sandbox);
    vm.runInContext(`${source.slice(start, end)}\nthis.gather = gatherSummonThingOptions;`, sandbox);
    return sandbox.gather();
}

const thing = (id, name, metadata = {}, containedThingIds = []) => ({ id, name, thingType: 'item', metadata, isContainer: true, containedThingIds });

test('summon origins include nested container and root holder while keeping current nested contents', async () => {
    const things = [thing('loose-here', 'Loose here', { locationId: 'here' }), thing('bag', 'Bag'),
        thing('crate', 'Requested Supply Crate', {}, ['inner']), thing('inner', 'Seed crate', { containerId: 'crate' }, ['seed']),
        thing('seed', 'A seed', { containerId: 'inner' }), thing('outer', 'Outer box', { locationId: 'remote' }, ['mid']),
        thing('mid', 'Inner box', { containerId: 'outer' }, ['gem']), thing('gem', 'A gem', { containerId: 'mid' }),
        thing('local-box', 'Local box', { locationId: 'here' }, ['local-item']), thing('local-item', 'Local item', { containerId: 'local-box' }),
        thing('unattached', 'Unattached')];
    const options = await fixture(things);
    const byId = Object.fromEntries(options.map(option => [option.id, option]));
    assert.equal(byId['loose-here'], undefined);
    assert.equal(byId.bag.originLabel, "Exis's inventory");
    assert.equal(byId.seed.originLabel, "Exis's inventory › Requested Supply Crate › Seed crate");
    assert.equal(byId.gem.originLabel, 'Docks › Outer box › Inner box');
    assert.equal(byId.gem.locationId, 'remote');
    assert.equal(byId['local-item'].originLabel, 'Here › Local box');
    assert.equal(byId.unattached.originLabel, 'Unknown location');
});

test('summon origin rejects missing parents and containment cycles with useful identity', async () => {
    await assert.rejects(fixture([thing('orphan', 'Orphan', { containerId: 'missing' })]), error => /orphan/i.test(error.message) && /missing/i.test(error.message));
    await assert.rejects(fixture([thing('a', 'A', { containerId: 'b' }, ['b']), thing('b', 'B', { containerId: 'a' }, ['a'])]), /cycl/i);
});

test('barter, stale barter markers, party location and conflicting ledgers use actual holder records', async () => {
    const actors = [
        { id: 'player', name: 'Player', locationId: 'here', inventory: [], barterInventory: [] },
        { id: 'merchant', name: 'Merchant', locationId: 'remote', inventory: [], barterInventory: [{ id: 'stock' }] },
        { id: 'ally', name: 'Ally', locationId: 'remote', isInPlayerParty: true, inventory: [{ id: 'party-box' }], barterInventory: [] }
    ];
    const things = [thing('stock', 'Stock crate', {}, ['stock-item']),
        thing('stock-item', 'Stock item', { containerId: 'stock' }),
        thing('stale', 'Former stock', { barterOwnerId: 'merchant', locationId: 'remote' }),
        thing('party-box', 'Ally box', {}, ['party-item']),
        thing('party-item', 'Ally item', { containerId: 'party-box' })];
    const options = Object.fromEntries((await fixture(things, actors)).map(option => [option.id, option]));
    assert.equal(options['stock-item'].originLabel, "Merchant's barter stock › Stock crate");
    assert.equal(options.stale.originLabel, 'Docks');
    assert.equal(options['party-item'].originLabel, "Ally's inventory › Ally box");
    assert.equal(options['party-item'].locationId, 'here');
    await assert.rejects(fixture([thing('conflict', 'Conflicted', { ownerId: 'ally', locationId: 'remote' })], actors), /conflict/i);
});
