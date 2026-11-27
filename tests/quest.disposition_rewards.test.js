const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Quest = require('../Quest.js');
const Events = require('../Events.js');
const Globals = require('../Globals.js');
const Player = require('../Player.js');
const LLMClient = require('../LLMClient.js');
const Faction = require('../Faction.js');

const rootDir = path.join(__dirname, '..');

test('Quest stores reward item names separately from descriptions and upgrades legacy strings', () => {
    const quest = new Quest({ originLocationLevel: 1, relativeLevel: 0,
        name: 'Separate Rewards',
        rewardItems: [
            'Legacy Token',
            {
                name: 'Moonlit Compass',
                description: 'Its needle points toward the bearer\'s sworn destination.'
            },
            '   '
        ]
    });

    assert.deepEqual(quest.rewardItems, [
        { name: 'Legacy Token', description: '' },
        {
            name: 'Moonlit Compass',
            description: "Its needle points toward the bearer's sworn destination."
        }
    ]);
    assert.deepEqual(Quest.fromJSON(quest.toJSON()).rewardItems, quest.rewardItems);
});

test('Quest serializes NPC disposition rewards', () => {
    const quest = new Quest({ originLocationLevel: 1, relativeLevel: 0,
        name: 'Win Mira Over',
        objectives: ['Help Mira'],
        rewardNpcDispositions: [{
            npcId: 'char_mira',
            npcName: 'Mira',
            dispositions: [{
                type: 'platonic',
                intensity: '+2',
                reason: 'Mira trusts the player more after the rescue.'
            }]
        }]
    });

    assert.deepEqual(quest.rewardNpcDispositions, [{
        npcId: 'char_mira',
        npcName: 'Mira',
        dispositions: [{
            type: 'platonic',
            intensity: 2,
            reason: 'Mira trusts the player more after the rescue.'
        }]
    }]);

    const json = quest.toJSON();
    assert.deepEqual(json.rewardNpcDispositions, quest.rewardNpcDispositions);

    const restored = Quest.fromJSON(json);
    assert.deepEqual(restored.rewardNpcDispositions, quest.rewardNpcDispositions);
});

test('quest XML parser reads structured item and npcDispositions rewards', () => {
    const previousConfig = Globals.config;
    try {
        Globals.config = previousConfig || {};
        const parsed = Events._parseQuestXml(`
<quest><relativeLevel>0</relativeLevel>
  <name>Win Mira Over</name>
  <description>Help Mira settle the debt.</description>
  <giver>Mira</giver>
  <objectives>
    <objective><description>Pay Mira's debt.</description></objective>
  </objectives>
  <rewards><xp>0</xp>
    <item>
      <name>Debtkeeper's Signet</name>
      <description>A silver signet engraved with Mira's restored house mark.</description>
    </item>
    <npcDispositions>
      <npc>
        <name>Mira</name>
        <dispositionsTowardsPlayer>
          <disposition>
            <type>platonic</type>
            <reason>Mira trusts the player more after the rescue.</reason>
            <intensity>+2</intensity>
          </disposition>
        </dispositionsTowardsPlayer>
      </npc>
    </npcDispositions>
  </rewards>
</quest>`);

        assert.deepEqual(parsed.rewardItems, [{
            name: "Debtkeeper's Signet",
            description: "A silver signet engraved with Mira's restored house mark."
        }]);
        assert.deepEqual(parsed.rewardNpcDispositions, [{
            npcName: 'Mira',
            dispositions: [{
                type: 'platonic',
                intensity: 2,
                reason: 'Mira trusts the player more after the rescue.'
            }]
        }]);
    } finally {
        Globals.config = previousConfig;
    }
});

