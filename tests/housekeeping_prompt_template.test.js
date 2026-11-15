const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const nunjucks = require('nunjucks');
const vm = require('node:vm');

const promptSource = fs.readFileSync(
    path.join(__dirname, '..', 'prompts', '_includes', 'housekeeping.njk'),
    'utf8'
);

test('housekeeping prompt requires one parser-readable housekeeping XML block', () => {
    assert.match(promptSource, /<housekeeping>/);
    assert.match(promptSource, /<\/housekeeping>/);
    assert.match(promptSource, /<quests>/);
    assert.match(promptSource, /<trackers>/);
    assert.match(promptSource, /<relationships>/);
    assert.doesNotMatch(promptSource, /use tool calls/i);
});

test('housekeeping prompt can receive manual instructions', () => {
    assert.match(promptSource, /{% if housekeepingInstructions %}/);
    assert.match(promptSource, /{{ housekeepingInstructions }}/);
    assert.match(promptSource, /Follow these instructions when determining what to track/);
});

test('housekeeping prompt explicitly examines multi-turn action prose and event history', () => {
    assert.match(promptSource, /<housekeepingTurnHistory>/);
    assert.match(promptSource, /{% for turn in housekeepingTurnHistory %}/);
    assert.match(promptSource, /<playerAction>/);
    assert.match(promptSource, /<prose>/);
    assert.match(promptSource, /<eventText>/);
    assert.match(promptSource, /Specifically examine every turn/i);
    assert.match(promptSource, /Do not focus only on the final turn/i);
    assert.match(promptSource, /most recent {{ housekeepingInterval }} player turns/);
    assert.doesNotMatch(promptSource, /<latestEventContext>/);
});

test('housekeeping prompt renders every field from multiple turn records', () => {
    const promptEnv = nunjucks.configure(path.join(__dirname, '..', 'prompts'), {
        autoescape: false,
        noCache: true
    });
    const rendered = promptEnv.render('_includes/housekeeping.njk', {
        housekeepingHistoryMode: 'since-last-run',
        housekeepingInterval: 3,
        housekeepingTurnHistory: [
            {
                playerAction: 'Open the gate.',
                prose: ['The gate opens.'],
                eventText: ['The latch breaks.']
            },
            {
                playerAction: 'Enter the yard.',
                prose: ['Rain falls across the yard.'],
                eventText: []
            }
        ]
    });

    assert.match(rendered, /<playerAction>Open the gate\.<\/playerAction>/);
    assert.match(rendered, /<prose>The gate opens\.<\/prose>/);
    assert.match(rendered, /<eventText>The latch breaks\.<\/eventText>/);
    assert.match(rendered, /<playerAction>Enter the yard\.<\/playerAction>/);
    assert.match(rendered, /including the current turn/);
});

test('native housekeeping prompt includes only current player and turn pending offers, escaped as XML', async () => {
    const Player = require('../Player.js');
    const QuestConfirmationManager = require('../QuestConfirmationManager.js');
    const priorGetById = Player.getById;
    const players = ['player-current', 'player-other'].map(id => ({ id, addQuest() {}, removeQuest() {} }));
    Player.getById = id => players.find(player => player.id === id) || null;
    try {
        const manager = new QuestConfirmationManager();
        const create = (playerId, requestId, name, extra = {}) => manager.requestConfirmation({ playerId, requestId,
            quest: { name, description: 'Offer.', objectives: [{ description: 'Find <red> & blue', optional: true }], originLocationLevel: 1, relativeLevel: 0, ...extra } });
        const current = create('player-current', 'turn-now', 'Find <node> & return');
        const repeated = create('player-current', 'turn-now', '  FIND <NODE> & RETURN  ', { description: 'Duplicate changed text.' });
        assert.equal(repeated.confirmationId, current.confirmationId);
        create('player-current', 'turn-old', 'OLD_OFFER_SENTINEL');
        create('player-other', 'turn-now', 'OTHER_PLAYER_SENTINEL');
        const resolved = create('player-current', 'turn-now', 'RESOLVED_SENTINEL');
        manager.resolveConfirmation({ confirmationId: resolved.confirmationId, clientId: 'test', accepted: false });
        const source = fs.readFileSync(path.join(__dirname, '..', 'api.js'), 'utf8');
        const start = source.indexOf('async function startHousekeepingPrompt(');
        const end = source.indexOf('\n        async function finishHousekeepingPrompt(', start);
        assert.ok(start >= 0 && end > start);
        const env = nunjucks.configure(path.join(__dirname, '..', 'prompts'), { autoescape: false, noCache: true });
        require('../nunjucks_filters.js').addXmlTextFilter(env);
        const sandbox = {
            config: { ai: {} }, currentPlayer: { id: 'player-current', currentLocation: 'loc' }, questConfirmationManager: manager,
            requireLocationId: value => value, Events: { resolveHousekeepingInterval: () => 1 }, chatHistory: [],
            buildHousekeepingTurnHistory: () => ({ turns: [], mode: 'initial-interval' }),
            getLastHousekeepingTurnId: () => null, getLastHousekeepingTurnTimestamp: () => null,
            formatHousekeepingCurrentEventText: () => '', prepareBasePromptContext: async () => ({}),
            promptEnv: { render: (_name, values) => env.render('_includes/housekeeping.njk', values) },
            parseXMLTemplate: rendered => ({ systemPrompt: 'system', generationPrompt: rendered }),
            LLMClient: { chatCompletion: async () => '<housekeeping/>' }, wrapHousekeepingDeferredError: error => { throw error; }
        };
        const run = vm.runInNewContext(`${source.slice(start, end)}\nstartHousekeepingPrompt;`, sandbox);
        const pending = await run({ stream: { requestId: 'turn-now' } });
        const prompt = pending.requestOptions.messages[1].content;
        assert.equal((prompt.match(/<confirmationId>/g) || []).length, 1);
        assert.match(prompt, /Find &lt;node&gt; &amp; return/);
        assert.match(prompt, /Find &lt;red&gt; &amp; blue/);
        assert.match(prompt, /<optional>true<\/optional>/);
        assert.match(prompt, /Do not create or suggest another quest for the same pending offer/);
        assert.doesNotMatch(prompt, /OLD_OFFER_SENTINEL|OTHER_PLAYER_SENTINEL|RESOLVED_SENTINEL|Duplicate changed text/);
        const withoutRequest = await run({ stream: {} });
        assert.doesNotMatch(withoutRequest.requestOptions.messages[1].content, /<currentTurnPendingQuestOffers>/);
    } finally { Player.getById = priorGetById; }
});
