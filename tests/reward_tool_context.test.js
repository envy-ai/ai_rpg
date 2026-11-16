'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { createChatToolRuntime } = require('../chat_tool_calls');
const Ownership = require('../CharacterOwnershipService'); const Operations = require('../RewardToolOperations'); const Context = require('../RewardPromptContext');

test('accepted ownership tool command replays after later transfer and rejects altered input', () => {
    const player = { id: 'p1', name: 'Hero', health: 10 }, a = { id: 'n1', name: 'One', health: 10 }, b = { id: 'n2', name: 'Two', health: 10 };
    const actors = new Map([player, a, b].map(row => [row.id, row])), target = { id: 'loc1', name: 'House' }, history = [];
    const service = new Ownership({ getLocation: id => id === target.id ? target : null, getCharacter: id => actors.get(id) });
    const ops = new Operations({ getHistory: () => history, getPlayer: () => player, appendEntry: entry => { const row = { ...entry, id: 'saved-op' }; history.push(row); return row; }, assertCurrent: () => {} });
    const request = { command: 'gain', targetKind: 'location', targetId: 'loc1', recipientCharacterId: a.id, reason: 'The deed was awarded.' };
    const args = { toolName: 'changeCharacterOwnership', toolCallId: 'call1', roundKey: 'round1', request, sourceText: 'A deed was awarded.', category: 'ownership_operation' };
    const prepare = ({ operationId, source }) => service.prepareGain({ ...request, operationId, source: { source: 'event', reason: request.reason, ...source } });
    const command = ops.accept(args, prepare); const first = service.commit(command);
    service.commit(service.prepareTransfer({ targetKind: 'location', targetId: 'loc1', recipientCharacterId: b.id, source: { source: 'admin', reason: 'Transfer.', authority: 'administrative' } }));
    assert.deepEqual(service.commit(ops.accept(args, () => assert.fail('must reuse accepted command'))), first);
    assert.equal(service.read(target).ownerCharacterId, b.id); assert.equal(history.length, 1);
    assert.throws(() => ops.accept({ ...args, request: { ...request, recipientCharacterId: b.id } }, prepare), /different input/);
});

test('reward prompt context contains only relevant properties and living nearby actors', () => {
    const player = { id: 'p1', name: 'Hero', health: 10, getPartyMembers: () => ['n1'], individualFavorGrants: {} };
    const actors = new Map([[player.id, player], ['n1', { id: 'n1', name: 'Companion', health: 5, isNPC: true }], ['n2', { id: 'n2', name: 'Local', health: 5, isNPC: true }], ['far', { id: 'far', name: 'Distant', health: 5 }]]);
    const region = { id: 'r1', name: 'Region' }, pending = { id: 'r2', name: 'Next' }, location = { id: 'l1', name: 'Room', regionId: 'r1', npcIds: ['n2'], stubMetadata: { targetRegionId: 'r2' } };
    const calls = []; const result = Context.build({ player, location, region, regions: new Map([['r1', region]]), pendingRegions: new Map([['r2', pending]]), findCharacter: id => { calls.push(id); return actors.get(id); } });
    assert.deepEqual(result.properties.map(row => row.id), ['l1', 'r1', 'r2']); assert.equal(result.properties[2].isStub, true);
    assert.deepEqual(result.recipients.map(row => row.id), ['p1', 'n1', 'n2']); assert.equal(calls.includes('far'), false);
});

function createNativeToolRuntime(characters, history, overrides = {}) {
    return createChatToolRuntime({
        getConfig: () => ({ ai: { max_tool_rounds: 1 } }),
        getChatHistory: () => history,
        isAssistantProseLikeEntry: () => true,
        serializeNpcForClient: () => ({}),
        buildLocationResponse: () => ({}),
        getCurrentPlayer: () => characters.find(character => character.isNPC === false) || null,
        createLocationFromEvent: async () => {
            throw new Error('createLocationFromEvent should not be reached.');
        },
        createRegionStubFromEvent: async () => {
            throw new Error('createRegionStubFromEvent should not be reached.');
        },
        generateItemsByNames: async () => [],
        ensureExitConnection: () => {
            throw new Error('ensureExitConnection should not be reached.');
        },
        findRegionByLocationId: () => null,
        LLMClient: {
            ...require('./helpers/llmClientRuntimeFixture.js'),
            chatCompletion: async () => '',
            logPrompt: () => {},
            formatMessagesForErrorLog: messages => JSON.stringify(messages)
        },
        Player: { getAll: () => characters, getById: id => characters.find(character => character.id === id) || null },
        Thing: { getAll: () => [] },
        Location: {},
        Region: {},
        getGameLocations: () => new Map(),
        getFactions: () => new Map(),
        getRegionsMap: () => new Map(),
        getPendingRegionStubs: () => new Map(),
        ...overrides
    });
}


