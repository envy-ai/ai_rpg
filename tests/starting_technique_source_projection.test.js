const test = require('node:test');
const assert = require('node:assert/strict');
const { renderStartingTechniqueSources, compactTechniquePromptContext } = require('../TechniquePromptContext.js');

test('compact source rows preserve learned and multiple grant identities with blockers, without mechanics or invented summaries', () => {
    const techniques = [
        { techniqueId: 'ward_1', name: 'Ward *Prime*', shortDescription: 'Brief <ward> & guard', learned: true, available: true,
            description: 'LONG_SECRET', sources: [
                { sourceKind: 'learned', sourceId: 'known_1', available: true, mechanics: { effects: ['SECRET_EFFECT'] } },
                { sourceKind: 'equipment', sourceId: 'grant_1', itemId: 'item_2', itemName: 'Focus [A]', available: false, blockers: ['Needs charge'], mechanics: { costs: ['SECRET_COST'] } },
                { sourceKind: 'status', sourceId: 'grant_2', statusId: 'status_3', statusName: 'Blessing', abilityId: 'ability_4', abilityName: 'Kindness', available: true },
                { sourceKind: 'equipment', sourceId: 'grant_6:alt', itemId: 'item_2', itemName: 'Focus [A]', available: true }
            ] },
        { techniqueId: 'grant_only', name: 'Granted', description: 'DO_NOT_FALL_BACK', learned: false, available: true,
            sources: [{ sourceKind: 'equipment', sourceId: 'grant_3', itemId: 'item_5', itemName: 'Charm', available: true }] }
    ];
    const before = structuredClone(techniques);
    const text = renderStartingTechniqueSources(techniques);
    assert.deepEqual(techniques, before);
    assert.equal(text.split('\n').length, 2);
    for (const fact of ['ward', 'Prime', 'Brief <ward\\> & guard', 'Learned', 'Focus', 'item', 'Blessing', 'status', 'Kindness', 'ability', 'Needs charge', 'not learned']) assert.ok(text.includes(fact), `missing ${fact}`);
    assert.match(text, /\\\*Prime\\\*/);
    for (const id of ['ward_1', 'item_2', 'status_3', 'ability_4', 'grant_only', 'item_5', 'grant_1', 'grant_6:alt']) assert.ok(text.includes(id), `missing exact ID ${id}`);
    assert.doesNotMatch(text, /ward\\_1|item\\_2/);
    assert.doesNotMatch(text, /SECRET_EFFECT|SECRET_COST|LONG_SECRET|DO_NOT_FALL_BACK/);
    assert.match(text.split('\n')[1], /not learned/i);
});

test('default technique context keeps mechanics while starting-only projection uses a string', () => {
    const source = { sourceId:'learned_1', sourceKind:'learned', available:true,
        mechanics:{revision:1,target:{kind:'self'},check:{kind:'automatic'},costs:[],failureCosts:[],effects:[{id:'FULL_EFFECT'}]} };
    const technique = { techniqueId:'tech_1', name:'Ward', shortDescription:'Brief', description:'Full', learned:true,
        available:true, sources:[source] };
    const context = { actorId:'actor_1', actorName:'Mage', formulaVariables:[], disciplineAccess:[], techniques:[technique],
        balanceAuthoring:{policyDigest:'policy',resourceProfiles:[],recipes:[],improvementSteps:[]}, utilityContext:{} };
    const original = structuredClone(context);
    const full = compactTechniquePromptContext([context]);
    const compact = compactTechniquePromptContext([context], { startingTechniqueSources:true });
    assert.equal(full.actors[0].techniques[0].sources[0].mechanics.effects[0].id, 'FULL_EFFECT');
    assert.equal(typeof compact.actors[0].techniques, 'string');
    assert.doesNotMatch(compact.actors[0].techniques, /FULL_EFFECT/);
    assert.deepEqual(context, original);
});


test('invalid source kind reports its field and permitted choices', () => {
    assert.throws(() => renderStartingTechniqueSources([{ techniqueId:'tech_1', name:'Ward',
        sources:[{ sourceKind:'unknown', sourceId:'source_1' }] }]), /sourceKind[\s\S]*(?:learned|equipment|status)/i);
});

test('legacy identifiers with spaces, slashes and backticks remain lossless', () => {
    const legacyId = 'tech / old`id [v1]';
    const itemId = 'item / old name';
    const sourceId = 'grant ` alternate';
    const row = renderStartingTechniqueSources([{ techniqueId: legacyId, name: 'Legacy',
        sources: [
            { sourceKind: 'equipment', sourceId, itemId, itemName: 'Old Charm', available: true },
            { sourceKind: 'equipment', sourceId: 'other', itemId, itemName: 'Old Charm', available: true }
        ] }]);
    for (const id of [legacyId, itemId, sourceId]) assert.ok(row.includes(id), `missing original ID ${id}`);
    assert.match(row, /``tech \/ old`id \[v1\]``/);
    assert.match(row, /``grant ` alternate``/);
});

test('starting projection omits the NPC summon list without changing native utility context', () => {
    const context = { actorId: 'actor_1', actorName: 'Mage', formulaVariables: [], disciplineAccess: [], techniques: [],
        balanceAuthoring: { policyDigest: 'policy', resourceProfiles: [], recipes: [], improvementSteps: [] },
        utilityContext: { summonActors: [{ id: 'npc_1', name: 'Existing familiar' }] } };
    const before = structuredClone(context);
    const starting = compactTechniquePromptContext([context], { startingTechniqueSources: true });
    const full = compactTechniquePromptContext([context]);
    assert.equal(Object.hasOwn(starting.actors[0].utilityContext, 'summonActors'), false);
    assert.deepEqual(full.actors[0].utilityContext.summonActors, before.utilityContext.summonActors);
    assert.deepEqual(context, before);
});
