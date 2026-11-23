'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Thing = require('../Thing.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const Migration = require('../ItemFamilyMigrationService.js');
const rarities = Thing.getAllRarityDefinitions();
const rarity = rarities[0].key, label = rarities[0].label;
test.beforeEach(() => { Thing.clear(); ItemCatalogue.clear(); });
test.afterEach(() => { Thing.clear(); ItemCatalogue.clear(); });

test('unknown singleton is preserved without keeper, rename, inferred mechanics or repeat review', () => {
    const thing = new Thing({ id: 'solo_unknown', name: 'Old Device', description: 'A device.', thingType: 'item', rarity, level: 2, count: 3 });
    const before = thing.toJSON(), catalogue = structuredClone(ItemCatalogue.toJSON());
    const resolveHolder = () => ({ type: 'player', id: 'player' });
    const source = { things: [thing], rarityDefinitions: rarities, resolveHolder, gameEpoch: 1, sourceSaveFingerprint: 'save' };
    const audit = Migration.audit(source);
    const draft = Migration.createDraft(audit);
    const group = draft.groups.find(value => value.members.some(member => member.thingId === thing.id));
    assert.equal(group.requiresKeeperChoice, false);
    assert.equal(group.automaticDisposition, 'preserve');
    assert.deepEqual(Migration.planRenameBatches(draft), []);
    const plan = Migration.prepareCommit(draft, { ...source, scaleBonuses: bonuses => bonuses,
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } });
    assert.deepEqual(plan.operations.rename, []);
    assert.deepEqual(plan.operations.normalize, []);
    assert.deepEqual(plan.operations.merge, []);
    assert.ok(plan.receipt.preservedThingIds.includes(thing.id));
    assert.deepEqual(thing.toJSON(), before);
    assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
});

test('equivalent known designs require no arbitrary keeper but genuine differences require a decision', () => {
    const make = (id, bonus) => new Thing({ id, name: 'Shared Device', description: 'A device.', thingType: 'item', rarity, level: 2,
        unscaledAttributeBonuses: [{ attribute: 'strength', bonus }], attributeBonuses: [{ attribute: 'strength', bonus }] });
    const first = make('first', 1), second = make('second', 1);
    const options = { things: [first, second], rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save' };
    const draft = Migration.createDraft(Migration.audit(options));
    const group = draft.groups[0];
    assert.equal(group.requiresKeeperChoice, false);
    assert.equal(group.automaticDisposition, 'canonicalize');
    const before = [first, second].map(thing => thing.toJSON());
    const plan = Migration.prepareCommit(draft, { ...options, scaleBonuses: values => values,
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } });
    assert.equal(plan.operations.normalize.length, 2);
    assert.deepEqual(plan.operations.rename, []);
    assert.deepEqual([first, second].map(thing => thing.toJSON()), before);
    assert.throws(() => Migration.prepareCommit(draft, { ...options, scaleBonuses: values => values.map(value => ({ ...value, bonus: value.bonus * 2 })),
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } }), /canonicalBase/i);
    assert.deepEqual([first, second].map(thing => thing.toJSON()), before);
    const third = make('third', 2);
    const conflict = Migration.createDraft(Migration.audit({ ...options, things: [first, third] })).groups[0];
    assert.equal(conflict.requiresKeeperChoice, true);
    assert.ok(!conflict.keeperThingId);
});

test('captured empty properties and null weight variants do not create migration conflicts', () => {
    const fixture = require('./fixtures/item_family_empty_design_pairs.json');
    const things = fixture.groups.flatMap(group => group.members.map(member => structuredClone(member.thing)));
    const options = { things, families: fixture.families, rarityDefinitions: rarities,
        resolveHolder: () => ({ type: 'player', id: 'char_exis', label: 'Exis' }), gameEpoch: 1, sourceSaveFingerprint: 'save' };
    const before = structuredClone(things);
    const first = Migration.audit(options), second = Migration.audit(options);
    for (const captured of fixture.groups) {
        const group = first.groups.find(row => row.originalName === captured.name);
        assert.ok(!group || !group.requiresKeeperChoice, captured.name);
    }
    assert.equal(first.sourceFingerprint, second.sourceFingerprint);
    assert.deepEqual(first.groups, second.groups);
    assert.deepEqual(things, before);
});

