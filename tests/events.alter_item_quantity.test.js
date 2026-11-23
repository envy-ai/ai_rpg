const test = require('node:test');
const assert = require('node:assert/strict');

const Events = require('../Events.js');
const Thing = require('../Thing.js');
const Location = require('../Location.js');
const Region = require('../Region.js');

function clearLocationRegistry() {
    for (const location of Location.getAll()) {
        Location.removeFromIndex(location);
    }
}

test.afterEach(() => {
    Thing.clear();
    clearLocationRegistry();
    Region.clear();
});

test('alter_item parser captures quantity before new item name', () => {
    const parser = Events._buildParsers().alter_item;

    const parsed = parser(
        'Iron Arrow -> 2 -> Fire Arrow -> Flame-treated arrows. | Wood Plank -> all -> Charred Plank -> Burned evenly.',
    );

    assert.deepEqual(parsed, [
        {
            originalName: 'Iron Arrow',
            quantity: 2,
            newName: 'Fire Arrow',
            changeDescription: 'Flame-treated arrows.',
            from: 'Iron Arrow',
            to: 'Fire Arrow',
            description: 'Flame-treated arrows.',
        },
        {
            originalName: 'Wood Plank',
            quantity: 'all',
            newName: 'Charred Plank',
            changeDescription: 'Burned evenly.',
            from: 'Wood Plank',
            to: 'Charred Plank',
            description: 'Burned evenly.',
        },
    ]);
});

test('alter_item splits a partial stack and alters the new stack only', async () => {
    const region = new Region({
        id: 'region-test',
        name: 'Test Region',
        description: 'A test region.',
    });
    const location = new Location({
        id: 'location-test',
        name: 'Test Room',
        description: 'A test room.',
        regionId: region.id,
    });
    const arrowStack = new Thing({
        id: 'thing-iron-arrows',
        name: 'Iron Arrow',
        description: 'Plain iron arrows.',
        thingType: 'item',
        count: 5,
        rarity: 'rare',
    });
    location.addThingId(arrowStack.id);

    const alteredIds = [];
    Events.initialize({
        Location,
        findThingByName: (name) => Thing.getByName(name),
        alterThingByPrompt: async () => { throw new Error('unexpected scenery alteration'); },
        preparePortableAlterationByPrompt: async ({ thing: source, newName, changeDescription }) => {
            assert.equal(source, arrowStack); assert.equal(source.count, 5);
            return { commitTo(thing, { selectedQuantity }) {
            assert.equal(selectedQuantity, 2);
            assert.notEqual(thing.id, arrowStack.id);
            assert.equal(thing.count, 2);
            alteredIds.push(thing.id);
            thing.name = newName;
            thing.description = changeDescription;
            return {
                originalName: 'Iron Arrow',
                newName,
                changeDescription,
                thing,
            };
            } };
        },
    });

    const alteration = { originalName: 'Iron Arrow', quantity: 2, newName: 'Fire Arrow', changeDescription: 'Flame-treated arrows.' };
    try {
        await Events._handlers.alter_item.call(
            Events,
            [alteration],
            { location },
        );
    } finally {
        Events.initialize({});
    }

    assert.equal(arrowStack.name, 'Iron Arrow');
    assert.equal(arrowStack.count, 3);
    assert.equal(alteredIds.length, 1);

    const alteredStack = Thing.getById(alteredIds[0]);
    assert.ok(alteredStack);
    assert.equal(alteredStack.name, 'Fire Arrow');
    assert.equal(alteredStack.count, 2);
    assert.deepEqual(alteration.itemBefore, { itemId: alteredStack.id, name: 'Iron Arrow', rarity: 'rare', quantity: 2 });
    assert.deepEqual(alteration.itemAfter, { itemId: alteredStack.id, name: 'Fire Arrow', rarity: 'rare', quantity: 2 });
    assert.equal(alteredStack.metadata.locationId, location.id);
    assert.deepEqual(new Set(location.thingIds), new Set([arrowStack.id, alteredStack.id]));
});

