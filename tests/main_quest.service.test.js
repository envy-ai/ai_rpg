const test = require('node:test');
const assert = require('node:assert/strict');

const MainQuest = require('../MainQuest.js');
const Service = require('../MainQuestService.js');
const Tracker = require('../Tracker.js');
const ScheduledEvent = require('../ScheduledEvent.js');
const Quest = require('../Quest.js');

const stageXml = n => Array.from({ length: n }, (_, index) =>
    `<stage><title>S${index + 1}</title><outline>O${index + 1}</outline><exitCondition>E${index + 1}</exitCondition></stage>`).join('');
const detail = tag => `<${tag}><objective>Do stage work.</objective><hiddenDirection>Secret.</hiddenDirection><hooks><hook>A hook.</hook></hooks></${tag}>`;

function harness({ config = {}, responses = {}, beforePrompt = async () => {}, createQuestOperation = work => work(), beforeStageProse = () => {}, assertCurrent = () => {}, withContextUpdates = undefined, prepareCompletedTurnContext = undefined, getTurnToken = undefined, removeQuestOperation = (id, quests) => quests.delete(id), createEndingOperation = async work => work(), completeEndingOperation = async quest => { quest.completed = true; } } = {}) {
    const quests = new Map();
    const player = { id: 'player', name: 'Baato', getQuestById: id => quests.get(id) || null };
    const queues = Object.fromEntries(Object.entries(responses).map(([key, list]) => [key, [...list]]));
    const calls = [];
    let worldMinute = 100;
    const scheduled = [];
    let saves = 0;
    const persistedOffers = [];
    const updates = [];
    const wrapUps = [];
    const stageProse = [];
    const stageQuestRequests = [];
    const endingQuestRequests = [];
    const endingCompletionRequests = [];
    const runtime = Service.createMainQuestRuntime({
        assertCurrent, withContextUpdates, prepareCompletedTurnContext, getTurnToken,
        getConfig: () => ({ main_quest: { stage_count: 3, full_check_interval: 2, ...config } }),
        getPlayer: () => player,
        getWorldMinute: () => worldMinute,
        getWorldTime: () => ({ dayIndex: 0, timeMinutes: worldMinute }),
        runPrompt: async ({ promptType, variables, parse }) => {
            calls.push({ promptType, variables });
            await beforePrompt(promptType);
            const queue = queues[promptType];
            assert.ok(queue && queue.length, `no scripted response for ${promptType}`);
            return parse(queue.shift());
        },
        resolvers: {
            findNpcByName: name => (name === 'Vey' ? { id: 'char_vey', name: 'Vey' } : name === 'Mara' ? { id: 'char_mara', name: 'Mara' } : null),
            findFactionByName: name => (name === 'Ashen Guild' ? { id: 'faction_ashen', name: 'Ashen Guild' } : null),
            resolveDeadlineTarget: (region, location) => {
                if (region !== 'Harbor') throw new Error(`No region matches "${region}".`);
                if (location !== 'Docks') throw new Error(`No location matches "${location}".`);
            }
        },
        createStageQuest: async ({ mainQuest, stage, substage, summary, giver }) => createQuestOperation(async () => {
            stageQuestRequests.push({ mainQuest, stage, substage, summary, giver });
            const quest = new Quest({ name: `${stage.title} quest`, description: summary, originLocationLevel: 1, relativeLevel: 0, questLineId: mainQuest.id, stageId: stage.id, substageId: substage?.id, objectives: ['Do it'] });
            quests.set(quest.id, quest);
            return quest;
        }),
        createEndingRewardQuest: async args => createEndingOperation(async () => {
            endingQuestRequests.push(args);
            const quest = { id: `ending_reward_${endingQuestRequests.length}`, questLineId: args.mainQuest.id, stageId: args.stage.id, substageId: null, completed: false };
            quests.set(quest.id, quest);
            return quest;
        }),
        completeEndingRewardQuest: async args => { endingCompletionRequests.push(args); return completeEndingOperation(args.quest, args); },
        getQuestById: id => quests.get(id) || null,
        removePlayerQuest: id => removeQuestOperation(id, quests),
        scheduleEvent: async args => {
            const event = new ScheduledEvent({
                event: args.event, regionId: 'region_harbor', regionName: args.region, locationId: 'loc_docks', locationName: args.location,
                targetWorldMinute: worldMinute + 4320, targetWorldTime: { dayIndex: 3, timeMinutes: 0 },
                createdAtWorldMinute: worldMinute, createdAtWorldTime: { dayIndex: 0, timeMinutes: worldMinute }
            });
            scheduled.push(event);
            return { id: event.id };
        },
        ScheduledEvent,
        Tracker,
        storeWrapUp: async ({ prose }) => wrapUps.push(prose),
        storeStageProse: async ({ stage, quest, prose }) => { beforeStageProse(); stageProse.push({ stageId: stage.id, questId: quest.id, prose }); },
        emitUpdate: reason => updates.push(reason)
    });
    return { runtime, quests, calls, scheduled, wrapUps, stageProse, stageQuestRequests, endingQuestRequests, endingCompletionRequests, updates, persistedOffers, saves: () => saves, setMinute: value => { worldMinute = value; } };
}

const generate = (pressure = '<pressure><playerFacingText>The choir grows bolder.</playerFacingText><deadline><in>3 days</in><event>The choir floods the docks.</event><region>Harbor</region><location>Docks</location></deadline></pressure>') =>
    `<mainQuest><modeChosen>new</modeChosen><title>The Drowned Choir</title><premise>Bells ring.</premise><hiddenTruth>H</hiddenTruth>
<antagonist><description>A cult.</description><factionName>Ashen Guild</factionName></antagonist>
<roles><role><key>informant</key><description>Knows the bells.</description></role></roles>
<stages>${stageXml(3)}</stages><endings><ending><description>Silenced.</description></ending><ending><description>Flooded.</description></ending></endings>${pressure}</mainQuest>`;
const stage = (hasNext = true, extra = '') => `<mainQuestStage>${detail('currentStage')}${hasNext ? detail('nextStage') : ''}${extra}<prose>A bell tolls beneath the pier.</prose><quest><summary>Find the bells.</summary></quest></mainQuestStage>`;

test.beforeEach(() => { MainQuest.clear(); Tracker.clear(); ScheduledEvent.clear(); Quest.clear(); });

test('start generates the spine, starts stage 1 with a linked quest, and applies pressure', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate()], 'main-quest-stage': [stage(true, '<roleBindings><binding><role>informant</role><type>npc</type><name>Vey</name></binding></roleBindings>')] } });
    const mainQuest = await h.runtime.start({ goal: 'Silence the bells.' });
    assert.equal(mainQuest.status, 'active');
    assert.equal(mainQuest.playerGoal, 'Silence the bells.');
    assert.equal(mainQuest.antagonist.factionId, 'faction_ashen');
    assert.equal(mainQuest.stages[0].status, 'active');
    assert.ok(mainQuest.stages[1].detail, 'next stage is detailed for foreshadowing');
    assert.equal(mainQuest.stages[2].detail, null, 'later stages stay outlines');
    const quest = h.quests.get(mainQuest.stages[0].questId);
    assert.equal(quest.questLineId, mainQuest.id);
    assert.equal(mainQuest.roles[0].boundTo.name, 'Vey');
    assert.equal(mainQuest.pressure.playerFacingText, 'The choir grows bolder.');
    const tracker = Tracker.getById(mainQuest.pressure.trackerIds[0]);
    assert.equal(tracker.hiddenFromPlayer, true);
    assert.equal(tracker.sourceMainQuestId, mainQuest.id);
    assert.equal(h.scheduled[0].sourceMainQuestId, mainQuest.id);
    assert.deepEqual(MainQuest.getOffer(), { state: 'started', followUpOf: null });
    assert.equal(h.calls[0].variables.mainQuestGeneration.stageCount, 3);
    assert.deepEqual(h.updates, ['started']);
    await assert.rejects(h.runtime.start({}), /already active/);
});

