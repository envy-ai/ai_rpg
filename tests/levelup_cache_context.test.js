const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const nunjucks = require('nunjucks');
const { addXmlTextFilter } = require('../nunjucks_filters.js');
const { buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const start = source.indexOf('async function buildLevelUpAbilityPromptRequest(');
const end = source.indexOf('\nasync function requestLevelUpAbilityAssignmentsForCharacter(', start);
assert.ok(start >= 0 && end > start);

test('level-up tasks target player and NPC while preserving canonical history and player base', async () => {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader('prompts'), { autoescape: false });
    addXmlTextFilter(env); env.addGlobal('randomword', () => 'fixture');
    const base = buildBaseRenderContext({ promptUsesCaching: true, overrides: { gameHistory: 'OLDER UNIQUE', recentGameHistory: 'RECENT UNIQUE', fullGameHistory: 'OLDER UNIQUE\nRECENT UNIQUE' } });
    base.currentPlayer.name = 'Player Hero'; base.currentPlayer.currency = 123;
    const context = { gameLocations: new Map(), prepareBasePromptContext: async () => base, collectNpcSummariesForLevelUp: () => [],
        Player: { getAvailableSkills: () => new Map() }, buildNpcAttributePromptEntries: () => [],
        captureCharacterProgressionSnapshot: () => ({}), computeNpcLevelUpAttributeBudget: () => ({ points: 1, maxAttribute: 9 }), computeNpcLevelUpSkillBudget: () => ({ points: 2, maxSkill: 9 }),
        promptEnv: env, parseXMLTemplate: rendered => ({ systemPrompt: rendered.match(/<systemPrompt><!\[CDATA\[([\s\S]*?)\]\]><\/systemPrompt>/)[1], generationPrompt: rendered.match(/<generationPrompt><!\[CDATA\[([\s\S]*?)\]\]><\/generationPrompt>/)[1] }), Number, Math, Array, Map };
    vm.runInNewContext(`${source.slice(start, end)}\nthis.build = buildLevelUpAbilityPromptRequest;`, context);
    const marker = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
    const output = [];
    for (const character of [{ id: 'p', name: 'Player Hero', isNPC: false, level: 3 }, { id: 'n', name: 'Party Scout', isNPC: true, level: 3 }]) {
        const result = await context.build({ character, previousLevel: 2, newLevel: 3, extraTemplateFields: { playerAbilitySelection: { enabled: true, optionsToGenerate: 3, targetLevel: 3, declinedAbilityNames: [] } } });
        const [shared, task] = result.generationPrompt.split(marker);
        assert.match(shared, /<player>[\s\S]*<name>Player Hero<\/name>[\s\S]*<currency>123<\/currency>/);
        assert.equal((shared.match(/RECENT UNIQUE/g) || []).length, 1);
        assert.doesNotMatch(shared.match(/<olderStoryHistory>[\s\S]*?<\/olderStoryHistory>/)[0], /RECENT UNIQUE/);
        assert.match(task, new RegExp(character.name));
        assert.match(task, /level 2 to level 3/);
        assert.match(task, character.isNPC ? /2 to 4 NEW abilities/ : /choose 3 distinct options/);
        output.push(shared);
    }
    assert.equal(output[0], output[1]);
});
