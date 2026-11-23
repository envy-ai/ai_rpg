'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Player = require('../Player.js');
const Thing = require('../Thing.js');
const Globals = require('../Globals.js');
const { createTempDefsDir, withStandardTestConfig } = require('./helpers/needBarFixtures.js');

async function world(fn) {
    const original = { baseDir: Globals.baseDir, config: Globals.config };
    const dir = createTempDefsDir({ prefix: 'npc-equip-' });
    fs.writeFileSync(path.join(dir, 'defs/gear_slots.yaml'), 'gear_slots:\n  hands:\n    - Right hand\n    - Left hand\n');
    Globals.baseDir = dir; Globals.config = withStandardTestConfig(original.config);
    Player.clearRuntimeRegistries(); Player.reloadDefinitionCaches({ refreshInstances: false });
    try {
        const actor = new Player({ id: 'npc_equip_test', name: 'Ada', isNPC: true });
        const sword = new Thing({ id: 'sword_equip_test', name: 'Sword', description: 'A sword.', thingType: 'item', slot: 'hands' });
        const rock = new Thing({ id: 'rock_equip_test', name: 'Rock', description: 'A rock.', thingType: 'item' });
        await fn({ actor, sword, rock });
    } finally {
        Player.setNpcInventoryChangeHandler(null); Player.clearRuntimeRegistries(); Thing.clear();
        Globals.baseDir = original.baseDir; Globals.config = original.config; Player.reloadDefinitionCaches({ refreshInstances: false });
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

test('NPC equipment queue ignores unsuitable items and batches eligible acquisitions', async () => world(async ({ actor, sword, rock }) => {
    let calls = 0;
    Player.setNpcInventoryChangeHandler(async () => { calls++; });
    actor.addInventoryItem(rock, { suppressNpcEquip: true }); actor.addInventoryItem(sword, { suppressNpcEquip: true });
    assert.equal(actor.queueNpcEquipmentCheck(rock), false);
    assert.equal(actor.queueNpcEquipmentCheck(sword), true);
    actor.queueNpcEquipmentCheck(sword);
    await actor.flushNpcEquipmentCheck();
    assert.equal(calls, 1);
}));

test('explicit NPC equipment decisions guard slots and removed items against in-flight automatic choices', async () => world(async ({ actor, sword }) => {
    actor.addInventoryItem(sword, { suppressNpcEquip: true });
    let begin, finish;
    const started = new Promise(resolve => { begin = resolve; });
    const wait = new Promise(resolve => { finish = resolve; });
    let result;
    Player.setNpcInventoryChangeHandler(async ({ canAssignSlot, canAssignItem }) => {
        begin(); await wait;
        result = { right: canAssignSlot('Right hand'), left: canAssignSlot('Left hand'), item: canAssignItem(sword) };
    });
    actor.queueNpcEquipmentCheck(sword);
    const pending = actor.flushNpcEquipmentCheck();
    await started;
    assert.equal(actor.equipItemInSlot(sword, 'Right hand', { explicitNpcEquipment: true }), true);
    assert.equal(actor.unequipItemId(sword.id, { explicitNpcEquipment: true }), true);
    finish(); await pending;
    assert.equal(result.right, false); assert.equal(result.item, false);
}));

test('same batch transfer equips NPC explicitly before one guarded automatic check, and unequip works', async () => world(async ({ actor, sword, rock }) => {
    const Events = require('../Events.js');
    const giver = new Player({ id: 'giver_equip_test', name: 'Giver', isNPC: false });
    giver.addInventoryItem(sword, { suppressNpcEquip: true });
    const things = new Map([[sword.id, sword], [rock.id, rock]]);
    let calls = 0, guarded;
    Player.setNpcInventoryChangeHandler(async ({ canAssignSlot }) => { calls++; guarded = canAssignSlot('Right hand'); });
    Events.initialize({ things, findActorByName: name => name === 'Ada' ? actor : name === 'Giver' ? giver : null,
        getConfig: () => ({ omit_npc_generation: true }) });
    try {
        const equip = { npcName: 'Ada', fullItemName: sword.id, action: 'equip', slotName: 'Right hand' };
        await Events.applyEventOutcomes({ parsed: { transfer_item: [{ giver: 'Giver', item: sword.id, quantity: 1, receiver: 'Ada' }], equip_item: [equip] }, rawEntries: {} }, {});
        assert.equal(actor.hasInventoryItem(sword), true);
        assert.equal(actor.getGear()['Right hand'].itemId, sword.id);
        assert.equal(equip.applied, true); assert.equal(calls, 1); assert.equal(guarded, false);
        const remove = { npcName: 'Ada', fullItemName: sword.id, action: 'unequip' };
        await Events.applyEventOutcomes({ parsed: { equip_item: [remove] }, rawEntries: {} }, {});
        assert.equal(remove.applied, true); assert.notEqual(actor.getGear()['Right hand'].itemId, sword.id);
        const invalid = { npcName: 'Ada', fullItemName: rock.id, action: 'equip' };
        await Events.applyEventOutcomes({ parsed: { equip_item: [invalid] }, rawEntries: {} }, {});
        assert.equal(invalid.applied, false);
    } finally { Events.initialize({}); }
}));

test('NPC event resolves family and name and moves an equipped item between compatible slots', async () => world(async ({ actor, sword }) => {
    const Events = require('../Events.js');
    sword.metadata = { ...sword.metadata, itemFamilyId: 'itemfamily_1' };
    actor.addInventoryItem(sword, { suppressNpcEquip: true });
    Events.initialize({ things: new Map([[sword.id, sword]]), findActorByName: name => name === 'Ada' ? actor : null, getConfig: () => ({ omit_npc_generation: true }) });
    try {
        const equip = { npcName: 'Ada', fullItemName: 'itemfamily_1', action: 'equip', slotName: 'Right hand' };
        await Events.applyEventOutcomes({ parsed: { equip_item: [equip] }, rawEntries: {} }, {});
        assert.equal(equip.applied, true);
        const move = { npcName: 'Ada', fullItemName: 'Sword', action: 'equip', slotName: 'Left hand' };
        await Events.applyEventOutcomes({ parsed: { equip_item: [move] }, rawEntries: {} }, {});
        assert.equal(move.applied, true);
        assert.equal(actor.getGear()['Left hand'].itemId, sword.id);
        assert.notEqual(actor.getGear()['Right hand'].itemId, sword.id);
    } finally { Events.initialize({}); }
}));
