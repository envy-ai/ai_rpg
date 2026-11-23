'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const ItemReuseService = require('../ItemReuseService.js');
const { parseItemFamilyMatches } = require('../ItemFamilyMatch.js');

const rarities = Thing.getAllRarityDefinitions().slice(0, 2);
const family = name => ({ name, minimumRarity: rarities[0].key, maximumRarity: rarities[1].key,
    variants: rarities.map(({key}) => ({ name, rarity: key, itemOrScenery: 'item', description: `A useful ${name}.`,
        shortDescription: 'Useful equipment', attributeBonuses: [], value: 0, weight: 1 })) });
const makeService = matchFamilies => new ItemReuseService({ rarityDefinitions: rarities, matchFamilies,
    authorFamily: async ({name}) => family(name) });
const request = (name, extra = {}) => ({ name, rarity: rarities[0].key, count: 1, ...extra });
test.beforeEach(() => Thing.clear());
test.afterEach(() => Thing.clear());

async function seed(name) {
    const session = makeService(async () => { throw new Error('unexpected judge'); }).createSession();
    await session.resolve(request(name));
    return session.commit()[0];
}

test('free exact-name proposals reach the judge; a distinct design gets a new name', async () => {
    const original = await seed('Sealant Foam');
    let judged = 0;
    const session = makeService(async ({requests}) => {
        judged++;
        assert.equal(requests[0].proposal.name, 'Sealant Foam');
        assert.ok(requests[0].candidates.some(candidate => candidate.family.id === original.id));
        return [{ familyReference: null, newName: 'Conductive Sealant Foam' }];
    }).createSession();
    const item = await session.resolve(request('Sealant Foam', {designIntent: 'Conductive foam for electrical repair'}));
    assert.equal(judged, 1);
    assert.equal(item.name, 'Conductive Sealant Foam');
    assert.equal(item.itemReuseProposalName, 'Sealant Foam');
    session.commit();
    assert.equal(ItemCatalogue.getFamilies().length, 2);
});

test('explicit identity skips the judge, treats prose as guidance and enforces mechanical constraints', async () => {
    const original = await seed('Sealant Foam');
    const session = makeService(async () => { throw new Error('identity must not invoke judge'); }).createSession();
    const item = await session.resolve(request('Sealant Foam', { familyId: original.id,
        seed: { description: 'A differently worded quest reward.', value: 0 } }));
    assert.equal(item.name, original.name);
    await assert.rejects(session.resolve(request('Sealant Foam', { familyId: original.id, seed: { value: 42 } })), /value.*conflict/i);
    assert.equal(ItemCatalogue.getFamilyById(original.id).variants[0].value, 0);
});

test('semantic reuse maps proposal to canonical name while retaining per-row counts', async () => {
    const original = await seed('Sealant Foam');
    const session = makeService(async ({requests}) => requests.map(({candidates}) => ({
        familyReference: candidates.find(candidate => candidate.family.id === original.id).reference
    }))).createSession();
    const items = await session.resolveBatch([
        request('Foam Sealant', { count: 2, designIntent: 'A sealant foam' }),
        request('Sealant Foam', { count: 3, designIntent: 'A sealant foam' })
    ]);
    assert.deepEqual(items.map(item => item.name), ['Sealant Foam', 'Sealant Foam']);
    assert.deepEqual(items.map(item => item.count), [2, 3]);
    assert.deepEqual(items.map(item => item.itemReuseProposalName), ['Foam Sealant', 'Sealant Foam']);
});

test('strict decision XML requires one valid branch and exactly one permitted result per row', () => {
    const requests = [{proposal: {name: 'Sealant Foam'}, candidates: [{reference: 'candidate_1'}], collision: true}];
    assert.equal(parseItemFamilyMatches('<itemFamilyMatches><match><row>1</row><familyReference>candidate_1</familyReference></match></itemFamilyMatches>', requests)[0].familyReference, 'candidate_1');
    for (const bad of [
        '<itemFamilyMatches/>',
        '<itemFamilyMatches><match><row>1</row><familyReference>candidate_2</familyReference></match></itemFamilyMatches>',
        '<itemFamilyMatches><match><row>1</row><createNew>true</createNew></match></itemFamilyMatches>',
        '<itemFamilyMatches><match><row>1</row><familyReference>candidate_1</familyReference><createNew>true</createNew></match></itemFamilyMatches>',
        '<itemFamilyMatches><match><row>1</row><familyReference>candidate_1</familyReference></match><match><row>1</row><familyReference>candidate_1</familyReference></match></itemFamilyMatches>'
    ]) assert.throws(() => parseItemFamilyMatches(bad, requests), /row|match|reference|newName|branch/i);
});

