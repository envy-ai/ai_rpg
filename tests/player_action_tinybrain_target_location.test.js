const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const nunjucks = require('nunjucks');

const { TinyBrainPromptExtension, TinyBrainPromptRunner } = require('../TinyBrainPromptRunner.js');
const {
    formatPlayerActionDestinationAbsence,
    resolvePlayerActionDestinationContext,
    resolvePlayerActionDestinationPreviewContext
} = require('../PlayerActionDestinationContext.js');

function addPlayerActionDestinationGlobals(promptEnv) {
    promptEnv.addGlobal(
        'resolvePlayerActionDestinationContext',
        (destination, originLocationId = null, currentWorldMinutes = 0) => (
            resolvePlayerActionDestinationContext(destination, {
                originLocationId,
                currentWorldMinutes
            })
        )
    );
    promptEnv.addGlobal(
        'resolvePlayerActionDestinationPreviewContext',
        (destination, originLocationId = null, currentWorldMinutes = 0) => (
            resolvePlayerActionDestinationPreviewContext(destination, {
                originLocationId,
                currentWorldMinutes
            })
        )
    );
    promptEnv.addGlobal('formatPlayerActionDestinationAbsence', formatPlayerActionDestinationAbsence);
}

test('chat API passes committed travel movement type with the authoritative destination', () => {
    const apiSource = fs.readFileSync(path.join(__dirname, '..', 'api.js'), 'utf8');
    assert.match(
        apiSource,
        /const playerActionTravelMovementKind = playerActionTravelDestination[\s\S]*?PLAYER_ACTION_MOVEMENT\.DISEMBARK[\s\S]*?PLAYER_ACTION_MOVEMENT\.DESTINATION/
    );
    assert.match(
        apiSource,
        /playerActionTravelDestination,\s*playerActionTravelMovementKind,\s*playerActionAccompanyingCharacters/
    );
    assert.match(
        apiSource,
        /const authoritativeMovementType = useTinyBrainPlayerAction[\s\S]*promptVariablesSnapshot\?\.playerActionTravelMovementKind[\s\S]*responseData\.authoritativeMovementType = authoritativeMovementType/
    );
    assert.match(
        apiSource,
        /locationId:\s*destinationLocation\.id\s*\|\|\s*null[\s\S]*regionId:\s*destinationRegion\?\.id\s*\|\|\s*null/
    );
    assert.match(
        apiSource,
        /playerActionOriginLocationId:[\s\S]*playerActionWorldTimeMinutes:\s*Globals\.getTotalWorldMinutes\(\)/
    );
    assert.match(
        apiSource,
        /const authoritativeMovementCompanionNames = Array\.from\(new Set\(\[[\s\S]*collectPlayerActionAutomaticPartyMembers\([\s\S]*moveTurnResultPayload\.accompanyingCharacters[\s\S]*Events\.runEventChecks\([\s\S]*authoritativeMovementCompanionNames/,
        'sectioned event checks must receive authoritative player-movement companions'
    );
});

test('tiny-brain exterior branch renders the resolved travel target name and description', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);
    const previewCalls = [];
    const destinationFixture = { id: 'loc_community_kitchen_exterior', name: 'Community Kitchen Exterior', regionId: 'region_ember',
        description: 'A broad covered terrace outside the community kitchen.', exits: new Map(), visited: false };
    const resolverOptions = { originLocationId: null, currentWorldMinutes: 0,
        locations: [destinationFixture], regions: [{ id: 'region_ember', name: 'Ember Hollow' }], players: [], findTravelTimeMinutes: () => null };
    promptEnv.addGlobal('resolvePlayerActionDestinationPreviewContext', destination => {
        previewCalls.push(destination);
        return resolvePlayerActionDestinationPreviewContext(destination, resolverOptions);
    });
    promptEnv.addGlobal('resolvePlayerActionDestinationContext', destination => resolvePlayerActionDestinationContext(destination, resolverOptions));

    const state = TinyBrainPromptRunner.createRenderState();
    const rendered = promptEnv.render('_includes/player-action.tinybrain.njk', {
        __tinyBrainState: state,
        actionText: 'Walk to the Community Kitchen Exterior.',
        characterName: 'The player',
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            use_legacy_prompt_checks: false
        },
        currentLocationLastSeenNpcs: [],
        currentVehicle: {
            destination: '',
            name: '',
            timeToDestination: '',
            vehicleInfo: {
                hasArrived: false,
                isUnderway: false
            }
        },
        isAttack: false,
        isExterior: true,
        modPlayerActionPromptSteps: () => [],
        npcs: [],
        party: [],
        playerActionAccompanyingCharacters: [],
        setting: {
            writingStyleNotes: 'Keep it concrete.'
        },
        playerActionTravelDestination: { location: 'Community Kitchen Exterior', region: 'Ember Hollow', locationId: 'loc_community_kitchen_exterior', travelTimeMinutes: 8 },
        playerActionTravelMovementKind: 'destination'
    });

    assert.equal(previewCalls.length, 1);
    assert.ok(!state.checkpoints.some(checkpoint => checkpoint.parserName === 'player_action_destination_name_or_na'));
    assert.ok(!state.checkpoints.some(checkpoint => checkpoint.parserName === 'player_action_movement'));
    assert.equal(previewCalls[0].locationId, 'loc_community_kitchen_exterior');
    assert.match(rendered, /Community Kitchen Exterior/);
    assert.match(
        rendered,
        /A broad covered terrace outside the community kitchen\./
    );
});

test('resolution-plan checkpoints render only when legacy prompt checks are disabled', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);
    const baseContext = {
        actionText: 'Try to climb the wall.',
        characterName: 'Tester',
        currentLocationLastSeenNpcs: [],
        currentVehicle: null,
        isAttack: false,
        isExterior: false,
        modPlayerActionPromptSteps: () => [],
        npcs: [],
        party: [],
        playerActionAccompanyingCharacters: [],
        playerActionHiddenContestContext: {
            player: { id: 'player-1', name: 'Tester', aliases: [], isNPC: false, hiddenFromPlayer: false },
            npcs: []
        },
        setting: { writingStyleNotes: 'Keep it concrete.' }
    };
    const render = useLegacyPromptChecks => promptEnv.render('_includes/player-action.tinybrain.njk', {
        ...baseContext,
        __tinyBrainState: TinyBrainPromptRunner.createRenderState(),
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            use_legacy_prompt_checks: useLegacyPromptChecks
        }
    });

    const stagedPrompt = render(false);
    const legacyPrompt = render(true);
    const countResolutionPlanCheckpoints = rendered => {
        const markerPattern = /\[\[TINYBRAIN_CHECKPOINT:[^\]]+\]\]/g;
        let previousEnd = 0;
        let count = 0;
        for (const match of rendered.matchAll(markerPattern)) {
            const promptSegment = rendered.slice(previousEnd, match.index);
            if (
                promptSegment.includes('Return one <resolutionPlan>')
                || promptSegment.includes('Review that provisional draft for additional unresolved checks or attacks')
                || promptSegment.includes('Audit the second draft for any remaining unresolved checks or attacks')
            ) count += 1;
            previousEnd = match.index + match[0].length;
        }
        return count;
    };
    assert.equal(countResolutionPlanCheckpoints(stagedPrompt), 3);
    assert.equal(countResolutionPlanCheckpoints(legacyPrompt), 0);
    assert.match(stagedPrompt, /Return one <resolutionPlan>/);
    assert.doesNotMatch(legacyPrompt, /Return one <resolutionPlan>/);
    assert.match(legacyPrompt, /Gather any information still missing from context using read-only lookup tools/);
});

