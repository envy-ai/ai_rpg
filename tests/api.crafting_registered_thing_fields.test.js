const test = require('node:test');
const assert = require('node:assert/strict');

const Globals = require('../Globals.js');
const ModExtensionRegistry = require('../ModExtensionRegistry.js');
const Thing = require('../Thing.js');
const api = require('../api.js');

function registerImplantField(registry) {
    registry.registerEntityField({
        modName: 'implants',
        entityType: 'thing',
        fieldName: 'implantSlot',
        type: 'string',
        exposeToXmlParser: true,
        clearThingSlotWhenPresent: true,
        xmlPrompt: {
            placeholder: 'N/A unless this item can be installed as an implant.'
        }
    });
}

test('crafting Thing construction preserves registered parsed fields and clears normal slot', () => {
    assert.equal(typeof api.extractRegisteredThingBlueprintFields, 'function');

    const registry = new ModExtensionRegistry();
    registerImplantField(registry);
    const previousRegistry = Globals.modExtensionRegistry;
    Globals.modExtensionRegistry = registry;
    try {
        const blueprint = {
            implantSlot: 'dermal',
            slot: 'gloves'
        };
        const extracted = api.extractRegisteredThingBlueprintFields(blueprint);

        assert.deepEqual(extracted.values, { implantSlot: 'dermal' });
        assert.equal(extracted.shouldClearSlot, true);

        const thing = new Thing({
            name: 'Colony-Threaded Twitch Implant',
            description: 'A palm-sized subcutaneous implant.',
            thingType: 'item',
            slot: extracted.shouldClearSlot ? null : blueprint.slot,
            ...extracted.values,
            enrichStatusEffects: false
        });
        assert.equal(thing.implantSlot, 'dermal');
        assert.equal(thing.slot, null);
    } finally {
        Globals.modExtensionRegistry = previousRegistry;
        Thing.clear();
    }
});

test('canonical craft output retains registered implant field and clears equipment slot', async () => {
    const registry = new ModExtensionRegistry();
    registerImplantField(registry);
    const previousRegistry = Globals.modExtensionRegistry;
    Globals.modExtensionRegistry = registry;
    try {
        const result = await require('../CanonicalItemOutputBatch.js').prepare(
            [{ name: 'Implant', rarity: Thing.getAllRarityDefinitions()[0].key }],
            { session: { assertCurrent() {}, async resolve(entry) { return { ...entry, description: 'An implant.', implantSlot: 'dermal', slot: 'gloves' }; } },
                mutationService: new (require('../ThingMutationService.js'))(), resolveLevel: () => 1, scaleBonuses: bonuses => bonuses }
        );
        assert.equal(result.preparedEntries[0].candidate.implantSlot, 'dermal');
        assert.equal(result.preparedEntries[0].candidate.slot, null);
    } finally {
        Globals.modExtensionRegistry = previousRegistry;
        Thing.clear();
    }
});
