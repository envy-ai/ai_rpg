const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const start = source.indexOf('function scrubGeneratedBrackets(');
const end = source.indexOf('\nGlobals.scrubGeneratedBrackets =', start);
assert.ok(start >= 0 && end > start);
const { filterModelThinkTags } = require('../ModelThinkTags.js');
const scrub = vm.runInNewContext(`${source.slice(start, end)}\nscrubGeneratedBrackets`, { filterModelThinkTags });

test('history scrubbing preserves visible prose and hidden envelope around an orphan think closing tag', () => {
    const input = 'Visible prose.<hidden><![CDATA[first note\n</think>\nsecond note]]></hidden>';
    assert.equal(scrub(input), 'Visible prose.<hidden><![CDATA[first note\n\nsecond note]]></hidden>');
    assert.equal(scrub('<think>private reasoning</think> Visible prose.'), 'Visible prose.');
});