test('a failed stage start rolls back the new main quest and its pressure', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate()], 'main-quest-stage': ['<mainQuestStage><currentStage><objective>x</objective></currentStage></mainQuestStage>'] } });
    await assert.rejects(h.runtime.start({}), /hiddenDirection/);
    assert.equal(MainQuest.getActive(), null);
    assert.equal(MainQuest.getAll().length, 0);
    assert.equal(h.scheduled[0].status, 'skipped');
    assert.equal(Tracker.getAll().length, 0);
    assert.equal(MainQuest.getOffer().state, 'pending', 'the offer stays pending after a failed start');
});

test('pressure clock disabled creates no trackers or scheduled events', async () => {
    const h = harness({ config: { pressure_clock_enabled: false }, responses: { 'main-quest-generate': [generate()], 'main-quest-stage': [stage()] } });
    const mainQuest = await h.runtime.start({});
    assert.equal(h.scheduled.length, 0);
    assert.equal(Tracker.getAll().length, 0);
    assert.equal(mainQuest.pressure.playerFacingText, 'The choir grows bolder.');
});

test('checks advance stages, replan, recast, lock facts, and reach an unplanned ending with a follow-up offer', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate()],
        'main-quest-stage': [stage(true), stage(true)],
        'main-quest-check': [
            '<mainQuestCheck><progress>none</progress><newLockedFacts><fact>The bells are real.</fact></newLockedFacts><recast><binding><role>informant</role><type>npc</type><name>Mara</name><reason>Vey fled.</reason></binding></recast></mainQuestCheck>',
            `<mainQuestCheck><progress>stage-complete</progress><stageOutcome>Bribed the bellringer.</stageOutcome><replan><stages>${stageXml(2).replace(/S(\d)/g, 'R$1')}</stages></replan></mainQuestCheck>`,
            '<mainQuestCheck><progress>ending-reached</progress><stageOutcome>Made a pact.</stageOutcome><ending><endingId></endingId><description>A pact with the choir.</description><outcome>failure</outcome></ending></mainQuestCheck>'
        ],
        'main-quest-wrapup': ['<mainQuestWrapUp><prose>The bells fall quiet.</prose></mainQuestWrapUp>']
    } });
    const mainQuest = await h.runtime.start({});
    const firstQuestId = mainQuest.stages[0].questId;
    await h.runtime.runCheck({ reason: 'interval' });
    assert.deepEqual(mainQuest.lockedFacts, ['The bells are real.']);
    assert.equal(mainQuest.roles[0].boundTo.name, 'Mara');
    await h.runtime.runCheck({ reason: 'interval' });
    assert.equal(mainQuest.currentStageIndex, 1);
    assert.equal(mainQuest.stages[0].outcome, 'Bribed the bellringer.');
    assert.deepEqual(mainQuest.stages.map(entry => entry.title), ['S1', 'R1', 'R2'], 'replan replaced the stages after the completed one');
    assert.equal(h.quests.has(firstQuestId), false, 'an unfinished quest for a stage resolved another way is removed');
    assert.deepEqual(mainQuest.lockedFacts, ['The bells are real.'], 'replanning preserves locked facts');
    await h.runtime.runCheck({ reason: 'stage-quest-completed' });
    assert.equal(mainQuest.status, 'completed');
    assert.deepEqual(mainQuest.reachedEnding, { endingId: null, description: 'A pact with the choir.', outcome: 'failure' });
    assert.deepEqual(h.wrapUps, ['The bells fall quiet.']);
    assert.deepEqual(MainQuest.getOffer(), { state: 'pending', followUpOf: mainQuest.id });
    assert.equal(Tracker.getAll().length, 0, 'completion stops the pressure clock');
    assert.equal(await h.runtime.runCheck({}), null, 'no check without an active main quest');
});

test('a sequel receives the previous main quest; sequel without history is rejected', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate(''), generate('').replace('<modeChosen>new</modeChosen>', '<modeChosen>sequel</modeChosen>')],
        'main-quest-stage': [stage(), stage()]
    } });
    await assert.rejects(h.runtime.start({ mode: 'sequel' }), /needs an earlier main quest/);
    const first = await h.runtime.start({});
    await h.runtime.abandon();
    const second = await h.runtime.start({ mode: 'sequel' });
    assert.equal(second.previousMainQuestId, first.id);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-generate')[1].variables.mainQuestGeneration.previous.id, first.id);
});

test('abandon removes the stage quest and only main-quest pressure, and declines the offer', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate()], 'main-quest-stage': [stage()] } });
    const unrelatedTracker = new Tracker({ name: 'Storm', type: 'short_string', value: 'brewing', description: 'Weather.', lastUpdatedWorldMinute: 0 });
    const mainQuest = await h.runtime.start({});
    const questId = mainQuest.stages[0].questId;
    await h.runtime.abandon();
    assert.equal(mainQuest.status, 'abandoned');
    assert.equal(h.quests.has(questId), false);
    assert.equal(h.scheduled[0].status, 'skipped');
    assert.deepEqual(Tracker.getAll().map(tracker => tracker.id), [unrelatedTracker.id]);
    assert.deepEqual(MainQuest.getOffer(), { state: 'declined', followUpOf: null });
    await assert.rejects(h.runtime.abandon(), /no active main quest/);
});

test('turn bookkeeping runs the full check on the full interval, after stage quest completion, or on an event-checker signal', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage()] } });
    assert.equal(h.runtime.noteCompletedTurn(), null, 'nothing without an active main quest');
    assert.equal(h.runtime.noteProgressSignal({ kind: 'stage-complete', evidence: 'x' }), false, 'signals are ignored without an active main quest');
    const mainQuest = await h.runtime.start({});
    assert.equal(h.runtime.noteCompletedTurn(), null);
    assert.deepEqual(h.runtime.noteCompletedTurn(), { reason: 'interval', signal: null });
    assert.equal(mainQuest.turnsSinceProgress, 2);

    h.runtime.noteProgressSignal({ kind: 'stage-complete', evidence: 'The bellringer handed over the key.' });
    h.runtime.noteProgressSignal({ kind: 'ending', evidence: 'The choir disbanded.' });
    const signalled = h.runtime.noteCompletedTurn();
    assert.equal(signalled.reason, 'event-signal');
    assert.equal(signalled.signal.kind, 'ending', 'an ending signal outranks a stage signal in the same turn');
    assert.deepEqual(signalled.signal.evidence, ['The bellringer handed over the key.', 'The choir disbanded.']);
    assert.notEqual(h.runtime.noteCompletedTurn()?.reason, 'event-signal', 'a signal is consumed by one turn');

    h.quests.get(mainQuest.stages[0].questId).objectives.forEach(objective => { objective.completed = true; });
    assert.equal(h.runtime.noteCompletedTurn().reason, 'stage-quest-completed');
});

test('the check prompt receives the event-checker evidence', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate('')],
        'main-quest-stage': [stage()],
        'main-quest-check': ['<mainQuestCheck><progress>none</progress></mainQuestCheck>']
    } });
    await h.runtime.start({});
    await h.runtime.runCheck({ reason: 'event-signal', signal: { kind: 'stage-complete', evidence: ['A key changed hands.'], mainQuestId: 'x' } });
    const call = h.calls.find(entry => entry.promptType === 'main-quest-check');
    assert.equal(call.variables.mainQuestCheckReason, 'event-signal');
    assert.deepEqual(call.variables.mainQuestCheckSignal, { kind: 'stage-complete', evidence: ['A key changed hands.'] });
});