test('quest XML parser ignores empty reward item elements while preserving valid items', () => {
    const parsed = Events._parseQuestXml(`
<quest><relativeLevel>0</relativeLevel>
  <name>Mixed Reward</name>
  <description>Verify empty reward elements.</description>
  <objectives><objective><description>Finish the task.</description></objective></objectives>
  <rewards><xp>0</xp>
    <item/>
    <item>  \n  </item>
    <item><name>   </name><description> </description></item>
    <item><name>Moonlit Compass</name><description>A compass that points toward the old road.</description></item>
  </rewards>
</quest>`);

    assert.deepEqual(parsed.rewardItems, [{
        name: 'Moonlit Compass',
        description: 'A compass that points toward the old road.'
    }]);
});

test('quest XML parser rejects nonempty malformed reward items with validation details', () => {
    assert.throws(() => Events._parseQuestXml(`
<quest><relativeLevel>0</relativeLevel>
  <name>Malformed Reward</name>
  <description>Verify reward item structure.</description>
  <objectives><objective><description>Finish the task.</description></objective></objectives>
  <rewards><xp>0</xp><item><description>An ornate token missing its canonical name.</description></item></rewards>
</quest>`), /non-empty <name> and <description>/i);
});

test('quest XML parser accepts surrounding commentary around one quest root', () => {
    const parsed = Events._parseQuestXml(`The requested quest follows:\n<quest><relativeLevel>0</relativeLevel>\n  <name>Open the Gate</name>\n  <description>Find the gate key.</description>\n  <objectives><objective><description>Find the key.</description></objective></objectives>\n<rewards><xp>0</xp></rewards>\n</quest>\nThat is the complete quest.`);

    assert.equal(parsed.name, 'Open the Gate');
});

test('received quest generation validates the XML response before offering one candidate', { concurrency: false }, async () => {
    const originalConfig = Globals.config;
    const originalFactionByName = Faction.getByName;
    const originalDeps = Events._deps;
    const originalHandlers = Events._handlers;
    const originalParsers = Events._parsers;
    const originalAggregators = Events._aggregators;
    const originalBaseTimeout = Events._baseTimeout;
    const originalChatCompletion = LLMClient.chatCompletion;
    const offers = [];
    let requestOptions = null;
    const player = {
        id: 'player-quest-validation',
        currentLocation: 'loc-test',
        addQuest() {},
        getQuestByName: () => null
    };
    const location = { id: 'loc-test', baseLevel: 7 };
    const validResponse = `<quest><relativeLevel>-2</relativeLevel>
  <name>Quiet Passage</name>
  <description>Find the hidden path.</description>
  <objectives><objective><description>Locate the path.</description></objective></objectives>
  <rewards><xp>0</xp><item/><item><name>Moonlit Compass</name><description>A compass that points toward the old road.</description></item><factionReputation><faction><name>Guild</name><tier>medium</tier></faction></factionReputation></rewards>
</quest>`;
    const malformedResponse = `<quest><relativeLevel>0</relativeLevel>
  <name>Quiet Passage</name>
  <objectives><objective><description>Locate the path.</description></objective></objectives>
  <rewards><xp>0</xp><item><description>Missing name.</description></item></rewards>
</quest>`;

    Globals.config = { ...(originalConfig || {}), faction_quest_reputation_rewards: { trivial: 2, small: 4, medium: 8, large: 16, huge: 25 } };
    Faction.getByName = name => name === 'Guild' ? { id: 'faction_test', name } : null;
    Events.initialize({
        promptEnv: {
            render: () => '<template><systemPrompt>quest system</systemPrompt><generationPrompt>quest task</generationPrompt></template>'
        },
        parseXMLTemplate: () => ({ systemPrompt: 'quest system', generationPrompt: 'quest task' }),
        prepareBasePromptContext: async () => ({}),
        confirmQuestWithPlayer: async details => {
            offers.push(details);
            return { confirmationId: 'confirm-quest-1', quest: details.quest };
        },
        Location: { getAll: () => [] },
        fs: null,
        path: null,
        baseDir: null
    });
    LLMClient.chatCompletion = async options => {
        requestOptions = options;
        assert.equal(offers.length, 0, 'validation must finish before any quest offer is committed');
        assert.equal(options.responseValidationRetryFeedback, true);
        assert.equal(options.throwOnError, true);
        assert.equal(options.metadataLabel, 'quest_generate');
        assert.equal(options.expectedXmlRootTag, 'quest');
        await assert.rejects(async () => options.responseValidator(malformedResponse), /non-empty <name> and <description>/i);
        await assert.rejects(async () => options.responseValidator(validResponse.replace('<tier>medium</tier>', '<points>8</points>')), /tier|points/i);
        assert.equal(offers.length, 0, 'rejected response must not create an offer');
        Globals.config.faction_quest_reputation_rewards.medium = 99;
        location.baseLevel = 20; // Simulate movement or world change while the response is in flight.
        await options.responseValidator(validResponse);
        assert.equal(offers.length, 0, 'candidate is not offered inside the validator');
        return validResponse;
    };

    try {
        const context = { player, location };
        await Events._handlers.received_quest.call(Events, [{ summary: 'Find the hidden path.' }], context);
        assert.equal(typeof requestOptions.responseValidator, 'function');
        assert.equal(offers.length, 1);
        assert.equal(context.pendingQuestOffers.length, 1);
        assert.equal(context.pendingQuestOffers[0].confirmationId, 'confirm-quest-1');
        assert.equal(offers[0].quest.name, 'Quiet Passage');
        assert.equal(offers[0].quest.originLocationLevel, 7);
        assert.equal(offers[0].quest.level, 5);
        assert.deepEqual(offers[0].quest.rewardFactionReputation, { faction_test: 8 });
        const savedOffer = JSON.parse(JSON.stringify(offers[0].quest));
        assert.deepEqual(savedOffer.rewardFactionReputation, { faction_test: 8 });
        assert.equal(savedOffer.factionReputationTier, undefined);
        assert.deepEqual(offers[0].quest.rewardItems, [{
            name: 'Moonlit Compass',
            description: 'A compass that points toward the old road.'
        }]);
    } finally {
        Globals.config = originalConfig;
        Faction.getByName = originalFactionByName;
        LLMClient.chatCompletion = originalChatCompletion;
        Events._deps = originalDeps;
        Events._handlers = originalHandlers;
        Events._parsers = originalParsers;
        Events._aggregators = originalAggregators;
        Events._baseTimeout = originalBaseTimeout;
    }
});