test('same-batch create decisions are reconciled against a family staged by an earlier row', async () => {
    let authors = 0, judgments = 0;
    const service = new ItemReuseService({ rarityDefinitions: rarities,
        authorFamily: async ({name}) => { authors++; return family(name); },
        matchFamilies: async ({requests}) => { judgments++; return requests.map(({candidates}) => ({ familyReference: candidates[0].reference })); }
    });
    const session = service.createSession();
    const items = await session.resolveBatch([
        request('Copper Lantern', { count: 2, designIntent: 'A portable copper lamp' }),
        request('Lantern Copper', { count: 4, designIntent: 'A portable copper lamp' })
    ]);
    assert.equal(authors, 1);
    assert.equal(judgments, 1);
    assert.deepEqual(items.map(item => item.name), ['Copper Lantern', 'Copper Lantern']);
    assert.deepEqual(items.map(item => item.count), [2, 4]);
    assert.equal(items[1].itemFamilyId, null);
    session.commit();
    assert.equal(ItemCatalogue.getFamilies().length, 1);
});

test('matching errors propagate rather than silently authoring a new family', async () => {
    await seed('Sealant Foam');
    const expected = new Error('judge transport failed');
    let authors = 0;
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async ({name}) => { authors++; return family(name); },
        matchFamilies: async () => { throw expected; } });
    await assert.rejects(service.createSession().resolve(request('Foam Sealant')), error => error === expected);
    assert.equal(authors, 0);
    assert.equal(ItemCatalogue.getFamilies().length, 1);
});

test('repeatedly changing candidate evidence exhausts bounded reconciliation before authoring', async () => {
    const saved = await seed('Sealant Foam');
    let searches = 0, judgments = 0, authors = 0;
    const service = new ItemReuseService({ rarityDefinitions: rarities,
        searchIndex: { search() { const current = structuredClone(saved); current.variants[0].description = `Revision ${++searches}`; return [{family: current}]; } },
        matchFamilies: async ({requests}) => { judgments++; return requests.map(({candidates}) => ({familyReference: candidates[0].reference})); },
        authorFamily: async ({name}) => { authors++; return family(name); }
    });
    await assert.rejects(service.createSession().resolve(request('Foam Sealant')), /changed repeatedly|restart/i);
    assert.equal(judgments, 4);
    assert.equal(authors, 0);
    assert.equal(ItemCatalogue.getFamilies().length, 1);
});


test('seed-only design intent reaches authoring and distinguishes concurrent in-flight requests', async () => {
    let release, ready;
    const gate = new Promise(resolve => { release = resolve; });
    const both = new Promise(resolve => { ready = resolve; });
    const intents = [];
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async request => {
        intents.push(request.designIntent ?? request.seed.designIntent);
        if (intents.length === 2) ready();
        await gate;
        return family(request.name);
    } });
    const first = service.createSession().resolve(request('Novel Foam', { seed: {designIntent: 'conductive repair'} }));
    const second = service.createSession().resolve(request('Novel Foam', { seed: {designIntent: 'heat insulation'} }));
    try {
        await Promise.race([both, new Promise((_, reject) => setTimeout(() => reject(new Error('distinct intents shared an in-flight author')), 1000))]);
        assert.deepEqual(intents.sort(), ['conductive repair', 'heat insulation']);
    } finally { release(); await Promise.allSettled([first, second]); }
});

test('candidate evidence preserves raw canonical bonuses even when display bonuses differ', () => {
    const { candidateSummary } = require('../ItemFamilyMatch.js');
    const source = family('Lamp');
    source.rarities = source.variants.map(item => item.rarity);
    source.variants[0].attributeBonuses = [];
    source.variants[0].unscaledAttributeBonuses = [{attribute: 'strength', bonus: 7}];
    const summary = candidateSummary(source, rarities[0].key);
    assert.deepEqual(summary.variants[0].unscaledAttributeBonuses, [{attribute: 'strength', bonus: 7}]);
});

