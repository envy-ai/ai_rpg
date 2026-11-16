const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Events = require('../Events.js');
const LLMClient = require('../LLMClient.js');
const {
    createTempDefsDir
} = require('./helpers/needBarFixtures.js');

function createTempNeedBarEnvironment() {
    return createTempDefsDir({
        prefix: 'ai-rpg-event-need-bars-',
        needBarsYaml: `
need_values:
  increase:
    small: 10
    medium: 25
    large: 50
  decrease:
    small: 10
    medium: 25
    large: 50
need_bars:
  stamina:
    name: Stamina
    icon: ⚡
    player: true
    party: true
    non_party: true
    min: 0
    max: 100
    initial: 100
    small_increase:
      - catching breath
    medium_increase:
      - resting
    large_increase:
      - sleeping
    fill_completely:
      - magically restored
    small_decrease:
      - swinging a weapon
    medium_decrease:
      - extended combat
    large_decrease:
      - extreme exertion
    empty_completely:
      - total collapse
    effect_thresholds:
      0:
        name: Exhausted
        effect: Can barely move.
        sentence: "%CHARACTER% is exhausted."
      50:
        name: Ready
        effect: No effect.
        sentence: "%CHARACTER% is ready."
      100:
        name: Energized
        effect: Feels great.
        sentence: "%CHARACTER% is energized."
`
    });
}

test('runEventChecks applies dedicated need-bar prompt changes with reason and icon metadata', async () => {
    const previousBaseDir = Globals.baseDir;
    const previousConfig = Globals.config;
    const previousCurrentPlayer = Globals.currentPlayer;
    const previousOwnershipService = Globals.characterOwnershipService;
    const previousChatCompletion = LLMClient.chatCompletion;
    const previousLogPrompt = LLMClient.logPrompt;
    const previousDeps = Events._deps;
    const previousTimeout = Events._baseTimeout;
    const previousParsers = Events._parsers;
    const previousAggregators = Events._aggregators;
    const previousHandlers = Events._handlers;
    const tempBaseDir = createTempNeedBarEnvironment();

    Player.clearRuntimeRegistries();
    Globals.baseDir = tempBaseDir;
    Globals.config = {
        ai: {},
        event_checks: { enabled: true, use_xml: false },
        quest_checks: { enabled: false },
        quests: { enabled: false },
        omit_npc_generation: true,
        baseHealthPerLevel: 10
    };
    Player.reloadDefinitionCaches({ refreshInstances: false });

    const player = new Player({
        id: 'event-need-player',
        name: 'Wanderer'
    });
    Globals.currentPlayer = player;
    Globals.characterOwnershipService = new (require('../CharacterOwnershipService.js'))();

    const loggedPrefixes = [];
    const capturedPromptTypes = [];
    let needBarRequestOptions = null;

    try {
        LLMClient.logPrompt = (entry) => {
            loggedPrefixes.push(entry?.prefix || null);
        };
        LLMClient.chatCompletion = async (options = {}) => {
            const message = Array.isArray(options.messages) ? options.messages[1]?.content : null;
            if (typeof message === 'string' && message.includes('Identify only techniques whose completed learning')) return '<techniqueSelections/>';
            const payload = typeof message === 'string' ? JSON.parse(message) : {};
            capturedPromptTypes.push(payload.promptType || null);

            if (payload.promptType === 'events-xml-rewards-v2') return '<events><inCombat><value>false</value></inCombat><anyQuestObjectivesCompleted><value>false</value></anyQuestObjectivesCompleted></events>';

            if (payload.promptType === 'need-bars') {
                const responseText = `Planning:
- Wanderer: stamina decreases from swinging a weapon.

<characters>
  <character>
    <name>Wanderer</name>
    <affectedNeedBars>
      <needBar>
        <id>stamina</id>
        <changeDirection>decrease</changeDirection>
        <change>small</change>
        <reason>swung a weapon</reason>
      </needBar>
    </affectedNeedBars>
  </character>
</characters>`;
                needBarRequestOptions = options;
                assert.equal(typeof options.responseValidator, 'function');
                await options.responseValidator(responseText);
                return responseText;
            }

            const questionCount = Array.isArray(payload.eventQuestions)
                ? payload.eventQuestions.length
                : 0;
            const answers = Array.from({ length: questionCount }, (_, index) => `${index + 1}. N/A`).join('\n');
            return `<final>\n${answers}\n</final>`;
        };

        Events.initialize({
            promptEnv: {
                render: (_template, context) => JSON.stringify({
                    promptType: context.promptType,
                    eventQuestions: context.eventQuestions || [],
                    needBarDefinitions: context.needBarDefinitions || []
                })
            },
            parseXMLTemplate: (rendered) => ({
                systemPrompt: 'system',
                generationPrompt: rendered
            }),
            prepareBasePromptContext: async () => ({
                needBarDefinitions: Player.getNeedBarDefinitionsForContext(),
                npcs: [],
                party: []
            }),
            Location: {
                get: () => null
            },
            findRegionByLocationId: () => null,
            currentPlayer: player,
            findActorByName: (name) => {
                if (typeof name === 'string' && name.trim() === 'Wanderer') {
                    return player;
                }
                return null;
            },
            getConfig: () => Globals.config
        });

        const result = await require('../EventReprocessor.js').runPass({ sourceEntryId: 'need-test', eventSectionKind: 'current' }, () => Events.runEventChecks({
            textToCheck: 'Wanderer swings a weapon at a skeleton and misses.'
        }));

        assert.equal(Array.isArray(result?.needBarChanges), true);
        assert.equal(result.needBarChanges.length, 1);
        assert.equal(result.needBarChanges[0].actorName, 'Wanderer');
        assert.equal(result.needBarChanges[0].needBarId, 'stamina');
        assert.equal(result.needBarChanges[0].needBarIcon, '⚡');
        assert.equal(result.needBarChanges[0].reason, 'swung a weapon');
        assert.equal(result.needBarChanges[0].delta, -10);
        assert.equal(player.getNeedBarValue('stamina'), 90);
        assert.equal(capturedPromptTypes.filter(type => type === 'need-bars').length, 1);
        assert.ok(capturedPromptTypes.filter(type => type === 'event-checks').length > 0);
        assert.ok(capturedPromptTypes.every(type => ['event-checks', 'need-bars'].includes(type)));
        assert.equal(loggedPrefixes.includes('need_bar_event_checks'), true);
        assert.equal(needBarRequestOptions.validateXML, true);
        assert.equal(needBarRequestOptions.validateXMLStrict, true);
        assert.equal(needBarRequestOptions.expectedXmlRootTag, 'characters');
        assert.match('<characters></characters>', needBarRequestOptions.requiredRegex);
        assert.throws(
            () => needBarRequestOptions.responseValidator('Planning only, with no XML.'),
            /missing a <characters> block/
        );
    } finally {
        Events._deps = previousDeps;
        Events._baseTimeout = previousTimeout;
        Events._parsers = previousParsers;
        Events._aggregators = previousAggregators;
        Events._handlers = previousHandlers;
        LLMClient.chatCompletion = previousChatCompletion;
        LLMClient.logPrompt = previousLogPrompt;
        Player.clearRuntimeRegistries();
        Globals.baseDir = previousBaseDir;
        Globals.config = previousConfig;
        Globals.currentPlayer = previousCurrentPlayer;
        Globals.characterOwnershipService = previousOwnershipService;
        Player.reloadDefinitionCaches({ refreshInstances: false });
        fs.rmSync(tempBaseDir, { recursive: true, force: true });
    }
});