test('repeated generated quest events reuse one pending offer reference without changing the first reward', { concurrency: false }, async () => {
    const Player = require('../Player.js');
    const QuestConfirmationManager = require('../QuestConfirmationManager.js');
    const original = { config: Globals.config, playerLookup: Player.getById, chat: LLMClient.chatCompletion,
        deps: Events._deps, handlers: Events._handlers, parsers: Events._parsers, aggregators: Events._aggregators, timeout: Events._baseTimeout };
    const player = { id: 'quest-dedup-player', currentLocation: 'loc-test', getQuestByName: () => null, addQuest() {} };
    Player.getById = id => id === player.id ? player : null;
    const manager = new QuestConfirmationManager();
    let completions = 0;
    try {
        Globals.config = { faction_quest_reputation_rewards: { trivial: 2, small: 4, medium: 8, large: 16, huge: 25 } };
        Events.initialize({ promptEnv: { render: () => 'fixture' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'task' }),
            prepareBasePromptContext: async () => ({}), confirmQuestWithPlayer: async details => manager.requestConfirmation(details),
            Location: { getAll: () => [] }, fs: null, path: null, baseDir: null });
        LLMClient.chatCompletion = async options => {
            const second = ++completions > 1;
            const xml = `<quest><relativeLevel>0</relativeLevel><name>${second ? '  QUIET   PASSAGE ' : 'Quiet Passage'}</name><description>${second ? 'Replacement' : 'Original'}</description><objectives><objective><description>${second ? 'Wrong objective' : 'Find the path'}</description></objective></objectives><rewards><xp>0</xp><currency>${second ? 99 : 7}</currency></rewards></quest>`;
            await options.responseValidator(xml);
            return xml;
        };
        const context = { player, location: { id: 'loc-test', baseLevel: 1 }, stream: { requestId: 'turn-1' } };
        await Events._handlers.received_quest.call(Events, [{ summary: 'First event' }, { summary: 'Follow-up event' }], context);
        assert.equal(completions, 2);
        assert.equal(context.pendingQuestOffers.length, 1);
        assert.equal(manager.getPendingConfirmations().length, 1);
        const saved = manager.serializePending()[0];
        assert.equal(saved.quest.name, 'Quiet Passage');
        assert.equal(saved.quest.description, 'Original');
        assert.equal(saved.quest.objectives[0].description, 'Find the path');
        assert.equal(saved.quest.rewardCurrency, 7);
    } finally {
        Globals.config = original.config; Player.getById = original.playerLookup; LLMClient.chatCompletion = original.chat;
        Events._deps = original.deps; Events._handlers = original.handlers; Events._parsers = original.parsers;
        Events._aggregators = original.aggregators; Events._baseTimeout = original.timeout;
    }
});

