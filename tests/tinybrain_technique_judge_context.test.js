const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { executePlayerActionResolutionPlan, createResolutionPlanExecutionState, formatPlayerActionResolutionResults } = require('../PlayerActionResolutionPlan.js');
const source = fs.readFileSync(require.resolve('../api.js'), 'utf8');
const start = source.indexOf("                                if (useTinyBrainResolutionPlans && checkpoint.parserName === 'player_action_resolution_plan') {");
const end = source.indexOf("                                if (\n                                    promptType !== 'player-action'", start);
assert.ok(start >= 0 && end > start);

test('TinyBrain technique judges receive the parent transcript and each prior authoritative receipt', async () => {
    const assessments = [], events = [], retained = [];
    let targetHealth = 10;
    const context = {
        useTinyBrainResolutionPlans: true, executePlayerActionResolutionPlan, createResolutionPlanExecutionState,
        promptVariablesSnapshot: { currentPlayer: { id: 'hero' }, playerActionOriginLocationId: 'task-location',
            npcs: [{ id: 'target' }], party: [{ id: 'party-member' }],
            sharedLocationScope: { npcs: [{ id: 'local-npc' }] } },
        resolutionExecutionState: createResolutionPlanExecutionState('judge-context'), validatePlannedResolution: async () => {},
        techniqueTurnId: 'turn', injectedDieRollOverride: null, forcedSkillCheckRollResolver: null, stream: { clientId: 'client' },
        promptEnv: {}, promptMetadataLabel: 'player_action', playerTechniqueSession: { commit() {}, reject(_key, error) { throw error; } },
        assessTechniqueDamageEffectiveness: async ({ conversation }) => {
            assessments.push({ messages: [...conversation.messages], label: conversation.metadataLabel, reservation: conversation.queueReservation, targetHealth });
            const question = { role: 'user', content: `Judge health ${targetHealth}` }, answer = { role: 'assistant', content: '<damageEffectiveness><rating>3</rating></damageEffectiveness>' };
            await conversation.onAccepted({ messages: [...conversation.messages, question, answer], question, answer });
            return [3];
        },
        executeTechniqueOperation: async (operation, options) => {
            await options.assessDamageEffectiveness({});
            const circumstances = options.circumstanceConversation();
            assert.equal(circumstances.metadataLabel, 'player_action');
            assert.deepEqual([...circumstances.contextActorIds], ['hero', 'target', 'local-npc', 'party-member']);
            assert.equal(circumstances.contextLocationId, 'task-location');
            assert.equal(circumstances.messages.at(-2).content, `Judge health ${targetHealth}`);
            const question = { role: 'user', content: `Assess cover at ${targetHealth}` };
            const answer = { role: 'assistant', content: '<techniqueCircumstances><check/></techniqueCircumstances>' };
            await circumstances.onAccepted({ question, answer });
            targetHealth -= 2; events.push(operation.intent);
            return { content: `receipt ${operation.intent} health ${targetHealth}`, metadata: {} };
        },
        resolvePreResolvedPlayerActionHiddenContestToolCall: () => null, tinyBrainHiddenNpcContestChecks: [], currentPlayer: { name: 'Hero' }, players: new Map(),
        resolutionActionSequences: new Map(), checkResultsRecorder: { record() {} }, toolCallDebugRecorder: null,
        formatPlayerActionResolutionResults, refreshLocationAfterTechnique() {},
        Error, Map, Array, Promise
    };
    vm.createContext(context);
    vm.runInContext(`this.after = async ({parsed, checkpoint, messages, queueReservation, withNestedPrompt, appendLogSection}) => {${source.slice(start, end)} return null; };`, context);
    const messages = [{ role: 'system', content: 'Original system' }, { role: 'user', content: 'Original stage prompt' }, { role: 'assistant', content: 'Accepted plan' }];
    const queueReservation = {};
    const result = await context.after({ parsed: { value: [
        { functionName: 'useTechnique', intent: 'first', argumentsObject: { intent: 'first', actor: 'Hero' }, techniqueAttemptKey: 'first' },
        { functionName: 'useTechnique', intent: 'second', argumentsObject: { intent: 'second', actor: 'NPC' }, techniqueAttemptKey: 'second' }
    ] }, checkpoint: { parserName: 'player_action_resolution_plan', index: 2 }, messages, queueReservation, withNestedPrompt: callback => callback(), appendLogSection: () => {} });
    assert.deepEqual(events, ['first', 'second']);
    assert.equal(assessments[0].targetHealth, 10);
    assert.equal(assessments[1].targetHealth, 8);
    assert.deepEqual(assessments[0].messages, messages);
    assert.equal(assessments[0].reservation, queueReservation);
    assert.equal(assessments[0].label, 'player_action');
    assert.match(assessments[1].messages.map(message => message.content).join('\n'), /Judge health 10[\s\S]*receipt first health 8/);
    assert.match(result.conversationMessages.map(message => message.content).join('\n'), /receipt first health 8[\s\S]*Judge health 8[\s\S]*receipt second health 6/);
    retained.push(...result.retainedMessages.map(entry => entry.key));
    assert.match(result.conversationMessages.map(message => message.content).join('\n'), /Assess cover at 10[\s\S]*receipt first health 8[\s\S]*Assess cover at 8[\s\S]*receipt second health 6/);
    assert.equal(retained.length, 10);
    assert.equal(new Set(retained).size, 10);
});
