const test = require('node:test');
const assert = require('node:assert/strict');

const FormulaEvaluator = require('../public/js/formula-evaluator.js');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { loadMergedConfig } = require('../ConfigLoader.js');

test('formula evaluation supports unary plus while preserving ordinary arithmetic', () => {
    assert.equal(FormulaEvaluator.compile('+3')({}), 3);
    assert.equal(FormulaEvaluator.compile('2 * +level + +3')({ level: 4 }), 11);
    assert.throws(() => FormulaEvaluator.compile('+'), /./);
});
const {
    DEFAULT_DC_FORMULAS,
    normalizeDifficultyKey,
    resolveDifficultyDcFormulas,
    validateDifficultyDcFormulas
} = require('../utils/dc-formulas.js');

test('resolveDifficultyDcFormulas reads all configured difficulty formulas', () => {
    const formulas = resolveDifficultyDcFormulas({
        formulas: {
            dc: {
                trivial: '0',
                easy: 'level + 8',
                medium: 'level + 13',
                hard: 'level + 18',
                very_hard: 'level + 23',
                legendary: 'level + 28'
            }
        }
    });

    assert.deepEqual(formulas, {
        trivial: '0',
        easy: 'level + 8',
        medium: 'level + 13',
        hard: 'level + 18',
        very_hard: 'level + 23',
        legendary: 'level + 28'
    });
});

test('shipped DC formulas produce the intended values across representative levels', () => {
    const root = path.join(__dirname, '..');
    const cases = [
        ['config.default.yaml', yaml.load(fs.readFileSync(path.join(root, 'config.default.yaml'), 'utf8'))],
        ['merged config', loadMergedConfig(root)]
    ];
    for (const [filename, config] of cases) {
        const formulas = resolveDifficultyDcFormulas(config);
        for (const level of [1, 10, 20, 30, 40, 50]) {
            for (const [difficulty, base] of Object.entries({ medium: 19, hard: 21, very_hard: 25, legendary: 33 })) {
                const actual = FormulaEvaluator.compile(formulas[difficulty])({ level });
                assert.equal(actual, Math.floor(base + level * 1.3), `${filename} ${difficulty} at level ${level}`);
            }
        }
    }
});

test('default DC formulas preserve the former hardcoded values', () => {
    const values = Object.fromEntries(
        Object.entries(DEFAULT_DC_FORMULAS).map(([key, formula]) => [
            key,
            FormulaEvaluator.compile(formula)({ level: 7 })
        ])
    );

    assert.deepEqual(values, {
        trivial: 0,
        easy: 10,
        medium: 15,
        hard: 20,
        very_hard: 25,
        legendary: 30
    });
});

test('normalizeDifficultyKey maps prose labels to formula keys', () => {
    assert.equal(normalizeDifficultyKey('Very Hard'), 'very_hard');
    assert.equal(normalizeDifficultyKey('very-hard'), 'very_hard');
    assert.equal(normalizeDifficultyKey('legendary'), 'legendary');
    assert.equal(normalizeDifficultyKey('unknown'), null);
});

test('validateDifficultyDcFormulas requires formulas to evaluate with level', () => {
    assert.throws(
        () => validateDifficultyDcFormulas({
            formulas: {
                dc: {
                    trivial: '0',
                    easy: 'rank + 8',
                    medium: '15',
                    hard: '20',
                    very_hard: '25',
                    legendary: '30'
                }
            }
        }, { formulaEvaluator: FormulaEvaluator }),
        /Unknown variable 'rank'/
    );
});
