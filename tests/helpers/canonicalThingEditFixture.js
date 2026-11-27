'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const Thing = require('../../Thing.js');
const ItemCatalogue = require('../../ItemCatalogue.js');
const ThingMutationService = require('../../ThingMutationService.js');
const CanonicalItemFamilyService = require('../../CanonicalItemFamilyService.js');
const { validateHiddenDiscoveryPair } = require('../../HiddenDiscovery.js');

function routeFor(items, mutationService = new ThingMutationService(), scaleBonuses = bonuses => bonuses, art = {}) {
    const source = fs.readFileSync(require.resolve('../../api.js'), 'utf8');
    const start = source.indexOf("        app.put('/api/things/:id',");
    const end = source.indexOf("        app.post('/api/things/:id/separate'", start);
    assert.ok(start >= 0 && end > start);
    let handler;
    const context = { app: { put(_path, fn) { handler = fn; } }, things: items, Thing, ItemCatalogue, CanonicalItemFamilyService,
        withRewardGameplayOperation: handler => handler,
        thingMutationService: mutationService, validateHiddenDiscoveryPair,
        extractThingBooleanFlagsFromPayload: payload => Object.hasOwn(payload, 'isHarvestable') ? { isHarvestable: payload.isHarvestable } : {}, getRegisteredThingPayloadFields: () => [],
        extractRegisteredThingPayloadFieldValues: () => ({ values: {}, shouldClearSlot: false }),
        applyRegisteredThingPayloadFieldValues: () => {}, applyThingBooleanFlagsToInstance: (thing, flags) => { if (Object.hasOwn(flags, 'isHarvestable')) thing.isHarvestable = flags.isHarvestable; },
        shouldGenerateThingImage: () => false, scaleAttributeBonusesForItem: scaleBonuses, ...art, console };
    vm.createContext(context); vm.runInContext(source.slice(start, end), context);
    return async (id, body) => {
        const result = { status: 200 };
        await handler({ params: { id }, body }, { status(code) { result.status = code; return this; }, json(data) { result.body = data; return this; } });
        return result;
    };
}


module.exports = { routeFor };
