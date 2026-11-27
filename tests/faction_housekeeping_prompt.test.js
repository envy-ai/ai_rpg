const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const nunjucks = require('nunjucks');
const Utils = require('../Utils.js');
const { TinyBrainPromptExtension, TinyBrainPromptRunner } = require('../TinyBrainPromptRunner.js');
const {
    FACTION_HOUSEKEEPING_SECTIONS,
    parseFactionHousekeepingGate,
    parseFactionHousekeepingSection,
    parseFactionHousekeepingProposal,
    buildFactionHousekeepingProposal
} = require('../FactionHousekeepingPrompt.js');

test('gate validates each trigger and derives only activated and missed review scope', () => {
    const gateContext = {
        reviewFactions: [{ id: 'faction_1', firstReview: false, triggers: [
            { id: 'trigger_1', condition: 'Arrive' }, { id: 'trigger_2', condition: 'Approach' },
            { id: 'trigger_3', condition: 'Deliver' }, { id: 'trigger_4', condition: 'Buyer is open', closingCondition: 'Buyer closes' }
        ] }, { id: 'faction_2', firstReview: true, triggers: [] }],
        evidenceReferences: ['passage_1'], freshEvidenceReferences: ['passage_1']
    };
    const row = (id, status, extra = '') => `<trigger><triggerId>${id}</triggerId><status>${status}</status>${extra}</trigger>`;
    const cited = '<references><reference>passage_1</reference></references>';
    const triggers = row('trigger_1', 'activated', cited) + row('trigger_2', 'nearly activated', cited)
        + row('trigger_3', 'not activated') + row('trigger_4', 'missed', cited);
    const faction = `<faction><factionRef>faction_1</factionRef><evidence>The buyer closed after arrival.</evidence><triggers>${triggers}</triggers></faction>`;
    const second = '<faction><factionRef>faction_2</factionRef><evidence>No new involvement is established.</evidence><triggers/></faction>';
    const xml = `<factionHousekeepingGate><factions>${faction}${second}</factions></factionHousekeepingGate>`;
    const scope = parseFactionHousekeepingGate(xml, gateContext).value;
    assert.deepEqual(scope.firstReviewFactionIds, ['faction_2']);
    assert.deepEqual(scope.triggers.map(item => item.triggerId), ['trigger_1', 'trigger_4']);
    assert.equal(scope.hasWork, true);
    for (const invalid of [
        xml.replace(second, ''), xml.replace(second, second + second), xml.replace('trigger_3', 'trigger_unknown'),
        xml.replace('passage_1', 'foreign_source'), xml.replace(row('trigger_4', 'missed', cited), row('trigger_4', 'missed'))
    ]) assert.throws(() => parseFactionHousekeepingGate(invalid, gateContext));
});

test('a timed closure requires missed status and canonical world time as evidence', () => {
    const input = { reviewFactions: [{ id: 'faction_1', firstReview: false, triggers: [{ id: 'faction_trigger_1', condition: 'Visit the buyer', closesAtWorldMinute: 50 }] }], evidenceReferences: ['world_time'], freshEvidenceReferences: [], worldTimeMinutes: 50 };
    const xml = '<factionHousekeepingGate><factions><faction><factionRef>faction_1</factionRef><evidence>The deadline has passed.</evidence><triggers><trigger><triggerId>faction_trigger_1</triggerId><status>missed</status><references><reference>world_time</reference></references></trigger></triggers></faction></factions></factionHousekeepingGate>';
    assert.equal(parseFactionHousekeepingGate(xml, input).value.triggers[0].status, 'missed');
    assert.throws(() => parseFactionHousekeepingGate(xml.replace('missed', 'not activated'), input), /missed|world.time|clos/i);
    assert.throws(() => parseFactionHousekeepingGate(xml.replace('<reference>world_time</reference>', '<reference>other</reference>'), input));
});