test('saved reviews reclassify old empty-field fingerprints while retaining source and choices', () => {
    const fixture = require('./fixtures/item_family_empty_design_pairs.json');
    const things = fixture.groups.flatMap(group => group.members.map(member => structuredClone(member.thing)));
    const options = { things, families: [], rarityDefinitions: rarities,
        resolveHolder: () => ({ type: 'player', id: 'char_exis', label: 'Exis' }), gameEpoch: 1, sourceSaveFingerprint: 'save' };
    const audit = Migration.audit(options);
    for (const group of audit.groups) {
        const captured = fixture.groups.find(row => row.name === group.originalName);
        for (const member of group.members) member.designFingerprint = captured.members.find(row => row.thing.id === member.thingId).designFingerprint;
        group.requiresKeeperChoice = true;
        group.automaticDisposition = null;
    }
    let draft = Migration.createDraft(audit);
    const group = draft.groups[0];
    for (const current of draft.groups) draft = Migration.setKeeper(draft, current.groupId, current.members[0].thingId);
    draft = Migration.setLock(draft, group.members[1].thingId, true);
    const [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames><item><thingId>${group.members[1].thingId}</thingId><name>Distinct Resin</name></item></itemRenames>`);
    const before = structuredClone(draft);
    const updated = Migration.reclassifyDraft(draft);
    assert.ok(updated.groups.every(row => !row.requiresKeeperChoice));
    assert.equal(updated.groups[0].keeperThingId, group.members[0].thingId);
    assert.equal(updated.groups[0].members[1].locked, true);
    assert.equal(updated.renameCandidates.find(row => row.thingId === group.members[1].thingId).proposedName, 'Distinct Resin');
    assert.deepEqual(updated.source, before.source);
    assert.equal(updated.sourceFingerprint, before.sourceFingerprint);
    assert.deepEqual(updated.artSelections, before.artSelections);
    assert.deepEqual(draft, before);
    const repeated = Migration.reclassifyDraft(updated);
    assert.deepEqual({ ...repeated, updatedAt: updated.updatedAt }, updated);
});

test('populated design fields, including zero weight, remain meaningful conflicts', () => {
    const make = (id, metadata, bonus = 1) => new Thing({ id, name: 'Measured Device', description: 'A device.', thingType: 'item', rarity, level: 2,
        metadata, unscaledAttributeBonuses: [{ attribute: 'strength', bonus }], attributeBonuses: [{ attribute: 'strength', bonus }] });
    for (const [left, right] of [[{}, {weight: 0}], [{weight: 1}, {weight: 2}], [{properties: 'warm'}, {properties: 'cold'}]]) {
        const things = [make('measured_a', left), make('measured_b', right)];
        const audit = Migration.audit({ things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }) });
        assert.equal(audit.groups[0].requiresKeeperChoice, true);
        Thing.clear();
    }
    const things = [make('bonus_a', {}, 1), make('bonus_b', {}, 2)];
    assert.equal(Migration.audit({ things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }) }).groups[0].requiresKeeperChoice, true);
});

test('reclassifying an older saved review preserves keeper, locks, accepted names and art choices', () => {
    const make = (id, bonus, imageId) => new Thing({ id, name: 'Saved Design', description: 'A device.', thingType: 'item', rarity, level: 2, imageId,
        attributeBonuses: [{ attribute: 'strength', bonus }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus }] });
    const things = [make('saved_a', 1, 'art_a'), make('saved_b', 2, 'art_b'), make('saved_c', 1, 'art_b')];
    let draft = Migration.createDraft(Migration.audit({ things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save' }));
    draft = Migration.setKeeper(draft, draft.groups[0].groupId, 'saved_a');
    draft = Migration.setLock(draft, 'saved_b', true);
    const [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, '<itemRenames><item><thingId>saved_b</thingId><name>Distinct Saved Design</name></item></itemRenames>');
    draft = Migration.setArtChoice(draft, { familyName: 'Saved Design', rarity, imageId: 'art_b' });
    const old = structuredClone(draft);
    for (const group of old.groups) { delete group.requiresKeeperChoice; delete group.automaticDisposition; }
    const before = structuredClone(old), sourceBefore = things.map(thing => thing.toJSON());
    const updated = Migration.reclassifyDraft(old);
    assert.equal(updated.sourceFingerprint, old.sourceFingerprint);
    assert.equal(updated.groups[0].keeperThingId, 'saved_a');
    assert.equal(updated.groups[0].members.find(member => member.thingId === 'saved_b').locked, true);
    assert.equal(updated.renameCandidates.find(candidate => candidate.thingId === 'saved_b').proposedName, 'Distinct Saved Design');
    assert.deepEqual(updated.artSelections, draft.artSelections);
    assert.deepEqual(old, before);
    assert.deepEqual(things.map(thing => thing.toJSON()), sourceBefore);
});
function makeDraft(sizes, { unknown = false } = {}) {
    const things = [];
    sizes.forEach((size, group) => {
        for (let i = 0; i < size; i++) things.push(new Thing({ id: `thing_${group}_${i}`, name: `Design ${group}`, description: `Design ${group} ${i}`, thingType: 'item', rarity, level: 2, count: i + 1, attributeBonuses: [{ attribute: 'strength', bonus: i + 1 }], ...(!unknown ? { unscaledAttributeBonuses: [{ attribute: 'strength', bonus: i + 1 }] } : {}), metadata: { ownerId: 'player' } }));
    });
    const audit = Migration.audit({ things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save' });
    let draft = Migration.createDraft(audit);
    for (const thing of things) draft = Migration.setLock(draft, thing.id, true);
    return { draft, things };
}

test('rename batches keep whole original-name groups, counting records rather than units', () => {
    for (const [sizes, expected] of [[[12, 12, 12], [24, 12]], [[25, 10], [25, 10]], [[40], [40]]]) {
        const { draft } = makeDraft(sizes);
        const batches = Migration.planRenameBatches(draft);
        assert.deepEqual(batches.map(batch => batch.candidateIds.length), expected);
        for (const batch of batches) for (const group of batch.originalNameGroups) {
            const total = draft.renameCandidates.filter(candidate => candidate.originalNameKey === group.originalNameKey).length;
            assert.equal(group.unresolvedThingIds.length, total);
        }
        Thing.clear(); ItemCatalogue.clear();
    }
});

test('valid sibling names persist, collision retries only the unresolved row, and fallback reserves v2 and v3', () => {
    let { draft, things } = makeDraft([3]);
    const originalThings = things.map(thing => thing.toJSON());
    const ids = draft.renameCandidates.map(candidate => candidate.thingId);
    draft.protectedNames.push(`Design 0, L2, ${label}`, `Design 0, L2, ${label} v2`);
    let [batch] = Migration.planRenameBatches(draft);
    const rows = [[ids[0], 'Distinct One'], [ids[1], 'Distinct Two'], [ids[2], 'Distinct One']];
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames>${rows.map(([id,name]) => `<item><thingId>${id}</thingId><name>${name}</name></item>`).join('')}</itemRenames>`);
    assert.deepEqual(draft.renameCandidates.map(candidate => candidate.proposedName), ['Distinct One', 'Distinct Two', null]);
    [batch] = Migration.planRenameBatches(draft);
    assert.deepEqual(batch.candidateIds, [ids[2]]);
    assert.deepEqual(batch.acceptedSiblings.map(row => row.proposedName), ['Distinct One', 'Distinct Two']);
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames><item><thingId>${ids[2]}</thingId><name>Distinct Two</name></item></itemRenames>`);
    assert.equal(draft.renameCandidates[2].proposedName, `Design 0, L2, ${label} v3`);
    assert.equal(draft.renameCandidates[2].attempts, 2);
    assert.deepEqual(Migration.planRenameBatches(draft), []);
    assert.deepEqual(things.map(thing => thing.toJSON()), originalThings);
});

test('malformed XML consumes one attempt without trusting rows, and lock changes release staged names and keeper', () => {
    let { draft, things } = makeDraft([2]);
    const ids = things.map(thing => thing.id);
    let [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, '<itemRenames><item>');
    assert.deepEqual(draft.renameCandidates.map(candidate => [candidate.proposedName, candidate.attempts]), [[null, 1], [null, 1]]);
    [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames>${ids.map((id, index) => `<item><thingId>${id}</thingId><name>Resolved ${index}</name></item>`).join('')}</itemRenames>`);
    draft = Migration.setLock(draft, ids[0], false);
    assert.ok(!draft.reservedNames.includes('Resolved 0'));
    const groupId = draft.groups[0].groupId;
    draft = Migration.setKeeper(draft, groupId, ids[0]);
    assert.equal(draft.groups[0].keeperThingId, ids[0]);
    draft = Migration.setLock(draft, ids[0], true);
    assert.equal(draft.groups[0].keeperThingId, null);
    assert.equal(draft.groups[0].allLocked, true);
});

