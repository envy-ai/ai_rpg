'use strict';

const FormulaEvaluator = require('../public/js/formula-evaluator.js');
const { loadDefaultConfig } = require('../ConfigLoader.js');
const { normalizeFormula } = require('./formula-utils.js');

const FORMULA_PATH = 'formulas.equipment_attribute_bonus';
let cachedDefaultExpression;
let cachedExpression;
let cachedEvaluator;

function resolveEquipmentAttributeBonusFormula(config) {
    const expression = config?.formulas?.equipment_attribute_bonus;
    if (expression !== undefined) {
        return normalizeFormula(expression, FORMULA_PATH);
    }
    cachedDefaultExpression ??= normalizeFormula(
        loadDefaultConfig().formulas?.equipment_attribute_bonus,
        `${FORMULA_PATH} in config.default.yaml`
    );
    return cachedDefaultExpression;
}

function evaluateEquipmentAttributeBonus({ bonus, level }, config) {
    if (!Number.isFinite(bonus)) {
        throw new Error(`Config ${FORMULA_PATH} requires a finite net equipment bonus; received ${bonus}.`);
    }
    // A custom offset only applies when gear contributes a net bonus.
    if (bonus === 0) {
        return 0;
    }
    const expression = resolveEquipmentAttributeBonusFormula(config);
    try {
        if (expression !== cachedExpression) {
            const unknown = FormulaEvaluator.collectVariables(expression).filter(name => !['bonus', 'level'].includes(name));
            if (unknown.length) {
                throw new Error(`Unknown variable(s): ${unknown.join(', ')}. Valid variables are bonus and level.`);
            }
            cachedEvaluator = FormulaEvaluator.compile(expression, { ln: Math.log });
            cachedExpression = expression;
        }
        return cachedEvaluator({ bonus, level });
    } catch (cause) {
        throw new Error(`Config ${FORMULA_PATH} could not be evaluated for bonus=${bonus} and level=${level}: ${cause.message} Use valid arithmetic with bonus, level, and supported functions.`, { cause });
    }
}

function validateEquipmentAttributeBonusFormula(config) {
    for (const bonus of [-10, 10, 20]) {
        evaluateEquipmentAttributeBonus({ bonus, level: 1 }, config);
        evaluateEquipmentAttributeBonus({ bonus, level: 20 }, config);
    }
    return resolveEquipmentAttributeBonusFormula(config);
}

module.exports = {
    FORMULA_PATH,
    resolveEquipmentAttributeBonusFormula,
    evaluateEquipmentAttributeBonus,
    validateEquipmentAttributeBonusFormula
};