test('a new deadline replaces the previous pending one', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate()],
        'main-quest-stage': [stage()],
        'main-quest-check': ['<mainQuestCheck><progress>none</progress><pressure><playerFacingText>They are close.</playerFacingText><deadline><in>1 day</in><event>The choir strikes.</event><region>Harbor</region><location>Docks</location></deadline></pressure></mainQuestCheck>']
    } });
    const mainQuest = await h.runtime.start({});
    await h.runtime.runCheck({});
    assert.equal(h.scheduled[0].status, 'skipped');
    assert.equal(h.scheduled[1].status, 'pending');
    assert.equal(mainQuest.pressure.trackerIds.length, 1);
    assert.equal(Tracker.getById(mainQuest.pressure.trackerIds[0]).value, '1 day');
    assert.equal(mainQuest.pressure.playerFacingText, 'They are close.');
});

test('rejecting a check deadline preserves the existing pressure and leaves the draft unapplied', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate()],
        'main-quest-stage': [stage()],
        'main-quest-check': [`<mainQuestCheck>
            <progress>stage-complete</progress><stageOutcome>The bells were found.</stageOutcome>
            <newLockedFacts><fact>The bells were moved.</fact></newLockedFacts>
            <pressure><playerFacingText>They are close.</playerFacingText>
                <deadline><in>1 day</in><event>The choir strikes.</event><region>Harbor</region><location>Harbor</location></deadline>
            </pressure>
        </mainQuestCheck>`]
    } });
    const mainQuest = await h.runtime.start({});
    const trackerId = mainQuest.pressure.trackerIds[0];

    await assert.rejects(h.runtime.runCheck({}), /No location matches "Harbor"/);
    assert.equal(mainQuest.currentStageIndex, 0);
    assert.deepEqual(mainQuest.lockedFacts, []);
    assert.equal(mainQuest.pressure.playerFacingText, 'The choir grows bolder.');
    assert.equal(h.scheduled.length, 1);
    assert.equal(h.scheduled[0].status, 'pending');
    assert.equal(Tracker.getById(trackerId).value, '3 days');
});

test('declining changes only in-memory state, saved with the game as normal', async () => {
    const h = harness();
    const offer = await h.runtime.declineOffer();
    assert.deepEqual(offer, { state: 'declined', followUpOf: null });
    assert.deepEqual(MainQuest.serializeAll().offer, { state: 'declined', followUpOf: null });
    assert.deepEqual(h.updates, ['declined']);
    await h.runtime.declineOffer();
    assert.deepEqual(h.updates, ['declined'], 'a second decline is a no-op');
});

test('each new stage stores introductory prose; advancing passes the previous stage outcome', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate('')],
        'main-quest-stage': [stage(), stage()],
        'main-quest-check': ['<mainQuestCheck><progress>stage-complete</progress><stageOutcome>Found the bells.</stageOutcome></mainQuestCheck>']
    } });
    const mainQuest = await h.runtime.start({});
    const firstQuest = h.quests.get(mainQuest.stages[0].questId);
    assert.deepEqual(h.stageProse, [{ stageId: 'stage_1', questId: firstQuest.id, prose: 'A bell tolls beneath the pier.' }]);
    assert.equal(h.calls.find(call => call.promptType === 'main-quest-stage').variables.mainQuestPreviousStage, null);
    firstQuest.objectives.forEach(objective => { objective.completed = true; });
    await h.runtime.runCheck({ reason: 'stage-quest-completed' });
    const secondStageCall = h.calls.filter(call => call.promptType === 'main-quest-stage')[1];
    assert.deepEqual(secondStageCall.variables.mainQuestPreviousStage, { title: 'S1', outcome: 'Found the bells.', questCompleted: true });
    assert.equal(h.stageProse.length, 2);
    assert.equal(h.stageProse[1].stageId, 'stage_2');
});

test('Hero’s Journey start uses twelve beats rather than configured stage count and persists the selection', async () => {
    const twelveStageResponse = generate().replace(stageXml(3), stageXml(12));
    const h = harness({ config: { stage_count: 3 }, responses: {
        'main-quest-generate': [twelveStageResponse], 'main-quest-stage': [stage()]
    } });
    const quest = await h.runtime.start({ goal: 'Silence the bells.', followHeroJourney: true });
    assert.equal(quest.followHeroJourney, true);
    assert.equal(quest.stages.length, 12);
    assert.equal(quest.playerGoal, 'Silence the bells.');
    const vars = h.calls[0].variables.mainQuestGeneration;
    assert.equal(vars.stageCount, 12);
    assert.equal(vars.followHeroJourney, true);
    assert.deepEqual(vars.heroJourneyBeats.map(b => b.name), Service.HERO_JOURNEY_BEATS.map(b => b.name));
    const full = Service.buildFullPromptView(quest);
    assert.equal(full.stages[0].heroJourneyBeat.name, Service.HERO_JOURNEY_BEATS[0].name);
    assert.equal(full.stages[11].heroJourneyBeat.name, Service.HERO_JOURNEY_BEATS[11].name);
});

test('Hero’s Journey start option accepts booleans only and defaults off', () => {
    assert.equal(Service.normalizeStartRequest({}).followHeroJourney, false);
    assert.equal(Service.normalizeStartRequest({ followHeroJourney: true }).followHeroJourney, true);
    assert.equal(Service.normalizeStartRequest({ followHeroJourney: false }).followHeroJourney, false);
    for (const value of ['true', 1, null, {}]) assert.throws(() => Service.normalizeStartRequest({ followHeroJourney: value }), /followHeroJourney.*true or false/i);
});

test('native main-quest start route validates the option and schedules the normalized value', async () => {
    const vm = require('node:vm');
    const source = require('node:fs').readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf("app.post('/api/main-quest/start',");
    const end = source.indexOf("app.post('/api/main-quest/decline',", start);
    assert.ok(start >= 0 && end > start);
    let handler, scheduled;
    const context = {
        app: { post: (_path, callback) => { handler = callback; } },
        MainQuestService: Service,
        Globals: { config: {}, emitToClient: () => {} },
        MainQuest: { getActive: () => null }, currentPlayer: { id: 'player' },
        getMainQuestClientState: () => ({}),
        setImmediate: fn => { scheduled = fn; },
        withRewardGameplayOperation: handler => handler, trackTurnContextWork: work => work, scope: { assertRewardGameplayCurrent: () => {} },
        mainQuestRuntime: { start: async request => { context.started = request; } },
        reportMainQuestFailure: error => { throw error; }
    };
    vm.createContext(context);
    vm.runInContext(source.slice(start, end), context);
    const invoke = body => {
        const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
        handler({ body }, response); return response;
    };
    const rejected = invoke({ followHeroJourney: 'true' });
    assert.equal(rejected.statusCode, 400);
    assert.match(rejected.body.error, /followHeroJourney/);
    assert.equal(scheduled, undefined);
    const accepted = invoke({ goal: 'Find my sister', followHeroJourney: true });
    assert.equal(accepted.statusCode, 202);
    scheduled();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(context.started.followHeroJourney, true);
    assert.equal(context.started.goal, 'Find my sister');
});

