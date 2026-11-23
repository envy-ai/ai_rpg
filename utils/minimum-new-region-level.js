'use strict';

const FormulaEvaluator = require('../public/js/formula-evaluator.js');
const { normalizeFormula } = require('./formula-utils.js');

const FORMULA_PATH = 'minimum_new_region_level';

const resolveMinimumNewRegionLevelFormula = (config = {}) =>
    normalizeFormula(config.minimum_new_region_level, FORMULA_PATH);

const evaluateMinimumNewRegionLevel = (config, level, { formulaEvaluator = FormulaEvaluator } = {}) => {
    const formula = resolveMinimumNewRegionLevelFormula(config);
    if (!Number.isInteger(level) || level < 1) {
        throw new Error(`Config ${FORMULA_PATH} requires a positive integer current player.level; received ${level}. Use the current player's level, or the native level-1 context when no player exists.`);
    }
    if (typeof formulaEvaluator?.compile !== 'function'
        || typeof formulaEvaluator?.collectVariables !== 'function') {
        throw new Error(`FormulaEvaluator.compile and collectVariables are required for ${FORMULA_PATH}.`);
    }
    let minimum;
    try {
        const unknownVariables = formulaEvaluator.collectVariables(formula).filter(name => name !== 'level');
        if (unknownVariables.length) {
            throw new Error(`Unknown variable(s): ${unknownVariables.join(', ')}. The only supported variable is level (the current player's level).`);
        }
        minimum = formulaEvaluator.compile(formula)({ level });
    } catch (cause) {
        throw new Error(`Config ${FORMULA_PATH} could not be evaluated: ${cause.message} Use a valid arithmetic formula with level and supported FormulaEvaluator functions.`, { cause });
    }
    if (!Number.isInteger(minimum)) {
        throw new Error(`Config ${FORMULA_PATH} must produce a finite integer at player level ${level}; received ${minimum}. Correct the formula, using floor, ceil or round explicitly if needed. Zero and negative integer minima are allowed; regions retain their native positive-level rule.`);
    }
    return minimum;
};

const validateMinimumNewRegionLevelFormula = (config = {}, options = {}) => {
    evaluateMinimumNewRegionLevel(config, 1, options);
    return resolveMinimumNewRegionLevelFormula(config);
};

const applyMinimumNewRegionLevel = (absoluteLevel, config, level, options = {}) => {
    if (!Number.isInteger(absoluteLevel) || absoluteLevel < 1) {
        throw new Error(`New region absolute level must be a positive integer before applying ${FORMULA_PATH}; received ${absoluteLevel}. Use the native source average plus offset calculation.`);
    }
    return Math.max(absoluteLevel, evaluateMinimumNewRegionLevel(config, level, options));
};

module.exports = {
    FORMULA_PATH,
    resolveMinimumNewRegionLevelFormula,
    evaluateMinimumNewRegionLevel,
    validateMinimumNewRegionLevelFormula,
    applyMinimumNewRegionLevel
};
