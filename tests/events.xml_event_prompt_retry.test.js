const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const Events = require('../Events.js');
const { runPromptWithParseRetries } = require('../PromptRetryPolicy.js');

test('standard XML event checks validate and retry before applying outcomes', () => {
    const source = fs.readFileSync(require.resolve('../Events.js'), 'utf8');
    const start = source.indexOf('        let parsedXmlEventsFromRetry = null;');
    const end = source.indexOf('        const promptLaunchStaggerMs =', start);
    const retryBlock = source.slice(start, end);

    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    assert.match(retryBlock, /runPromptWithParseRetries\(\{/);
    assert.match(retryBlock, /resolveConfiguredPromptMaxAttempts\(this\.config\?\.ai/);
    assert.match(retryBlock, /parse:\s*\(response\)\s*=>\s*this\._parseXmlEventCheckResponse/);
    assert.match(retryBlock, /requireFinalStateTags:\s*true/);
    assert.match(retryBlock, /preserving every valid event/);
    assert.match(retryBlock, /Include exactly one <inCombat> and one <anyQuestObjectivesCompleted>/);
    assert.match(retryBlock, /Event-check response attempt/);
});

test('event XML correction retains a true quest signal after malformed tracker XML', async () => {
    const responses = [
        `<events>
  <anyQuestObjectivesCompleted><value>true</value></anyQuestObjectivesCompleted>
  <inCombat><value>false</value></inCombat>
  <trackerUpdates><trackerUpdate><action>add</newValue></trackerUpdate></trackerUpdates>
</events>`,
        `<events>
  <anyQuestObjectivesCompleted><value>true</value></anyQuestObjectivesCompleted>
  <inCombat><value>false</value></inCombat>
</events>`
    ];
    let completionCalls = 0;
    let retryMessages = null;

    const result = await runPromptWithParseRetries({
        messages: [
            { role: 'system', content: 'system' },
            { role: 'user', content: 'events' }
        ],
        maxAttempts: 2,
        complete: ({ messages }) => {
            retryMessages = messages;
            const response = responses[completionCalls];
            completionCalls += 1;
            return response;
        },
        parse: response => Events._parseXmlEventCheckResponse(response, {
            requireFinalStateTags: true
        }),
        buildRetryInstruction: error => `Correct this XML: ${error.message}`
    });

    assert.equal(result.attempts, 2);
    assert.equal(completionCalls, 2);
    assert.equal(result.value.structured.parsed.any_quest_objectives_completed, true);
    assert.match(retryMessages.at(-1).content, /Opening and ending tag mismatch/);
});

test('standard event correction retries banned new name before accepting linked item references', async () => {
    const old = Events._deps; let calls = 0; const messagesSeen = [];
    Events._deps = { ...old, getSlopWordList: () => ['iridescent'], findThingByName: () => null,
        getSlopWordsFromName: (name, words) => name.toLowerCase().split(/[^a-z0-9']+/).filter(word => words.has(word)) };
    const bad = '<events><itemAppear><fullItemName>Iridescent Violet Gel-like Residue</fullItemName><quantity>1</quantity><description>A violet film.</description></itemAppear><pickUpItem><actorName>Exis</actorName><fullItemName>Iridescent Violet Gel-like Residue</fullItemName><quantity>1</quantity></pickUpItem><inCombat><value>false</value></inCombat><anyQuestObjectivesCompleted><value>false</value></anyQuestObjectivesCompleted></events>';
    const good = bad.replaceAll('Iridescent Violet Gel-like Residue', 'Violet Gel-like Residue');
    try {
        const result = await runPromptWithParseRetries({ messages: [{role:'system',content:'stable base prefix'},{role:'user',content:'extract events'}], maxAttempts:2,
            complete: ({messages}) => { messagesSeen.push(messages); return ++calls === 1 ? bad : good; },
            parse: response => Events._parseXmlEventCheckResponse(response, {requireFinalStateTags:true}),
            buildRetryInstruction: error => `Correct the event: ${error.message}` });
        assert.equal(calls, 2); assert.equal(result.value.structured.parsed.item_appear[0].name, 'Violet Gel-like Residue');
        assert.match(messagesSeen[1].at(-1).content, /itemAppear\/fullItemName/); assert.match(messagesSeen[1].at(-1).content, /linked.*reference/i);
        assert.equal(messagesSeen[1][0].content, messagesSeen[0][0].content);
        assert.match(good, /pickUpItem><actorName>Exis<\/actorName><fullItemName>Violet Gel-like Residue/);
    } finally { Events._deps = old; }
});