test('tiny-brain player-action quest guidance renders only above the soft quest limit', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);

    const renderPrompt = activeQuestCount => promptEnv.render('_includes/player-action.tinybrain.njk', {
        __tinyBrainState: TinyBrainPromptRunner.createRenderState(),
        actionText: 'Wait near the market entrance.',
        characterName: 'The player',
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            soft_quest_limit: 1,
            use_legacy_prompt_checks: false
        },
        currentLocationLastSeenNpcs: [],
        currentPlayer: {
            currentQuests: Array.from({ length: activeQuestCount }, (_, index) => ({ id: `quest-${index}` }))
        },
        currentVehicle: {
            destination: '',
            name: '',
            timeToDestination: '',
            vehicleInfo: {
                hasArrived: false,
                isUnderway: false
            }
        },
        isAttack: false,
        isExterior: true,
        modPlayerActionPromptSteps: () => [],
        npcs: [],
        party: [],
        playerActionAccompanyingCharacters: [],
        setting: {
            writingStyleNotes: 'Keep it concrete.'
        },
    });
    const questGuidance = /active quest count of \d+ exceeds the soft quest limit/;

    assert.match(renderPrompt(2), questGuidance);
    assert.doesNotMatch(renderPrompt(1), questGuidance);
});

test('tiny-brain vehicle arrival guidance preserves onboard occupancy and player location', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);
    const renderState = TinyBrainPromptRunner.createRenderState();

    const rendered = promptEnv.render('_includes/player-action.tinybrain.njk', {
        __tinyBrainState: renderState,
        actionText: 'Wait aboard for one minute while the tram arrives. No one disembarks.',
        characterName: 'The player',
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            use_legacy_prompt_checks: false
        },
        currentLocationLastSeenNpcs: [],
        currentVehicle: {
            destination: 'East Platform',
            name: 'Night Train',
            timeToDestination: '1 minute',
            vehicleKind: 'location',
            vehicleInfo: {
                hasArrived: false,
                isUnderway: true
            },
            allowedDestinations: []
        },
        isAttack: false,
        isExterior: false,
        modPlayerActionPromptSteps: () => [],
        npcs: [],
        party: [],
        playerActionAccompanyingCharacters: [],
        setting: { writingStyleNotes: 'Keep it concrete.' }
    });

    assert.match(
        rendered,
        /A vehicle moving or reaching its scheduled destination does not itself disembark the player or any other occupant/
    );
    assert.match(
        rendered,
        /If the player remains aboard, answer NONE even when the vehicle arrives, its doors open, or destination scenery appears in the draft/
    );
    assert.match(rendered, /Do not turn an unauthorized draft disembarkation into game state/);
    assert.ok(renderState.checkpoints.some(checkpoint => (
        checkpoint.parserName === 'player_action_movement'
    )));
});

