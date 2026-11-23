'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const start = source.indexOf('function findRemoteActionItemFamilies(');
const end = source.indexOf('\nfunction buildBasePromptContext(', start);
assert.ok(start >= 0 && end > start);

test('native remote lookup validates holder and visibility and suppresses locally present families', () => {
    const local = { id: 'local', name: 'Room', thingIds: ['local_lamp'], npcIds: [] };
    const remote = { id: 'house', name: "Bob's house", thingIds: ['key', 'hidden', 'wrong'], npcIds: [] };
    const player = { id: 'player', name: 'Player', getPartyMembers: () => [], getInventoryItems: () => [] };
    const make = (id, name, family, extra = {}) => ({ id, name, count: 1, metadata: { itemFamilyId: family, locationId: id === 'local_lamp' ? 'local' : 'house' }, ...extra });
    const all = [make('local_lamp', 'Lamp', 'itemfamily_1'), make('key', 'Key', 'itemfamily_2'),
        make('hidden', 'Key', 'itemfamily_2', { hiddenFromPlayer: true }), make('wrong', 'Key', 'itemfamily_3')];
    const context = { Globals: { location: local }, currentPlayer: player, players: new Map(), things: new Map(all.map(item => [item.id, item])),
        gameLocations: new Map([[local.id, local], [remote.id, remote]]), Player: { getById: () => null },
        Thing: { getById: () => null, getAllByName: name => all.filter(item => item.name === name) }, Location: { get: () => null },
        ItemCatalogue: { searchFamilies: () => [{ family: { id: 'itemfamily_1', name: 'Lamp' } }, { family: { id: 'itemfamily_2', name: 'Key' } }] } };
    vm.runInNewContext(`${source.slice(start, end)}\nthis.lookup = findRemoteActionItemFamilies;`, context);
    const rows = context.lookup('Find the key', item => ({ id: item.id, name: item.name }));
    assert.equal(rows.length, 1); assert.equal(rows[0].item.id, 'key');
    assert.equal(rows[0].locationName, "Bob's house"); assert.equal(rows[0].holder, "Bob's house scene");
});
