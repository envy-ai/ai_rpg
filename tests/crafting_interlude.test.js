'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const nunjucks = require('nunjucks');
const { addXmlTextFilter } = require('../nunjucks_filters.js');
const { TinyBrainPromptExtension } = require('../TinyBrainPromptRunner.js');
const { configureTinyBrainPromptContext, runTinyBrainPromptProgram } = require('../TinyBrainPromptFamilies.js');
const {
    DEFAULT_CRAFTING_INTERLUDE_THRESHOLD_MINUTES,
    CRAFTING_INTERLUDE_XML_ROOT,
    getCraftingInterludeParticipants,
    parseCraftingInterludeResponse
} = require('../CraftingInterlude.js');

test('crafting interlude selects eligible characters at the workshop', () => {
    const actors = [
        { id: 'player', name: 'Player', isNPC: false, currentLocation: 'workshop' },
        { id: 'crafter', name: 'Crafter', isNPC: true, currentLocation: 'workshop' },
        { id: 'party', name: 'Party Member', isNPC: true, isInPlayerParty: true, currentLocation: null },
        { id: 'local', name: 'Local', isNPC: true, currentLocation: 'workshop' },
        { id: 'elsewhere', name: 'Elsewhere', isNPC: true, currentLocation: 'market' },
        { id: 'dead', name: 'Dead', isNPC: true, isDead: true, currentLocation: 'workshop' },
        { id: 'disabled', name: 'Disabled', isNPC: true, isDisabled: true, currentLocation: 'workshop' },
        { id: 'hidden', name: 'Hidden', isNPC: true, hiddenFromPlayer: true, currentLocation: 'workshop' }
    ];
    const selected = getCraftingInterludeParticipants({
        actors,
        locationId: 'workshop',
        excludedActorIds: new Set(['player', 'crafter'])
    });
    assert.deepEqual(selected, [
        { id: 'party', name: 'Party Member' },
        { id: 'local', name: 'Local' }
    ]);
    assert.equal(DEFAULT_CRAFTING_INTERLUDE_THRESHOLD_MINUTES, 30);
});