test('player-action actor roster excludes mechanically dead NPCs and party members', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);

    const rendered = promptEnv.render('_includes/player-action.tinybrain.njk', {
        __tinyBrainState: TinyBrainPromptRunner.createRenderState(),
        actionText: 'Wait and observe.',
        characterName: 'The player',
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            use_legacy_prompt_checks: false
        },
        currentLocationLastSeenNpcs: [],
        currentVehicle: null,
        isAttack: false,
        isExterior: false,
        modPlayerActionPromptSteps: () => [],
        npcs: [
            { name: 'Living Local', race: 'Human', class: 'Scout', isDead: false, aiNotes: 'Keep watch.' },
            { name: 'Dead Local', race: 'Human', class: 'Scout', isDead: true, aiNotes: 'Cannot act.' }
        ],
        party: [
            { name: 'Living Ally', race: 'Human', class: 'Guard', isDead: false, aiNotes: 'Stay close.' },
            { name: 'Dead Ally', race: 'Human', class: 'Guard', isDead: true, aiNotes: 'Cannot act.' }
        ],
        playerActionAccompanyingCharacters: [],
        setting: { writingStyleNotes: 'Keep it concrete.' }
    });

    const roster = rendered.match(/These characters are present and aware[\s\S]*?Pick ONE/)?.[0] || '';
    assert.match(roster, /Living Local/);
    assert.match(roster, /Living Ally/);
    assert.doesNotMatch(roster, /Dead Local/);
    assert.doesNotMatch(roster, /Dead Ally/);

    const aiNotes = rendered.match(/Character AI notes[\s\S]*?Write clear prose\./)?.[0] || '';
    assert.match(aiNotes, /Living Local: Keep watch\./);
    assert.match(aiNotes, /Living Ally: Stay close\./);
    assert.doesNotMatch(aiNotes, /Dead Local/);
    assert.doesNotMatch(aiNotes, /Dead Ally/);
});