test('native ownership chat tool retains accepted command across cache loss and later transfer', async () => {
    const Globals = require('../Globals'); const history = [], context = {};
    const player = { id: 'tool-p1', name: 'Hero', health: 10, isNPC: false }, a = { id: 'tool-n1', name: 'One', health: 10, isNPC: true }, b = { id: 'tool-n2', name: 'Two', health: 10, isNPC: true };
    const actors = new Map([player, a, b].map(row => [row.id, row])); const target = { id: 'tool-l1', name: 'House' };
    const service = new Ownership({ getLocation: id => id === target.id ? target : null, getCharacter: id => actors.get(id) });
    const old = { service: Globals.characterOwnershipService, append: Globals.appendChatEntry, assert: Globals.assertRewardGameplayCurrent, context: Globals.getRewardGameplayContext, emit: Globals.emitToClient };
    Globals.characterOwnershipService = service; Globals.appendChatEntry = entry => { const row = { ...entry, id: `saved-${history.length}` }; history.push(row); return row; }; Globals.assertRewardGameplayCurrent = () => {}; Globals.getRewardGameplayContext = () => context; Globals.emitToClient = () => {};
    try {
        const runtime = createNativeToolRuntime([player, a, b], history);
        const request = { command: 'gain', targetKind: 'location', targetId: target.id, recipientCharacterId: a.id, reason: 'The deed was awarded.' };
        const call = args => runtime.executeChatToolCall({ id: 'tool-call-1', functionName: 'changeCharacterOwnership', argumentsObject: args, argumentsText: JSON.stringify(args) }, { resultCache: { roundKey: 'round1', entries: new Map() }, toolSourceText: 'The deed was awarded.' });
        const first = await call(request); assert.equal(first.metadata.mutationReceipt.committed, true);
        const Persistence = require('../RewardStatePersistence'), Identity = require('../FavorIdentityRegistry');
        const liveBefore = Persistence.capture(), identityBefore = Identity.snapshot();
        assert.doesNotThrow(() => Persistence.validate({ chatHistory: structuredClone(history) }));
        const corrupt = structuredClone(history); corrupt[0].metadata.rewardToolOperation.command.source.section = 'forged';
        assert.throws(() => Persistence.validate({ chatHistory: corrupt }), /fingerprint|source.section|tool:/);
        assert.deepEqual(Persistence.capture(), liveBefore); assert.deepEqual(Identity.snapshot(), identityBefore);

        service.commit(service.prepareTransfer({ targetKind: 'location', targetId: target.id, recipientCharacterId: b.id, source: { source: 'admin', reason: 'Transfer.', authority: 'administrative' } }));
        const replay = await call(request); assert.equal(replay.metadata.mutationReceipt.operationId, first.metadata.mutationReceipt.operationId); assert.equal(service.read(target).ownerCharacterId, b.id); assert.equal(history.length, 1);
        const changed = await call({ ...request, recipientCharacterId: b.id }); assert.equal(changed.metadata.error, true); assert.match(changed.content, /different input/);
    } finally { Globals.characterOwnershipService = old.service; Globals.appendChatEntry = old.append; Globals.assertRewardGameplayCurrent = old.assert; Globals.getRewardGameplayContext = old.context; Globals.emitToClient = old.emit; }
});

