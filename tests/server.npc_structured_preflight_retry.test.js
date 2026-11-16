const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const Player = require('../Player.js');
const IdGenerator = require('../IdGenerator.js');
const Utils = require('../Utils.js');
const StatusEffect = require('../StatusEffect.js');
const { runPromptWithParseRetries, resolveConfiguredPromptMaxAttempts } = require('../PromptRetryPolicy.js');
const { withResponseRetryFeedback } = require('../XmlRetryFeedback.js');

const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');

function extractFunction(name) {
    let start = source.indexOf(`async function ${name}(`);
    if (start < 0) start = source.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Expected production function ${name} to exist.`);
    const paramsStart = source.indexOf('(', start);
    let paramsDepth = 0;
    let paramsEnd = -1;
    for (let index = paramsStart; index < source.length; index += 1) {
        if (source[index] === '(') paramsDepth += 1;
        if (source[index] === ')') {
            paramsDepth -= 1;
            if (paramsDepth === 0) {
                paramsEnd = index;
                break;
            }
        }
    }
    assert.ok(paramsEnd >= 0, `Expected ${name} parameters to close.`);
    const bodyStart = source.indexOf('{', paramsEnd);
    let depth = 0;
    for (let index = bodyStart; index < source.length; index += 1) {
        if (source[index] === '{') depth += 1;
        if (source[index] === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    throw new Error(`Unable to find the end of ${name}.`);
}

function buildAbilityXml(abilities, { skill = '' } = {}) {
    const abilityXml = abilities.map(name => `<ability><name>${name}</name><description>${name} description</description><shortDescription>${name} short</shortDescription><type>Passive</type><level>2</level></ability>`).join('');
    const skillXml = skill ? `<skills><skill><name>${skill}</name><points>1</points></skill></skills>` : '';
    return `<npcs><npc><name>Rook</name><abilities>${abilityXml}</abilities>${skillXml}</npc></npcs>`;
}

function runFunctions(functionNames, context, expression) {
    if (!context.Globals) context.Globals = { contextPublicationReady: false,
        runContextGeneration: callback => callback(), registerContextGeneratedEntity() {}, markContextGenerationFailure() {} };
    vm.createContext(context);
    vm.runInContext(`${functionNames.map(extractFunction).join('\n')}\n${expression}`, context);
    return context;
}

test('NPC generation preflights faction and need-bar candidates within the bounded parse correction conversation', { concurrency: false }, async () => {
    const beforePlayerIds = IdGenerator.snapshotCounters().char || 0;
    const beforePlayerCount = Player.getAll().length;
    const responses = [
        '<npcs><npc><name>Rook</name><faction></faction></npc></npcs>',
        '<npcs><npc><name>Rook</name><faction>None</faction><startingNeeds><needBar><id>unknown_test_bar</id><startingLevel>40%</startingLevel></needBar></startingNeeds></npc></npcs>',
        '<npcs><npc><name>Rook</name><faction>None</faction></npc></npcs>'
    ];
    const requestMessages = [];
    const playerConstructionInputs = [];

    const parseNpcCandidateResponse = xml => {
        const doc = Utils.parseXmlDocumentStrict(xml, 'text/xml');
        const node = doc.getElementsByTagName('npc')[0];
        const text = tag => node.getElementsByTagName(tag)[0]?.textContent?.trim() || '';
        const needNode = node.getElementsByTagName('needBar')[0];
        const needBars = needNode ? [{
            id: needNode.getElementsByTagName('id')[0]?.textContent?.trim() || '',
            percentage: needNode.getElementsByTagName('startingLevel')[0]?.textContent?.replace('%', '').trim() || ''
        }] : null;
        const npc = { name: text('name'), faction: text('faction'), needBars };
        playerConstructionInputs.push(npc);
        return { npcs: [npc] };
    };

    const context = runFunctions([
        'resolveFactionNameToId',
        'resolveGeneratedNpcStartingNeedBars',
        'validateGeneratedNpcConstructionCandidates',
        'runNpcGenerationPromptWithParseRetries'
    ], {
        console: { warn() {}, log() {} },
        Utils,
        Player,
        StatusEffect,
        Faction: { getByName: () => null },
        factions: new Map(),
        normalizeFactionNameForLookup: value => String(value || '').trim().toLowerCase(),
        getRegisteredPlayerEntityFields: () => [],
        getPlayerExtensionFieldInputsFromSource: () => ({}),
        PromptFailureReporter: {
            run: (_options, callback) => callback(),
            validationRetry() {}
        },
        resolveConfiguredPromptMaxAttempts: () => 3,
        config: { ai: { retryAttempts: 2 } },
        runPromptWithParseRetries,
        runGenerationPromptCompletion: async ({ requestOptions }) => {
            requestMessages.push(requestOptions.messages.map(message => ({ ...message })));
            assert.equal(Player.getAll().length, beforePlayerCount);
            assert.equal(IdGenerator.snapshotCounters().char || 0, beforePlayerIds,
                'invalid NPC candidates do not allocate Player IDs before correction');
            return responses.shift();
        },
        LLMClient: {
            resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 2 } }),
            logPrompt: () => '/tmp/npc-preflight-validation.log'
        },
        formatGenerationPromptMessageForLog: message => String(message.content || ''),
        parseResponse: parseNpcCandidateResponse
    }, 'this.runNpcGenerationPromptWithParseRetries = runNpcGenerationPromptWithParseRetries;');

    const result = await context.runNpcGenerationPromptWithParseRetries({
        messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'generate NPC' }],
        metadataLabel: 'location_npc_generation',
        responseRootTag: 'npcs',
        responseLabel: 'Location NPC generation',
        systemPrompt: 'system',
        parseResponse: context.parseResponse
    });

    assert.equal(result.attempts, 3);
    assert.equal(playerConstructionInputs.length, 3);
    assert.match(requestMessages[1].at(-1).content, /NPC faction for "Rook" is required/);
    assert.match(requestMessages[2].at(-1).content, /Unknown generated NPC starting need bar "unknown_test_bar"/);
    assert.equal(result.value.npcs[0].name, 'Rook');
    assert.deepEqual(JSON.parse(JSON.stringify(result.conversationMessages)), [...requestMessages.at(-1), { role: 'assistant', content: result.response }]);
    assert.match(result.conversationMessages.map(message => message.content).join('\n'), /Unknown generated NPC starting need bar/);
    assert.equal(Player.getAll().length, beforePlayerCount);
    assert.equal(IdGenerator.snapshotCounters().char || 0, beforePlayerIds,
        'the retry helper returns a detached candidate; actor construction remains downstream of acceptance');
});

test('player ability options retry uniqueness and preserve partial accepted choices for the remaining count', { concurrency: false }, async () => {
    const retryCalls = [];
    const responses = [
        '<npcs><npc><name>Rook</name><abilities>',
        '<wrong><item>',
        buildAbilityXml(['Quick Step', 'quick step']),
        buildAbilityXml(['Quick Step']),
        buildAbilityXml(['Quick Step', 'Braced Guard']) + '\nDONE'
    ];
    const context = runFunctions([
        'normalizeAbilityNameForLookup',
        'getCharacterDeclinedAbilityNames',
        'ensureUniqueAbilityNames',
        'resolveAssignmentEntry',
        'parseNpcAbilityAssignments',
        'parseLevelUpAbilityResponse',
        'generatePlayerAbilityOptionsForLevel'
    ], {
        Utils,
        withResponseRetryFeedback,
        IdGenerator,
        normalizeActorNameForComparison: value => String(value || '').trim().toLowerCase(),
        config: { ai: { retryAttempts: 4 } },
        playerAbilitySelectionPromises: new Map(),
        PromptFailureReporter: {
            run: (_options, callback) => callback(),
            validationRetry() {}
        },
        PromptAuditLog: {
            runPrompt: (_options, callback) => callback(),
            runStage: (_options, callback) => callback(),
            setAttempt() {},
            recordFailure() {},
            acceptStage() {}
        },
        resolveConfiguredPromptMaxAttempts: () => 5,
        LLMClient: {
            resolveEffectiveAiConfiguration: () => ({ aiConfig: { retryAttempts: 4 } }),
            logPrompt() {}
        },
        requestLevelUpAbilityAssignmentsForCharacter: async request => {
            retryCalls.push(request);
            return {
                trimmedName: 'Rook',
                messages: [{ role: 'system', content: 'system' }, ...request.retryFeedback],
                response: responses.shift()
            };
        }
    }, 'this.generatePlayerAbilityOptionsForLevel = generatePlayerAbilityOptionsForLevel;');

    const options = await context.generatePlayerAbilityOptionsForLevel({
        id: 'char_ability_option_retry',
        name: 'Rook',
        isNPC: false,
        getDeclinedAbilityNames: () => []
    }, { targetLevel: 2, optionsToGenerate: 2 });

    assert.deepEqual(JSON.parse(JSON.stringify(options.map(option => option.name))), ['Quick Step', 'Braced Guard']);
    assert.deepEqual(JSON.parse(JSON.stringify(options.map(option => option.id))), ['ability_quick_step', 'ability_braced_guard']);
    assert.equal(retryCalls.length, 5);
    assert.match(retryCalls[1].retryFeedback.at(-1).content, /unclosed xml tag\(s\)/i);
    assert.equal((retryCalls[1].retryFeedback.at(-1).content.match(/\bDONE\b/g) || []).length, 1);
    assert.doesNotMatch(retryCalls[2].retryFeedback.at(-1).content, /\bDONE\b/, 'wrong root does not receive an unclosed expected-root cue');
    assert.match(retryCalls[3].retryFeedback.at(-1).content, /Duplicate ability "quick step"/);
    assert.doesNotMatch(retryCalls[3].retryFeedback.at(-1).content, /\bDONE\b/);
    assert.match(retryCalls[4].retryFeedback.at(-1).content, /accepted 1\. Generate 1 additional choices for level 2/);
    assert.match(retryCalls[4].retryFeedback.at(-1).content, /using new names absent from excludedAbilityNames and declinedAbilities/);
    assert.equal(retryCalls[4].extraTemplateFields.playerAbilitySelection.optionsToGenerate, 1);
    assert.ok(retryCalls[4].extraTemplateFields.playerAbilitySelection.excludedAbilityNames.includes('quick step'));
});

test('NPC level-up corrections reject unclosed XML and unknown progression targets before applying either mutation', { concurrency: false }, async () => {
    const retryCalls = [];
    const operations = [];
    const responses = [
        '<npcs><npc><name>Rook</name><abilities>',
        buildAbilityXml(['Quick Step', 'Clear Signal'], { skill: 'Unknown Skill' }),
        buildAbilityXml(['Quick Step', 'Clear Signal'], { skill: 'Stealth' }) + '\nDONE'
    ];
    const currentAbilities = [{ name: 'Existing Guard', description: 'Existing.', shortDescription: 'Existing', type: 'Passive', level: 1 }];
    const character = {
        id: 'char_npc_levelup_validation',
        name: 'Rook',
        isNPC: true,
        level: 2,
        getAbilities: () => currentAbilities.map(ability => ({ ...ability })),
        getAttributeNames: () => ['Agility'],
        getSkills: () => new Map([['Stealth', {}]]),
        setAbilities(next) {
            operations.push('setAbilities');
            currentAbilities.splice(0, currentAbilities.length, ...next.map(ability => ({ ...ability, id: ability.id || `ability-${ability.name}` })));
        }
    };
    const context = runFunctions([
        'normalizeAbilityNameForLookup',
        'ensureUniqueAbilityNames',
        'sortAbilitiesByLevelAndName',
        'resolveAssignmentEntry',
        'parseNpcAbilityAssignments',
        'parseNpcSkillAssignments',
        'parseLevelUpAbilityResponse',
        'parseNpcLevelUpAbilityRows',
        'assertNpcLevelUpPointFields',
        'generateLevelUpAbilitiesForCharacter'
    ], {
        Utils,
        withResponseRetryFeedback,
        Player: { getAvailableSkills: () => new Map([['Stealth', {}]]) },
        buildAttributePriorityLookup: () => new Map([['agility', 'Agility']]),
        getPointPoolFormulaRuntime: () => ({ normalizeVariableKey: value => String(value || '').trim().toLowerCase() }),
        normalizePriorityValue: value => Math.max(1, Math.min(3, Number.parseInt(value, 10) || 1)),
        normalizeActorNameForComparison: value => String(value || '').trim().toLowerCase(),
        config: { ai: { retryAttempts: 2 } },
        resolveConfiguredPromptMaxAttempts,
        buildLevelUpAbilityPromptRequest: async () => ({ priorLevel: 1, currentLevel: 2, messages: [{ role:'system', content:'stable context' }] }),
        levelUpAbilityPromises: new Map(),
        PromptFailureReporter: {
            run: (_options, callback) => callback(),
            validationRetry() {}
        },
        PromptAuditLog: {
            runPrompt: (_options, callback) => callback(),
            runStage: (_options, callback) => callback(),
            setAttempt() {},
            recordFailure() {},
            acceptStage() {}
        },
        LLMClient: { logPrompt() {}, resolveEffectiveAiConfiguration: () => ({aiConfig:{retryAttempts:2}}) },
        requestLevelUpAbilityAssignmentsForCharacter: async request => {
            retryCalls.push(request);
            return {
                trimmedName: 'Rook',
                priorLevel: 1,
                currentLevel: 2,
                messages: [{ role: 'system', content: 'system' }, ...request.retryFeedback],
                response: responses.shift()
            };
        },
        getCharacterAbilities: characterValue => characterValue.getAbilities(),
        applyNpcLevelUpProgressionAllocations: () => operations.push('progression'),
        authorNewAbilityAttachments: async () => operations.push('authorAttachments'),
        getActiveSettingSnapshot: () => ({}),
        console: { log() {}, warn() {}, debug() {} }
    }, 'this.generateLevelUpAbilitiesForCharacter = generateLevelUpAbilitiesForCharacter;');

    await context.generateLevelUpAbilitiesForCharacter(character, {
        previousLevel: 1,
        newLevel: 2,
        requireAbilityAddition: true
    });

    assert.equal(retryCalls.length, 3);
    assert.match(retryCalls[1].retryFeedback.at(-1).content, /unclosed xml tag\(s\)/i);
    assert.equal((retryCalls[1].retryFeedback.at(-1).content.match(/\bDONE\b/g) || []).length, 1);
    assert.match(retryCalls[2].retryFeedback.at(-1).content, /Unknown level-up skill "Unknown Skill"/);
    assert.doesNotMatch(retryCalls[2].retryFeedback.at(-1).content, /\bDONE\b/);
    assert.deepEqual(operations, ['setAbilities', 'authorAttachments', 'progression'], 'accepted abilities and progression apply once, after validation');
    assert.deepEqual(currentAbilities.map(ability => ability.name).sort(), ['Clear Signal', 'Existing Guard', 'Quick Step']);
});

function levelUpRetryHarness(responses, { previousLevel = 1, newLevel = 2 } = {}) {
    const retryCalls = [], operations = [], attachments = []; let preparedCount = 0;
    const currentAbilities = ['Packet Snippet Extraction', 'Signal Echo Mapping'].map(name => ({name,description:'Existing.',shortDescription:'Existing',type:'Passive',level:1}));
    const character = { id:'char_static_hiss', name:'Static_Hiss', isNPC:true, level:newLevel,
        getAbilities: () => currentAbilities.map(value => ({...value})), getAttributeNames: () => ['Agility'], getSkills: () => new Map([['Stealth', {}]]),
        setAbilities(next) { operations.push('setAbilities'); currentAbilities.splice(0, currentAbilities.length, ...next.map(value => ({...value,id:value.id || `ability-${value.name}`}))); } };
    const context = runFunctions(['normalizeAbilityNameForLookup','ensureUniqueAbilityNames','sortAbilitiesByLevelAndName','resolveAssignmentEntry',
        'parseNpcAbilityAssignments','parseNpcSkillAssignments','parseLevelUpAbilityResponse','parseNpcLevelUpAbilityRows','assertNpcLevelUpPointFields','generateLevelUpAbilitiesForCharacter'], {
        Utils, withResponseRetryFeedback, Player:{getAvailableSkills:()=>new Map([['Stealth',{}]])},
        buildAttributePriorityLookup:()=>new Map([['agility','Agility']]), getPointPoolFormulaRuntime:()=>({normalizeVariableKey:value=>String(value||'').trim().toLowerCase()}),
        normalizePriorityValue:value=>Number.parseInt(value,10)||1, normalizeActorNameForComparison:value=>String(value||'').trim().toLowerCase(),
        config:{ai:{retryAttempts:2}},resolveConfiguredPromptMaxAttempts, buildLevelUpAbilityPromptRequest:async()=>{ preparedCount++; return {priorLevel:previousLevel,currentLevel:newLevel,messages:[{role:'system',content:'stable context'}]}; },levelUpAbilityPromises:new Map(),
        PromptFailureReporter:{run:(_options,callback)=>callback(),validationRetry(){}},
        PromptAuditLog:{runPrompt:(_options,callback)=>callback(),runStage:(_options,callback)=>callback(),setAttempt(){},recordFailure(){},acceptStage(){}},
        LLMClient:{logPrompt(){},resolveEffectiveAiConfiguration:()=>({aiConfig:{retryAttempts:2}})}, requestLevelUpAbilityAssignmentsForCharacter:async request=>{
            retryCalls.push(request); assert.equal(request.xmlSchema, 'npc-levelup-abilities.schema.xml'); assert.deepEqual(operations, [], 'no progression or attachment before acceptance');
            const response = responses.shift(); assert.notEqual(response, undefined, 'unexpected extra completion');
            return {trimmedName:'Static_Hiss',priorLevel:previousLevel,currentLevel:newLevel,messages:[{role:'system',content:'stable context'},...request.retryFeedback],response};
        }, getCharacterAbilities:value=>value.getAbilities(), applyNpcLevelUpProgressionAllocations:()=>operations.push('progression'),
        authorNewAbilityAttachments:async value=>{operations.push('authorAttachments');attachments.push(value.abilityIds);},getActiveSettingSnapshot:()=>({}),
        console:{log(){},warn(){},debug(){}}
    }, 'this.generateLevelUpAbilitiesForCharacter = generateLevelUpAbilitiesForCharacter;');
    const xml = (names, options = {}) => buildAbilityXml(names, options).replace('<name>Rook</name>', '<name>Static_Hiss</name>');
    return {character,currentAbilities,retryCalls,operations,attachments,xml,get preparedCount() { return preparedCount; },generate:()=>context.generateLevelUpAbilitiesForCharacter(character,{previousLevel,newLevel,requireAbilityAddition:true})};
}

test('NPC level-up corrects logged owned abilities into new distinct abilities before one mutation', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['Packet Snippet Extraction','Signal Echo Mapping']), h.xml(['New Beacon','Resonance Veil'],{skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length, 2);
    assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /Packet Snippet Extraction/i);
    assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /Signal Echo Mapping/i);
    assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /new|replace/i);
    assert.deepEqual(h.currentAbilities.map(a=>a.name).sort(), ['New Beacon','Packet Snippet Extraction','Resonance Veil','Signal Echo Mapping']);
    assert.deepEqual(h.operations, ['setAbilities','authorAttachments','progression']); assert.equal(h.attachments.length,1); assert.equal(h.attachments[0].length,2);
});

test('NPC level-up retains a valid new card across correction and ignores its echo', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New Beacon','Packet Snippet Extraction']), h.xml(['New Beacon','Resonance Veil'],{skill:'Stealth'}).replace('<ability><name>New Beacon</name><description>New Beacon description</description><shortDescription>New Beacon short</shortDescription><type>Passive</type><level>2</level></ability>', '<ability><name>New Beacon</name></ability>'));
    await h.generate();
    assert.equal(h.retryCalls.length,2);
    assert.equal(h.preparedCount, 1); assert.strictEqual(h.retryCalls[0].preparedRequest, h.retryCalls[1].preparedRequest);
    assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /Packet Snippet Extraction/i);
    assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /(?:1|one).*new|(?:1|one).*replacement/i);
    assert.equal(h.currentAbilities.filter(a=>a.name==='New Beacon').length,1);
    assert.equal(h.currentAbilities.filter(a=>a.name==='Resonance Veil').length,1);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']); assert.equal(h.attachments[0].length,2);
});

test('NPC level-up replaces an owned row even when other new rows meet the minimum', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New Beacon','Resonance Veil','Packet Snippet Extraction']), h.xml(['Third Innovation'],{skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length, 2);
    for (const name of ['New Beacon','Resonance Veil','Third Innovation']) assert.equal(h.currentAbilities.filter(a=>a.name===name).length,1);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']); assert.equal(h.attachments[0].length,3);
});

test('NPC level-up exhaustion preserves original abilities and reports the last validation error', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses), before = structuredClone(h.currentAbilities);
    responses.push(h.xml(['Packet Snippet Extraction','Signal Echo Mapping']), h.xml(['Packet Snippet Extraction','Signal Echo Mapping']), h.xml(['Packet Snippet Extraction','Signal Echo Mapping']));
    await assert.rejects(h.generate(), /Packet Snippet Extraction|Signal Echo Mapping/i);
    assert.deepEqual(h.currentAbilities,before); assert.deepEqual(h.operations,[]); assert.equal(h.attachments.length,0);
});


test('multi-level NPC gain fills each gained level rather than placing every ability at the latest level', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses, {previousLevel:1,newLevel:3});
    responses.push(h.xml(['Third One','Third Two','Third Three','Third Four']).replaceAll('<level>2</level>','<level>3</level>'),
        h.xml(['Second One','Second Two'],{skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length,2);
    assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /level.?2/i);
    assert.equal(h.currentAbilities.filter(a=>a.level===2).length,2);
    assert.equal(h.currentAbilities.filter(a=>a.level===3).length,4);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
});

test('NPC level-up named schema accepts ability and progression fields plus accepted name-only echoes', () => {
    const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const xml = '<npcs><npc><name>Static_Hiss</name><skills><skill><name>Stealth</name><points>1</points></skill></skills><attributes><attribute><name>Agility</name><points>1</points></attribute></attributes><abilities><ability><name>Earlier Accepted</name></ability><ability><name>New Beacon</name><description>New beacon.</description><type>Passive</type><level>2</level><shortDescription>A beacon.</shortDescription></ability></abilities></npc></npcs>';
    const guard = new XmlClosingTagGuard({ schema: loadXmlGenerationSchema('npc-levelup-abilities.schema.xml') });
    assert.equal(guard.inspect(xml), null);
    assert.ok(new XmlClosingTagGuard({ schema: loadXmlGenerationSchema('npc-abilities.schema.xml') }).inspect(xml), 'generic initial NPC schema stays separate');
});

test('wrong actor and malformed point values are corrected before any NPC mutation', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New Beacon','Resonance Veil']).replace('<name>Static_Hiss</name>', '<name>Other Actor</name>'),
        h.xml(['New Beacon','Resonance Veil'],{skill:'Stealth'}).replace('<points>1</points>', '<points>not-a-number</points>'),
        h.xml(['New Beacon','Resonance Veil'],{skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length,3); assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /exact character/i);
    assert.match(h.retryCalls[2].retryFeedback.at(-1).content, /points/i);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
});

test('a too-high ability level is corrected without losing independently valid new rows', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New Beacon','Too High']).replace('<name>Too High</name><description>Too High description</description><shortDescription>Too High short</shortDescription><type>Passive</type><level>2</level>', '<name>Too High</name><description>Too High description</description><shortDescription>Too High short</shortDescription><type>Passive</type><level>9</level>'),
        h.xml(['Resonance Veil'],{skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length,2); assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /level/i);
    assert.equal(h.currentAbilities.filter(a=>a.name==='New Beacon').length,1); assert.equal(h.currentAbilities.filter(a=>a.name==='Resonance Veil').length,1);
    assert.equal(h.currentAbilities.some(a=>a.name==='Too High'),false); assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
});

test('duplicate echoes within the first NPC response do not inflate the new-ability target', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New Beacon','New Beacon','Resonance Veil'], {skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length,1); assert.equal(h.currentAbilities.filter(a=>a.name==='New Beacon').length,1);
    assert.equal(h.currentAbilities.filter(a=>a.name==='Resonance Veil').length,1);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
});

test('more than four new abilities at a gained level is rejected instead of silently capped', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New One','New Two','New Three','New Four','New Five']), h.xml(['New One','New Two'],{skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length,2); assert.match(h.retryCalls[1].retryFeedback.at(-1).content, /(?:four|4)/i);
    assert.equal(h.currentAbilities.filter(a=>a.name.startsWith('New ')).length,2);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
});

test('retained valid progression survives a retry containing only replacement ability rows', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['New Beacon','Packet Snippet Extraction'], {skill:'Stealth'}), h.xml(['Resonance Veil']));
    await h.generate();
    assert.equal(h.retryCalls.length,2); assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
    assert.equal(h.currentAbilities.filter(a=>['New Beacon','Resonance Veil'].includes(a.name)).length,2);
});

test('an overfull correction remains rejected and does not stage its rows', {concurrency:false}, async () => {
    const responses = [], h = levelUpRetryHarness(responses);
    responses.push(h.xml(['Packet Snippet Extraction','Signal Echo Mapping']),
        h.xml(['New One','New Two','New Three','New Four','New Five']), h.xml(['Final One','Final Two'], {skill:'Stealth'}));
    await h.generate();
    assert.equal(h.retryCalls.length,3); assert.match(h.retryCalls[2].retryFeedback.at(-1).content, /(?:four|4)/i);
    assert.equal(h.currentAbilities.filter(a=>a.name.startsWith('New ')).length,0);
    assert.equal(h.currentAbilities.filter(a=>a.name.startsWith('Final ')).length,2);
    assert.deepEqual(h.operations,['setAbilities','authorAttachments','progression']);
});