test('tiny-brain player-action does not freeze checked-action actors before drafting', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);
    const renderState = TinyBrainPromptRunner.createRenderState();

    const rendered = promptEnv.render('_includes/player-action.tinybrain.njk', {
        __tinyBrainState: renderState,
        actionText: 'Signal Decoy and observe her hiding attempt.',
        characterName: 'The player',
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            use_legacy_prompt_checks: false
        },
        currentLocationLastSeenNpcs: [],
        currentVehicle: null,
        isAttack: false,
        isExterior: false,
        modPlayerActionPromptSteps: () => [],
        npcs: [{ name: 'QA Loud Decoy', race: 'Harpy', class: 'Guard', isDead: false }],
        party: [],
        playerActionAccompanyingCharacters: [],
        setting: { writingStyleNotes: 'Keep it concrete.' }
    });

    assert.doesNotMatch(rendered, /Do not list a character who merely observes/);
    const checkpoint = renderState.checkpoints.find(candidate => (
        candidate.parserName === 'player_action_checked_action_actors'
    ));
    assert.equal(checkpoint, undefined);
});

test('tiny-brain committed travel uses authoritative destination without a movement or destination checkpoint', () => {
    const promptEnv = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    promptEnv.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(promptEnv);
    const renderState = TinyBrainPromptRunner.createRenderState();
    const rendered = promptEnv.render('_includes/player-action.tinybrain.njk', {
        __tinyBrainState: renderState,
        actionText: 'Walk to the Community Kitchen Exterior.',
        characterName: 'The player',
        config: {
            prose_instructions: 'Write clear prose.',
            prose_length: 'three paragraphs',
            prose_prompt_suffix: '',
            repetition_buster: true,
            use_legacy_prompt_checks: false
        },
        currentLocationLastSeenNpcs: [],
        currentVehicle: null,
        isAttack: false,
        isExterior: false,
        modPlayerActionPromptSteps: () => [],
        npcs: [],
        party: [],
        playerActionTravelDestination: {
            location: 'Community Kitchen Exterior',
            region: 'Ember Hollow',
            travelTimeMinutes: 8
        },
        playerActionTravelMovementKind: 'destination',
        playerActionAccompanyingCharacters: [{ name: 'Mira Vale', aliases: ['Mira'] }],
        playerActionWorldTimeMinutes: 0,
        setting: { writingStyleNotes: 'Keep it concrete.' }
    });

    assert.match(rendered, /game has already committed this action/i);
    assert.match(rendered, /Community Kitchen Exterior/);
    assert.match(rendered, /Ember Hollow/);
    assert.ok(!renderState.checkpoints.some(checkpoint => (
        checkpoint.parserName === 'player_action_movement'
        || checkpoint.parserName === 'player_action_destination'
        || checkpoint.parserName === 'player_action_destination_decision'
    )));
    assert.ok(renderState.checkpoints.some(checkpoint => checkpoint.parserName === 'player_action_prose_scope'));
    assert.ok(renderState.checkpoints.some(checkpoint => (
        checkpoint.parserName === 'player_action_accompanying_characters'
    )));
    assert.doesNotMatch(rendered, /Keep carried and equipped items in their current owner's possession/);
    assert.match(
        rendered,
        /Use exact names or any listed aliases[\s\S]*established explicitly or reasonably inferred/,
        'companion selection must accept aliases and reasonably inferred travelers'
    );
});

test('standard and staged prompts retain unnamed travel intent through unrelated failures and draft revision', () => {
    const env = new nunjucks.Environment(
        new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }),
        { autoescape: false }
    );
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(env);
    const context = {
        actionText: 'We head carefully down into the wooded valley.',
        characterName: 'The player', user: 'The player',
        config: { prose_length: 'three paragraphs', prose_instructions: 'Write clear prose.', prose_prompt_suffix: '', repetition_buster: true, use_legacy_prompt_checks: false },
        setting: { writingStyleNotes: '' }, currentVehicle: null,
        currentLocationLastSeenNpcs: [], npcs: [], party: [], playerActionAccompanyingCharacters: [],
        isAttack: false, isExterior: false, modPlayerActionPromptSteps: () => []
    };
    const state = TinyBrainPromptRunner.createRenderState();
    const standard = env.render('_includes/player-action.njk', context);
    const initial = env.render('_includes/player-action.tinybrain.njk', { ...context, __tinyBrainState: state });
    for (const [label, rendered] of [['standard', standard], ['TinyBrain', initial]]) {
        assert.match(rendered, /unknown destination name[\s\S]*early N\/A[\s\S]*does not mean the player stays here/i, label);
        assert.match(rendered, /unrelated hunting\/tracking failure[\s\S]*recoverable slip does not by itself cancel the journey/i, label);
        assert.match(rendered, /concrete, supported obstacle[\s\S]*prevents the player or the traveling party/i, label);
        assert.match(rendered, /genuinely blocked[\s\S]*explain the concrete supported reason in final prose/i, label);
        assert.match(rendered, /discussing or proposing travel[\s\S]*not movement/i, label);
    }
    const preview = state.checkpoints.find(c => c.parserName === 'player_action_destination_name_or_na');
    const movement = state.checkpoints.find(c => c.parserName === 'player_action_movement');
    assert.ok(preview && movement);
    state.completedCheckpoints[preview.index] = { value: null };
    state.completedCheckpoints[movement.index] = { value: 'destination' };
    state.nextCheckpointIndex = 0;
    state.checkpoints = [];
    state.resultMarkers = [];
    const afterPreview = env.render('_includes/player-action.tinybrain.njk', { ...context, __tinyBrainState: state });
    assert.match(afterPreview, /<playerAction>We head carefully down into the wooded valley\.<\/playerAction>/);
    assert.match(afterPreview, /second draft must be corrected[\s\S]*cannot cancel requested travel/i);
    assert.match(afterPreview, /unnamed area still requires movement and destination selection/i);
    assert.match(afterPreview, /early preview's N\/A does not mean stay/i);
    assert.ok(state.checkpoints.some(c => c.parserName === 'player_action_destination_decision'));
});