function createInterludeHarness() {
    const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        async function runWhileYouWereCraftingPrompt(');
    const end = source.indexOf('\n        let scheduledEventResolutionInProgress', start);
    assert.ok(start >= 0 && end > start);
    const calls = { prompts: 0, events: [], entries: [], summaries: [] };
    const location = { id: 'workshop', name: 'Workshop' };
    const player = { id: 'player', name: 'Player', currentLocation: location.id };
    const npc = { id: 'party', name: 'Mira', isNPC: true, isInPlayerParty: true, currentLocation: null };
    const scope = {
        Globals: { config: { while_you_were_crafting_threshold_minutes: 30 } },
        DEFAULT_CRAFTING_INTERLUDE_THRESHOLD_MINUTES, CRAFTING_INTERLUDE_XML_ROOT,
        currentPlayer: player, players: new Map([[npc.id, npc]]), getCraftingInterludeParticipants,
        parseCraftingInterludeResponse,
        prepareBasePromptContext: async () => ({}),
        isTinyBrainPromptEnabled: () => false,
        promptEnv: { render: () => 'rendered' },
        parseXMLTemplate: () => ({ systemPrompt: 'system', generationPrompt: 'user' }),
        completeWithValidatedResponse: async (_options, parse) => {
            calls.prompts++;
            const response = '<craftingInterlude><activity><actorId>party</actorId><prose>Mira sorts supplies.</prose></activity></craftingInterlude>';
            return { response, parsed: parse(response) };
        },
        LLMClient: { logPrompt() {} },
        pushChatEntry: entry => { calls.entries.push(entry); return { ...entry, id: 'entry-1' }; },
        notifyVisibleProseEntryStored() {},
        Events: { runEventChecks: async options => { calls.events.push(options); return { events: [] }; } },
        appendEventSummariesToChat: summary => calls.summaries.push(summary),
        console
    };
    const helper = vm.runInNewContext(`${source.slice(start, end)}\nrunWhileYouWereCraftingPrompt`, scope);
    return { helper, calls, scope, options: { location, actor: player, mode: 'salvage', elapsedMinutes: 30,
        craftSummary: 'Recovered copper.', parentEntryId: 'craft', initialNpcIds: [npc.id], noProse: false } };
}

test('long crafts run one local event pass without advancing time again', async () => {
    const { helper, calls, options } = createInterludeHarness();
    await helper(options);
    assert.equal(calls.prompts, 1);
    assert.equal(calls.entries.length, 1);
    assert.equal(calls.entries[0].content, 'Mira sorts supplies.');
    assert.equal(calls.entries[0].parentId, 'craft');
    assert.equal(calls.events.length, 1);
    assert.equal(calls.events[0].locationOverride, options.location);
    assert.equal(calls.events[0].suppressTimeAdvance, true);
    assert.equal(calls.events[0].suppressNeedBarEventChecks, undefined);
    assert.ok(!calls.events[0].actionText, 'craft input is not replayed as another action');
    assert.equal(calls.summaries[0].parentId, 'entry-1');
});

test('short and no-prose crafts skip the interlude, and zero threshold allows it', async () => {
    const { helper, calls, scope, options } = createInterludeHarness();
    await helper({ ...options, elapsedMinutes: 29 });
    await helper({ ...options, noProse: true });
    await helper({ ...options, initialNpcIds: [] });
    assert.equal(calls.prompts, 0);
    scope.Globals.config.while_you_were_crafting_threshold_minutes = 0;
    await helper({ ...options, elapsedMinutes: 1 });
    assert.equal(calls.prompts, 1);
});

test('crafting interlude parses local activities and an empty interval', () => {
    const eligible = new Set(['party', 'local']);
    assert.deepEqual(parseCraftingInterludeResponse('<craftingInterlude/>', eligible), []);
    assert.deepEqual(parseCraftingInterludeResponse(
        '<craftingInterlude><activity><actorId>party</actorId><prose>Mira sorts the supplies.</prose></activity></craftingInterlude>',
        eligible
    ), [{ actorId: 'party', prose: 'Mira sorts the supplies.' }]);
});

test('crafting interlude rejects malformed XML and activity IDs outside the selected scene', () => {
    const eligible = new Set(['party']);
    const badResponses = [
        '<craftingInterlude><activity><actorId>party</actorId><prose>Works.</activity></craftingInterlude>',
        '<craftingInterlude><activity><actorId>elsewhere</actorId><prose>Works.</prose></activity></craftingInterlude>',
        '<craftingInterlude><activity><actorId>party</actorId><prose>Works.</prose></activity><activity><actorId>party</actorId><prose>Waits.</prose></activity></craftingInterlude>'
    ];
    for (const response of badResponses) {
        assert.throws(() => parseCraftingInterludeResponse(response, eligible));
    }
});

test('an activity must include populated prose regardless of empty XML spelling', () => {
    for (const prose of ['', '<prose/>', '<prose></prose>', '<prose>   </prose>']) {
        const response = `<craftingInterlude><activity><actorId>party</actorId>${prose}</activity></craftingInterlude>`;
        assert.throws(() => parseCraftingInterludeResponse(response, ['party']), /craftingInterlude\.activity\[0\]\.prose/);
    }
});

test('both prompt modes focus on the local cast pursuing their own wants and needs during crafting', () => {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')));
    addXmlTextFilter(env);
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    const context = {
        currentLocation: { name: 'Workshop' },
        craftingInterlude: {
            actorName: 'Crafter', mode: 'salvage', elapsedMinutes: 45,
            summary: 'Recovered copper.', participants: [{ id: 'party', name: 'Mira' }]
        }
    };
    for (const template of ['while-you-were-crafting.njk', 'while-you-were-crafting.tinybrain.njk']) {
        if (template.includes('.tinybrain.')) configureTinyBrainPromptContext(context, 'while_you_were_crafting');
        const output = env.render(`_includes/${template}`, context);
        assert.match(output, /Workshop/);
        assert.match(output, /salvage/);
        assert.match(output, /45 in-game minutes/);
        assert.match(output, /pursued their own wants and needs while the crafter was occupied/);
        assert.match(output, /Resolved crafting outcome \(for continuity only\): Recovered copper\./);
        assert.match(output, /Leave out reactions to what the crafter made, recovered, or changed/);
        assert.match(output, /Mira \(party\)/);
        assert.match(output, /<craftingInterlude\/>/);
    }
});

test('TinyBrain retries an invalid actor and logs a valid final XML response', async () => {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')));
    addXmlTextFilter(env);
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    const context = { currentLocation: { name: 'Workshop' }, craftingInterlude: {
        actorName: 'Crafter', mode: 'craft', elapsedMinutes: 30, summary: 'Made a tool.',
        participants: [{ id: 'party', name: 'Mira' }]
    } };
    const tinyBrain = configureTinyBrainPromptContext(context, 'while_you_were_crafting');
    const program = env.render(tinyBrain.programTemplateName, context);
    const initialRenderedTemplate = `system\n${tinyBrain.renderState.programStartMarker}${program}`;
    const responses = [
        '* Stranger (outsider)\n  * Motivation: Unknown.',
        '* Mira (party)\n  * Motivation: Wants order.\n  * Pressing need: Rest.',
        '* Mira (party)\n  * Action: Organizes supplies.\n* Mira (party)\n  * Action: Waits.',
        '* Mira (party)\n  * Action: Organizes supplies.',
        '<npcThoughts><npc><name>Mira</name><thoughts>She wants a tidy workshop.</thoughts></npc></npcThoughts>',
        '<craftingInterlude><activity><actorId>outsider</actorId><prose>Acts.</prose></activity></craftingInterlude>',
        '<craftingInterlude><activity><actorId>party</actorId><prose>Mira sorts supplies.</prose></activity></craftingInterlude>',
        'No dialogue to audit.',
        '<craftingInterlude><activity><actorId>party</actorId><prose>Mira arranges the supplies.</prose></activity></craftingInterlude>'
    ];
    const prompts = [];
    const logs = [];
    const debug = [];
    const result = await runTinyBrainPromptProgram({
        initialRenderedTemplate, templateContext: context, tinyBrain,
        runnerOptions: {
            promptEnv: env,
            parseXMLTemplate: rendered => ({ systemPrompt: 'system', generationPrompt: rendered.slice('system\n'.length) }),
            retryAttempts: 1,
            metadataLabel: 'while_you_were_crafting',
            logPrefix: 'while_you_were_crafting_tinybrain',
            parsers: {
                crafting_interlude_motives: response => ({ value: require('../CraftingInterlude.js').parseCraftingInterludeMotives(response, ['party']) }),
                crafting_interlude_initiatives: response => ({ value: require('../CraftingInterlude.js').parseCraftingInterludeInitiatives(response, ['party']) }),
                crafting_interlude_draft: response => ({ value: parseCraftingInterludeResponse(response, ['party']), normalizedResponse: response })
            },
            parserOutputContracts: {
                crafting_interlude_motives: { xmlOutput: false },
                crafting_interlude_initiatives: { xmlOutput: false },
                crafting_interlude_draft: { xmlOutput: true, expectedXmlRootTag: CRAFTING_INTERLUDE_XML_ROOT }
            },
            onDebugCheckpoint: entry => debug.push(entry),
            finalParser: response => ({ value: parseCraftingInterludeResponse(response, ['party']) }),
            finalOutputContract: { xmlOutput: true, expectedXmlRootTag: 'craftingInterlude' },
            logPrompt: options => { logs.push(options); return '/test/crafting-interlude.log'; },
            complete: async ({ messages, checkpoint }) => {
                if (checkpoint.parserName === 'crafting_interlude_draft') {
                    assert.deepEqual(debug.map(entry => entry.title), ['NPC thoughts audit']);
                }
                prompts.push(messages);
                const aiResponse = responses.shift();
                return { aiResponse, conversationMessages: [...messages, { role: 'assistant', content: aiResponse }], toolInvocations: [] };
            }
        }
    });
    assert.equal(prompts.length, 9);
    assert.match(prompts[0].at(-1).content, /Markdown outline/);
    assert.match(prompts[2].at(-1).content, /Markdown outline/);
    assert.match(prompts[4].at(-1).content, /<npcThoughts>/);
    assert.match(prompts[5].at(-1).content, /<craftingInterlude>/);
    assert.match(prompts[1].at(-1).content, /outsider/);
    assert.match(prompts[3].at(-1).content, /duplicate|repeat/i);
    assert.match(prompts[6].at(-1).content, /actorId.*outsider/);
    assert.ok(prompts[5].some(message => /Wants order/.test(message.content)));
    assert.ok(prompts[5].some(message => /Organizes supplies/.test(message.content)));
    assert.ok(prompts[8].some(message => /She wants a tidy workshop/.test(message.content)));
    assert.match(result.aiResponse, /Mira arranges the supplies/);
    assert.deepEqual(debug.map(entry => entry.title), ['NPC thoughts audit', 'Dialogue audit']);
    assert.ok(logs.length > 0);
});

test('empty crafting draft skips the dialogue audit and returns an empty interlude', async () => {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts')));
    addXmlTextFilter(env);
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    const context = { currentLocation: { name: 'Workshop' }, craftingInterlude: {
        actorName: 'Crafter', mode: 'craft', elapsedMinutes: 30, summary: 'Made a tool.',
        participants: [{ id: 'party', name: 'Mira' }]
    } };
    const tinyBrain = configureTinyBrainPromptContext(context, 'while_you_were_crafting');
    const program = env.render(tinyBrain.programTemplateName, context);
    const calls = [];
    const result = await runTinyBrainPromptProgram({
        initialRenderedTemplate: 'system\n' + tinyBrain.renderState.programStartMarker + program,
        templateContext: context,
        tinyBrain,
        runnerOptions: {
            promptEnv: env,
            parseXMLTemplate: rendered => ({ systemPrompt: 'system', generationPrompt: rendered.slice('system\n'.length) }),
            retryAttempts: 0,
            metadataLabel: 'while_you_were_crafting',
            parsers: {
                crafting_interlude_motives: response => ({ value: require('../CraftingInterlude.js').parseCraftingInterludeMotives(response, ['party']) }),
                crafting_interlude_initiatives: response => ({ value: require('../CraftingInterlude.js').parseCraftingInterludeInitiatives(response, ['party']) }),
                crafting_interlude_draft: response => ({ value: parseCraftingInterludeResponse(response, ['party']), normalizedResponse: response })
            },
            parserOutputContracts: {
                crafting_interlude_motives: { xmlOutput: false },
                crafting_interlude_initiatives: { xmlOutput: false },
                crafting_interlude_draft: { xmlOutput: true, expectedXmlRootTag: CRAFTING_INTERLUDE_XML_ROOT }
            },
            resultBuilders: { empty_crafting_interlude: () => '<craftingInterlude/>' },
            logPrompt: () => '/test/crafting-interlude-empty.log',
            onDebugCheckpoint: () => assert.fail('No dialogue audit is needed for an empty scene.'),
            complete: async ({ messages, checkpoint, isFinal }) => {
                assert.equal(isFinal, false);
                calls.push(checkpoint.parserName);
                let aiResponse = 'N/A';
                if (checkpoint.parserName === 'player_action_npc_thoughts') aiResponse = '<npcThoughts/>';
                if (checkpoint.parserName === 'crafting_interlude_draft') aiResponse = '<craftingInterlude/>';
                return { aiResponse, conversationMessages: [...messages, { role: 'assistant', content: aiResponse }], toolInvocations: [] };
            }
        }
    });
    assert.deepEqual(calls, ['crafting_interlude_motives', 'crafting_interlude_initiatives', 'player_action_npc_thoughts', 'crafting_interlude_draft']);
    assert.equal(result.aiResponse, '<craftingInterlude/>');
});

test('craft and salvage submissions refresh before displaying a completed-action interlude failure', async () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'views', 'index.njk'), 'utf8');
    const start = source.indexOf('        async function refreshCraftingRelatedViews(');
    const end = source.indexOf('\n        function formatTagValue(', start);
    assert.ok(start >= 0 && end > start);
    for (const mode of ['craft', 'modify-location', 'salvage', 'harvest']) {
        const seen = [];
        const savedError = { message: 'Model output invalid', stack: 'model stack' };
        const window = {
            AIRPG_CHAT: { refreshChatHistory: async () => { seen.push('chat'); } },
            refreshInventory: async () => { seen.push('inventory'); },
            refreshParty: async () => { seen.push('party'); },
            loadCurrentLocation: async () => { seen.push('location'); },
            AIRPG_PAGE_FEEDBACK: { showError: error => { seen.push('error'); assert.match(error.message, /crafting action finished/i); assert.equal(error.stack, savedError.stack); } }
        };
        const context = {
            window, console, alert: message => { throw new Error(message); },
            buildCraftingPayload: () => ({ mode, locationId: 'workshop' }),
            buildCraftingRequestKey: () => '',
            craftingRequestsInFlight: new Set(), salvageRequestsInFlight: new Set(),
            lastRenderedLocation: { id: 'workshop' }, closeCraftingModal() {},
            fetch: async () => ({ ok: true, json: async () => ({ success: true, craftingInterludeError: savedError }) })
        };
        const submit = vm.runInNewContext(`${source.slice(start, end)}\n({ submitCraftingRequest, submitSalvageRequest })`, context);
        if (mode === 'salvage' || mode === 'harvest') {
            await submit.submitSalvageRequest({ thingId: 'source', mode });
        } else {
            await submit.submitCraftingRequest();
        }
        assert.deepEqual(seen, ['chat', 'inventory', 'party', 'location', 'error'], mode);
    }
});

