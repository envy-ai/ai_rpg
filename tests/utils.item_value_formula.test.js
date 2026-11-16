'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    FORMULA_PATH,
    resolveItemValueFormula,
    validateItemValueFormula,
    evaluateItemValue,
} = require('../utils/item-value-formula.js');

const formulaConfig = formula => ({ formulas: { items: { value: formula } } });
const defaultFormula = 'base_price * (5 + level) / (5 + base_level)';
const config = formulaConfig(defaultFormula);

test('item value formula scales the observed tier baseline and rounds only the final unit value', () => {
    assert.equal(FORMULA_PATH, 'formulas.items.value');
    assert.equal(resolveItemValueFormula(config), defaultFormula);
    assert.equal(validateItemValueFormula(config), defaultFormula);
    for (const [level, expected] of [[1, 60], [5, 100], [10, 150]]) {
        assert.equal(evaluateItemValue({ basePrice: 100, baseLevel: 5, level }, config), expected);
    }
    assert.equal(evaluateItemValue({ basePrice: 10.5, baseLevel: 5, level: 5 }, config), 11);
    assert.equal(evaluateItemValue({ basePrice: 10.5, baseLevel: 5, level: 10 }, config), 16);
    assert.equal(evaluateItemValue({ basePrice: 0, baseLevel: 5, level: 10 }, config), 0);
    assert.equal(evaluateItemValue({ basePrice: 12, baseLevel: 5, level: 10 },
        formulaConfig('max(base_price, floor(level * 2))')), 20);
});

test('invalid item value formulas and results identify the config path', () => {
    for (const formula of ['level +', 'unknown + 1', '1 / 0', '-1', '9007199254740992']) {
        assert.throws(() => evaluateItemValue({ basePrice: 100, baseLevel: 5, level: 5 }, formulaConfig(formula)),
            error => error.message.includes(FORMULA_PATH), formula);
    }
    assert.throws(() => evaluateItemValue({ basePrice: 100, baseLevel: 5, level: 10 }, formulaConfig('6 - level')),
        error => error.message.includes(FORMULA_PATH));
});
