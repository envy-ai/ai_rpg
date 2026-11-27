const test = require('node:test');
const assert = require('node:assert/strict');
const BaseContextMaterializer = require('../BaseContextMaterializer.js');
const TurnPromptContext = require('../TurnPromptContext.js');

function fixture() {
    let owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: change => ({
        components: change.set.map(({ path, value }) => ({ key: `${change.id}:${path}`, value, text: `<${path}>${value}</${path}>` }))
    }) });
    let builds = 0, renders = 0, selections = 0;
    const source = { name: 'Ada', taskLocation: 'home' };
    const materializer = new BaseContextMaterializer({
        getOwner: () => owner,
        buildContext: () => { builds++; return { ...source }; },
        prepareSelection: () => { selections++; return null; },
        renderSnapshot: context => { renders++; return { systemPrompt: 'System.', generationPrefix: `Scene ${context.name}.\n` }; },
        captureBaseline: context => new Map([['npc_1:name', context.name]]),
        refreshTaskContext: (snapshot, options) => ({ ...snapshot, taskLocation: options.locationOverride || snapshot.taskLocation }),
        resolveSystemPrefix: () => 'normal'
    });
    return { materializer, source, counts: () => ({ builds, renders, selections }), setOwner: value => { owner = value; }, owner: () => owner };
}
function append(owner, operationId, name) {
    return owner.append({ runtimeGeneration: 'world_1', operationId, operationVersion: '1', changes: [{
        type: 'entity', projection: 'actor', id: 'npc_1', set: [{ path: 'name', value: name }]
    }] });
}

test('one captured base serves later tasks with latest journal and an unchanged frozen core', () => {
    const { materializer, owner, source, counts } = fixture();
    const first = materializer.beginTurn('turn_1');
    source.name = 'Bea';
    assert.deepEqual(append(owner(), 'rename', 'Bea'), { disposition: 'appended', revision: 1 });
    const later = materializer.prepare({ locationOverride: 'museum' });
    assert.deepEqual(counts(), { builds: 1, renders: 1, selections: 1 });
    assert.equal(later.name, 'Ada');
    assert.equal(later.taskLocation, 'museum');
    assert.match(later.frozenBaseContext.generationPrefix, /Scene Ada\.[\s\S]*<name>Bea<\/name>/);
    assert.doesNotMatch(first.generationPrefix, /Bea/);
    assert.equal((later.frozenBaseContext.generationPrefix.match(/<contextUpdate>/g) || []).length, 1);
    assert.equal(materializer.beginTurn('turn_1'), later.frozenBaseContext);
    assert.deepEqual(counts(), { builds: 1, renders: 1, selections: 1 });
});

test('native self-exclusions and different system policy do not use the canonical frozen context', () => {
    const { materializer } = fixture();
    const candidate = materializer.beginTurn('turn_1');
    assert.equal(materializer.selectFrozen(candidate, 'question', 'normal'), candidate);
    for (const type of ['main-quest-check', 'tonal-scale-evaluation', 'plot-analysis']) {
        assert.equal(materializer.selectFrozen(candidate, type, 'normal'), null);
    }
    assert.equal(materializer.selectFrozen(candidate, 'question', 'different system'), null);
});

test('queued messages gain latest revision without mutating in-flight messages; stale runtimes fail', () => {
    const { materializer, owner, setOwner } = fixture();
    const first = materializer.beginTurn('turn_1');
    const original = [{ role: 'system', content: first.systemPrompt }, { role: 'user', content: `${first.generationPrefix}Task.` }];
    append(owner(), 'rename', 'Bea');
    const updated = materializer.materialize({ messages: original, baseContext: first });
    assert.match(updated.messages[1].content, /<name>Bea<\/name>/);
    assert.doesNotMatch(original[1].content, /Bea/);
    assert.equal(updated.baseContext.revision, 1);
    const raw = materializer.materialize({ messages: original });
    assert.match(raw.messages[1].content, /<name>Bea<\/name>/);
    assert.equal(raw.baseContext.revision, 1);
    assert.equal((updated.messages[1].content.match(/<contextUpdate>/g) || []).length, 1);
    materializer.beginTurn('turn_2');
    const newTurn = materializer.materialize({ messages: original, baseContext: first });
    assert.equal(newTurn.baseContext.turnToken, 'turn_2');
    setOwner(new TurnPromptContext({ runtimeGeneration: 'world_2', projectChange: () => ({ components: [] }) }));
    assert.throws(() => materializer.materialize({ messages: original, baseContext: first }), /runtime/i);
});