test('travel guidance renders once in both repetition modes without changing staged checkpoints', () => {
    const promptsPath = path.join(__dirname, '..', 'prompts');
    class WithoutTravelGuidance extends nunjucks.FileSystemLoader {
        getSource(name) {
            if (name === '_includes/player-action-travel-intent.njk') {
                return { src: '', path: name, noCache: true };
            }
            return super.getSource(name);
        }
    }
    function environment(loader) {
        const env = new nunjucks.Environment(loader, { autoescape: false });
        env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
        addPlayerActionDestinationGlobals(env);
        return env;
    }
    const env = environment(new nunjucks.FileSystemLoader(promptsPath, { noCache: true }));
    const withoutGuidance = environment(new WithoutTravelGuidance(promptsPath, { noCache: true }));
    const vehicle = { name: 'Tram', vehicleKind: 'location', destination: '', timeToDestination: '', vehicleInfo: { isUnderway: false, hasArrived: false } };
    const scenarios = [
        { currentVehicle: null },
        { currentVehicle: vehicle },
        { currentVehicle: null, playerActionTravelDestination: { location: 'Wooded Valley', region: null }, playerActionTravelMovementKind: 'destination' }
    ];
    for (const repetition of [false, true]) {
        for (const scenario of scenarios) {
            const context = {
                actionText: 'We head into the valley.', characterName: 'The player', user: 'The player',
                config: { prose_length: 'three paragraphs', prose_instructions: '', prose_prompt_suffix: '', repetition_buster: repetition, use_legacy_prompt_checks: false },
                setting: { writingStyleNotes: '' }, currentLocationLastSeenNpcs: [], npcs: [], party: [], playerActionAccompanyingCharacters: [],
                isAttack: false, isExterior: false, modPlayerActionPromptSteps: () => [], ...scenario
            };
            for (const template of ['_includes/player-action.njk', '_includes/player-action.tinybrain.njk']) {
                const state = TinyBrainPromptRunner.createRenderState();
                const rendered = env.render(template, { ...context, __tinyBrainState: state });
                assert.equal((rendered.match(/Travel-intent contract:/g) || []).length, 1, `${template}, repetition=${repetition}`);
                if (template.includes('tinybrain')) {
                    const control = TinyBrainPromptRunner.createRenderState();
                    withoutGuidance.render(template, { ...context, __tinyBrainState: control });
                    const signature = s => s.checkpoints.map(c => [c.parserName, c.target]);
                    assert.deepEqual(signature(state), signature(control), `checkpoint sequence, repetition=${repetition}`);
                    if (repetition && scenario.playerActionTravelDestination) {
                        assert.ok(!state.checkpoints.some(c => c.parserName === 'player_action_movement'));
                    } else if (repetition) {
                        assert.ok(state.checkpoints.some(c => c.parserName === 'player_action_movement'));
                    }
                }
            }
        }
    }
});