test('completed quest awards NPC dispositions and skips unknown NPCs with warning', async () => {
    const previousDeps = Events._deps;
    const previousConfig = Globals.config;
    const previousBaseDir = Globals.baseDir;
    const previousChatCompletion = LLMClient.chatCompletion;
    const previousLogPrompt = LLMClient.logPrompt;
    const previousWarn = console.warn;

    const warnings = [];
    let miraDisposition = 0;
    const mira = {
        id: 'char_mira',
        name: 'Mira',
        getDisposition() {
            return miraDisposition;
        },
        setDisposition(_targetId, _type, value) {
            miraDisposition = value;
            return miraDisposition;
        },
        getDispositionTowardsCurrentPlayer() {
            return miraDisposition;
        },
        setDispositionTowardsCurrentPlayer(_type, value) {
            miraDisposition = value;
            return miraDisposition;
        }
    };

    try {
        Globals.baseDir = rootDir;
        Globals.config = {
            baseHealthPerLevel: 10,
            dispositions: {
                first_impression_multiplier: 1
            }
        };
        Player.reloadDefinitionCaches({ refreshInstances: false });

        console.warn = (...args) => {
            warnings.push(args.map(value => String(value)).join(' '));
        };
        LLMClient.chatCompletion = async () => 'Rewards granted.';
        LLMClient.logPrompt = () => {};

        Events._deps = {
            ...(previousDeps || {}),
            getConfig: () => Globals.config,
            findActorByName(name) {
                return name === 'Mira' ? mira : null;
            },
            promptEnv: {
                render() {
                    return '<prompt/>';
                }
            },
            parseXMLTemplate() {
                return {
                    systemPrompt: 'system',
                    generationPrompt: 'generation'
                };
            },
            prepareBasePromptContext: async () => ({})
        };

        const quest = new Quest({ originLocationLevel: 1, relativeLevel: 0,
            name: 'Win Mira Over',
            objectives: ['Help Mira'],
            rewardNpcDispositions: [
                {
                    npcName: 'Unknown Friend',
                    dispositions: [{
                        type: 'platonic',
                        intensity: 3,
                        reason: 'This NPC does not exist.'
                    }]
                },
                {
                    npcName: 'Mira',
                    dispositions: [{
                        type: 'platonic',
                        intensity: 2,
                        reason: 'Mira trusts the player more after the rescue.'
                    }]
                }
            ]
        });

        const player = {
            id: 'player_1',
            name: 'Player',
            level: 1,
            previewExperienceAward: amount => amount,
            getQuestByName(name) {
                return name === quest.name ? quest : null;
            },
            getQuestByIndex(index) {
                return index === 0 ? quest : null;
            },
            addExperience() {}
        };

        const context = {
            player,
            completedQuestObjectives: [],
            questCompletionRewards: [],
            experienceAwards: [],
            currencyChanges: [],
            factionStandingChanges: [],
            dispositionChanges: [],
            followupQueue: [],
            followupResults: []
        };

        await Events.processQuestObjectiveCompletionEntries([{
            questIndex: 1,
            objectiveIndex: 1,
            statusReason: 'The debt was settled.'
        }], context);

        assert.equal(miraDisposition, 8);
        assert.equal(context.dispositionChanges.length, 1);
        assert.equal(context.dispositionChanges[0].npcId, 'char_mira');
        assert.equal(context.dispositionChanges[0].npcName, 'Mira');
        assert.equal(context.dispositionChanges[0].typeKey, 'platonic');
        assert.equal(context.dispositionChanges[0].delta, 8);
        assert.equal(
            context.dispositionChanges[0].reason,
            'Mira trusts the player more after the rescue.'
        );
        assert.match(warnings.join('\n'), /Unknown Friend/);
    } finally {
        console.warn = previousWarn;
        LLMClient.chatCompletion = previousChatCompletion;
        LLMClient.logPrompt = previousLogPrompt;
        Events._deps = previousDeps;
        Globals.config = previousConfig;
        Globals.baseDir = previousBaseDir;
        Player.reloadDefinitionCaches({ refreshInstances: false });
    }
});

