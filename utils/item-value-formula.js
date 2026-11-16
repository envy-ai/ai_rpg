'use strict';

const FormulaEvaluator = require('../public/js/formula-evaluator.js');
const { normalizeFormula } = require('./formula-utils.js');

const FORMULA_PATH = 'formulas.items.value';
let cachedExpression;
let cachedEvaluator;

function resolveItemValueFormula(config = {}) {
    return normalizeFormula(config.formulas?.items?.value, FORMULA_PATH);
}

function normalizeItemValueAnchor(anchor, path = 'itemValueAnchor') {
    if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) {
        throw new Error(`${path} must contain basePrice and baseLevel; provide the observed per-unit price and its actual item level.`);
    }
    if (!Number.isFinite(anchor.basePrice) || anchor.basePrice < 0 || anchor.basePrice > Number.MAX_SAFE_INTEGER) {
        throw new Error(`${path}.basePrice must be a finite non-negative number within the safe currency range; preserve the original observed per-unit price.`);
    }
    if (!Number.isSafeInteger(anchor.baseLevel) || anchor.baseLevel < 1) {
        throw new Error(`${path}.baseLevel must be a positive safe integer; use the actual level at which basePrice was observed.`);
    }
    if (Object.keys(anchor).some(key => !['basePrice', 'baseLevel'].includes(key))) {
        throw new Error(`${path} supports only basePrice and baseLevel; omit item references and other fields.`);
    }
    return { basePrice: anchor.basePrice, baseLevel: anchor.baseLevel };
}

function evaluateItemValue({ basePrice, baseLevel, level }, config = require('../Globals.js').config) {
    const anchor = normalizeItemValueAnchor({ basePrice, baseLevel });
    if (!Number.isSafeInteger(level) || level < 1) {
        throw new Error(`Config ${FORMULA_PATH} requires a positive safe integer item.level; use the item's frozen absolute level.`);
    }
    const expression = resolveItemValueFormula(config);
    let result;
    try {
        if (expression !== cachedExpression) {
            const unknown = FormulaEvaluator.collectVariables(expression).filter(name => !['base_price', 'base_level', 'level'].includes(name));
            if (unknown.length) throw new Error(`Unknown variable(s): ${unknown.join(', ')}. Valid variables are base_price, base_level and level.`);
            const evaluator = FormulaEvaluator.compile(expression);
            cachedExpression = expression;
            cachedEvaluator = evaluator;
        }
        result = cachedEvaluator({ base_price: anchor.basePrice, base_level: anchor.baseLevel, level });
    } catch (cause) {
        throw new Error(`Config ${FORMULA_PATH} could not be evaluated: ${cause.message} Use supported arithmetic/functions with base_price, base_level and level.`, { cause });
    }
    if (!Number.isFinite(result) || result < 0 || !Number.isSafeInteger(Math.round(result))) {
        throw new Error(`Config ${FORMULA_PATH} must produce a finite non-negative price whose rounded value is a safe integer at item level ${level}; correct the formula for base_price=${basePrice} and base_level=${baseLevel}.`);
    }
    return Math.round(result);
}

function validateItemValueFormula(config = {}) {
    evaluateItemValue({ basePrice: 100, baseLevel: 1, level: 1 }, config);
    evaluateItemValue({ basePrice: 0, baseLevel: 5, level: 1 }, config);
    return resolveItemValueFormula(config);
}

module.exports = { FORMULA_PATH, resolveItemValueFormula, normalizeItemValueAnchor,
    evaluateItemValue, validateItemValueFormula };
