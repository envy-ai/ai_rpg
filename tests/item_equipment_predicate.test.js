'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const nodeEquipment = require('../public/js/item-equipment.js');
const browser = { window: {} };
vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/item-equipment.js'), 'utf8'), browser);

test('browser and server agree on native weapon and equippable tool classification', () => {
    const cases = [
        [{ itemTypeDetail: 'Melee Weapon', slot: 'hands' }, true],
        [{ metadata: { category: 'Weapon', slot: 'gloves' } }, true],
        [{ metadata: { itemType: 'Tool' }, slot: 'accessory' }, true],
        [{ itemTypeDetail: 'Tool', slot: 'N/A' }, false],
        [{ itemTypeDetail: 'Tool' }, false],
        [{ itemTypeDetail: 'Armor', slot: 'gloves', name: 'Weapon Gloves' }, false],
        [{ itemTypeDetail: 'Weaponized armor', slot: 'body' }, false],
        [{ slot: 'weapon' }, true],
    ];
    for (const [item, expected] of cases) {
        assert.equal(nodeEquipment.isWeaponThing(item), expected, JSON.stringify(item));
        assert.equal(browser.window.ItemEquipment.isWeaponThing(item), expected, JSON.stringify(item));
    }
});