test('completed quest directly grants item and currency rewards without event-checking reward prose', async () => {
    const previousDeps = Events._deps;
    const previousConfig = Globals.config;
    const previousBaseDir = Globals.baseDir;
    const previousChatCompletion = LLMClient.chatCompletion;
    const previousLogPrompt = LLMClient.logPrompt;
    const previousRunEventChecks = Events.runEventChecks;
    const previousError = console.error;
    const previousInfo = console.info;
    const previousApplySlopRemoval = Globals.applySlopRemoval;

    const inventory = [];
    const experienceAwards = [];
    const questRewardTraceLines = [];
    let currency = 7;
    let eventCheckCalls = 0;
    let archiveSealAttempts = 0;

    try {
        Globals.baseDir = rootDir;
        Globals.config = {
            baseHealthPerLevel: 10,
            slop_buster: true,
            ai: { tinybrain: false }
        };
        Player.reloadDefinitionCaches({ refreshInstances: false });
        LLMClient.chatCompletion = async () => 'The configured quest rewards were granted.';
        LLMClient.logPrompt = () => {};
        console.error = () => {};
        console.info = (...args) => {
            questRewardTraceLines.push(args.map(value => String(value)).join(' '));
        };
        Globals.applySlopRemoval = async prose => prose;
        Events.runEventChecks = async () => {
            eventCheckCalls += 1;
            throw new Error('Quest reward prose must not be event-checked.');
        };

        Events._deps = {
            ...(previousDeps || {}),
            getConfig: () => Globals.config,
            generateItemsByNames: async ({ itemNames, seeds, options }) => {
                assert.equal(itemNames.length, 1);
                assert.equal(options.mergeStacks, false);
                assert.equal(options.creationMetadata.questRewardQuestId, 'quest_reward_test');
                const rewardIndex = options.creationMetadata.questRewardIndex;
                assert.ok(rewardIndex === 0 || rewardIndex === 1);
                const expectedName = rewardIndex === 0 ? 'Archivist Token' : 'Archive Seal';
                assert.deepEqual(itemNames, [expectedName]);
                const expectedDescription = rewardIndex === 0
                    ? 'A brass token stamped with the archive crest.'
                    : 'A wax seal carrying the chief archivist\'s mark.';
                assert.deepEqual(seeds, [{
                    name: expectedName,
                    description: expectedDescription,
                    itemOrScenery: 'item',
                    ...(rewardIndex === 0 ? { rarity: 'legendary' } : {})
                }]);
                if (rewardIndex === 1) {
                    archiveSealAttempts += 1;
                    if (archiveSealAttempts === 1) {
                        throw new Error('Temporary Archive Seal generation failure.');
                    }
                }
                const item = {
                    id: `thing_reward_${rewardIndex}`,
                    name: expectedName,
                    count: rewardIndex === 0 ? 3 : 1,
                    rarity: rewardIndex === 0 ? 'rare' : 'common',
                    metadata: { ...options.creationMetadata }
                };
                inventory.push(item);
                return [item];
            },
            promptEnv: {
                render() {
                    return '<prompt/>';
                }
            },
            parseXMLTemplate() {
                return {
                    systemPrompt: 'system',
                    generationPrompt: 'generation'
                };
            },
            prepareBasePromptContext: async () => ({})
        };

        const quest = new Quest({ originLocationLevel: 1, relativeLevel: 0,
            id: 'quest_reward_test',
            name: 'Archive Delivery',
            objectives: ['Report completion'],
            rewardItems: [
                {
                    name: 'Archivist Token',
                    description: 'A brass token stamped with the archive crest.',
                    rarity: 'legendary'
                },
                {
                    name: 'Archive Seal',
                    description: "A wax seal carrying the chief archivist's mark."
                }
            ],
            rewardCurrency: 10,
            rewardXp: 25
        });
        const player = {
            id: 'player_1',
            name: 'Player',
            level: 1,
            previewExperienceAward: amount => amount,
            getQuestByName(name) {
                return name === quest.name ? quest : null;
            },
            getQuestByIndex(index) {
                return index === 0 ? quest : null;
            },
            getInventoryItems() {
                return inventory;
            },
            getCurrency() {
                return currency;
            },
            adjustCurrency(delta) {
                currency += delta;
                return currency;
            },
            addExperience(amount) {
                experienceAwards.push(amount);
            }
        };
        const context = {
            player,
            completedQuestObjectives: [],
            questCompletionRewards: [],
            questCompletionErrors: [],
            experienceAwards: [],
            currencyChanges: [],
            factionStandingChanges: [],
            dispositionChanges: [],
            followupQueue: [],
            followupResults: []
        };

        const completionEntry = {
            questIndex: 1,
            objectiveIndex: 1,
            statusReason: 'The delivery was reported.'
        };

        await Events.processQuestObjectiveCompletionEntries([completionEntry], context);
        assert.equal(quest.completed, true);
        assert.equal(quest.rewardClaimed, false);
        assert.equal(currency, 7);
        assert.deepEqual(experienceAwards, []);
        assert.deepEqual(inventory.map(item => item.name), ['Archivist Token']);
        assert.equal(context.completedQuestObjectives.length, 1);
        assert.equal(context.questCompletionErrors.length, 1);
        assert.equal(context.questCompletionErrors[0].code, 'QUEST_REWARD_APPLICATION_FAILED');
        assert.equal(context.questCompletionErrors[0].questId, 'quest_reward_test');
        assert.match(context.questCompletionErrors[0].message, /rewards remain pending/);
        assert.match(context.questCompletionErrors[0].cause, /Temporary Archive Seal generation failure/);
        assert.match(context.questCompletionErrors[0].stack, /Temporary Archive Seal generation failure/);

        await Events.processQuestObjectiveCompletionEntries([completionEntry], context);

        assert.equal(quest.completed, true);
        assert.equal(quest.rewardClaimed, true);
        assert.equal(currency, 17);
        assert.deepEqual(experienceAwards, [25]);
        assert.equal(inventory.length, 2);
        assert.deepEqual(inventory.map(item => item.name), ['Archivist Token', 'Archive Seal']);
        assert.equal(context.completedQuestObjectives.length, 1);
        assert.deepEqual(context.currencyChanges, [{
            amount: 10,
            before: 7,
            after: 17,
            reason: 'Completed quest: Archive Delivery'
        }]);
        assert.deepEqual(context.questCompletionRewards[0].items, ['Archivist Token', 'Archive Seal']);
        const itemRows = context.questCompletionRewards[0].rewardSummaryEntries.filter(entry => entry.kind === 'item');
        assert.deepEqual(itemRows.map(row => row.text), ['**3x** Archivist Token', 'Archive Seal']);
        assert.deepEqual(itemRows.map(row => row.metadata.itemMentions[0].rarity), ['rare', 'common']);
        for (const row of itemRows) {
            const mention = row.metadata.itemMentions[0];
            assert.equal(row.text.slice(mention.start, mention.end), mention.name);
        }
        assert.equal(eventCheckCalls, 0);
        const questRewardTrace = questRewardTraceLines.join('\n');
        assert.match(questRewardTrace, /"stage":"application:start"/);
        assert.match(questRewardTrace, /"stage":"application:complete"/);
        assert.match(questRewardTrace, /"stage":"presentation:generation:complete"/);
        assert.match(questRewardTrace, /"stage":"presentation:slop-removal:start"/);
        assert.match(questRewardTrace, /"stage":"presentation:slop-removal:complete"/);
        assert.match(questRewardTrace, /"stage":"presentation:accumulator:complete"/);
        assert.match(questRewardTrace, /"stage":"batch:complete"/);
        assert.match(questRewardTrace, /"errorCode":"QUEST_REWARD_APPLICATION_FAILED"/);

        await Events.processQuestObjectiveCompletionEntries([{
            questIndex: 1,
            objectiveIndex: 1,
            statusReason: 'Duplicate completion attempt.'
        }], context);
        assert.equal(currency, 17);
        assert.deepEqual(experienceAwards, [25]);
        assert.equal(inventory.length, 2);
    } finally {
        Events.runEventChecks = previousRunEventChecks;
        console.error = previousError;
        console.info = previousInfo;
        Globals.applySlopRemoval = previousApplySlopRemoval;
        LLMClient.chatCompletion = previousChatCompletion;
        LLMClient.logPrompt = previousLogPrompt;
        Events._deps = previousDeps;
        Globals.config = previousConfig;
        Globals.baseDir = previousBaseDir;
        Player.reloadDefinitionCaches({ refreshInstances: false });
    }
});