test('barter value is guidance for reuse but remains an authored constraint for a new design', async () => {
    const saved = await seed('Sealant Foam');
    const service = makeService(async () => { throw new Error('bound reuse should not judge'); });
    const barterSeed = { value: 37 };
    const item = await service.createSession().resolve(request('Sealant Foam', { familyId: saved.id,
        canonicalValueForReuse: true, seed: barterSeed }));
    assert.equal(item.value, 0);
    assert.deepEqual(barterSeed, { value: 37 });
    let authoredSeed;
    const newService = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async ({name, seed}) => {
        authoredSeed = seed;
        const output = family(name); output.variants.forEach(variant => { variant.value = seed.value; }); return output;
    } });
    const fresh = await newService.createSession().resolve(request('Unique Barter Lens', {canonicalValueForReuse: true, seed: { value: 37 }}));
    assert.equal(authoredSeed.value, 37);
    assert.equal(fresh.value, 37);
});

test('existing legacy family without short descriptions remains reusable without authoring', async () => {
    const legacy = family('Legacy Lantern');
    legacy.rarities = rarities.map(value => value.key);
    for (const variant of legacy.variants) { delete variant.shortDescription; variant.unscaledAttributeBonuses = []; }
    const [saved] = ItemCatalogue.commitFamilies([legacy]);
    const before = structuredClone(ItemCatalogue.getFamilyById(saved.id));
    const service = new ItemReuseService({ rarityDefinitions: rarities,
        matchFamilies: async () => { throw new Error('bound family must not be judged'); },
        authorFamily: async () => { throw new Error('existing tier must not be authored'); } });
    const result = await service.createSession().resolve(request('Legacy Lantern', { familyId: saved.id }));
    assert.equal(result.name, 'Legacy Lantern');
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), before);
    assert.ok(!before.variants[0].shortDescription);
});

test('server reuse adapter fills detached legacy copies once and never changes their family', async () => {
    const fs = require('node:fs'), vm = require('node:vm');
    const legacy = family('Old Lantern'); legacy.rarities = rarities.map(row => row.key);
    for (const variant of legacy.variants) { delete variant.shortDescription; variant.unscaledAttributeBonuses = []; }
    const [saved] = ItemCatalogue.commitFamilies([legacy]);
    const before = structuredClone(ItemCatalogue.getFamilyById(saved.id));
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function createItemReuseSession('), end = source.indexOf('\nfunction carryPendingRegionOwnership(', start);
    assert.ok(start >= 0 && end > start);
    let calls = 0, behavior = 'ok', current = true;
    const service = new ItemReuseService({ rarityDefinitions: rarities, authorFamily: async () => { throw new Error('unexpected author'); } });
    const context = { sharedItemReuseService: { createSession: () => {
        const session = service.createSession();
        return { ...session, assertCurrent() { if (!current) throw new Error('world changed'); session.assertCurrent(); } };
    } }, ensureThingShortDescriptions: async items => {
        calls++;
        if (behavior === 'throw') throw new Error('summary helper failed');
        if (behavior === 'stale') current = false;
        for (const item of items) item.shortDescription = behavior === 'blank' ? '  ' : 'A compact old lantern.';
    }, Array, Error, JSON, Map, Object, String, TypeError };
    vm.createContext(context); vm.runInContext(`${source.slice(start, end)}\nthis.create = createItemReuseSession;`, context);
    const requestBound = request('Old Lantern', { familyId: saved.id });
    const session = context.create();
    const results = await session.resolveBatch([requestBound, { ...requestBound, count: 2 }]);
    assert.deepEqual(results.map(row => row.shortDescription), ['A compact old lantern.', 'A compact old lantern.']);
    assert.equal(calls, 1);
    assert.equal((await session.resolve(requestBound)).shortDescription, 'A compact old lantern.');
    assert.equal(calls, 1);
    assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), before);
    const known = family('Known Lantern'); known.rarities = rarities.map(row => row.key);
    for (const variant of known.variants) variant.unscaledAttributeBonuses = [];
    const [knownSaved] = ItemCatalogue.commitFamilies([known]);
    assert.equal((await context.create().resolve(request('Known Lantern', { familyId: knownSaved.id }))).shortDescription, 'Useful equipment');
    assert.equal(calls, 1);
    for (const [mode, pattern] of [['throw', /summary helper failed/], ['blank', /shortDescription.*required/i], ['stale', /world changed/]]) {
        behavior = mode; current = true;
        await assert.rejects(context.create().resolve(requestBound), pattern);
        assert.deepEqual(ItemCatalogue.getFamilyById(saved.id), before);
    }
});