test('background start retains gameplay ownership after its HTTP response and deferred prompts', async () => {
    const vm = require('node:vm');
    const { GameplayMutationGate } = require('../GameplayMutationGate');
    const RewardGameplayRuntime = require('../RewardGameplayRuntime');
    const { create: createHttpWrapper } = require('../RewardGameplayHttp');
    const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
    const promptEntered = deferred(), releasePrompt = deferred(), responseSent = deferred();
    const gate = new GameplayMutationGate();
    const player = { id: 'player' }; let admitted = 0;
    const gameplay = new RewardGameplayRuntime({ gate, getPlayer: () => player, getNativeGeneration: () => 0,
        isDecisionBusy: () => false, assertRequestAllowed: () => {},
        onAdmitted: () => { admitted++; return () => { admitted--; }; } });
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage()] },
        beforePrompt: async type => { if (type === 'main-quest-generate') { promptEntered.resolve(); await releasePrompt.promise; } },
        createQuestOperation: work => gameplay.run(work), beforeStageProse: () => gameplay.assertCurrent(), assertCurrent: () => gameplay.assertCurrent() });
    const source = require('node:fs').readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf("app.post('/api/main-quest/start',");
    const end = source.indexOf("app.post('/api/main-quest/decline',", start);
    assert.ok(start >= 0 && end > start);
    let handler; const errors = [], tracked = new Set();
    const wrap = createHttpWrapper({ runtime: gameplay, getPlayer: () => player, getNativeGeneration: () => 0,
        waitForContextWork: async () => { while (tracked.size) await Promise.allSettled([...tracked]); }, reconcile: () => {} });
    const trackTurnContextWork = work => { tracked.add(work); work.then(() => tracked.delete(work), () => tracked.delete(work)); return work; };
    const context = { app: { post: (_path, callback) => { handler = callback; } }, MainQuestService: Service,
        Globals: { config: {}, emitToClient: () => {} },
        MainQuest, currentPlayer: player, getMainQuestClientState: () => ({}), setImmediate,
        mainQuestRuntime: h.runtime, reportMainQuestFailure: error => { errors.push(error); },
        withRewardGameplayOperation: wrap, trackTurnContextWork,
        scope: { runRewardGameplayOperation: (work, options) => gameplay.run(work, options), assertRewardGameplayCurrent: () => gameplay.assertCurrent() } };
    vm.createContext(context); vm.runInContext(source.slice(start, end), context);
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; responseSent.resolve(); return this; } };
    const handling = handler({ body: {} }, response, error => { throw error; });
    await responseSent.promise;
    assert.equal(response.statusCode, 202);
    await promptEntered.promise;
    // The background work must remain admitted throughout prompt generation.
    assert.equal(admitted, 1);
    await assert.rejects(gameplay.run(() => assert.fail('concurrent work must not enter')), { code: 'GAMEPLAY_BUSY' });
    releasePrompt.resolve(); await handling;
    assert.deepEqual(errors, []);
    assert.equal(MainQuest.getActive()?.currentStage?.questId != null, true);
    // Wait for the admitted operation to settle before testing subsequent work.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(admitted, 0);
    assert.equal(await gameplay.run(() => 'ready'), 'ready');
});

test('turn-triggered background check retains ownership through the next stage quest', async () => {
    const vm = require('node:vm');
    const { GameplayMutationGate } = require('../GameplayMutationGate');
    const RewardGameplayRuntime = require('../RewardGameplayRuntime');
    const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
    const checkEntered = deferred(), releaseCheck = deferred();
    const gate = new GameplayMutationGate(); const player = { id: 'player' }; let admitted = 0;
    const gameplay = new RewardGameplayRuntime({ gate, getPlayer: () => player, getNativeGeneration: () => 0,
        isDecisionBusy: () => false, assertRequestAllowed: () => {},
        onAdmitted: () => { admitted++; return () => { admitted--; }; } });
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage(), stage()],
        'main-quest-check': ['<mainQuestCheck><progress>stage-complete</progress><stageOutcome>Found the bells.</stageOutcome></mainQuestCheck>'] },
        beforePrompt: async type => { if (type === 'main-quest-check') { checkEntered.resolve(); await releaseCheck.promise; } },
        createQuestOperation: work => gameplay.run(work), beforeStageProse: () => gameplay.assertCurrent(), assertCurrent: () => gameplay.assertCurrent() });
    const quest = await gameplay.run(() => h.runtime.start({}));
    h.quests.get(quest.currentStage.questId).objectives.forEach(objective => { objective.completed = true; });
    const source = require('node:fs').readFileSync(require.resolve('../api.js'), 'utf8');
    const start = source.indexOf('        function scheduleMainQuestCheckAfterTurn()');
    const end = source.indexOf("        app.get('/api/main-quest'", start);
    assert.ok(start >= 0 && end > start);
    const tracked = new Set(), errors = [];
    const context = { mainQuestRuntime: h.runtime, setImmediate, scope: { assertRewardGameplayCurrent: () => gameplay.assertCurrent() },
        trackTurnContextWork: work => { tracked.add(work); work.then(() => tracked.delete(work), () => tracked.delete(work)); return work; },
        reportMainQuestFailure: error => errors.push(error) };
    vm.createContext(context); vm.runInContext(source.slice(start, end), context);
    const operation = gameplay.run(async () => {
        assert.equal(context.scheduleMainQuestCheckAfterTurn(), true);
        // The turn settlement barrier observes work registered before scheduling.
        while (tracked.size) await Promise.allSettled([...tracked]);
    });
    await checkEntered.promise;
    assert.equal(admitted, 1);
    await assert.rejects(gameplay.run(() => assert.fail('concurrent work must not enter')), { code: 'GAMEPLAY_BUSY' });
    releaseCheck.resolve(); await operation;
    assert.deepEqual(errors, []);
    assert.equal(quest.currentStageIndex, 1);
    assert.ok(quest.currentStage.questId);
    assert.equal(admitted, 0);
    assert.equal(await gameplay.run(() => 'ready'), 'ready');
});

test('world replacement invalidates a pending main-quest prompt before it commits', async () => {
    const { GameplayMutationGate } = require('../GameplayMutationGate');
    const RewardGameplayRuntime = require('../RewardGameplayRuntime');
    const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
    const entered = deferred(), release = deferred();
    const gate = new GameplayMutationGate(); const player = { id: 'player' }; let admitted = 0;
    const gameplay = new RewardGameplayRuntime({ gate, getPlayer: () => player, getNativeGeneration: () => 0,
        isDecisionBusy: () => false, assertRequestAllowed: () => {},
        onAdmitted: () => { admitted++; return () => { admitted--; }; } });
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage()] },
        beforePrompt: async type => { if (type === 'main-quest-generate') { entered.resolve(); await release.promise; } },
        createQuestOperation: work => gameplay.run(work), assertCurrent: () => gameplay.assertCurrent() });
    const operation = gameplay.run(async () => {
        const start = h.runtime.start({});
        const queuedDecline = h.runtime.declineOffer();
        return Promise.allSettled([start, queuedDecline]);
    });
    await entered.promise;
    let installed = false;
    const replacement = gate.replace({ cancel: () => release.resolve() }, () => { installed = true; });
    const results = await operation; await replacement;
    assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected']);
    for (const result of results) assert.equal(result.reason.code, 'STALE_GAMEPLAY_OPERATION');
    assert.equal(MainQuest.getOffer().state, 'pending');
    assert.equal(installed, true);
    assert.equal(admitted, 0);
    assert.equal(MainQuest.getActive(), null);
    assert.equal(h.quests.size, 0);
    assert.equal(await gameplay.run(() => 'ready'), 'ready');
});

function snapshotWithoutStageQuestIdentity(mainQuest) {
    const snapshot = mainQuest.toJSON();
    snapshot.updatedAt = null;
    snapshot.stages[snapshot.currentStageIndex].questId = null;
    return snapshot;
}

