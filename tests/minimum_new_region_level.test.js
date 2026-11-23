'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const yaml = require('js-yaml');
const Region = require('../Region.js');
const { evaluateMinimumNewRegionLevel, validateMinimumNewRegionLevelFormula } = require('../utils/minimum-new-region-level.js');

const config = formula => ({ minimum_new_region_level: formula });

test('default and active profile formulas evaluate with native player-level context', () => {
    const defaults = yaml.load(fs.readFileSync('config.default.yaml', 'utf8'));
    const profile = yaml.load(fs.readFileSync('config.yaml.strata-davidau', 'utf8'));
    assert.equal(evaluateMinimumNewRegionLevel(defaults, 20), 1);
    assert.equal(evaluateMinimumNewRegionLevel(profile, 1), -1);
    assert.equal(evaluateMinimumNewRegionLevel(profile, 2), 0);
    assert.equal(evaluateMinimumNewRegionLevel(profile, 12), 10);
});

test('invalid, fractional and nonfinite formula results fail with configuration context', () => {
    for (const formula of ['level / 2', '1 / 0', 'unknown + 1', 'level +']) {
        assert.throws(() => validateMinimumNewRegionLevelFormula(config(formula)), /minimum_new_region_level/i, formula);
    }
    assert.equal(evaluateMinimumNewRegionLevel(config('floor(level / 2)'), 3), 1);
    assert.throws(() => evaluateMinimumNewRegionLevel(config('level / 2'), 3), /minimum_new_region_level.*integer/i);
});

test('saved region hydration retains its level independently of new-region minimum', () => {
    try {
        const original = new Region({ name: 'Existing', description: 'Existing region', averageLevel: 2 });
        const saved = original.toJSON();
        evaluateMinimumNewRegionLevel(config('level - 2'), 20);
        assert.equal(original.averageLevel, 2);
        assert.equal(Region.fromJSON(saved).averageLevel, 2);
    } finally { Region.clear(); }
});
