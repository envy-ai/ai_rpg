'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const nunjucks = require('nunjucks');
const { TinyBrainPromptExtension } = require('../TinyBrainPromptRunner.js');
const { configureTinyBrainPromptContext } = require('../TinyBrainPromptFamilies.js');
const { buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

test('standard and TinyBrain NPC narrative rendering receives ignored technique feedback', async () => {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        async function runActionNarrativeForActor({');
    const end = source.indexOf('        async function executeNpcTurnsAfterPlayer({', start);
    assert.ok(start >= 0 && end > start);
    const runner = source.slice(start, end);
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const frozen = `Frozen base.\n<contextUpdate>Prior change.</contextUpdate>\n${marker}`;
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), { autoescape: false });
    env.addGlobal('randomword', () => 'test');
    env.addFilter('xmlText', value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    const feedback = 'Technique attempt rejected: the target is dead. No roll, cost, effect or learning occurred.';
    for (const tinybrain of [false, true]) for (const isFrozen of [false, true]) for (const blocked of [false, true]) {
        const base = buildBaseRenderContext({});
        if (isFrozen) base.frozenBaseContext = { systemPrompt: 'Frozen system.', generationPrefix: frozen };
        let rendered, captured;
        const sentinel = new Error('Captured rendered narrative input');
        const context = {
            Globals: { config: { ai: { tinybrain } } },
            isTinyBrainPromptEnabled: () => tinybrain,
            configureTinyBrainPromptContext,
            prepareBasePromptContext: async () => base,
            promptEnv: { render(name, variables) { captured = variables; rendered = env.render(name, variables); throw sentinel; } },
            projectTechniqueReceiptReport: value => value,
            console: { log() {}, warn() {} }
        };
        vm.createContext(context);
        vm.runInContext(`${runner}\nthis.run = runActionNarrativeForActor;`, context);
        try {
            await context.run({ actor: { id: 'npc', name: 'Fixture NPC', isNPC: true }, actionText: 'Tries a technique.', techniqueExecutionFeedback: blocked ? [feedback] : [] });
        } catch (error) { assert.strictEqual(error, sentinel); }
        assert.equal(captured.success_or_failure, blocked ? 'blocked' : 'success');
        if (tinybrain) assert.match(rendered, new RegExp(`<degree>${blocked ? 'blocked' : 'success'}</degree>`));
        if (isFrozen) assert.equal(rendered.slice(rendered.indexOf('Frozen base.'), rendered.indexOf(marker) + marker.length), frozen);
        assert.equal((rendered.match(/<techniqueExecutionFeedback>/g) || []).length, blocked ? 1 : 0);
        if (blocked) assert.ok(rendered.indexOf(feedback) > rendered.indexOf(marker));
        assert.doesNotMatch(rendered, /<committedTechniqueResults>/);
    }
});