test('generating a missing stage-three quest preserves the full main quest and story', async () => {
    const check = '<mainQuestCheck><progress>stage-complete</progress><stageOutcome>Resolved.</stageOutcome></mainQuestCheck>';
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage(), stage(), stage(false)],
        'main-quest-check': [check, check] } });
    const mainQuest = await h.runtime.start({});
    await h.runtime.runCheck({ reason: 'manual' });
    await h.runtime.runCheck({ reason: 'manual' });
    const oldId = mainQuest.currentStage.questId;
    h.quests.delete(oldId); mainQuest.currentStage.questId = null;
    mainQuest.turnsSinceProgress = 7;
    mainQuest.addLockedFacts(['The bells were silenced.']);
    const before = snapshotWithoutStageQuestIdentity(mainQuest);
    const promptCount = h.calls.length, prose = structuredClone(h.stageProse);
    await h.runtime.generateCurrentStageQuest();
    assert.deepEqual(snapshotWithoutStageQuestIdentity(mainQuest), before);
    assert.equal(h.calls.length, promptCount, 'stage quest generation does not run the stage skeleton prompt');
    assert.deepEqual(h.stageProse, prose, 'stage quest generation does not write stage prose');
    assert.ok(h.quests.has(mainQuest.currentStage.questId));
    assert.notEqual(mainQuest.currentStage.questId, oldId);
    assert.match(h.stageQuestRequests.at(-1).summary, /Do stage work/);
});

test('quest-only regeneration retains the old quest until replacement succeeds and preserves the full main quest', async () => {
    let oldId, failCreation = false;
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage()] },
        createQuestOperation: async work => {
            if (oldId) assert.ok(h.quests.has(oldId), 'old quest remains present while replacement is created');
            if (failCreation) throw new Error('quest generation failed');
            return work();
        } });
    const mainQuest = await h.runtime.start({}); oldId = mainQuest.currentStage.questId;
    mainQuest.turnsSinceProgress = 4;
    const before = snapshotWithoutStageQuestIdentity(mainQuest);
    const originalStageQuestId = mainQuest.currentStage.questId;
    const promptCount = h.calls.length, prose = structuredClone(h.stageProse);
    failCreation = true;
    await assert.rejects(h.runtime.generateCurrentStageQuest(), /quest generation failed/);
    assert.deepEqual(snapshotWithoutStageQuestIdentity(mainQuest), before);
    assert.equal(mainQuest.currentStage.questId, originalStageQuestId);
    assert.ok(h.quests.has(oldId));
    failCreation = false;
    await h.runtime.generateCurrentStageQuest();
    assert.deepEqual(snapshotWithoutStageQuestIdentity(mainQuest), before);
    assert.notEqual(mainQuest.currentStage.questId, oldId);
    assert.equal(h.quests.has(oldId), false);
    assert.ok(h.quests.has(mainQuest.currentStage.questId));
    assert.equal(h.calls.length, promptCount);
    assert.deepEqual(h.stageProse, prose);
});

test('regenerating a completed or rewarded current quest cannot duplicate its rewards', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage(), stage()] } });
    const mainQuest = await h.runtime.start({});
    const quest = h.quests.get(mainQuest.currentStage.questId);
    quest.objectives.forEach(objective => { objective.completed = true; });
    quest.rewardClaimed = true;
    await assert.rejects(h.runtime.generateCurrentStageQuest(), /complet|reward/i);
    assert.equal(mainQuest.currentStage.questId, quest.id);
    assert.equal(h.quests.get(quest.id), quest);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-stage').length, 1);
});

test('mainquest stage command uses the current-stage generator', async () => {
    const command = require('../slashcommands/main_quest');
    const replies = []; let calls = 0;
    await command.execute({ mainQuestRuntime: { generateCurrentStageQuest: async () => { calls++; return { mainQuest: { currentStageIndex: 0 }, stage: { title: 'The bells' }, quest: { id: 'quest_1', name: 'The bells' } }; } },
        reply: async payload => replies.push(payload) }, { action: 'stage' });
    assert.equal(calls, 1);
    assert.equal(replies.length, 1);
    assert.match(replies[0].content, /stage|quest/i);
    assert.match(command.usage, /stage/);
});

test('regeneration cannot discard a pending large-item delivery', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage(), stage()] } });
    const mainQuest = await h.runtime.start({});
    const quest = h.quests.get(mainQuest.currentStage.questId);
    quest.largeItemDeliveries = { reward_1: { status: 'pending', id: 'delivery_1' } };
    await assert.rejects(h.runtime.generateCurrentStageQuest(), /deliver|reward/i);
    assert.equal(mainQuest.currentStage.questId, quest.id);
    assert.equal(h.quests.get(quest.id), quest);
    assert.equal(quest.largeItemDeliveries.reward_1.status, 'pending');
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-stage').length, 1);
});

test('regeneration protects a domain receipt even before quest reward bookkeeping', async () => {
    const Globals = require('../Globals');
    const original = Globals.characterOwnershipService;
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage(), stage()] } });
    const mainQuest = await h.runtime.start({});
    const quest = h.quests.get(mainQuest.currentStage.questId);
    const prepared = { operationId: 'property_operation_1' };
    quest.rewardBenefits = [{ id: 'benefit_1', type: 'property', prepared }];
    Globals.characterOwnershipService = { getOperationReceipt: actual => { assert.equal(actual, prepared); return { operationId: prepared.operationId }; } };
    try {
        await assert.rejects(h.runtime.generateCurrentStageQuest(), /reward/i);
        assert.equal(mainQuest.currentStage.questId, quest.id);
        assert.equal(h.quests.get(quest.id), quest);
        assert.equal(h.calls.filter(call => call.promptType === 'main-quest-stage').length, 1);
    } finally {
        Globals.characterOwnershipService = original;
    }
});

test('quest generation requires saved stage detail and does not invent or regenerate it', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage()] } });
    const mainQuest = await h.runtime.start({});
    const oldQuest = h.quests.get(mainQuest.currentStage.questId);
    mainQuest.currentStage.detail = null;
    const before = mainQuest.toJSON(); const promptCount = h.calls.length, prose = structuredClone(h.stageProse);
    await assert.rejects(h.runtime.generateCurrentStageQuest(), /detail|objective/i);
    assert.deepEqual(mainQuest.toJSON(), before);
    assert.equal(h.quests.get(oldQuest.id), oldQuest);
    assert.equal(h.calls.length, promptCount);
    assert.deepEqual(h.stageProse, prose);
});

test('a pending current stage becomes active only when its missing quest is linked', async () => {
    const h = harness({ responses: { 'main-quest-generate': [generate('')], 'main-quest-stage': [stage()] } });
    const mainQuest = await h.runtime.start({});
    h.quests.delete(mainQuest.currentStage.questId);
    mainQuest.currentStage.questId = null;
    mainQuest.currentStage.status = 'pending';
    const before = snapshotWithoutStageQuestIdentity(mainQuest);
    const promptCount = h.calls.length, prose = structuredClone(h.stageProse);
    await h.runtime.generateCurrentStageQuest();
    before.stages[before.currentStageIndex].status = 'active';
    assert.deepEqual(snapshotWithoutStageQuestIdentity(mainQuest), before);
    assert.ok(h.quests.has(mainQuest.currentStage.questId));
    assert.equal(h.calls.length, promptCount);
    assert.deepEqual(h.stageProse, prose);
});