test('Player need-bar prompt context preserves icons plus medium and empty trigger buckets', () => {
    const previousBaseDir = Globals.baseDir;
    const previousConfig = Globals.config;
    const tempBaseDir = createTempNeedBarEnvironment();

    Player.clearRuntimeRegistries();
    Globals.baseDir = tempBaseDir;
    Globals.config = {
        ...(previousConfig && typeof previousConfig === 'object' ? previousConfig : {}),
        baseHealthPerLevel: Number.isFinite(previousConfig?.baseHealthPerLevel)
            ? previousConfig.baseHealthPerLevel
            : 10
    };
    Player.reloadDefinitionCaches({ refreshInstances: false });

    try {
        const definitions = Player.getNeedBarDefinitionsForContext();
        const stamina = definitions.find((definition) => definition.id === 'stamina');
        assert.ok(stamina);
        assert.equal(stamina.icon, '⚡');
        assert.deepEqual(stamina.increases.medium, ['resting']);
        assert.deepEqual(stamina.decreases.medium, ['extended combat']);
        assert.deepEqual(stamina.decreases.empty, ['total collapse']);
    } finally {
        Player.clearRuntimeRegistries();
        Globals.baseDir = previousBaseDir;
        Globals.config = previousConfig;
        Player.reloadDefinitionCaches({ refreshInstances: false });
        fs.rmSync(tempBaseDir, { recursive: true, force: true });
    }
});

test('standard and TinyBrain need-bar prompts both include shared collective meal and full-food guidance', () => {
    const nunjucks = require('nunjucks'); const path = require('node:path');
    const { TinyBrainPromptExtension, createTinyBrainRenderState } = require('../TinyBrainPromptRunner.js');
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')), {autoescape:false});
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    const context = {needBarDefinitions:[], textToCheck:'We all eat breakfast.', actionText:'We all eat breakfast.', includePlayerActionBlock:true,
        npcs:[],party:[],__tinyBrainState:createTinyBrainRenderState(),tinyBrainAppendNeedBarChecks:true};
    const standard = env.render('_includes/need-bars.njk', context);
    context.__tinyBrainState = createTinyBrainRenderState();
    const staged = env.render('_includes/need-bars.tinybrain.njk', context);
    for (const rendered of [standard, staged]) {
        assert.match(rendered, /collective action[\s\S]*infer who joins the meal from the whole scene/i);
        assert.match(rendered, /narrative silence[\s\S]*not abstention/i);
        assert.match(rendered, /meal[\s\S]*all\/full[\s\S]*takes precedence over generic snack/i);
        assert.match(rendered, /do not require the prose to describe each person.s bite/i);
        assert.match(rendered, /technique costs recorded in committedReceipt entries have already been applied/i);
        assert.match(rendered, /match their character, technique, resource and operation identities/i);
        assert.match(rendered, /not the current balance after later effects, recovery or capacity changes/i);
        assert.match(rendered, /include separately established changes to the same resource from other events/i);
    }
});