test('commit preflight keeps holders and protected stacks separate, redirects only local eligible IDs, and rejects stale sources', () => {
    const make = (id, ownerId, count, extra = {}) => new Thing({ id, name: 'Migration Token', description: 'A token.', thingType: 'item', rarity, level: 2, count, attributeBonuses: [{ attribute: 'strength', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }], metadata: { ownerId }, ...extra });
    const things = [make('a_keeper', 'player', 2), make('b_local', 'player', 3), make('c_npc', 'npc', 4), make('d_npc', 'npc', 5), make('e_protected', 'player', 1, { isContainer: true })];
    const resolveHolder = thing => ({ type: thing.metadata.ownerId === 'npc' ? 'npc' : 'player', id: thing.metadata.ownerId });
    const source = { things, rarityDefinitions: rarities, resolveHolder, gameEpoch: 7, sourceSaveFingerprint: 'save_A' };
    const audit = Migration.audit(source);
    let draft = Migration.createDraft(audit);
    const group = draft.groups[0];
    draft = Migration.setKeeper(draft, group.groupId, 'a_keeper');
    const original = things.map(thing => thing.toJSON());
    const options = { things, resolveHolder, gameEpoch: 7, sourceSaveFingerprint: 'save_A', scaleBonuses: bonuses => bonuses,
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } };
    const prepared = Migration.prepareCommit(draft, options);
    assert.ok(Object.isFrozen(prepared));
    assert.deepEqual(prepared.operations.merge.map(({ holder, keepThingId, sourceThingIds, totalCount }) => ({ holder: holder.id, keepThingId, sourceThingIds, totalCount })), [
        { holder: 'player', keepThingId: 'a_keeper', sourceThingIds: ['b_local'], totalCount: 5 },
        { holder: 'npc', keepThingId: 'c_npc', sourceThingIds: ['d_npc'], totalCount: 9 }
    ]);
    assert.deepEqual(prepared.redirects.map(row => [row.fromThingId, row.toThingId]), [['b_local', 'a_keeper'], ['d_npc', 'c_npc']]);
    assert.ok(!prepared.receipt.retiredThingIds.includes('e_protected'));
    assert.deepEqual(things.map(thing => thing.toJSON()), original);
    assert.throws(() => Migration.prepareCommit(draft, { ...options, gameEpoch: 8 }), /sourceFingerprint|changed/i);
    assert.throws(() => Migration.prepareCommit(draft, { ...options, referenceIndex: { prepareRedirects() { throw new Error('ambiguous reference'); }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } }), /ambiguous reference/i);
    assert.deepEqual(things.map(thing => thing.toJSON()), original);
});