test('alter_item keeps a partial split inside the source container', async () => {
    const chest = new Thing({
        id: 'thing-arrow-chest',
        name: 'Arrow Chest',
        description: 'A small arrow chest.',
        thingType: 'scenery',
        isContainer: true,
    });
    const arrowStack = new Thing({
        id: 'thing-container-arrows',
        name: 'Iron Arrow',
        description: 'Plain iron arrows.',
        thingType: 'item',
        count: 5,
    });
    chest.addInventoryItem(arrowStack);

    const alteredIds = [];
    Events.initialize({
        findThingByName: (name) => Thing.getByName(name),
        alterThingByPrompt: async () => { throw new Error('unexpected scenery alteration'); },
        preparePortableAlterationByPrompt: async ({ thing: source, newName, changeDescription }) => {
            assert.equal(source, arrowStack); assert.equal(source.count, 5);
            return { commitTo(thing, { selectedQuantity }) {
            assert.equal(selectedQuantity, 2);
            alteredIds.push(thing.id);
            thing.name = newName;
            thing.description = changeDescription;
            return {
                originalName: 'Iron Arrow',
                newName,
                changeDescription,
                thing,
            };
            } };
        },
    });

    try {
        await Events._handlers.alter_item.call(
            Events,
            [
                {
                    originalName: 'Iron Arrow',
                    quantity: 2,
                    newName: 'Fire Arrow',
                    changeDescription: 'Flame-treated arrows.',
                },
            ],
            {},
        );
    } finally {
        Events.initialize({});
    }

    const alteredStack = Thing.getById(alteredIds[0]);
    assert.ok(alteredStack);
    assert.equal(arrowStack.count, 3);
    assert.equal(alteredStack.count, 2);
    assert.equal(chest.hasInventoryItem(arrowStack.id), true);
    assert.equal(chest.hasInventoryItem(alteredStack.id), true);
    assert.equal(alteredStack.metadata.containerId, chest.id);
});

test('portable alteration rejects before splitting and rolls back a failed selected split', async () => {
    const ItemCatalogue = require('../ItemCatalogue.js');
    const chest = new Thing({ id: 'alter_failure_chest', name: 'Chest', description: 'A chest.', thingType: 'scenery', isContainer: true });
    const stack = new Thing({ id: 'alter_failure_stack', name: 'Iron Arrow', description: 'Arrows.', thingType: 'item', count: 5 });
    chest.addInventoryItem(stack);
    const things = new Map([[stack.id, stack], [chest.id, chest]]);
    const beforeIds = Thing.getAll().map(thing => thing.id).sort();
    const catalogue = ItemCatalogue.toJSON();
    for (const phase of ['planning', 'commit']) {
        Events.initialize({ things, findThingByName: () => stack, alterThingByPrompt: async () => { throw new Error('unexpected'); },
            preparePortableAlterationByPrompt: async () => {
                if (phase === 'planning') throw new Error('invalid phase one');
                return { commitTo() { throw new Error('injected commit failure'); } };
            } });
        await Events._handlers.alter_item.call(Events, [{ originalName: 'Iron Arrow', quantity: 2, newName: 'Fire Arrow', changeDescription: 'Change it.' }], {});
        assert.equal(stack.count, 5); assert.equal(chest.hasInventoryItem(stack.id), true);
        assert.deepEqual(Thing.getAll().map(thing => thing.id).sort(), beforeIds);
        assert.deepEqual([...things.keys()].sort(), beforeIds);
        assert.deepEqual(ItemCatalogue.toJSON(), catalogue);
    }
});

test('event item lookup accepts exact family and instance references without widening owner scope', () => {
    const owner = { id: 'owner_1' }, otherOwner = { id: 'owner_2' };
    const make = (id, family, holder) => {
        const thing = new Thing({ id, name: 'Lamp', description: 'A lamp.', thingType: 'item', count: 1, rarity: 'common', level: 1,
            metadata: { itemFamilyId: family } });
        thing.whoseInventory = () => [holder];
        return thing;
    };
    const first = make('event_lamp_1', 'itemfamily_1', owner);
    const second = make('event_lamp_2', 'itemfamily_1', owner);
    make('event_lamp_3', 'itemfamily_2', owner);
    make('event_lamp_4', 'itemfamily_1', otherOwner);
    Events.initialize({ things: new Map(Thing.getAll().map(thing => [thing.id, thing])) });
    assert.deepEqual(Events._findThingsByExactName('itemfamily_1', { owner }).map(thing => thing.id), [first.id, second.id]);
    assert.deepEqual(Events._findThingsByExactName(first.id, { owner }).map(thing => thing.id), [first.id]);
    assert.equal(Events._findThingsByExactName('Lamp', { owner }).length, 3);
});
