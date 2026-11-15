'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Index = require('../ItemFamilyReferenceIndex.js');
function fixture() { return { things: { a: { id: 'a', name: 'Lamp', thingType: 'item' }, b: { id: 'b', name: 'Lamp', thingType: 'item' }, c: { id: 'c', name: 'Lamp', thingType: 'item' } }, players: { p: { id: 'p', inventory: ['a', 'b'] }, q: { id: 'q', inventory: ['c'] } }, quest: { targetItemId: 'b', targetItemName: 'Lamp', description: 'The tale mentions b and Lamp.' } }; }

test('checked holder-local redirect edits structured references and deduplicates ledger without changing prose', () => {
    const source = fixture(), before = structuredClone(source);
    const index = new Index(source);
    const edits = index.prepareRedirects([{ fromThingId: 'b', toThingId: 'a' }]);
    assert.deepEqual(edits.find(edit => edit.path.join('.') === 'players.p.inventory').after, ['a']);
    assert.equal(edits.find(edit => edit.path.join('.') === 'quest.targetItemId').after, 'a');
    assert.ok(!edits.some(edit => edit.path.join('.') === 'quest.description'));
    assert.deepEqual(source, before);
    assert.throws(() => index.prepareRedirects([{ fromThingId: 'b', toThingId: 'c' }]), /cross real holders/i);
});

test('name mappings use the associated exact role ID and reject ambiguous name-only references', () => {
    const source = fixture(); source.quest.sourceItemId = 'a'; source.quest.sourceItemName = 'Lamp';
    const index = new Index(source);
    const edits = index.prepareNameMappings([{ originalName: 'Lamp', newName: 'Bright Lamp', thingId: 'b' }]);
    assert.deepEqual(edits.map(edit => edit.path.join('.')), ['quest.targetItemName']);
    assert.equal(edits[0].after, 'Bright Lamp');
    source.quest.itemName = 'Lamp';
    assert.throws(() => new Index(source).prepareNameMappings([{ originalName: 'Lamp', newName: 'Bright Lamp', thingId: 'b' }]), /name-only reference.*multiple/i);
});

test('unsupported exact and compound ID references stop retirement instead of guessing', () => {
    for (const value of ['b', 'prefix:b']) {
        const source = fixture(); source.quest.customPointer = value;
        assert.throws(() => new Index(source).prepareRedirects([{ fromThingId: 'b', toThingId: 'a' }]), /unsupported/i);
    }
});

test('native salvage recovered-item history redirects exact IDs and leaves prose untouched', () => {
    const source = fixture();
    source.chatHistory = [{ content: 'The story still mentions b.', metadata: { salvageRecoveredItemIds: ['b', 'c'], salvageSummary: 'Recovered b.' } }];
    const before = structuredClone(source);
    const edits = new Index(source).prepareRedirects([{ fromThingId: 'b', toThingId: 'a' }]);
    const edit = edits.find(value => value.path.join('.') === 'chatHistory.0.metadata.salvageRecoveredItemIds.0');
    assert.equal(edit.after, 'a'); assert.equal(edit.before, 'b');
    assert.ok(!edits.some(value => value.path.join('.').endsWith('content') || value.path.join('.').endsWith('salvageSummary')));
    assert.deepEqual(source, before);
    source.chatHistory[0].metadata.salvageRecoveredItemIds = ['a', 'b'];
    const collisionEdits = new Index(source).prepareRedirects([{ fromThingId: 'b', toThingId: 'a' }]);
    assert.equal(collisionEdits.find(value => value.path.join('.') === 'chatHistory.0.metadata.salvageRecoveredItemIds.1').after, 'a');
});

test('native container-transfer history preserves parallel labels and positions across multiple redirects', () => {
    const source = fixture(); source.players.p.inventory = ['a', 'b', 'c']; source.players.q.inventory = [];
    source.chatHistory = [{ type: 'container-transfer', content: 'Moved b and c.', metadata: {
        itemIds: ['a', 'b', 'c'], itemNames: ['Lamp × 2', 'Lamp × 3', 'Lamp × 4'], quantityText: '9 items total' } }];
    const before = structuredClone(source), index = new Index(source);
    const edits = index.prepareRedirects([{ fromThingId: 'b', toThingId: 'a' }, { fromThingId: 'c', toThingId: 'a' }]);
    assert.equal(edits.find(edit => edit.path.join('.') === 'chatHistory.0.metadata.itemIds.1').after, 'a');
    assert.equal(edits.find(edit => edit.path.join('.') === 'chatHistory.0.metadata.itemIds.2').after, 'a');
    assert.ok(!edits.some(edit => /itemNames|quantityText|content/.test(edit.path.join('.'))));
    assert.deepEqual(source, before);
    for (const bad of [
        { type: 'other', itemNames: ['Lamp × 2', 'Lamp × 3', 'Lamp × 4'] },
        { type: 'container-transfer', itemNames: ['Lamp × 2'] },
        { type: 'container-transfer', itemNames: null }
    ]) {
        const malformed = structuredClone(source); malformed.chatHistory[0].type = bad.type; malformed.chatHistory[0].metadata.itemNames = bad.itemNames;
        assert.throws(() => new Index(malformed).prepareRedirects([{ fromThingId: 'b', toThingId: 'a' }]), error => error.code === 'ITEM_REDIRECT_UNSAFE');
    }
});
