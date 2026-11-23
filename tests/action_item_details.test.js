'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { indexActionItemFamilies, indexRemoteActionItemFamilies, parseActionItemSelection, renderActionItemDetails, buildActionItemSelectionTask } = require('../ActionItemDetails.js');
const item = (id, family, extra = {}) => ({ id, name: 'Lamp', itemFamilyId: family, rarity: 'common', level: 2, count: 1,
    shortDescription: 'A lamp.', statusEffects: [], ...extra });
function fixture() {
    return { itemFamilySummaryOnly: true, Globals: { saveFileSaveVersion: 1 }, config: {}, rarityDefinitions: [{ key: 'common' }],
        setting: { currencyName: 'coin' }, currentPlayer: { name: 'Player', inventory: [item('player_lamp', 'itemfamily_1'), item('hidden', 'itemfamily_1', { hiddenFromPlayer: true })] },
        party: [{ id: 'p', name: 'Ally', inventory: [item('ally_lamp', 'itemfamily_1')] }],
        npcs: [{ id: 'n', name: 'Merchant', inventory: [item('other', 'itemfamily_2')] }],
        currentLocation: { name: 'Room', items: [item('ground', 'itemfamily_1')] }, itemsInScene: [] };
}

test('selected family expands only visible exact records grouped by holder', () => {
    const context = fixture(), families = indexActionItemFamilies(context);
    const output = renderActionItemDetails(context, families, ['itemfamily_1']);
    for (const text of ["Player's inventory", "Ally's inventory", 'Room scene', 'player_lamp', 'ally_lamp', 'ground']) assert.ok(output.includes(text), text);
    assert.doesNotMatch(output, /hidden|itemfamily_2|other|Merchant/);
    assert.equal(renderActionItemDetails(context, families, []), '');
    assert.match(buildActionItemSelectionTask('Use A & B'), /Use A &amp; B/);
});

test('selection parser validates exact unique listed family IDs and maximum', () => {
    const available = new Set(Array.from({ length: 11 }, (_, index) => `itemfamily_${index}`));
    assert.deepEqual(parseActionItemSelection('<itemFamilySelection/>', available), []);
    assert.deepEqual(parseActionItemSelection('<itemFamilySelection><familyId>itemfamily_1</familyId></itemFamilySelection>', available), ['itemfamily_1']);
    assert.throws(() => parseActionItemSelection('<itemFamilySelection><familyId>unknown</familyId></itemFamilySelection>', available), /listed family ID/);
    assert.throws(() => parseActionItemSelection('<itemFamilySelection><familyId>itemfamily_1</familyId><familyId>itemfamily_1</familyId></itemFamilySelection>', available), /repeats/);
    assert.throws(() => parseActionItemSelection(`<itemFamilySelection>${Array.from(available, id => `<familyId>${id}</familyId>`).join('')}</itemFamilySelection>`, available), /at most 10/);
    assert.throws(() => parseActionItemSelection('<itemFamilySelection><familyId>itemfamily_1</itemFamilySelection>', available));
});


test('remote-only families enter selection with location, while local and hidden sources remain excluded', () => {
    const context = fixture();
    const local = indexActionItemFamilies(context);
    const rows = [
        { locationId: 'house', locationName: "Bob's house", holder: 'Chest', item: item('remote_lamp', 'itemfamily_1') },
        { locationId: 'house', locationName: "Bob's house", holder: 'Shelf', item: item('remote_key', 'itemfamily_3', { name: 'Key' }) },
        { locationId: 'house', locationName: "Bob's house", holder: 'Shelf', item: item('secret_key', 'itemfamily_4', { hiddenFromPlayer: true }) }
    ];
    const remote = indexRemoteActionItemFamilies(local, rows);
    assert.equal(remote.has('itemfamily_1'), false);
    assert.equal(remote.has('itemfamily_3'), true);
    assert.equal(remote.has('itemfamily_4'), false);
    const ids = new Set([...local.keys(), ...remote.keys()]);
    const selected = parseActionItemSelection('<itemFamilySelection><familyId>itemfamily_3</familyId></itemFamilySelection>', ids);
    const details = renderActionItemDetails(context, local, selected, remote);
    assert.match(details, /remote_key/); assert.match(details, /\(Location: Bob(?:&#39;|&apos;|')s house\)/);
    assert.doesNotMatch(details, /secret_key|remote_lamp/);
    const localDetails = renderActionItemDetails(context, local, ['itemfamily_1'], remote);
    assert.match(localDetails, /player_lamp/); assert.doesNotMatch(localDetails, /Location:|remote_lamp/);
    const task = buildActionItemSelectionTask('Find the key', '* Key [itemfamily_3] (Location: Bob\'s house)');
    assert.match(task, /itemfamily_3/); assert.match(task, /Location: Bob/);
});

test('remote populated container reports contents without revealing unselected children', () => {
    const context = fixture(), local = indexActionItemFamilies(context);
    const remote = indexRemoteActionItemFamilies(local, [{ locationId: 'house', locationName: "Bob's house", holder: 'Shelf',
        item: item('remote_box', 'itemfamily_box', { name: 'Box', isContainer: true, hasUnexpandedContents: true }) }]);
    const details = renderActionItemDetails(context, local, ['itemfamily_box'], remote);
    assert.match(details, /remote_box/); assert.match(details, /container/);
    assert.doesNotMatch(details, /container empty|containerContents|secret_child/);
});