test('native individual favor tool creates one detached promise and replays after cache loss', async () => {
    const Globals = require('../Globals'), Individual = require('../IndividualFavor'), Grants = require('../IndividualFavorGrants'), Identity = require('../FavorIdentityRegistry');
    const history = [], context = {}, grants = new Map();
    const player = { id: 'grant-tool-player', name: 'Hero', health: 10, isNPC: false, getIndividualFavorGrant: id => grants.get(id) || null, grantIndividualFavor: (id, value) => grants.set(id, value), removeIndividualFavorGrant: id => grants.delete(id) };
    const provider = { id: 'grant-tool-provider', name: 'Healer', health: 10, isNPC: true };
    const snapshot = Identity.snapshot(), old = { append: Globals.appendChatEntry, assert: Globals.assertRewardGameplayCurrent, context: Globals.getRewardGameplayContext, emit: Globals.emitToClient };
    Globals.appendChatEntry = entry => { const row = { ...entry, id: `saved-${history.length}` }; history.push(row); return row; }; Globals.assertRewardGameplayCurrent = () => {}; Globals.getRewardGameplayContext = () => context; Globals.emitToClient = () => {};
    try {
        const runtime = createNativeToolRuntime([player, provider], history);
        const request = { providerCharacterId: provider.id, reason: 'The healer promised repeatable aid.', newFavorXml: '<newFavor><name>Aid</name><shortDescription>Help.</shortDescription><description>Repeatable help.</description><cooldown>1 day</cooldown><presence>anywhere</presence><effect><type>none</type></effect></newFavor>' };
        const call = args => runtime.executeChatToolCall({ id: 'grant-call-1', functionName: 'grantIndividualFavor', argumentsObject: args, argumentsText: JSON.stringify(args) }, { resultCache: { roundKey: 'round-grant', entries: new Map() }, toolSourceText: 'The healer promised aid.' });
        const first = await call(request); assert.ok(first.metadata.mutationReceipt, first.content); assert.equal(first.metadata.mutationReceipt.committed, true); assert.equal(Individual.forProvider(provider.id).length, 1); assert.equal(grants.size, 1);
        const replay = await call(request); assert.equal(replay.metadata.mutationReceipt.operationId, first.metadata.mutationReceipt.operationId); assert.equal(Individual.forProvider(provider.id).length, 1); assert.equal(history.length, 1);
        const changed = await call({ ...request, reason: 'Changed evidence.' }); assert.equal(changed.metadata.error, true); assert.match(changed.content, /different input/);
    } finally { Grants.clear(); Individual.clear(); Identity.restore(snapshot); Globals.appendChatEntry = old.append; Globals.assertRewardGameplayCurrent = old.assert; Globals.getRewardGameplayContext = old.context; Globals.emitToClient = old.emit; }
});