test('unknown raw templates are not invented, and conflicting artwork requires an explicit preserved choice', () => {
    const one = new Thing({ id: 'unknown_one', name: 'Unknown Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 2, imageId: 'old-art-one' });
    const two = new Thing({ id: 'unknown_two', name: 'Unknown Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 2, imageId: 'old-art-two' });
    const things = [one, two], resolveHolder = () => ({ type: 'player', id: 'player' });
    const audit = Migration.audit({ things, resolveHolder, rarityDefinitions: rarities, gameEpoch: 3, sourceSaveFingerprint: 'save' });
    let draft = Migration.createDraft(audit);
    assert.equal(draft.artConflicts.length, 1);
    draft = Migration.setKeeper(draft, draft.groups[0].groupId, one.id);
    const options = { things, resolveHolder, gameEpoch: 3, sourceSaveFingerprint: 'save', scaleBonuses: bonuses => bonuses,
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } };
    assert.throws(() => Migration.prepareCommit(draft, options), /artConflicts/i);
    draft = Migration.setArtChoice(draft, { familyName: 'Unknown Lamp', rarity, imageId: 'old-art-one' });
    const plan = Migration.prepareCommit(draft, options);
    assert.deepEqual(plan.operations.normalize, []);
    assert.deepEqual(plan.operations.rename, []);
    assert.deepEqual([...plan.receipt.preservedThingIds].sort(), [one.id, two.id].sort());
    assert.equal(one.imageId, 'old-art-one'); assert.equal(two.imageId, 'old-art-two');
    assert.equal(ItemCatalogue.getFamilies().length, 0);
});

test('saved rarity labels and keys share one review and artwork slot without changing the source', () => {
    const one = new Thing({ id: 'label_one', name: 'Mixed Lamp', description: 'A lamp.', thingType: 'item', rarity: label, level: 2, imageId: 'old-art-one', unscaledAttributeBonuses: [] });
    const two = new Thing({ id: 'label_two', name: 'Mixed Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 2, imageId: 'old-art-two', unscaledAttributeBonuses: [] });
    const things = [one, two], before = things.map(thing => thing.toJSON()), catalogue = structuredClone(ItemCatalogue.toJSON());
    const options = { things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 3, sourceSaveFingerprint: 'save' };
    const audit = Migration.audit(options);
    assert.equal(audit.groups.length, 1);
    assert.equal(audit.groups[0].rarity, rarity);
    assert.equal(audit.artConflicts.length, 1);
    assert.equal(audit.artConflicts[0].rarity, rarity);
    const draft = Migration.setArtChoice(Migration.createDraft(audit), { familyName: 'Mixed Lamp', rarity, imageId: 'old-art-two' });
    assert.equal(draft.artSelections[0].imageId, 'old-art-two');
    assert.deepEqual(things.map(thing => thing.toJSON()), before);
    assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
});

test('unknown populated saved rarity is reported and preserved as a skipped record', () => {
    const one = new Thing({ id: 'bad_rarity', name: 'Unknown Tier', description: 'An item.', thingType: 'item', rarity: 'mythical_unconfigured', level: 1 });
    const before = one.toJSON();
    const audit = Migration.audit({ things: [one], rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }) });
    assert.equal(audit.skippedItems.length, 1);
    assert.equal(audit.skippedItems[0].field, 'things.bad_rarity.rarity');
    assert.match(audit.skippedItems[0].reason, /unconfigured/i);
    assert.match(audit.skippedItems[0].fix, /rarity/i);
    assert.deepEqual(one.toJSON(), before);
});

test('title-case saved rarity resolves an existing canonical family template', () => {
    const [family] = ItemCatalogue.commitFamilies([{ name: 'Bound Lamp', minimumRarity: rarity, maximumRarity: rarity, rarities: [rarity], variants: [{ name: 'Bound Lamp', rarity, itemOrScenery: 'item', description: 'A canonical lamp.', unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }] }] }]);
    const one = new Thing({ id: 'bound_old_label', name: 'Bound Lamp', description: 'A canonical lamp.', thingType: 'item', rarity: label, level: 2, metadata: { itemFamilyId: family.id } });
    const two = new Thing({ id: 'bound_missing_link', name: 'Bound Lamp', description: 'A canonical lamp.', thingType: 'item', rarity, level: 2, unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }] });
    const before = [one, two].map(thing => thing.toJSON());
    const audit = Migration.audit({ things: [one, two], rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }) });
    const saved = audit.groups[0].members.find(member => member.thingId === one.id);
    assert.equal(saved.rawTemplate.rarity, rarity);
    assert.deepEqual(saved.rawTemplate.unscaledAttributeBonuses, [{ attribute: 'strength', bonus: 2 }]);
    assert.deepEqual([one, two].map(thing => thing.toJSON()), before);
});