test('quest disposition rewards are exposed through editor and API source hooks', () => {
    const apiSource = fs.readFileSync(path.join(rootDir, 'api.js'), 'utf8');
    const viewSource = fs.readFileSync(path.join(rootDir, 'views', 'index.njk'), 'utf8');
    const chatToolSource = fs.readFileSync(path.join(rootDir, 'chat_tool_calls.js'), 'utf8');
    const promptSource = fs.readFileSync(path.join(rootDir, 'prompts', '_includes', 'quest-generate.njk'), 'utf8');

    assert.match(promptSource, /<npcDispositions>/);
    assert.match(promptSource, /<reason>/);
    assert.match(promptSource, /<item>\s*<name>/);
    assert.match(apiSource, /rewardNpcDispositions/);
    assert.match(apiSource, /parseQuestNpcDispositionRewardsInput/);
    assert.match(viewSource, /questEditRewardNpcDispositionRows/);
    assert.match(viewSource, /questEditAddNpcDispositionReward/);
    assert.match(viewSource, /NPC Disposition Rewards/);
    assert.match(viewSource, /normalizeQuestNpcDispositionRewards/);
    assert.match(viewSource, /gatherQuestNpcDispositionRewards/);
    assert.match(chatToolSource, /rewardNpcDispositions/);
});

