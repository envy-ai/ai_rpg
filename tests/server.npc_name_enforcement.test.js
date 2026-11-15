const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');

function loadNameEnforcement() {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function enforceBannedNpcNameForPlayer(');
    const end = source.indexOf('\n// Redundant', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate NPC name enforcement helper in server.js');
    }

    const context = {
        console,
        collected: false,
        getNpcNameBlockedWords() {
            return ['crimson'];
        },
        isNpcNameAllowed(name) {
            return !String(name || '').toLowerCase().includes('crimson');
        },
        hasConfiguredAiBackend() {
            return true;
        },
        Player: {
            getAll() {
                return [];
            }
        },
        summarizeNpcForNameRegen() {
            return null;
        },
        async enforceBannedNpcNames({ npcDataList }) {
            assert.equal(npcDataList.length, 1);
            return [{
                ...npcDataList[0],
                name: 'Red Scar Flanker',
                shortDescription: 'Renamed after blocked-word enforcement.',
                description: 'A renamed raider.'
            }];
        }
    };
    context.collectNpcSummariesForNameEnforcement = () => {
        context.collected = true;
        return [{ name: 'Existing Dockhand', shortDescription: 'A known NPC.' }];
    };
    vm.createContext(context);
    vm.runInContext(
        `${source.slice(start, end)}\nthis.enforceBannedNpcNameForPlayer = enforceBannedNpcNameForPlayer;`,
        context
    );
    return context;
}

test('single NPC name enforcement can collect summaries when generated name is blocked', async () => {
    const context = loadNameEnforcement();
    const npc = {
        id: 'char_test',
        name: 'Crimson Scar Flanker',
        shortDescription: 'A blocked-name test NPC.',
        description: 'A test NPC with a blocked generated name.',
        class: 'Raider',
        race: 'Rat Girl',
        isNPC: true,
        setName(name) {
            this.name = name;
        }
    };

    const result = await context.enforceBannedNpcNameForPlayer({
        npc,
        location: { id: 'loc_test' },
        region: { id: 'region_test' },
        existingNames: new Set()
    });

    assert.equal(result, npc);
    assert.equal(context.collected, true);
    assert.equal(npc.name, 'Red Scar Flanker');
    assert.equal(npc.shortDescription, 'Renamed after blocked-word enforcement.');
    assert.equal(npc.description, 'A renamed raider.');
});

test('name repair appends its task to the accepted generation transcript', async () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function enforceBannedNpcNames(');
    const end = source.indexOf('\n// Final validation - fall back', start);
    assert.ok(start >= 0 && end > start);
    const SanitizedStringSet = require('../SanitizedStringSet.js');
    const captured = [];
    const npc = { name: 'Bad Name', description: 'Bad Name keeps watch.' };
    const context = { SanitizedStringSet, getNpcNameBlockedWords: () => ['bad'], getBannedNpcRegexes: () => [],
        npcNameContainsBannedWord: name => name.includes('bad'), hasNameCollisionWithReservedSet: () => false,
        buildReservedActorNameSet: () => new SanitizedStringSet(), Player: { getByNames: () => [] },
        renderNpcNameRegenPrompt: () => 'Choose an allowed replacement.',
        PromptFailureReporter: { run: (_options, callback) => callback() },
        runPromptWithParseRetries: async options => { await options.complete({ messages: options.messages }); return { value: [{ npc, name: 'Good Name', entry: {} }] }; },
        LLMClient: { chatCompletion: async options => { captured.push(options); return '<npcs/>'; } },
        console: { log() {}, warn() {}, trace() {} }, Array, Set, String
    };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.enforce = enforceBannedNpcNames;`, context);
    const transcript = [{ role: 'system', content: 'Shared NPC context' }, { role: 'user', content: 'Correct invalid profile' }, { role: 'assistant', content: 'Accepted NPC profile' }];
    await context.enforce({ npcDataList: [npc], existingNames: new SanitizedStringSet(), conversationMessages: transcript });
    assert.deepEqual(JSON.parse(JSON.stringify(captured[0].messages)), [...transcript, { role: 'user', content: 'Choose an allowed replacement.' }]);
    assert.equal(captured[0].xmlSchema, 'npc-names.schema.xml');
    assert.equal(npc.name, 'Good Name');
});