test('seeded native stub tools validate recipients before creation and grant exact location or pending region', async () => {
    const Globals = require('../Globals'), Location = require('../Location'), Region = require('../Region');
    const player = { id: 'seed-player', name: 'Hero', health: 10, isNPC: false, currentLocation: 'seed-origin' }, dead = { id: 'seed-dead', name: 'Dead', health: 0, isNPC: true };
    const actors = new Map([[player.id, player], [dead.id, dead]]), history = [], current = {}, pending = new Map(); let created = 0;
    const region = new Region({ id: 'seed-region', name: 'Region', description: 'A region.' });
    const origin = new Location({ id: 'seed-origin', name: 'Origin', description: 'Origin.', regionId: region.id });
    const locations = new Map([[origin.id, origin]]), regions = new Map([[region.id, region]]);
    const service = new Ownership({ getLocation: id => locations.get(id), getRegion: id => regions.get(id), getPendingRegion: id => pending.get(id), getCharacter: id => actors.get(id) });
    const old = { service: Globals.characterOwnershipService, append: Globals.appendChatEntry, assert: Globals.assertRewardGameplayCurrent, context: Globals.getRewardGameplayContext, emit: Globals.emitToClient };
    Globals.characterOwnershipService = service; Globals.appendChatEntry = entry => { const row = { ...entry, id: `seed-op-${history.length}` }; history.push(row); return row; }; Globals.assertRewardGameplayCurrent = () => {}; Globals.getRewardGameplayContext = () => current; Globals.emitToClient = () => {};
    try {
        const runtime = createNativeToolRuntime([player, dead], history, { Location, Region, getGameLocations: () => locations, getRegionsMap: () => regions, getPendingRegionStubs: () => pending,
            createLocationFromEvent: async ({ name }) => { created++; const loc = new Location({ id: `seed-location-${created}`, name, description: 'Stub.', regionId: region.id, isStub: true }); locations.set(loc.id, loc); return loc; },
            createRegionStubFromEvent: async ({ name, travelTimeMinutes }) => { created++; const id = `seed-pending-${created}`; pending.set(id, { id, name }); new Region({ id, name, description: 'Pending fixture.' }); const entry = new Location({ id: `seed-entry-${created}`, name: `${name} entry`, description: 'Entry.', regionId: id, isStub: true, stubMetadata: { targetRegionId: id } }); locations.set(entry.id, entry); if (travelTimeMinutes) { const Exit = require('../LocationExit'); origin.addExit(`region-route-${created}`, new Exit({ description: 'Route.', destination: entry.id, destinationRegion: id, travelTimeMinutes, bidirectional: true })); } return entry; },
            ensureExitConnection: (from, to, options) => { const Exit = require('../LocationExit'); from.addExit(`seed-route-${created}`, new Exit({ description: 'Route.', destination: to.id, travelTimeMinutes: options.travelTimeMinutes || 1, bidirectional: true })); } });
        const call = (name, id, args) => runtime.executeChatToolCall({ id, functionName: name, argumentsObject: args, argumentsText: JSON.stringify(args) }, { resultCache: { roundKey: 'seed-round', entries: new Map() }, toolSourceText: 'The deed was granted.' });
        const invalid = await call('createLocationStub', 'dead-seed', { locationName: 'Dead House', ownership: { ownerCharacterId: dead.id, reason: 'Grant.' } });
        assert.equal(invalid.metadata.error, true); assert.equal(created, 0);
        const missing = await call('createLocationStub', 'missing-seed', { locationName: 'Missing House', ownership: { ownerCharacterId: 'missing', reason: 'Grant.' } });
        assert.equal(missing.metadata.error, true); assert.equal(created, 0);
        const locationResult = await call('createLocationStub', 'location-seed', { locationName: 'Owned House', ownership: { ownerCharacterId: player.id, reason: 'The deed was granted.' } });
        assert.equal(locationResult.metadata.status, 'success'); assert.equal(service.read(locations.get(locationResult.metadata.locationId)).ownerCharacterId, player.id);
        const regionResult = await call('createRegionStub', 'region-seed', { regionName: 'New Region', ownership: { ownerCharacterId: player.id, reason: 'The region was granted.' } });
        assert.equal(regionResult.metadata.status, 'success', regionResult.content); assert.equal(service.read(pending.get(regionResult.metadata.regionId)).ownerCharacterId, player.id);
        assert.equal(service.read(locations.get(regionResult.metadata.entryStubLocationId)).ownerCharacterId, null);
        const exitResult = await call('createExit', 'exit-seed', { fromLocation: origin.id, toRegion: 'Exit Region', travelTimeMinutes: 5, ownership: { ownerCharacterId: player.id, reason: 'The region was granted.' } });
        assert.equal(exitResult.metadata.status, 'success', exitResult.content); assert.equal(service.read(pending.get(exitResult.metadata.destinationRegionId)).ownerCharacterId, player.id);
        assert.equal(service.read(locations.get(exitResult.metadata.destinationLocationId)).ownerCharacterId, null);
        const plain = await call('createLocationStub', 'plain-seed', { locationName: 'Unowned House' });
        assert.equal(service.read(locations.get(plain.metadata.locationId)).ownerCharacterId, null);
        const raw = await call('createLocationStub', 'raw-seed', { locationName: 'Bad', revision: 3 }); assert.equal(raw.metadata.error, true); assert.equal(created, 4);
        const provenance = await call('createRegionStub', 'raw-provenance', { regionName: 'Bad', provenance: { source: 'event' } }); assert.equal(provenance.metadata.error, true); assert.equal(created, 4);
    } finally { Location.clear(); Region.clear(); Globals.characterOwnershipService = old.service; Globals.appendChatEntry = old.append; Globals.assertRewardGameplayCurrent = old.assert; Globals.getRewardGameplayContext = old.context; Globals.emitToClient = old.emit; }
});