test('serialized main quest operations retain native errors through the context observer', async () => {
    MainQuest.clear();
    const events = [];
    const h = harness({ withContextUpdates: async operation => {
        events.push('before');
        try { return await operation(); } finally { events.push('after'); }
    } });
    try {
        await assert.rejects(h.runtime.abandon(), /no active main quest/i);
        assert.deepEqual(events, ['before', 'after']);
    } finally { MainQuest.clear(); }
});

test('stage quest accepted during runCheck survives a later prose storage failure', async () => {
    let failProse = false;
    const h = harness({ beforeStageProse: () => { if (failProse) throw new Error('prose storage failed'); }, responses: {
        'main-quest-generate': [generate()], 'main-quest-stage': [stage(), stage()],
        'main-quest-check': ['<mainQuestCheck><progress>stage-complete</progress><stageOutcome>Resolved.</stageOutcome></mainQuestCheck>']
    } });
    const mainQuest = await h.runtime.start({});
    failProse = true;
    await assert.rejects(h.runtime.runCheck({ reason: 'manual' }), /prose storage failed/);
    assert.equal(mainQuest.currentStageIndex, 1);
    assert.ok(mainQuest.currentStage.questId);
    assert.ok(h.quests.has(mainQuest.currentStage.questId));
});

test('prominence publication runs only at thresholds and retries failure without advancing twice', async () => {
    let prepares = 0, publications = 0, fail = true;
    const h = harness({ responses: { 'main-quest-generate': [generate()], 'main-quest-stage': [stage()] },
        prepareCompletedTurnContext: quest => {
            prepares++;
            const before = quest.turnsSinceProgress;
            return () => { publications++; assert.equal(quest.turnsSinceProgress, before + 1); if (fail) { fail = false; throw new Error('publish failed'); } };
        } });
    const quest = await h.runtime.start({});
    for (let n = 1; n <= 5; n++) h.runtime.noteCompletedTurn();
    assert.equal(prepares, 0);
    assert.throws(() => h.runtime.noteCompletedTurn(), /publish failed/);
    assert.equal(quest.turnsSinceProgress, 6);
    assert.deepEqual(h.runtime.noteCompletedTurn(), { reason: 'interval', signal: null });
    assert.equal(quest.turnsSinceProgress, 6);
    assert.equal(prepares, 1); assert.equal(publications, 2);
    for (let n = 7; n <= 14; n++) h.runtime.noteCompletedTurn();
    assert.equal(prepares, 1);
    h.runtime.noteCompletedTurn();
    assert.equal(quest.turnsSinceProgress, 15);
    assert.equal(prepares, 2); assert.equal(publications, 3);
});

test('completed turn receipt prevents duplicate increments but accepts the next turn', async () => {
    let turn = 'turn_1';
    const h = harness({ getTurnToken: () => turn, responses: { 'main-quest-generate': [generate()], 'main-quest-stage': [stage()] } });
    const quest = await h.runtime.start({});
    const first = h.runtime.noteCompletedTurn();
    assert.equal(quest.turnsSinceProgress, 1);
    assert.deepEqual(h.runtime.noteCompletedTurn(), first);
    assert.equal(quest.turnsSinceProgress, 1);
    turn = 'turn_2';
    h.runtime.noteCompletedTurn();
    assert.equal(quest.turnsSinceProgress, 2);
});

test('serialized quest mutation flushes pending prominence before changing the quest', async () => {
    let attempts = 0;
    const h = harness({ responses: { 'main-quest-generate': [generate()], 'main-quest-stage': [stage()] },
        prepareCompletedTurnContext: () => () => { attempts++; assert.ok(MainQuest.getActive()); if (attempts < 3) throw new Error('publication pending'); } });
    const quest = await h.runtime.start({});
    for (let n = 1; n <= 5; n++) h.runtime.noteCompletedTurn();
    assert.throws(() => h.runtime.noteCompletedTurn(), /publication pending/);
    await assert.rejects(h.runtime.abandon(), /publication pending/);
    assert.equal(MainQuest.getActive(), quest);
    await h.runtime.abandon();
    assert.equal(attempts, 3);
    assert.equal(MainQuest.getActive(), null);
});

test('nested progress and sibling replan validate in standard and TinyBrain parsers', () => {
    const mainQuest = new MainQuest({
        title: 'Nested', premise: 'Premise', hiddenTruth: 'Truth', antagonist: { description: 'Enemy' },
        stages: [{ title: 'Parent', outline: 'Outline', exitCondition: 'Parent achieved.' }, { title: 'Future', outline: 'Outline', exitCondition: 'Future achieved.' }],
        endings: [{ description: 'End one' }, { description: 'End two' }],
        stageRange: { min: 2, max: 2 }, substageRange: { min: 3, max: 3 }
    });
    mainQuest.setSubstagePlan([
        { title: 'First', outline: 'First outline', exitCondition: 'First achieved.' },
        { title: 'Second', outline: 'Second outline', exitCondition: 'Second achieved.' },
        { title: 'Last', outline: 'Last outline' }
    ]);
    const ctx = { mainQuest, resolvers: {}, pressureEnabled: false };
    const progress = '<progress>substage-complete</progress><substageOutcome>Found the clue.</substageOutcome>';
    const siblings = '<substages><substage><title>New second</title><outline>Follow clue</outline><exitCondition>Clue followed.</exitCondition></substage><substage><title>New last</title><outline>Resolve parent</outline></substage></substages>';
    const standard = Service.parseCheckResponse(`<mainQuestCheck>${progress}<substageReplan>${siblings}</substageReplan></mainQuestCheck>`, ctx);
    assert.equal(standard.substageOutcome, 'Found the clue.');
    assert.equal(standard.substageReplan[1].exitCondition, 'Parent achieved.');
    assert.equal(Service.parseTinyBrainSection(`<mainQuestProgress>${progress}</mainQuestProgress>`, 'progress', ctx).progress, 'substage-complete');
    assert.match(Service.parseTinyBrainSection(`<mainQuestSubstageReplan>${siblings}</mainQuestSubstageReplan>`, 'substageReplan', ctx).xml, /New second/);
    for (const parse of [
        () => Service.parseCheckResponse('<mainQuestCheck><progress>substage-complete</progress></mainQuestCheck>', ctx),
        () => Service.parseTinyBrainSection('<mainQuestProgress><progress>substage-complete</progress></mainQuestProgress>', 'progress', ctx)
    ]) assert.throws(parse, /substageOutcome/);
    assert.throws(() => Service.parseTinyBrainSection(`<mainQuestSubstageReplan>${siblings.replace('New last</title><outline>Resolve parent</outline>', 'New last</title><outline>Resolve parent</outline><exitCondition>Wrong.</exitCondition>')}</mainQuestSubstageReplan>`, 'substageReplan', ctx), /match the parent/);
});

test('start ranges reject reversed and noninteger bounds', () => {
    assert.deepEqual(Service.normalizeStartRequest({ stageRange: { min: 8, max: 12 }, substageRange: { min: 3, max: 5 } }).stageRange, { min: 8, max: 12 });
    assert.throws(() => Service.normalizeStartRequest({ stageRange: { min: 4, max: 3 } }), /stageRange/);
    assert.throws(() => Service.normalizeStartRequest({ substageRange: { min: 1.5, max: 3 } }), /substageRange/);
});

