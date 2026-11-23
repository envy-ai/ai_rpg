const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Exercise the actual recipe editors with lightweight control adapters; layout is covered by the browser suite.
const source = fs.readFileSync(require.resolve('../public/js/techniques.js'), 'utf8');
const start = source.indexOf('    function legacyRecipeEditor(');
const end = source.indexOf('    function editor(', start);
assert.ok(start >= 0 && end > start);
const holder = () => ({ append() {}, addEventListener() {} });
const context = {
    section: holder, node: holder,
    choice: (_parent, _label, _options, value) => ({ getValue: () => value, setOptions() {}, setValue() {}, root: { closest: () => ({}) } }),
    selected: control => control.getValue(),
    field: (_parent, _label, value) => ({ value, closest: () => ({}) }),
    required: input => input,
    checkEditor: (_parent, check) => () => check,
    requirementsEditor: (_parent, _label, values) => () => values || [],
    rowsEditor: (_parent, _label, values, make) => { const rows = values.map(value => make(holder(), value)); return () => rows.map(read => read()); },
};
vm.runInNewContext(`${source.slice(start, end)}\nthis.recipeEditor = recipeEditor;`, context);
const authoring = { skills: [{ name: 'Sword' }], attributes: [{ name: 'Strength' }], resourceProfiles: [{ resourceProfileId: 'stamina' }], availableRecipeKinds: ['damage', 'healing'], status: { standard: { fixedMagnitude: 1, percentMagnitude: 1, durationMinutes: 1 } } };
const common = { skillName: 'Sword', attributeName: 'Strength', resourceProfileId: 'stamina', effectId: 'strike' };
const check = { kind: 'attack', skill: 'Sword', toughnessAttribute: 'Strength' };
const roundtrip = recipe => JSON.parse(JSON.stringify(context.recipeEditor(holder(), { revision: 1, target: { kind: 'single' }, check, recipe }, { balanceAuthoring: authoring })()));

test('recipe editors preserve explicit weapon selection and legacy omission', () => {
    for (const mode of [undefined, 'technique', 'weapon']) {
        const selector = mode === undefined ? {} : { damageMode: mode };
        const single = roundtrip({ recipeId: 'standard-damage', ...common, ...selector });
        assert.equal(single.recipe.damageMode, mode);
        assert.equal(Object.hasOwn(single.recipe, 'damageMode'), mode !== undefined);
        const mixed = roundtrip({ recipeId: 'standard-components', components: [{ kind: 'damage', ...common, ...selector }, { kind: 'healing', ...common, effectId: 'heal' }] });
        assert.equal(mixed.recipe.components[0].damageMode, mode);
        assert.equal(Object.hasOwn(mixed.recipe.components[0], 'damageMode'), mode !== undefined);
        assert.equal(Object.hasOwn(mixed.recipe.components[1], 'damageMode'), false);
    }
});