test('promised reward rarity persists on native quest items while legacy items stay untyped', () => {
    const quest = new Quest({ originLocationLevel: 1, relativeLevel: 0, name: 'Ending reward', rewardItems: [
        { name: 'Legendary Lantern', description: 'An enduring light.', rarity: 'legendary' },
        { name: 'Old token', description: 'A token.' }
    ] });
    const restored = Quest.fromJSON(quest.toJSON());
    assert.equal(restored.rewardItems[0].rarity, 'legendary');
    assert.equal(Object.hasOwn(restored.rewardItems[1], 'rarity'), false);
});

test('ending reward authoring requires one objective, portable item and new player favor before attaching', { concurrency: false }, async () => {
    const saved = { config: Globals.config, factionById: Faction.getById, playerById: Player.getById, deps: Events._deps, handlers: Events._handlers, parsers: Events._parsers, aggregators: Events._aggregators, timeout: Events._baseTimeout, chat: LLMClient.chatCompletion };
    const faction = { id: 'faction_ending', name: 'Wardens', favors: [], reputationTiers: [], getFavor() { return null; } };
    const player = { id: 'player_ending', name: 'Hero', level: 3, health: 10, isDead: false, getFactionFavorGrant() {}, grantFactionFavor() {}, removeFactionFavorGrant() {}, addQuest(quest) { this.quest = quest; }, getQuestById(id) { return this.quest?.id === id ? this.quest : null; } };
    const item = '<item><name>Star Lantern</name><description>A lamp carrying a fallen star.</description></item>';
    const favor = '<benefits><factionFavor><factionId>faction_ending</factionId><label>Warden aid</label><description>Repeatable aid.</description><reason>The Wardens promised aid.</reason><newFavor><name>Warden aid</name><shortDescription>Receive aid</shortDescription><description>The Wardens aid the hero.</description><cooldownMinutes>60</cooldownMinutes><requiresTarget>false</requiresTarget><presence>anywhere</presence><effect><type>heal</type><magnitude>small</magnitude></effect></newFavor></factionFavor></benefits>';
    const response = (objectives, rewards) => `<quest><relativeLevel>0</relativeLevel><name>Ending reward</name><description>The conflict ended.</description><objectives>${objectives}</objectives><rewards><xp>0</xp>${rewards}</rewards></quest>`;
    const objective = '<objective><description>Ended the conflict.</description></objective>';
    Globals.config = { ...(saved.config || {}), faction_quest_reputation_rewards: { trivial: 2, small: 4, medium: 8, large: 16, huge: 25 } };
    Faction.getById = id => id === faction.id ? faction : null;
    Player.getById = id => id === player.id ? player : null;
    Events.initialize({ promptEnv: { render: () => '<template/>' }, parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'task' }), prepareBasePromptContext: async () => ({}), confirmQuestWithPlayer: async () => { throw new Error('unexpected offer'); }, Location: { getAll: () => [] }, fs: null, path: null, baseDir: null });
    LLMClient.chatCompletion = async options => {
        await assert.rejects(() => options.responseValidator(response(objective + objective, item + favor)), /exactly one required objective/);
        await assert.rejects(() => options.responseValidator(response(objective, favor)), /item is required/);
        await assert.rejects(() => options.responseValidator(response(objective, item)), /new repeatable favor/);
        const valid = response(objective, item + favor);
        await options.responseValidator(valid);
        return valid;
    };
    try {
        const context = { player, location: { id: 'loc_ending', baseLevel: 1 } };
        await Events._handlers.received_quest.call(Events, [{ summary: 'The conflict ended.', questLine: { questLineId: 'mquest_ending', stageId: 'stage_1', endingReward: true } }], context);
        assert.equal(context.stageQuests.length, 1);
        assert.equal(context.stageQuests[0].rewardItems[0].rarity, 'legendary');
        assert.equal(context.stageQuests[0].rewardBenefits[0].type, 'faction-favor');
    } finally {
        Globals.config = saved.config; Faction.getById = saved.factionById; Player.getById = saved.playerById; LLMClient.chatCompletion = saved.chat;
        Events._deps = saved.deps; Events._handlers = saved.handlers; Events._parsers = saved.parsers; Events._aggregators = saved.aggregators; Events._baseTimeout = saved.timeout;
    }
});