test('standard and TinyBrain generation enforce the selected stage range', () => {
    const ctx = { stageRange: { min: 2, max: 3 }, mode: 'new', resolvers: {}, pressureEnabled: false };
    const concept = '<title>Quest</title><premise>Premise</premise><hiddenTruth>Truth</hiddenTruth><antagonist><description>Enemy</description></antagonist>';
    const closure = '<endings><ending><description>End one</description></ending><ending><description>End two</description></ending></endings>';
    const full = count => `<mainQuest>${concept}<stages>${stageXml(count)}</stages>${closure}</mainQuest>`;
    const tinyPlan = count => `<mainQuestPlan><stages>${stageXml(count)}</stages></mainQuestPlan>`;
    assert.equal(Service.parseGenerateResponse(full(2), ctx).stages.length, 2);
    assert.doesNotThrow(() => Service.parseTinyBrainSection(tinyPlan(3), 'plan', ctx));
    for (const count of [1, 4]) {
        assert.throws(() => Service.parseGenerateResponse(full(count), ctx), /<stages>/);
        assert.throws(() => Service.parseTinyBrainSection(tinyPlan(count), 'plan', ctx), /<stages>/);
    }
});

const nestedConcept = '<mainQuestConcept><title>Nested quest</title><premise>Premise</premise><hiddenTruth>Truth</hiddenTruth><antagonist><description>Enemy</description></antagonist><roles/></mainQuestConcept>';
const nestedDesign = `<mainQuestDesign><stages>${stageXml(2)}</stages><endings><ending><description>End one</description></ending><ending><description>End two</description></ending></endings></mainQuestDesign>`;
const nestedPlan = '<mainQuestSubstagePlan><substages><substage><title>Clue</title><outline>Find clue</outline><exitCondition>Clue found.</exitCondition></substage><substage><title>Trail</title><outline>Follow clue</outline><exitCondition>Trail followed.</exitCondition></substage><substage><title>Final</title><outline>Finish parent</outline></substage></substages></mainQuestSubstagePlan>';
const nestedDetail = `<mainQuestStage>${detail('currentStage')}<prose>A clue appears.</prose><quest><summary>Find a clue.</summary></quest></mainQuestStage>`;
const nestedRequest = { stageRange: { min: 2, max: 2 }, substageRange: { min: 3, max: 3 } };

test('nested runtime lazily activates siblings, replans future work, and skips remaining siblings on early parent completion', async () => {
    const h = harness({ responses: {
        'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign],
        'main-quest-substage-plan': [nestedPlan, nestedPlan], 'main-quest-substage': [nestedDetail, nestedDetail, nestedDetail],
        'main-quest-check': [
            `<mainQuestCheck><progress>substage-complete</progress><substageOutcome>Clue found.</substageOutcome><substageReplan><substages><substage><title>New trail</title><outline>Follow clue</outline><exitCondition>New trail found.</exitCondition></substage><substage><title>New finale</title><outline>Finish parent</outline></substage></substages></substageReplan><replan><stages>${stageXml(1).replace('S1', 'New future')}</stages></replan></mainQuestCheck>`,
            '<mainQuestCheck><progress>stage-complete</progress><stageOutcome>Parent achieved early.</stageOutcome></mainQuestCheck>'
        ]
    } });
    const quest = await h.runtime.start(nestedRequest);
    const ids = quest.currentStage.substages.map(item => item.id);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage-plan').length, 1);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage').length, 1);
    assert.equal(h.stageQuestRequests[0].substage.id, ids[0]);
    await h.runtime.runCheck({});
    assert.equal(quest.currentStage.currentSubstageIndex, 1);
    assert.equal(quest.currentSubstage.title, 'New trail');
    assert.deepEqual(quest.currentStage.substages.map(item => item.id), ids);
    assert.equal(quest.stages[1].title, 'New future');
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage-plan').length, 1);
    const firstStage = quest.currentStage;
    await h.runtime.runCheck({});
    assert.equal(firstStage.substages[2].status, 'skipped');
    assert.equal(quest.currentStageIndex, 1);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage-plan').length, 2);
});

test('nested activation resumes saved detail after quest creation failure without duplicate quests', async () => {
    let attempts = 0;
    const h = harness({
        responses: { 'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign], 'main-quest-substage-plan': [nestedPlan], 'main-quest-substage': [nestedDetail] },
        createQuestOperation: async work => { if (++attempts === 1) throw new Error('quest generation failed'); return work(); }
    });
    await assert.rejects(h.runtime.start(nestedRequest), /quest generation failed/);
    const quest = MainQuest.getActive();
    assert.ok(quest.currentSubstage.detail);
    assert.equal(h.quests.size, 0);
    await h.runtime.resumeCurrentStage();
    assert.equal(h.quests.size, 1);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage-plan').length, 1);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage').length, 1);
    assert.equal(quest.currentSubstage.questId, [...h.quests.keys()][0]);
});

