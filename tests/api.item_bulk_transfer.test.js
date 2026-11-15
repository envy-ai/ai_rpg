'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const Location = require('../Location.js');
const Region = require('../Region.js');
const { registerItemBulkTransferApiRoutes } = require('../ItemBulkTransferApi.js');
const rarities = Thing.getAllRarityDefinitions().map(entry => entry.key);
function setup() {
    Thing.clear();
    const source = new Thing({ id: 'bulk_src', name: 'Source chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const destination = new Thing({ id: 'bulk_dst', name: 'Destination chest', description: 'A chest.', thingType: 'item', isContainer: true });
    const first = new Thing({ id: 'bulk_a', name: 'Lamp', description: 'A lamp.', thingType: 'item', rarity: rarities[0], level: 1, count: 2 });
    const second = new Thing({ id: 'bulk_b', name: 'Lamp', description: 'A lamp.', thingType: 'item', rarity: rarities.at(-1), level: 2, count: 1 });
    source.addInventoryItem(first, { mergeStacks: false }); source.addInventoryItem(second, { mergeStacks: false });
    const routes = new Map(); registerItemBulkTransferApiRoutes({ post(path, handler) { routes.set(path, handler); } }, { getEpoch: () => 5 });
    const call = (path, body) => { const result = { status: 200 }; const res = { set() { return this; }, status(code) { result.status = code; return this; }, json(value) { result.body = value; return this; } }; routes.get(path)({ body }, res); return result; };
    const body = { sourceHolder: { type: 'container', id: source.id }, destinationHolder: { type: 'container', id: destination.id }, members: [{ thingId: first.id, count: 2 }, { thingId: second.id, count: 1 }] };
    const preview = () => call('/api/things/bulk-transfer/preview', body);
    return { source, destination, first, second, body, call, preview };
}
test.afterEach(() => { Thing.clear(); for (const location of Location.getAll()) Location.removeFromIndex(location); Region.clear(); });

test('native bulk routes move exact mixed-tier records into container without merging', () => {
    const { source, destination, first, second, body, call, preview } = setup();
    const token = preview(); assert.equal(token.status, 200, token.body.error);
    const result = call('/api/things/bulk-transfer', { ...body, ...token.body });
    assert.equal(result.status, 200, result.body.error);
    assert.deepEqual(source.getInventoryItems(), []);
    assert.deepEqual(destination.getInventoryItems().map(item => item.id).sort(), [first.id, second.id]);
    assert.equal(first.count, 2); assert.equal(second.count, 1);
    assert.deepEqual(result.body.moved.map(row => row.survivingThingId).sort(), [first.id, second.id]);
});

test('stale and partial requests or second placement failures leave all stacks in source', () => {
    const { source, destination, first, second, body, call, preview } = setup();
    let token = preview().body;
    first.count = 1;
    let result = call('/api/things/bulk-transfer', { ...body, ...token });
    assert.notEqual(result.status, 200); assert.deepEqual(source.getInventoryItems().map(item => item.id).sort(), [first.id, second.id]);
    first.count = 2;
    token = preview().body;
    result = call('/api/things/bulk-transfer', { ...body, ...token, members: [{ thingId: first.id, count: 1 }, body.members[1]] });
    assert.notEqual(result.status, 200); assert.deepEqual(destination.getInventoryItems(), []);
    const partialBody = { ...body, members: [{ thingId: first.id, count: 1 }, body.members[1]] };
    const partialToken = call('/api/things/bulk-transfer/preview', partialBody).body;
    result = call('/api/things/bulk-transfer', { ...partialBody, ...partialToken });
    assert.notEqual(result.status, 200); assert.match(result.body.error, /full stack|partial/i);
    assert.deepEqual(source.getInventoryItems().map(item => item.id).sort(), [first.id, second.id]);
    const originalAdd = destination.addInventoryItem.bind(destination);
    destination.addInventoryItem = (thing, options) => { if (thing.id === second.id) throw new Error('second placement failed'); return originalAdd(thing, options); };
    token = preview().body;
    const before = [first.toJSON(), second.toJSON()];
    result = call('/api/things/bulk-transfer', { ...body, ...token });
    assert.notEqual(result.status, 200); assert.match(result.body.error, /second placement failed/);
    assert.deepEqual([first.toJSON(), second.toJSON()], before);
    assert.deepEqual(source.getInventoryItems().map(item => item.id).sort(), [first.id, second.id]);
    assert.deepEqual(destination.getInventoryItems(), []);
    assert.equal(first.count, 2); assert.equal(second.count, 1);
});

test('native bulk transfer to a location preserves both variants and rejects a stale epoch', () => {
    const { source, first, second, body, call, preview } = setup();
    const region = new Region({ id: 'bulk_region', name: 'Region', description: 'A region.' });
    const location = new Location({ id: 'bulk_location', name: 'Room', description: 'A room.', regionId: region.id });
    const token = preview().body;
    let result = call('/api/things/bulk-transfer', { ...body, ...token, gameEpoch: 4, destinationHolder: { type: 'location', id: location.id } });
    assert.notEqual(result.status, 200); assert.equal(source.getInventoryItems().length, 2);
    result = call('/api/things/bulk-transfer', { ...body, ...token, destinationHolder: { type: 'location', id: location.id } });
    assert.equal(result.status, 200, result.body.error);
    assert.deepEqual(location.thingIds.slice().sort(), [first.id, second.id]);
    assert.deepEqual(source.getInventoryItems(), []);
    assert.equal(first.count, 2); assert.equal(second.count, 1);
});

test('bulk API rejects player/NPC role spoofing before moving items', () => {
    const Player = require('../Player.js'), Globals = require('../Globals.js');
    const previous = Globals.currentPlayer, previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), baseHealthPerLevel: 10 };
    const { source, destination, first, second, body, call, preview } = setup();
    const player = new Player({ id: 'bulk_actual_player', name: 'Player' });
    const npc = new Player({ id: 'bulk_actual_npc', name: 'NPC', isNPC: true });
    Globals.currentPlayer = player;
    try {
        const token = preview().body;
        for (const holder of [{ type: 'npc', id: player.id }, { type: 'player', id: npc.id }]) {
            const result = call('/api/things/bulk-transfer', { ...body, ...token, destinationHolder: holder });
            assert.notEqual(result.status, 200); assert.match(result.body.error, /holder.type|current player|authoritative/i);
            assert.deepEqual(source.getInventoryItems().map(item => item.id).sort(), [first.id, second.id]);
            assert.deepEqual(destination.getInventoryItems(), []);
        }
    } finally { Globals.currentPlayer = previous; Globals.config = previousConfig; Player.clearRuntimeRegistries(); }
});