test('exterior nontravel action renders initially and after N/A preview without inventing a destination', () => {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(__dirname, '..', 'prompts'), { noCache: true }), { autoescape: false });
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    addPlayerActionDestinationGlobals(env);
    let previews = 0;
    env.addGlobal('resolvePlayerActionDestinationPreviewContext', () => { previews++; throw new Error('N/A must not resolve a destination'); });
    const state = TinyBrainPromptRunner.createRenderState();
    const context = { actionText: 'Inspect the pump.', characterName: 'Tester', user: 'Tester',
        config: { prose_instructions: 'Write clearly.', prose_length: 'three paragraphs', prose_prompt_suffix: '', repetition_buster: true, use_legacy_prompt_checks: false },
        setting: { writingStyleNotes: '' }, currentLocationLastSeenNpcs: [], currentVehicle: null, isAttack: false, isExterior: true,
        modPlayerActionPromptSteps: () => [], npcs: [], party: [], playerActionAccompanyingCharacters: [] };
    const render = () => env.render('_includes/player-action.tinybrain.njk', { ...context, __tinyBrainState: state });
    const initial = render();
    assert.match(initial, /player starts outside a building/i);
    const checkpoint = state.checkpoints.find(entry => entry.parserName === 'player_action_destination_name_or_na');
    assert.ok(checkpoint);
    assert.ok(state.checkpoints.some(entry => entry.parserName === 'player_action_movement'));
    state.completedCheckpoints[checkpoint.index] = { value: null };
    state.nextCheckpointIndex = 0; state.checkpoints = []; state.resultMarkers = [];
    const rerendered = render();
    assert.match(rerendered, /player starts outside a building/i);
    assert.match(rerendered, /<playerAction>Inspect the pump\.<\/playerAction>/);
    assert.ok(state.checkpoints.some(entry => entry.parserName === 'player_action_movement'));
    assert.equal(previews, 0);
});