for (const failedType of ['main-quest-substage-plan', 'main-quest-substage']) {
    test(`nested activation resumes after missing ${failedType} response`, async () => {
        let failed = false;
        const h = harness({
            responses: { 'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign], 'main-quest-substage-plan': [nestedPlan], 'main-quest-substage': [nestedDetail] },
            beforePrompt: async type => { if (type === failedType && !failed) { failed = true; throw new Error('prompt failed'); } }
        });
        await assert.rejects(h.runtime.start(nestedRequest), /prompt failed/);
        const quest = MainQuest.getActive();
        assert.ok(quest);
        await h.runtime.resumeCurrentStage();
        assert.ok(quest.currentSubstage.detail);
        assert.ok(quest.currentSubstage.questId);
        assert.equal(h.quests.size, 1);
        assert.equal(h.calls.filter(call => call.promptType === 'main-quest-generate').length, 1);
    });
}

test('nested activation resumes a linked quest after intro storage fails without creating another', async () => {
    let fail = true;
    const h = harness({
        responses: { 'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign], 'main-quest-substage-plan': [nestedPlan], 'main-quest-substage': [nestedDetail] },
        beforeStageProse: () => { if (fail) { fail = false; throw new Error('intro storage failed'); } }
    });
    await assert.rejects(h.runtime.start(nestedRequest), /intro storage failed/);
    const quest = MainQuest.getActive();
    const linked = quest.currentSubstage.questId;
    assert.ok(linked);
    assert.equal(h.quests.size, 1);
    await h.runtime.resumeCurrentStage();
    assert.equal(quest.currentSubstage.questId, linked);
    assert.equal(h.quests.size, 1);
    assert.equal(h.stageQuestRequests.length, 1);
    assert.equal(h.stageProse.length, 1);
});

test('attached native quest reported by creation failure remains linked and is not duplicated on resume', async () => {
    let attempts = 0;
    const h = harness({
        responses: { 'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign], 'main-quest-substage-plan': [nestedPlan], 'main-quest-substage': [nestedDetail] },
        createQuestOperation: async work => {
            attempts++;
            const installed = await work();
            if (attempts === 1) {
                const error = new Error('native publication failed');
                error.attachedQuestId = installed.id;
                throw error;
            }
            return installed;
        }
    });
    await assert.rejects(h.runtime.start(nestedRequest), /native publication failed/);
    const quest = MainQuest.getActive();
    const linked = quest.currentSubstage.questId;
    assert.equal(linked, [...h.quests.keys()][0]);
    await h.runtime.resumeCurrentStage();
    assert.equal(attempts, 1);
    assert.equal(h.quests.size, 1);
    assert.equal(quest.currentSubstage.questId, linked);
});

test('accepted native quest removal with publication failure records progress once and resumes the next child', async () => {
    const h = harness({
        responses: {
            'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign],
            'main-quest-substage-plan': [nestedPlan], 'main-quest-substage': [nestedDetail, nestedDetail],
            'main-quest-check': ['<mainQuestCheck><progress>substage-complete</progress><substageOutcome>Clue found.</substageOutcome></mainQuestCheck>']
        },
        removeQuestOperation: (id, quests) => { quests.delete(id); throw new Error('native removal publish failed'); }
    });
    const quest = await h.runtime.start(nestedRequest);
    const completed = quest.currentSubstage;
    await assert.rejects(h.runtime.runCheck({}), error => {
        assert.match(error.message, /native removal publish failed/);
        assert.match(error.message, /action=resume/);
        return true;
    });
    assert.equal(completed.status, 'completed');
    assert.equal(quest.outcomeLog.filter(item => item.substageId === completed.id).length, 1);
    assert.equal(quest.currentStage.currentSubstageIndex, 1);
    assert.equal(quest.currentSubstage.detail, null);
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage').length, 1);
    assert.equal(h.quests.size, 0);
    await h.runtime.resumeCurrentStage();
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-substage').length, 2);
    assert.equal(h.quests.size, 1);
    assert.equal(quest.outcomeLog.filter(item => item.substageId === completed.id).length, 1);
});

const endingCheck = outcome => `<mainQuestCheck><progress>ending-reached</progress><stageOutcome>The conflict ended early.</stageOutcome><ending><description>The story concludes.</description><outcome>${outcome}</outcome></ending></mainQuestCheck>`;
const endingResponses = outcome => ({
    'main-quest-premise': [nestedConcept], 'main-quest-generate': [nestedDesign],
    'main-quest-substage-plan': [nestedPlan], 'main-quest-substage': [nestedDetail],
    'main-quest-check': [endingCheck(outcome)], 'main-quest-wrapup': ['<mainQuestWrapUp><prose>The story ends.</prose></mainQuestWrapUp>']
});

test('successful shortcut completes native ending reward and skips untouched future stages', async () => {
    const h = harness({ responses: endingResponses('success') });
    const mainQuest = await h.runtime.start(nestedRequest);
    await h.runtime.runCheck({});
    assert.equal(mainQuest.status, 'completed');
    assert.equal(mainQuest.reachedEnding.outcome, 'success');
    assert.equal(mainQuest.stages[1].status, 'skipped');
    assert.equal(h.endingQuestRequests.length, 1);
    assert.equal(h.endingCompletionRequests.length, 1);
    assert.equal(h.endingCompletionRequests[0].quest.completed, true);
    assert.equal(h.endingQuestRequests[0].ending.outcome, 'success');
});

test('failed ending and abandonment do not generate ending rewards', async () => {
    const h = harness({ responses: endingResponses('failure') });
    const mainQuest = await h.runtime.start(nestedRequest);
    await h.runtime.runCheck({});
    assert.equal(mainQuest.status, 'completed');
    assert.equal(mainQuest.reachedEnding.outcome, 'failure');
    assert.equal(h.endingQuestRequests.length, 0);
    assert.equal(h.endingCompletionRequests.length, 0);
    MainQuest.clear();
    const abandoned = harness({ responses: endingResponses('success') });
    await abandoned.runtime.start(nestedRequest);
    await abandoned.runtime.abandon();
    assert.equal(abandoned.endingQuestRequests.length, 0);
    assert.equal(abandoned.endingCompletionRequests.length, 0);
});

test('ending reward generation failure resumes without repeating the accepted ending check', async () => {
    let attempts = 0;
    const h = harness({ responses: endingResponses('success'), createEndingOperation: async work => {
        if (++attempts === 1) throw new Error('ending author failed');
        return work();
    } });
    const mainQuest = await h.runtime.start(nestedRequest);
    await assert.rejects(h.runtime.runCheck({}), /ending author failed/);
    assert.equal(mainQuest.status, 'active');
    assert.equal(h.endingQuestRequests.length, 0);
    const count = mainQuest.outcomeLog.length;
    MainQuest.loadAll(JSON.parse(JSON.stringify(MainQuest.serializeAll())));
    const restored = MainQuest.getActive();
    await h.runtime.resumeCurrentStage();
    assert.equal(restored.status, 'completed');
    assert.equal(restored.outcomeLog.length, count, 'resuming saved ending does not record its outcome twice');
    assert.equal(h.calls.filter(call => call.promptType === 'main-quest-check').length, 1);
    assert.equal(h.endingQuestRequests.length, 1);
    assert.equal(h.endingCompletionRequests.length, 1);
});

test('attached ending reward survives author failure and resumes without duplicate creation', async () => {
    let attempts = 0;
    const h = harness({ responses: endingResponses('success'), createEndingOperation: async work => {
        attempts++;
        const quest = await work();
        const error = new Error('ending attachment notification failed');
        error.attachedQuestId = quest.id;
        throw error;
    } });
    const mainQuest = await h.runtime.start(nestedRequest);
    await assert.rejects(h.runtime.runCheck({}), /ending attachment notification failed/);
    assert.equal(mainQuest.endingRewardQuestId, h.endingQuestRequests.length && [...h.quests.keys()].find(id => id.startsWith('ending_reward_')));
    await h.runtime.resumeCurrentStage();
    assert.equal(attempts, 1);
    assert.equal(h.endingCompletionRequests.length, 1);
    assert.equal(mainQuest.status, 'completed');
});

test('ending reward completion failure retries the same quest without regenerating', async () => {
    let attempts = 0;
    const h = harness({ responses: endingResponses('success'), completeEndingOperation: async quest => {
        if (++attempts === 1) throw new Error('reward completion failed');
        quest.completed = true;
    } });
    const mainQuest = await h.runtime.start(nestedRequest);
    await assert.rejects(h.runtime.runCheck({}), /reward completion failed/);
    assert.equal(mainQuest.status, 'active');
    await h.runtime.resumeCurrentStage();
    assert.equal(mainQuest.status, 'completed');
    assert.equal(h.endingQuestRequests.length, 1);
    assert.equal(h.endingCompletionRequests.length, 2);
    assert.equal(h.endingCompletionRequests[0].quest, h.endingCompletionRequests[1].quest);
});

test('committed reward completion failure finishes wrap-up and preserves native reward retry guidance', async () => {
    const h = harness({ responses: endingResponses('success'), completeEndingOperation: async quest => {
        quest.completed = true;
        quest.rewardClaimed = false;
        throw new Error('reward delivery failed');
    } });
    const mainQuest = await h.runtime.start(nestedRequest);
    await assert.rejects(h.runtime.runCheck({}), error => {
        assert.match(error.message, /reward delivery failed/);
        assert.match(error.message, /Retry Pending Rewards/);
        return true;
    });
    assert.equal(mainQuest.status, 'completed');
    assert.equal(mainQuest.pendingEnding, null);
    assert.deepEqual(h.wrapUps, ['The story ends.']);
    assert.equal(h.endingQuestRequests.length, 1);
    assert.equal(h.endingCompletionRequests.length, 1);
});

test('terminal ending tolerates a deleted completed ordinary stage quest while retaining strict reward ownership', async () => {
    const h = harness({ responses: {
        'main-quest-generate': [generate('')], 'main-quest-stage': [stage()],
        'main-quest-check': [endingCheck('success')],
        'main-quest-wrapup': ['<mainQuestWrapUp><prose>The story ends.</prose></mainQuestWrapUp>']
    } });
    const mainQuest = await h.runtime.start({});
    const ordinary = h.quests.get(mainQuest.currentStage.questId);
    ordinary.completeObjective(0);
    assert.equal(ordinary.completed, true);
    h.quests.delete(ordinary.id);
    await h.runtime.runCheck({});
    assert.equal(mainQuest.status, 'completed');
    assert.equal(mainQuest.reachedEnding.outcome, 'success');
    assert.equal(mainQuest.currentStage.questId, null);
    assert.equal(h.endingQuestRequests.length, 1);
    assert.equal(h.endingCompletionRequests.length, 1);
});