function context() {
    return {
        intendedTone: 'Hope amid danger',
        currentSituation: 'A win & a loss <both stand>.',
        objectives: [{ id: 'objective_1', description: 'Open the road.' }],
        threads: [{ id: 'thread_1', description: 'The blocked road.' }],
        factions: [{ id: 'faction_1', description: 'Bridge keepers; tolls fund repairs.' }],
        pendingDevelopments: [{
            reference: 'development_1', threadId: 'thread_1', commitment: 'committed',
            exposure: 'pending', description: 'Repair help is already on its way.'
        }],
        publicPassages: [{ reference: 'passage_1', text: 'The bridge closes at dusk.' }],
        deadlines: [{
            reference: 'deadline_1', threadId: 'thread_1', description: 'Dusk closure.',
            publicPassageReferences: ['passage_1']
        }, {
            reference: 'deadline_2', threadId: 'thread_1', description: 'Private internal clock.',
            publicPassageReferences: []
        }],
        knownFacts: [{ reference: 'fact_1', visibility: 'private', description: 'Help is coming.' }]
    };
}

function render(tinyBrain) {
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(
        path.join(__dirname, '..', 'prompts'), { noCache: true }
    ), { autoescape: false, throwOnUndefined: true });
    env.addExtension('TinyBrainPromptExtension', new TinyBrainPromptExtension());
    const renderState = TinyBrainPromptRunner.createRenderState();
    const templateContext = {
        factionHousekeeping: context(), factionHousekeepingTinyBrain: tinyBrain,
        __tinyBrainState: renderState
    };
    return {
        rendered: env.render('faction-housekeeping.xml.njk', templateContext),
        renderState,
        templateContext,
        env
    };
}

function section(name, entries = '') {
    return `<${name}><assessment>No additional development is needed.</assessment><entries>${entries}</entries></${name}>`;
}

test('both prompt modes begin with the gate before exposing worksheet stages', () => {
    const standard = render(false).rendered;
    const staged = render(true);
    assert.doesNotThrow(() => Utils.parseXmlDocumentStrict(standard, 'text/xml'));
    assert.doesNotThrow(() => Utils.parseXmlDocumentStrict(staged.rendered, 'text/xml'));
    assert.equal(staged.renderState.checkpoints.length, 1);
    assert.equal(staged.renderState.checkpoints[0].parserName, 'faction_housekeeping_gate');
    assert.match(standard, /factionHousekeepingGate/);
    assert.doesNotMatch(standard, /<maxTokens\b/);
});

test('context escapes XML text and keeps public evidence separate from hidden clocks', () => {
    const source = render(false).rendered;
    assert.match(source, /A win &amp; a loss &lt;both stand&gt;\./);
    assert.match(source, /<commitment>committed<\/commitment><exposure>pending<\/exposure>/);
    assert.match(source, /<publicPassageReferences><reference>passage_1<\/reference><\/publicPassageReferences>/);
    assert.match(source, /Private internal clock\.<\/description><publicPassageReferences><\/publicPassageReferences>/);
    assert.match(source, /<visibility>private<\/visibility>/);
});

function plan(factionRef = 'faction_1') {
    return `<factionPlan><factionRef>${factionRef}</factionRef><role>Gatekeeper and ally.</role>`
        + '<plan>Keep the bridge usable for objective_1; repair help is already committed.</plan>'
        + '<nextSteps><step>Expose the arriving repair crew on thread_1 before adding another discretionary development.</step></nextSteps>'
        + '<awarenessConstraints>Await meaningful public context; passage_1 already communicates dusk closure.</awarenessConstraints></factionPlan>';
}

function proposal(plans = plan(), newFactions = '') {
    return `<factionHousekeepingProposal><newFactions>${newFactions}</newFactions>`
        + `<factionPlans>${plans}</factionPlans></factionHousekeepingProposal>`;
}

test('worksheet rejects independent invalid entries together', () => {
    const invalid = section('awareness', '<entry><finding/><recommendation>Wait</recommendation></entry>'
        + '<entry><finding>Observe</finding><recommendation/></entry>');
    assert.throws(() => parseFactionHousekeepingSection(invalid, 'awareness'), error => {
        assert.match(error.message, /finding/);
        assert.match(error.message, /recommendation/);
        assert.ok(error.issues?.length >= 2, error.message);
        return true;
    });
});