test('extracted server admission captures the native builder and template once', async () => {
    const fs = require('node:fs');
    const vm = require('node:vm');
    const { createPromptEnv, loadBuildBasePromptContext, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function getNativeBaseContextProjection()');
    const end = source.indexOf('\nGlobals.getBasePromptContext =', start);
    assert.ok(start > 0 && end > start);
    const env = require('nunjucks').configure(require('node:path').join(__dirname, '..', 'prompts'), { autoescape: false });
    require('../nunjucks_filters.js').addXmlTextFilter(env);
    require('../nunjucks_filters.js').addItemContextFilter(env);
    const player = { id: 'player_1', name: 'Tester', currentQuests: [], getAbilities: () => [], getPartyMembers: () => [],
        getStatus() { return { name: this.name, description: 'A player.', inventory: [], gear: {}, skills: [] }; } };
    const realBuild = loadBuildBasePromptContext({ currentPlayer: player, config: { soft_quest_limit: 10 }, globals: { currentPlayer: player, getWorldTimeContext: () => buildBaseRenderContext().worldTime },
        sandbox: { promptEnv: env, buildSettingPromptContext: () => buildBaseRenderContext().setting,
            TechniqueService: { getTechniqueSummaries: () => ({}) } } });
    let builds = 0, selections = 0, currentOwner = null, installedSchemas;
    const scheduledSelections = [];
    const registry = new (require('../ModExtensionRegistry.js'))();
    registry.registerEntityField({ modName: 'fixture', entityType: 'player', fieldName: 'modText', type: 'string', defaultValue: '' });
    const adapters = [];
    const Globals = {
        retryPendingContextStages: () => {},
        retryPendingFactionHousekeepingContext: () => {},
        getTurnPromptContext: () => currentOwner,
        rotateContextRuntime: (token, { projectChange, schemas }) => {
            installedSchemas = schemas;
            const inner = new TurnPromptContext({ runtimeGeneration: token, projectChange, schemas });
            currentOwner = { get runtimeGeneration() { return inner.runtimeGeneration; }, get turnToken() { return inner.turnToken; },
                compose: () => inner.compose(), installEpoch: value => inner.installEpoch({ ...value, core: { ...value.core } }) };
        }
    };
    const context = { require: require('node:module').createRequire(require.resolve('../server.js')), Globals,
        nativeBaseContextProjection: null, baseContextMaterializer: null, contextEntityReadiness: null, runtimeGenerationId: 'world_1',
        getRegisteredPlayerEntityFields: () => registry.getEntityFields('player'), flushPendingContextHistoryPublications: () => {},
        flushPendingContextMemoryPublications: () => {},
        NATIVE_BASE_CONTEXT_BUILD: Symbol('native'), promptEnv: env, config: {},
        buildBasePromptContext: options => { builds++; const dto = realBuild(options); adapters.push(dto.nativeProjection); return dto; },
        populateNpcSelectedMemoriesSync: () => ({ turnKey: `selection_${++selections}` }),
        populateNpcSelectedMemories: () => {},
        scheduleChooseImportantMemoriesJob: selection => scheduledSelections.push(selection.turnKey),
        resolveSystemPromptPrefix: () => '', LLMClient: require('../LLMClient.js'),
        parseXMLTemplate: text => ({ systemPrompt: text.match(/<systemPrompt><!\[CDATA\[([\s\S]*?)]]><\/systemPrompt>/)[1],
            generationPrompt: text.match(/<generationPrompt><!\[CDATA\[([\s\S]*?)]]><\/generationPrompt>/)[1] }) };
    vm.runInNewContext(`${source.slice(start, end)}\nglobalThis.begin = beginTurnPromptContext; globalThis.prepare = prepareBasePromptContext;`, context);
    const first = context.begin('turn_1', { skipMemorySelectionPrompt: true });
    const prepared = await context.prepare();
    assert.equal(builds, 1);
    assert.equal(selections, 1);
    assert.deepEqual(scheduledSelections, []);
    assert.equal(installedSchemas.actor.modText, 'text');
    assert.equal(prepared.frozenBaseContext.generationPrefix, first.generationPrefix);
    assert.match(first.generationPrefix, /<name>Tester<\/name>/);
    assert.equal((first.generationPrefix.match(/<contextUpdate>/g) || []).length, 1);
    player.name = 'New Name';
    const second = context.begin('turn_2');
    assert.match(second.generationPrefix, /<name>New Name<\/name>/);
    assert.doesNotMatch(first.generationPrefix, /New Name/);
    assert.equal(builds, 2);
    assert.equal(selections, 2);
    assert.deepEqual(scheduledSelections, ['selection_2']);
    assert.notEqual(adapters[0], adapters[1]);
    assert.equal(context.nativeBaseContextProjection, adapters[1]);
});

test('extracted render wrapper keeps canonical core and rebuilds standalone self-excluded policy variants', () => {
    const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
    const nunjucks = require('nunjucks');
    const { loadBuildBasePromptContext, buildBaseRenderContext } = require('./helpers/baseContextFixtures.js');
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('const renderNativePromptTemplate ='), end = source.indexOf('\n// Add JSON escape filter', start);
    assert.ok(start > 0 && end > start);
    const env = nunjucks.configure(path.join(__dirname, '..', 'prompts'), { autoescape: false });
    require('../nunjucks_filters.js').addXmlTextFilter(env);
    require('../nunjucks_filters.js').addItemContextFilter(env, { rarityDefinitions: [{ key: 'common' }] });
    env.addGlobal('canonicalItemFamiliesV3', true);
    const player = { id: 'player_1', name: 'Initial', currentQuests: [], getAbilities: () => [], getPartyMembers: () => [],
        getStatus() { return { name: this.name, description: 'A player.', inventory: [], gear: {}, skills: [] }; } };
    const realBuild = loadBuildBasePromptContext({ currentPlayer: player, config: { soft_quest_limit: 10 },
        globals: { currentPlayer: player, getWorldTimeContext: () => buildBaseRenderContext().worldTime },
        sandbox: { promptEnv: env, buildSettingPromptContext: () => buildBaseRenderContext().setting } });
    let builds = 0;
    const build = options => {
        builds++; const dto = realBuild(options);
        dto.currentPlayer.inventory = [{
            id: 'thing_fixture_lantern', itemFamilyId: 'itemfamily_fixture_lantern', name: 'Lantern',
            thingType: 'item', rarity: 'common', level: 2, count: 3, shortDescription: 'A small lamp.'
        }];
        dto.mainQuest = { title: 'Signal', premise: 'Find it.', currentStage: 'Search', hiddenDirection: 'Secret', prominence: 'normal' };
        dto.tonalScaleEvaluation = 'Previous tone assessment.';
        return dto;
    };
    const owner = new TurnPromptContext({ runtimeGeneration: 'world_1', projectChange: () => ({ components: [] }) });
    const materializer = new BaseContextMaterializer({ getOwner: () => owner, buildContext: build,
        prepareSelection: () => null, captureBaseline: () => new Map(),
        refreshTaskContext: context => ({ ...context, itemFamilySummaryOnly: false }),
        resolveSystemPrefix: () => '', renderSnapshot: context => {
            const rendered = env.render('base-context.xml.njk', { ...context, promptType: 'external-task', externalTaskPrompt: '', baseContextEndMarker: 'PRIVATE_BOUNDARY' });
            const systemPrompt = rendered.match(/<systemPrompt><!\[CDATA\[([\s\S]*?)]]><\/systemPrompt>/)[1];
            const generation = rendered.match(/<generationPrompt><!\[CDATA\[([\s\S]*?)]]><\/generationPrompt>/)[1];
            return { systemPrompt, generationPrefix: generation.split('PRIVATE_BOUNDARY')[0] };
        } });
    materializer.beginTurn('turn_1', { itemFamilySummaryOnly: true });
    env.addGlobal('getSystemPromptPrefix', () => '');
    env.addGlobal('selectFrozenBaseContext', (candidate, type, prefix) => materializer.selectFrozen(candidate, type, prefix));
    const sandbox = { promptEnv: env, getBaseContextMaterializer: () => materializer, resolveSystemPromptPrefix: (_type, options) => options.explicitPrefix || '',
        config: {}, require: require('node:module').createRequire(require.resolve('../server.js')), buildBasePromptContext: build,
        populateNpcSelectedMemoriesSync: () => {}, NATIVE_BASE_CONTEXT_BUILD: Symbol('native') };
    vm.runInNewContext(source.slice(start, end), sandbox);
    const task = materializer.prepare();
    assert.equal(task.itemFamilySummaryOnly, false);
    player.name = 'Updated';
    const canonical = env.render('base-context.xml.njk', { ...task, promptType: 'question', question: 'What now?' });
    assert.match(canonical, /<name>Initial<\/name>/);
    assert.doesNotMatch(canonical, /<name>Updated<\/name>/);
    assert.equal(builds, 1);
    assert.match(canonical, /<mainQuest prominence=/);
    assert.match(canonical, /<tonalScaleEvaluation>/);
    const familyInstructions = canonical.match(/<itemVariantFormat>[^<]+<\/itemVariantFormat>/)?.[0];
    assert.match(familyInstructions, /A family row shows its family ID/);
    const questState = { title: 'Full Signal Record', stages: [], endings: [] };
    for (const extra of [{ promptType: 'tonal-scale-evaluation' }, { promptType: 'main-quest-check', mainQuestFull: questState },
        { promptType: 'main-quest-stage', mainQuestFull: questState },
        { promptType: 'question', question: 'What now?', systemPromptPrefix: 'Alternate policy.' }]) {
        const variant = env.render('base-context.xml.njk', { ...task, ...extra });
        assert.match(variant, /<name>Updated<\/name>/);
        assert.doesNotMatch(variant, /<contextUpdate>/);
        if (extra.promptType.startsWith('main-quest-')) {
            assert.doesNotMatch(variant, /<mainQuest prominence=/);
            assert.match(variant, /<mainQuestState>[\s\S]*<title>Full Signal Record<\/title>/);
            assert.ok(variant.includes(familyInstructions), 'main-quest format instructions match the turn prefix');
            assert.match(variant, /Lantern \[itemfamily_fixture_lantern\] \(common L\.2 x3\)/);
            assert.doesNotMatch(variant, /thing_fixture_lantern/);
        } else {
            assert.match(variant, /<itemVariantFormat>In Markdown item lists/);
            assert.match(variant, /thing_fixture_lantern x3/);
        }
        if (extra.promptType === 'tonal-scale-evaluation') assert.doesNotMatch(variant, /Previous tone assessment\./);
    }
    assert.equal(builds, 5);

    materializer.beginTurn('turn_2');
    const exact = env.render('base-context.xml.njk', { ...materializer.prepare(), promptType: 'main-quest-check', mainQuestFull: questState });
    assert.match(exact, /<itemVariantFormat>In Markdown item lists/);
    assert.match(exact, /thing_fixture_lantern x3/);
});