test('all-locked unknown designs are rename-only with unchanged IDs and no invented family', () => {
    let { draft, things } = makeDraft([2], { unknown: true });
    const before = things.map(thing => thing.toJSON());
    const [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames>${batch.candidateIds.map((id, index) => `<item><thingId>${id}</thingId><name>Unique ${index}</name></item>`).join('')}</itemRenames>`);
    const mappings = [];
    const prepared = Migration.prepareCommit(draft, { things, resolveHolder: () => ({ type: 'player', id: 'player' }),
        gameEpoch: 1, sourceSaveFingerprint: 'save', scaleBonuses: bonuses => bonuses,
        referenceIndex: { assertNameMappingSafe(from, to, id) { mappings.push({ from, to, id }); }, assertRedirectSafe() { throw new Error('locked stacks cannot merge'); } } });
    assert.deepEqual(prepared.operations.rename.map(op => op.thingId), batch.candidateIds);
    assert.deepEqual(prepared.operations.normalize, []);
    assert.deepEqual(prepared.operations.merge, []);
    assert.deepEqual(prepared.familyProposals, []);
    assert.deepEqual(prepared.receipt.unresolvedThingIds, batch.candidateIds);
    assert.equal(mappings.length, 2);
    assert.deepEqual(things.map(thing => thing.toJSON()), before);
});

test('review draft survives catalogue save/load without changing original Thing records', () => {
    let { draft, things } = makeDraft([2]);
    const ids = draft.renameCandidates.map(candidate => candidate.thingId);
    const [batch] = Migration.planRenameBatches(draft);
    draft = Migration.applyRenameResponse(draft, batch, `<itemRenames><item><thingId>${ids[0]}</thingId><name>First Chosen</name></item></itemRenames>`);
    const before = things.map(thing => thing.toJSON());
    ItemCatalogue.setMigrationDraft(draft);
    const saved = JSON.parse(JSON.stringify(ItemCatalogue.toJSON()));
    ItemCatalogue.clear(); ItemCatalogue.hydrate(saved);
    const resumed = ItemCatalogue.getMigrationDraft();
    assert.equal(resumed.sourceFingerprint, draft.sourceFingerprint);
    assert.equal(resumed.renameCandidates[0].proposedName, 'First Chosen');
    assert.equal(resumed.renameCandidates[1].attempts, 1);
    assert.deepEqual(Migration.planRenameBatches(resumed)[0].candidateIds, [ids[1]]);
    assert.deepEqual(things.map(thing => thing.toJSON()), before);
});

test('automatic migration preserves an unchanged item rejected by native validation', () => {
    const thing = new Thing({ id: 'legacy_invalid_module', name: 'Legacy Device', description: 'A device.', thingType: 'item', rarity, level: 2,
        attributeBonuses: [{ attribute: 'strength', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }] });
    const before = thing.toJSON();
    const options = { things: [thing], rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save',
        scaleBonuses: values => values, validateAutomaticCandidate: () => { throw new Error('Unknown module slot type Lens Module'); } };
    const audit = Migration.audit(options);
    assert.equal(audit.groups[0].automaticDisposition, 'preserve');
    assert.match(audit.groups[0].automaticPreserveReason, /module slot/i);
    assert.equal(audit.required, false);
    let reviewed = Migration.createDraft(audit);
    reviewed = Migration.reclassifyDraft(reviewed, { scaleBonuses: options.scaleBonuses, validateAutomaticCandidate: options.validateAutomaticCandidate });
    reviewed = Migration.reclassifyDraft(reviewed, { scaleBonuses: options.scaleBonuses, validateAutomaticCandidate: options.validateAutomaticCandidate });
    assert.equal(reviewed.groups[0].issues.filter(issue => /module slot/i.test(JSON.stringify(issue))).length, 1);
    const plan = Migration.prepareCommit(Migration.createDraft(audit), { ...options, validateCandidate: options.validateAutomaticCandidate,
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } });
    assert.deepEqual(plan.operations.normalize, []);
    assert.ok(plan.receipt.preservedThingIds.includes(thing.id));
    assert.deepEqual(thing.toJSON(), before);
});

test('explicit keeper adoption still rejects an invalid native candidate', () => {
    const make = (id, bonus) => new Thing({ id, name: 'Competing Device', description: 'A device.', thingType: 'item', rarity, level: 2,
        attributeBonuses: [{ attribute: 'strength', bonus }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus }] });
    const things = [make('valid_choice_a', 1), make('valid_choice_b', 2)];
    const options = { things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save', scaleBonuses: values => values };
    let draft = Migration.createDraft(Migration.audit(options));
    draft = Migration.setKeeper(draft, draft.groups[0].groupId, things[0].id);
    const before = things.map(thing => thing.toJSON());
    assert.throws(() => Migration.prepareCommit(draft, { ...options, validateCandidate: () => { throw new Error('Unknown module slot type Lens Module'); },
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } }), /Unknown module slot type Lens Module/);
    assert.deepEqual(things.map(thing => thing.toJSON()), before);
});

test('migration does not hide unexpected holder errors or invalid ignored statuses', () => {
    const thing = new Thing({ id: 'holder_error', name: 'Device', description: 'A device.', thingType: 'item', rarity, level: 2 });
    const base = { things: [thing], rarityDefinitions: rarities, gameEpoch: 1, sourceSaveFingerprint: 'save' };
    assert.throws(() => Migration.audit({ ...base, resolveHolder: () => { throw new Error('ledger lookup broke'); } }), /ledger lookup broke/);
    for (const invalid of [{ ignored: true, kind: 'unplaced', matchCount: 1 }, { ignored: true, kind: 'ambiguous', matchCount: 1 }]) {
        assert.throws(() => Migration.audit({ ...base, resolveHolder: () => invalid }), /ignored|holder|matchCount/i);
    }
});

test('mixed invalid saved item fields are reported together and their exact snapshots survive draft hydration', () => {
    const original = new Thing({ id: 'mixed_template', name: 'Template', description: 'A device.', thingType: 'item', rarity, level: 2 }).toJSON();
    const row = (id, fields) => ({ ...structuredClone(original), id, ...fields });
    const records = [row('bad_name', { name: '' }), row('bad_description', { description: '' }), row('bad_level', { level: null }),
        row('bad_count', { count: -1 }), row('bad_rarity_mixed', { rarity: 'impossible_rarity' }),
        row('bad_charge', { chargePool: { amount: 2, capacity: 0 } }), row('good_item', { name: 'Valid Device' })];
    const before = structuredClone(records);
    const options = { things: records, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save' };
    const audit = Migration.audit(options);
    assert.deepEqual(audit.skippedItems.map(item => item.field).sort(), ['things.bad_name.name', 'things.bad_description.description', 'things.bad_level.level', 'things.bad_count.count', 'things.bad_rarity_mixed.rarity', 'things.bad_charge.chargePool'].sort());
    assert.ok(audit.skippedItems.every(item => item.kind === 'legacy-invalid' && item.reason && item.fix));
    assert.ok(audit.groups.some(group => group.members.some(member => member.thingId === 'good_item')));
    assert.deepEqual(records, before);
    const draft = Migration.createDraft(audit);
    ItemCatalogue.setMigrationDraft(draft);
    const serialized = structuredClone(ItemCatalogue.toJSON());
    ItemCatalogue.clear(); ItemCatalogue.hydrate(serialized);
    assert.deepEqual(ItemCatalogue.getMigrationDraft().source.skippedMembers, draft.source.skippedMembers);
    assert.equal(ItemCatalogue.getMigrationDraft().sourceFingerprint, draft.sourceFingerprint);
});

test('automatic adoption preserves a host whose dependent module was skipped while unrelated items proceed', () => {
    const host = new Thing({ id: 'dependent_host', name: 'Host', description: 'A host.', thingType: 'item', rarity, level: 2,
        attributeBonuses: [{ attribute: 'strength', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }] }).toJSON();
    host.metadata.installedModuleIds = ['invalid_module']; host.metadata.moduleSlots = [{ type: 'mod' }];
    const module = new Thing({ id: 'invalid_module', name: 'Module', description: 'A module.', thingType: 'item', rarity, level: 1 }).toJSON();
    module.level = null; module.metadata.moduleType = 'mod';
    const other = new Thing({ id: 'unrelated_device', name: 'Other Device', description: 'A device.', thingType: 'item', rarity, level: 2,
        attributeBonuses: [{ attribute: 'strength', bonus: 2 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 2 }] }).toJSON();
    const source = [host, module, other], before = structuredClone(source);
    const options = { things: source, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1,
        sourceSaveFingerprint: 'save', scaleBonuses: values => values, validateAutomaticCandidate: () => {} };
    const audit = Migration.audit(options);
    assert.ok(audit.skippedItems.some(item => item.thingId === module.id && item.field === 'things.invalid_module.level'));
    const hostGroup = audit.groups.find(group => group.originalName === host.name);
    assert.equal(hostGroup.automaticDisposition, 'preserve');
    assert.match(hostGroup.automaticPreserveReason, /installedModuleIds/);
    assert.equal(audit.groups.find(group => group.originalName === other.name).automaticDisposition, 'canonicalize');
    assert.deepEqual(source, before);
});

test('automatic migration propagates a validator programming error instead of marking data preserved', () => {
    const item = new Thing({ id: 'programming_error', name: 'Device', description: 'A device.', thingType: 'item', rarity, level: 2,
        attributeBonuses: [{ attribute: 'strength', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }] });
    assert.throws(() => Migration.audit({ things: [item], rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }),
        scaleBonuses: values => values, validateAutomaticCandidate: () => { throw new TypeError('validator programming bug'); } }), /validator programming bug/);
});

test('optional stack consolidation exceeding safe integer precision leaves both records separate', () => {
    const make = (id, count) => new Thing({ id, name: 'Large Stack', description: 'An item.', thingType: 'item', rarity, level: 2, count,
        attributeBonuses: [{ attribute: 'strength', bonus: 1 }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }] });
    const things = [make('large_a', Number.MAX_SAFE_INTEGER), make('large_b', 1)];
    const options = { things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: 'save' };
    const draft = Migration.createDraft(Migration.audit(options)), before = things.map(item => item.toJSON());
    const plan = Migration.prepareCommit(draft, { ...options, scaleBonuses: values => values,
        referenceIndex: { prepareRedirects() { return []; }, assertSupportedLiveEdit() {}, assertNameMappingSafe() {} } });
    assert.equal(plan.operations.merge.length, 0);
    assert.ok(plan.receipt.unmergedPartitions.some(row => /count/.test(row.field)));
    assert.equal(plan.receipt.holderQuantities[0].previousCount, '9007199254740992');
    assert.equal(plan.receipt.holderQuantities[0].newCount, '9007199254740992');
    assert.deepEqual(things.map(item => item.toJSON()), before);
});

test('signed review permits timestamp-only changes to eligible and skipped records but not changed mechanics', () => {
    const make = (id, level) => new Thing({ id, name: id, description: 'A device.', thingType: 'item', rarity, level,
        unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }], attributeBonuses: [{ attribute: 'strength', bonus: 1 }] }).toJSON();
    const source = [make('timestamp_good', 2), make('timestamp_skipped', null)];
    const options = { things: source, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: null };
    options.sourceSaveFingerprint = Migration.audit({ ...options, gameEpoch: null }).sourceFingerprint;
    const draft = Migration.createDraft(Migration.audit(options)), original = structuredClone(draft);
    const changed = structuredClone(source); changed.forEach(record => { record.lastUpdated = '2026-11-15T10:00:00.000Z'; });
    const current = Migration.audit({ ...options, things: changed });
    const rebased = Migration.rebasePresentationChanges(draft, current);
    assert.notEqual(rebased.sourceFingerprint, draft.sourceFingerprint);
    assert.deepEqual(rebased.source.members[0].thing, JSON.parse(JSON.stringify(changed[0])));
    assert.deepEqual(rebased.source.skippedMembers[0].thing, JSON.parse(JSON.stringify(changed[1])));
    assert.deepEqual(draft, original);
    for (const mutate of [record => { record.description = 'Changed mechanically.'; }, record => { record.count = 2; },
        record => { record.chargePool = { mode: 'discrete', unit: 'charge', amount: 1, capacity: 2 }; },
        record => { record.metadata.shortDescription = 'Unexpected mirror change'; }]) {
        const unsafe = structuredClone(changed); mutate(unsafe[0]);
        assert.throws(() => Migration.rebasePresentationChanges(draft, Migration.audit({ ...options, things: unsafe })), /changed|stale/i);
    }
    const forged = structuredClone(draft); forged.source.members[0].thing.description = 'Forged source.';
    assert.throws(() => Migration.rebasePresentationChanges(forged, current), /fingerprint|snapshot/i);
});

test('saved review rebases checked anchor initialization and repricing while preserving choices', () => {
    const Globals = require('../Globals.js');
    const oldConfig = Globals.config;
    Globals.config = { formulas: { items: { value: 'base_price * (5 + level) / (5 + base_level)' } } };
    try {
        const family = { id: 'itemfamily_bound', name: 'Bound Lamp', minimumRarity: rarity, maximumRarity: rarity,
            rarities: [rarity], variants: [{ name: 'Bound Lamp', rarity, itemOrScenery: 'item', description: 'A lamp.', value: 100, unscaledAttributeBonuses: [] }] };
        const bound = new Thing({ id: 'bound_review', name: family.name, description: 'A lamp.', thingType: 'item', rarity, level: 5,
            unscaledAttributeBonuses: [], metadata: { itemFamilyId: family.id, value: 100 } }).toJSON();
        const make = (id, bonus) => new Thing({ id, name: 'Conflicting Lamp', description: 'A lamp.', thingType: 'item', rarity, level: 2,
            attributeBonuses: [{ attribute: 'strength', bonus }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus }] }).toJSON();
        const records = [bound, make('review_one', 1), make('review_two', 2)];
        const options = { things: records, families: [family], rarityDefinitions: rarities,
            resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: null };
        options.sourceSaveFingerprint = Migration.audit({ ...options, gameEpoch: null }).sourceFingerprint;
        let draft = Migration.createDraft(Migration.audit(options));
        const group = draft.groups.find(entry => entry.members.some(member => member.thingId === 'review_one'));
        draft = Migration.setKeeper(draft, group.groupId, 'review_one');
        draft = Migration.setLock(draft, 'review_two', true);
        const [batch] = Migration.planRenameBatches(draft);
        draft = Migration.applyRenameResponse(draft, batch, '<itemRenames><item><thingId>review_two</thingId><name>Distinct Lamp</name></item></itemRenames>');
        const member = draft.groups.find(entry => entry.groupId === group.groupId).members.find(entry => entry.thingId === 'review_two');
        member.designFingerprint = 'legacy-design-fingerprint';
        const candidate = draft.renameCandidates.find(entry => entry.thingId === 'review_two');
        candidate.contextFingerprint = require('node:crypto').createHash('sha256').update(JSON.stringify({ designFingerprint: member.designFingerprint, locked: member.locked, thingId: member.thingId })).digest('hex');
        const attempts = candidate.attempts;
        const anchoredFamily = { ...family, valueAnchors: { [rarity]: { basePrice: 100, baseLevel: 5 } } };
        const updated = structuredClone(records);
        updated[0].metadata.itemValueAnchor = { basePrice: 100, baseLevel: 5 };
        const current = Migration.audit({ ...options, things: updated, families: [anchoredFamily] });
        const rebased = Migration.rebasePresentationChanges(draft, current);
        assert.equal(rebased.groups.find(entry => entry.groupId === group.groupId).keeperThingId, 'review_one');
        assert.ok(rebased.groups.find(entry => entry.groupId === group.groupId).members.find(entry => entry.thingId === 'review_two').locked);
        assert.equal(rebased.renameCandidates.find(entry => entry.thingId === 'review_two').proposedName, 'Distinct Lamp');
        assert.equal(rebased.renameCandidates.find(entry => entry.thingId === 'review_two').attempts, attempts);
        Globals.config = { formulas: { items: { value: 'base_price * 2' } } };
        const repriced = structuredClone(updated); repriced[0].metadata.value = 200;
        const savedOptions = { ...options, things: updated, families: [anchoredFamily], sourceSaveFingerprint: null };
        savedOptions.sourceSaveFingerprint = Migration.audit({ ...savedOptions, gameEpoch: null }).sourceFingerprint;
        let savedDraft = Migration.createDraft(Migration.audit(savedOptions));
        savedDraft = Migration.setKeeper(savedDraft, group.groupId, 'review_one');
        const repricedDraft = Migration.rebasePresentationChanges(savedDraft, Migration.audit({ ...savedOptions, things: repriced }));
        assert.equal(repricedDraft.groups.find(entry => entry.groupId === group.groupId).keeperThingId, 'review_one');
        const changed = structuredClone(updated); changed[0].description = 'Changed mechanics.';
        assert.throws(() => Migration.rebasePresentationChanges(draft, Migration.audit({ ...options, things: changed, families: [anchoredFamily] })), /changed|stale/i);
    } finally { Globals.config = oldConfig; }
});

for (const order of ['description-first', 'price-first']) test(`saved review permits ${order} presentation completion with checked repricing`, () => {
    const Globals = require('../Globals.js');
    const oldConfig = Globals.config;
    Globals.config = { formulas: { items: { value: 'base_price * (5 + level) / (5 + base_level)' } } };
    try {
        const [family] = ItemCatalogue.commitFamilies([{ name: 'Mixed Lamp', minimumRarity: rarity, maximumRarity: rarity,
            rarities: [rarity], variants: [{ name: 'Mixed Lamp', rarity, itemOrScenery: 'item', description: 'A lamp.', value: 100, unscaledAttributeBonuses: [] }],
            valueAnchors: { [rarity]: { basePrice: 100, baseLevel: 5 } } }]);
        const bound = new Thing({ id: 'mixed_bound', name: family.name, description: 'A lamp.', thingType: 'item', rarity, level: 5,
            unscaledAttributeBonuses: [], metadata: { itemFamilyId: family.id, value: 100, itemValueAnchor: { basePrice: 100, baseLevel: 5 } } });
        bound.metadata = { ...bound.metadata, itemReuseFingerprint: require('node:crypto').createHash('sha256').update(JSON.stringify(ItemCatalogue.blueprintFrom(bound))).digest('hex') };
        const make = (id, bonus) => new Thing({ id, name: 'Review Device', description: 'A device.', thingType: 'item', rarity, level: 2,
            attributeBonuses: [{ attribute: 'strength', bonus }], unscaledAttributeBonuses: [{ attribute: 'strength', bonus }] });
        const things = [bound, make('mixed_one', 1), make('mixed_two', 2)];
        const options = { things, rarityDefinitions: rarities, resolveHolder: () => ({ type: 'player', id: 'player' }), gameEpoch: 1, sourceSaveFingerprint: null };
        options.sourceSaveFingerprint = Migration.audit({ ...options, gameEpoch: null }).sourceFingerprint;
        let draft = Migration.createDraft(Migration.audit(options));
        const group = draft.groups.find(entry => entry.members.some(member => member.thingId === 'mixed_one'));
        draft = Migration.setKeeper(draft, group.groupId, 'mixed_one');
        const reprice = () => ItemCatalogue.initializeValueAnchors(things, { config: { formulas: { items: { value: 'base_price * 2' } } } });
        Globals.config = { formulas: { items: { value: 'base_price * 2' } } };
        if (order === 'description-first') { bound.shortDescription = 'A small lamp.'; reprice(); }
        else { reprice(); bound.shortDescription = 'A small lamp.'; }
        const rebased = Migration.rebasePresentationChanges(draft, Migration.audit(options));
        assert.equal(rebased.groups.find(entry => entry.groupId === group.groupId).keeperThingId, 'mixed_one');
        assert.equal(bound.metadata.value, 200);
        assert.equal(bound.shortDescription, 'A small lamp.');
    } finally { Globals.config = oldConfig; }
});
