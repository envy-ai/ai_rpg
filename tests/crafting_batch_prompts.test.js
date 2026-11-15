const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const nunjucks = require('nunjucks');

const env = nunjucks.configure(path.join(process.cwd(), 'prompts'), { autoescape: false });
const context = { setting: { skills: [] }, character: { name: 'Hero' }, selectedInputQuantities: true,
    craftingItems: [{ name: 'Ore', thingId: 'ore_1', quantity: 3 }], inputItems: [{ name: 'Ore', thingId: 'ore_1', quantity: 3 }] };

test('rendered initial prompts distinguish full processing batches from optional craft consumption', () => {
    const render = mode => env.render('_includes/plausibility-check-craft.njk', { ...context, mode });
    const processPrompt = render('process');
    assert.match(processPrompt, /every selected unit[\s\S]*full selected quantity/i);
    assert.match(processPrompt, /never consume unselected stock/i);
    assert.doesNotMatch(processPrompt, /consume any integer number/i);
    const craft = render('craft');
    assert.match(craft, /consume any integer number[\s\S]*or none/i);
    assert.doesNotMatch(craft, /successful processing attempt, process every selected unit/i);
    const salvage = env.render('_includes/plausibility-check-salvage.njk', context);
    assert.match(salvage, /consumes the entire single selected target unit[\s\S]*unselected stack units remain/i);
    assert.match(salvage, /higher success gives more recovered output/i);
});

test('rendered success-degree prompts give processing and salvage more output while craft can spare', () => {
    for (const level of ['major_success', 'critical_success']) {
        const render = mode => env.render('_includes/craft-success-degree.njk', { ...context, mode, success_or_failure: level, selectedInputQuantities: mode !== 'salvage' });
        for (const mode of ['process', 'salvage']) {
            const prompt = render(mode);
            assert.match(prompt, /more output than a standard success/i);
            assert.match(prompt, /consume the full selected inputs/i);
            assert.doesNotMatch(prompt, /some crafting components not being used/i);
        }
        assert.match(render('craft'), /some crafting components not being used/i);
        assert.match(render('salvage'), /one target unit[\s\S]*unselected stack units remain/i);
    }
    const failed = env.render('_includes/craft-success-degree.njk', { ...context, mode: 'process', success_or_failure: 'failure' });
    assert.match(failed, /omit unused sources/i);
});