test('scoped synthesis accepts activities and rejects out-of-scope changes', () => {
    const scope = { firstReviewFactionIds: ['faction_1'], triggers: [], standingSources: [], hasWork: true };
    const xml = '<factionHousekeepingProposal><newFactions/><triggerDispositions/><activities><activity><factionRef>faction_1</factionRef><basis><factionRef>faction_1</factionRef></basis><condition>The market opens.</condition><role>Ally</role><plan>Offer help</plan><nextSteps><step>Meet the buyer</step></nextSteps><awarenessConstraints>Await public context</awarenessConstraints></activity></activities></factionHousekeepingProposal>';
    const parsed = parseFactionHousekeepingProposal(xml, ['faction_1'], scope);
    assert.equal(parsed.proposal.activities[0].condition, 'The market opens.');
    assert.throws(() => parseFactionHousekeepingProposal(xml.replaceAll('faction_1', 'faction_2'), ['faction_1', 'faction_2'], scope), /basis|scope|eligible/i);
    assert.throws(() => parseFactionHousekeepingProposal(xml.replace('<condition>The market opens.</condition>', ''), ['faction_1'], scope), /condition/i);
});

test('malformed or schema-invalid section throws locally and a corrected response can be accepted', () => {
    const validEntry = '<entry><references><reference>thread_1</reference></references>'
        + '<finding>Existing unseen help already addresses this need.</finding>'
        + '<recommendation>Retain the commitment; propose no equivalent help.</recommendation></entry>';
    assert.doesNotThrow(() => parseFactionHousekeepingSection(section('awareness', validEntry), 'awareness'));
    for (const invalid of [
        '<awareness><assessment>Open',
        section('roles'),
        '<awareness><assessment>OK</assessment><assessment>Duplicate</assessment><entries/></awareness>',
        section('awareness', validEntry.replace('<finding>', '<finding><nested/>')),
        section('awareness', validEntry.replace('thread_1', '')),
        section('awareness').replace('<entries>', '<entries>plain list'),
        section('awareness').replace('<awareness>', '<awareness applied="true">')
    ]) {
        assert.throws(() => parseFactionHousekeepingSection(invalid, 'awareness'));
    }
    assert.equal(parseFactionHousekeepingSection(section('awareness'), 'awareness').value,
        section('awareness'));
    assert.throws(
        () => parseFactionHousekeepingSection('<awareness><entries/></awareness>', 'awareness'),
        /awareness\/assessment is missing\. Add exactly one <assessment> field\./i
    );
    assert.throws(
        () => parseFactionHousekeepingSection('<awareness><assessment>OK</assessment><assessment>Again</assessment><entries/></awareness>', 'awareness'),
        /awareness\/assessment is duplicated\. Keep exactly one <assessment> field\./i
    );
    assert.throws(
        () => parseFactionHousekeepingSection('<awareness><assessment>OK</assessment><bogus/></awareness>', 'awareness'),
        /awareness\/bogus is unexpected\. Remove it; allowed fields are <assessment>, <entries>\./i
    );
});

test('prompt parsing helper remains pure while TinyBrain family is registered', () => {
    const helper = fs.readFileSync(path.join(__dirname, '..', 'FactionHousekeepingPrompt.js'), 'utf8');
    assert.doesNotMatch(helper, /chatCompletion|logPrompt|createFaction|ScheduledEvent|Globals|setInterval/);
    const families = fs.readFileSync(path.join(__dirname, '..', 'TinyBrainPromptFamilies.js'), 'utf8');
    assert.match(families, /faction_housekeeping: '_includes\/faction-housekeeping\.tinybrain\.njk'/);
});

test('optional worksheet lists and proposal sections may be omitted', () => {
    assert.doesNotThrow(() => parseFactionHousekeepingSection('<awareness><assessment>No action.</assessment></awareness>', 'awareness'));
    const scope = { firstReviewFactionIds: ['faction_1'], triggers: [], standingSources: [], hasWork: true };
    assert.deepEqual(parseFactionHousekeepingProposal('<factionHousekeepingProposal/>', ['faction_1'], scope).proposal, { newFactions: [], dispositions: [], activities: [] });
    assert.throws(() => parseFactionHousekeepingProposal('<factionHousekeepingProposal><newFactions/><newFactions/></factionHousekeepingProposal>', ['faction_1'], scope), /newFactions/i);
});