test('crafting worksheet parsers accept N/A and reject invalid actors, malformed entries and duplicates', () => {
    const { parseCraftingInterludeMotives, parseCraftingInterludeInitiatives } = require('../CraftingInterlude.js');
    const allowed = ['party'];
    assert.deepEqual(parseCraftingInterludeMotives('N/A', allowed), []);
    assert.deepEqual(parseCraftingInterludeInitiatives('N/A', allowed), []);
    assert.deepEqual(parseCraftingInterludeMotives('- Mira (party)\n  - Motivation: Wants order.', allowed), [{ actorId: 'party', motivation: 'Wants order.' }]);
    assert.deepEqual(parseCraftingInterludeInitiatives('+ Mira (party)\n  + Action: Sorts supplies.', allowed), [{ actorId: 'party', action: 'Sorts supplies.' }]);
    for (const [parse, response] of [
        [parseCraftingInterludeMotives, '* Stranger (outsider)\n  * Motivation: Plans.'],
        [parseCraftingInterludeMotives, '* Mira (party)\n  * Motivation: '],
        [parseCraftingInterludeInitiatives, '* Mira (party)\n  * Action: '],
        [parseCraftingInterludeInitiatives, '* Mira (party)\n  * Action: Acts.\n* Mira (party)\n  * Action: Waits.'],
        [parseCraftingInterludeMotives, 'A malformed response']
    ]) assert.throws(() => parse(response, allowed));
});
