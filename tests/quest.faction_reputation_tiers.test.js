const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Events = require('../Events.js');
const Quest = require('../Quest.js');
const Faction = require('../Faction.js');
const Player = require('../Player.js');
const Globals = require('../Globals.js');
const LLMClient = require('../LLMClient.js');
const { resolveQuestFactionReputationRewards } = require('../QuestFactionReputationRewards.js');

const values = { trivial: 0, small: 3, medium: 7, large: 14, huge: 23 };
const xml = rewards => `<quest><name>Test</name><relativeLevel>0</relativeLevel><objectives><objective><description>Finish</description></objective></objectives><rewards><xp>0</xp>${rewards}</rewards></quest>`;
const faction = (name, tier, direction = '') => `<faction><name>${name}</name><tier>${tier}</tier>${direction}</faction>`;
const parse = entries => Events._parseQuestXml(xml(`<factionReputation>${entries}</factionReputation>`), { factionReputationRewards: values });

test('quest reputation configuration requires exactly five nonnegative safe integers', () => {
    const defaults = yaml.load(fs.readFileSync(path.join(__dirname, '..', 'config.default.yaml'), 'utf8'));
    assert.deepEqual(resolveQuestFactionReputationRewards(defaults), { trivial: 2, small: 4, medium: 8, large: 16, huge: 25 });
    assert.deepEqual(resolveQuestFactionReputationRewards({ faction_quest_reputation_rewards: values }), values);
    for (const bad of [undefined, { ...values, small: -1 }, { ...values, small: 1.5 },
        { ...values, small: '3' }, { ...values, small: Number.MAX_SAFE_INTEGER + 1 },
        { ...values, extra: 1 }, { trivial: 0 }]) {
        assert.throws(() => resolveQuestFactionReputationRewards({ faction_quest_reputation_rewards: bad }), /faction_quest_reputation_rewards/i);
    }
});

test('generated quest tiers resolve configured magnitudes and optional direction', () => {
    const result = parse(Object.keys(values).map((tier, i) => faction(`Faction ${i}`, tier,
        i === 2 ? '<direction>decrease</direction>' : '<direction/>')).join(''));
    assert.deepEqual(result.rewardFactionReputation, {
        'Faction 0': 0, 'Faction 1': 3, 'Faction 2': -7, 'Faction 3': 14, 'Faction 4': 23
    });
    for (const direction of ['', '<direction/>', '<direction></direction>', '<direction>  </direction>']) {
        assert.deepEqual(parse(faction('Guild', 'small', direction)).rewardFactionReputation, { Guild: 3 });
    }
});

test('generated reputation rejects malformed fields and numeric point authoring', () => {
    for (const entry of [
        '<faction><name>Guild</name></faction>', faction('Guild', ''), faction('Guild', 'Medium'),
        faction('Guild', '8'), faction('', 'small'), faction('Guild', 'small', '<direction>sideways</direction>'),
        '<faction><name>Guild</name><tier>small</tier><points>3</points></faction>',
        '<faction><name>Guild</name><reputation>3</reputation></faction>',
        '<faction><name>Guild</name><standing>3</standing></faction>',
        '<faction><name>Guild</name><tier>small</tier><tier>large</tier></faction>',
        faction('Guild', 'small') + faction('Guild', 'large')
    ]) assert.throws(() => parse(entry), /faction|tier|reputation/i);
    assert.deepEqual(Events._parseQuestXml(xml('')).rewardFactionReputation, {});
});

test('generated faction targets resolve strictly while saved numeric rewards survive', () => {
    const originalId = Faction.getById;
    const originalName = Faction.getByName;
    try {
        Faction.getById = id => id === 'faction_1' ? { id: 'faction_1', name: 'Guild' } : null;
        Faction.getByName = name => ['Guild', 'Alias'].includes(name) ? { id: 'faction_1', name: 'Guild' } : null;
        assert.deepEqual(Events._resolveQuestFactionRewardMap({ Guild: -7 }), { faction_1: -7 });
        assert.throws(() => Events._resolveQuestFactionRewardMap({ Unknown: 3 }), /unknown|faction/i);
        assert.throws(() => Events._resolveQuestFactionRewardMap({ Guild: 3, Alias: 7 }), /duplicate|faction/i);
        assert.throws(() => Events._resolveQuestFactionRewardMap({ Guild: 0, Alias: 7 }), /duplicate|faction/i);
        const saved = new Quest({ name: 'Saved', originLocationLevel: 1, relativeLevel: 0, rewardFactionReputation: { faction_1: -37 } });
        assert.deepEqual(Quest.fromJSON(saved.toJSON()).rewardFactionReputation, { faction_1: -37 });
    } finally {
        Faction.getById = originalId;
        Faction.getByName = originalName;
    }
});

test('resolved generated reputation persists and is awarded once as numeric points', async () => {
    const previous = { deps: Events._deps, config: Globals.config, chat: LLMClient.chatCompletion, log: LLMClient.logPrompt, byId: Faction.getById };
    Player.clearRuntimeRegistries();
    try {
        Globals.config = { ...(previous.config || {}), baseHealthPerLevel: 10, ai: { tinybrain: false }, slop_buster: false };
        Faction.getById = id => id === 'faction_1' ? { id, name: 'Guild' } : null;
        LLMClient.chatCompletion = async () => 'The guild acknowledges your help.';
        LLMClient.logPrompt = () => {};
        Events._deps = { ...(previous.deps || {}), promptEnv: { render: () => '<prompt/>' },
            parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'generation' }),
            prepareBasePromptContext: async () => ({}) };
        const player = new Player({ id: 'tier-award-player', name: 'Player' });
        const amount = parse(faction('Guild', 'medium')).rewardFactionReputation.Guild;
        const quest = Quest.fromJSON(new Quest({ name: 'Tier award', originLocationLevel: 1, relativeLevel: 0,
            objectives: ['Finish'], rewardXp: 0, rewardFactionReputation: { faction_1: amount } }).toJSON());
        player.addQuest(quest);
        const context = { player, completedQuestObjectives: [], questCompletionRewards: [], questCompletionErrors: [],
            questRewardBenefitResults: [], experienceAwards: [], currencyChanges: [], factionStandingChanges: [],
            dispositionChanges: [], followupQueue: [], followupResults: [] };
        const entries = [{ questIndex: 1, objectiveIndex: 1 }];
        await Events.processQuestObjectiveCompletionEntries(entries, context);
        assert.equal(player.getFactionStanding('faction_1'), 7);
        assert.equal(context.factionStandingChanges[0].amount, 7);
        await Events.processQuestObjectiveCompletionEntries(entries, context);
        assert.equal(player.getFactionStanding('faction_1'), 7);
        assert.equal(context.factionStandingChanges.length, 1);
    } finally {
        Events._deps = previous.deps; Globals.config = previous.config;
        LLMClient.chatCompletion = previous.chat; LLMClient.logPrompt = previous.log; Faction.getById = previous.byId;
        Player.clearRuntimeRegistries(); Quest.clear();
    }
});
