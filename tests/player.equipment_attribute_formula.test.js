'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Player = require('../Player.js');
const Globals = require('../Globals.js');
const ModExtensionRegistry = require('../ModExtensionRegistry.js');
const { validateEquipmentAttributeBonusFormula } = require('../utils/equipment-attribute-bonus.js');
const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');
const defaultConfig = yaml.load(fs.readFileSync(path.join(__dirname, '..', 'config.default.yaml'), 'utf8'));

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

function fixture(run) {
    return withTempPlayerEnvironment({ manageModRegistry: true }, () => {
        Globals.modExtensionRegistry = null;
        Globals.config.formulas.equipment_attribute_bonus = defaultConfig.formulas.equipment_attribute_bonus;
        const actor = new Player({ id: 'gear-formula-test', name: 'Gear Tester', level: 7, attributes: { strength: 5 } });
        const items = [];
        actor.getInventoryItems = () => items;
        return run(actor, items);
    });
}

function equipped(bonus, attribute = 'strength') {
    return { isEquipped: true, getAttributeBonus: name => name === attribute ? bonus : 0 };
}

test('equipment bonus scales the net stacked bonus once at the threshold', () => fixture((actor, items) => {
    for (const bonus of [-5, 0, 9, 10, 10.5, 20]) {
        items.splice(0, items.length, equipped(bonus));
        const expected = bonus <= 10 ? bonus : 10 + 10 * Math.log(bonus / 10);
        near(actor.getModifiedAttribute('strength'), 5 + expected);
    }
    items.splice(0, items.length, equipped(8), equipped(12), { ...equipped(100), isEquipped: false });
    near(actor.getModifiedAttribute('strength'), 15 + 10 * Math.log(2));
    items.push(equipped(-15));
    near(actor.getModifiedAttribute('strength'), 10);
    assert.equal(actor.getModifiedAttribute('unknown'), null);
}));

test('equipment bonus formula is configurable and receives the wearer level', () => fixture((actor, items) => {
    items.push(equipped(20));
    Globals.config.formulas.equipment_attribute_bonus = 'bonus';
    near(actor.getModifiedAttribute('strength'), 25);
    Globals.config.formulas.equipment_attribute_bonus = 'bonus / 2 + level';
    near(actor.getModifiedAttribute('strength'), 22);
    items.length = 0;
    near(actor.getModifiedAttribute('strength'), 5);
}));

test('an unmerged configuration without the formula uses the shipped default', () => fixture((actor, items) => {
    delete Globals.config.formulas.equipment_attribute_bonus;
    items.push(equipped(20));
    near(actor.getModifiedAttribute('strength'), 15 + 10 * Math.log(2));
}));

test('equipment mod contributions stack with gear while other mod bonuses stay outside the formula', () => fixture((actor, items) => {
    const registry = new ModExtensionRegistry();
    registry.registerAttributeModifierContributor({ modName: 'equipment-test', contributor: () => 8, equipment: true });
    registry.registerAttributeModifierContributor({ modName: 'other-test', contributor: () => 3 });
    Globals.modExtensionRegistry = registry;
    items.push(equipped(12));
    near(actor.getModifiedAttribute('strength'), 5 + 10 + 10 * Math.log(2) + 3);
}));

test('equipment formula validation identifies unknown variables and non-finite results', () => {
    const config = expression => ({ formulas: { equipment_attribute_bonus: expression } });
    assert.throws(() => validateEquipmentAttributeBonusFormula(config('bonus + rank')), /formulas\.equipment_attribute_bonus.*rank.*bonus and level/i);
    assert.throws(() => validateEquipmentAttributeBonusFormula(config('bonus / 0')), /formulas\.equipment_attribute_bonus.*finite/i);
    assert.throws(() => validateEquipmentAttributeBonusFormula(config(null)), /formulas\.equipment_attribute_bonus/i);
    assert.throws(() => validateEquipmentAttributeBonusFormula(config('  ')), /formulas\.equipment_attribute_bonus/i);
});
