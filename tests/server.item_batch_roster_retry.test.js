'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseItemBatchPlan } = require('../ItemBatchGenerationPlan.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('../PromptRetryPolicy.js');
const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const start = source.indexOf('async function runItemBatchPlanningPrompt('), end = source.indexOf('\nasync function resolveItemBatchRoster(', start);
assert.ok(start >= 0 && end > start);
const definitions = [{key:'junk',label:'Junk'},{key:'common',label:'Common'},{key:'uncommon',label:'Uncommon'},{key:'rare',label:'Rare'}];
const seeds = [{name:'Purified Fiber-Optic Strand',count:1},{name:'Beta-Era Source Code Fragment',count:1},{name:'Intact Circuit Board',count:1}];
const rejected = '<itemsPlan><item><count>1</count></item><item><name>Beta-Era Source Code Fragment</name><rarity>rare</rarity></item><item><count>1</count></item><item><name>Copper Wire Coil</name><count>4</count><rarity>junk</rarity><relativeLevel>1</relativeLevel></item><item><name>Data Cube: Server Diagnostics</name><rarity>uncommon</rarity><relativeLevel>3</relativeLevel></item></itemsPlan>';
const corrected = rejected.replace('<item><count>1</count></item>', '<item><rarity>common</rarity></item>').replace('<item><count>1</count></item>', '<item><rarity>uncommon</rarity></item>');
for (const mode of ['standard', 'tinybrain']) test(`${mode} roster retries the logged response with actionable rarity corrections`, async () => {
    const calls = [], logs = [];
    const context = { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts, parseItemBatchPlan, config: {}, Thing: { getAllRarityDefinitions: () => definitions },
        LLMClient: { resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 1 } }), logPrompt: value => logs.push(value) },
        runGenerationPromptCompletion: async ({requestOptions}) => { calls.push(structuredClone(requestOptions)); return calls.length === 1 ? rejected : corrected; },
        formatGenerationPromptMessageForLog: value => value.content };
    vm.createContext(context); vm.runInContext(`${source.slice(start,end)}\nthis.run = runItemBatchPlanningPrompt;`, context);
    const plan = await context.run({ messages:[{role:'user',content:'Container roster'}], metadataLabel:`fixture_${mode}`, seeds, allowAdditionalEntries:true, minimumSeedCounts:true, validatePlan: value => value });
    assert.equal(calls.length, 2);
    const feedback = calls[1].messages.map(message => message.content).join('\n');
    assert.match(feedback, /item\[1\]\.rarity/i); assert.match(feedback, /item\[3\]\.rarity/i);
    for (const value of definitions) assert.match(feedback.toLowerCase(), new RegExp(value.key));
    assert.equal(calls[1].xmlSchema, 'items-plan-v3.schema.xml');
    assert.equal(plan[0].name, seeds[0].name); assert.equal(plan[2].rarity, 'uncommon'); assert.equal(plan.length, 5);
    assert.equal(logs.length, 2);
});
