'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const TurnPromptContext = require('../TurnPromptContext.js');
const { createPromptEnv, loadBuildBasePromptContext, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');

test('the native player and subsequent technique updates use the same fresh compact summaries', () => {
    const player = { id: 'char_exis', name: 'Exis', currentQuests: [], getAbilities: () => [], getPartyMembers: () => [],
        getStatus() { return { name: this.name, description: 'Engineer.', inventory: [], gear: {}, skills: [] }; } };
    const summaries = [{ techniqueId: 'technique_1', sourceId: 'source_1', name: 'Power Surge',
        shortDescription: 'A concise summary.', sourceDescription: 'A detailed source.' }];
    const techniqueService = { getTechniqueSummaries: actors => Object.fromEntries(
        actors.map(actor => [actor.id, actor.id === player.id ? summaries.map(item => ({ ...item })) : []])) };
    const env = createPromptEnv();
    require('../nunjucks_filters.js').addItemContextFilter(env);
    const build = loadBuildBasePromptContext({ currentPlayer: player, players: new Map([[player.id, player]]),
        config: { soft_quest_limit: 10 }, globals: { currentPlayer: player,
            ensureWorldTimeInitialized: () => buildBaseRenderContext().worldTime,
            getWorldTimeContext: () => buildBaseRenderContext().worldTime }, sandbox: {
            promptEnv: env,
            TechniqueService: techniqueService,
            Player: { getById: id => id === player.id ? player : null, getAvailableSkills: () => new Map(),
                getDispositionDefinitions: () => ({ types: {}, range: {} }), getNeedBarDefinitionsForContext: () => [] }
        } });
    const context = build({});
    const native = env.render('_includes/base-context-projection.njk', {
        ...context, targetKind: 'player', target: context.currentPlayer
    });
    assert.equal(context.currentPlayer.id, player.id);
    assert.match(native, /<player>[\s\S]*?<techniques>[\s\S]*?Power Surge \[technique_1\] - A concise summary\./);
    const projection = context.nativeProjection;
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: projection.projectChange });
    owner.installEpoch({ turnToken: 'turn_1', core: { systemPrompt: '', generationPrefix: 'Frozen.' }, baselineCoverage: projection.captureBaseline() });
    summaries.push({ techniqueId: 'technique_2', sourceId: 'source_2', name: 'Power Surge',
        shortDescription: 'Second source summary.', sourceDescription: 'A second detailed source.' });
    const change = { type: 'entity', projection: 'actor', id: player.id, set: [{ path: 'techniques', value: [] }] };
    owner.append({ runtimeGeneration: 'world_1', operationId: 'learn-second', operationVersion: '1', changes: [change] });
    const update = owner.compose().generationPrefix;
    assert.match(update, /Power Surge \[technique_2\] - Second source summary\./);
    assert.doesNotMatch(update, /technique_1|A detailed source\./);
    summaries[0].shortDescription = 'A refined summary.';
    const refinement = owner.append({ runtimeGeneration: 'world_1', operationId: 'summary-only', operationVersion: '1', changes: [change] });
    assert.equal(refinement.disposition, 'unchanged');
});
