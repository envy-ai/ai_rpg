const test = require('node:test');
const assert = require('node:assert/strict');

const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Region = require('../Region.js');
const Location = require('../Location.js');

test('Player.currentVehicle exposes computed trip-state fields for prompts', () => {
    const previousPlayer = Globals.currentPlayer;
    const previousConfig = Globals.config;
    const createdLocations = [];

    Player.clearRuntimeRegistries();
    Region.clear();
    Globals.config = {
        ...(previousConfig && typeof previousConfig === 'object' ? previousConfig : {}),
        baseHealthPerLevel: Number.isFinite(previousConfig?.baseHealthPerLevel)
            ? previousConfig.baseHealthPerLevel
            : 10
    };

    try {
        const region = new Region({
            id: 'test-region-current-vehicle',
            name: 'Mourning Star',
            description: 'A compact drift-capable starship.',
            vehicleInfo: {
                pendingDestination: {
                    rawText: 'Derelict Sector|',
                    regionName: 'Derelict Sector',
                    locationId: 'test-destination-location'
                },
                ETA: 135,
                departureTime: 110,
                vehicleExitId: 'test-vehicle-exit'
            }
        });

        const currentLocation = new Location({
            id: 'test-current-vehicle-location',
            name: 'Cockpit',
            description: 'A cramped cockpit wrapped in instrument glow.',
            regionId: region.id
        });
        createdLocations.push(currentLocation);

        const destinationLocation = new Location({
            id: 'test-destination-location',
            name: 'Derelict Sector Approach',
            description: 'A debris-lined approach corridor.',
            regionId: region.id
        });
        createdLocations.push(destinationLocation);

        const player = new Player({
            id: 'test-player-current-vehicle',
            name: 'Exis',
            location: currentLocation.id,
            elapsedTime: 100
        });
        Globals.currentPlayer = player;

        let currentVehicle = player.currentVehicle;
        assert.ok(currentVehicle);
        assert.equal(currentVehicle.vehicleKind, 'region');
        assert.equal(currentVehicle.destination, 'Derelict Sector');
        assert.equal(currentVehicle.destinationResolved, false);
        assert.deepEqual(currentVehicle.pendingDestination, {
            rawText: 'Derelict Sector|',
            regionName: 'Derelict Sector',
            locationName: null,
            regionId: null,
            locationId: 'test-destination-location'
        });
        assert.equal(currentVehicle.minutesToDestination, 35);
        assert.equal(currentVehicle.timeToDestination, '35 minutes');
        assert.equal(currentVehicle.isUnderway, false);
        assert.equal(currentVehicle.hasArrived, false);
        assert.equal(currentVehicle.isArriving, false);
        assert.deepEqual(currentVehicle.allowedDestinations, []);
        assert.equal(currentVehicle.vehicleInfo.isUnderway, false);
        assert.equal(currentVehicle.vehicleInfo.hasArrived, false);
        assert.equal(currentVehicle.vehicleInfo.isArriving, false);
        assert.equal(currentVehicle.vehicleInfo.destinationResolved, false);

        region.vehicleInfo = {
            currentDestination: 'test-destination-location',
            ETA: 135,
            departureTime: 100,
            vehicleExitId: 'test-vehicle-exit'
        };

        currentVehicle = player.currentVehicle;
        assert.ok(currentVehicle);
        assert.equal(currentVehicle.destination, 'Derelict Sector Approach');
        assert.equal(currentVehicle.destinationResolved, true);
        assert.equal(currentVehicle.pendingDestination, null);
        assert.equal(currentVehicle.minutesToDestination, 35);
        assert.equal(currentVehicle.timeToDestination, '35 minutes');
        assert.equal(currentVehicle.isUnderway, true);
        assert.equal(currentVehicle.hasArrived, false);
        assert.equal(currentVehicle.isArriving, false);
        assert.equal(currentVehicle.vehicleInfo.isUnderway, true);
        assert.equal(currentVehicle.vehicleInfo.hasArrived, false);
        assert.equal(currentVehicle.vehicleInfo.isArriving, false);

        Globals.elapsedTime = 135;
        currentVehicle = player.currentVehicle;
        assert.ok(currentVehicle);
        assert.equal(currentVehicle.minutesToDestination, 0);
        assert.equal(currentVehicle.timeToDestination, '0 minutes');
        assert.equal(currentVehicle.isUnderway, false);
        assert.equal(currentVehicle.hasArrived, true);
        assert.equal(currentVehicle.isArriving, true);
        assert.equal(currentVehicle.vehicleInfo.isUnderway, false);
        assert.equal(currentVehicle.vehicleInfo.hasArrived, true);
        assert.equal(currentVehicle.vehicleInfo.isArriving, true);

        region.vehicleInfo = {
            currentDestination: null,
            pendingDestination: null,
            destinations: ['test-destination-location'],
            ETA: null,
            departureTime: null,
            vehicleExitId: null
        };

        currentVehicle = player.currentVehicle;
        assert.ok(currentVehicle);
        assert.equal(currentVehicle.minutesToDestination, null);
        assert.equal(currentVehicle.timeToDestination, null);
        assert.equal(currentVehicle.isUnderway, false);
        assert.equal(currentVehicle.hasArrived, false);
        assert.equal(currentVehicle.isArriving, false);
        assert.deepEqual(currentVehicle.allowedDestinations, [{
            kind: 'location',
            routeEntry: 'test-destination-location',
            locationId: 'test-destination-location',
            locationName: 'Derelict Sector Approach',
            regionId: 'test-region-current-vehicle',
            regionName: 'Mourning Star'
        }]);

        region.vehicleInfo = null;
        currentLocation.vehicleInfo = {
            currentDestination: null,
            pendingDestination: null,
            destinations: ['test-destination-location'],
            ETA: null,
            departureTime: null,
            vehicleExitId: null
        };
        currentVehicle = player.currentVehicle;
        assert.ok(currentVehicle);
        assert.equal(currentVehicle.vehicleKind, 'location');
        assert.equal(currentVehicle.name, 'Cockpit');
        assert.deepEqual(currentVehicle.allowedDestinations, [{
            kind: 'location',
            routeEntry: 'test-destination-location',
            locationId: 'test-destination-location',
            locationName: 'Derelict Sector Approach',
            regionId: 'test-region-current-vehicle',
            regionName: 'Mourning Star'
        }]);
    } finally {
        Globals.currentPlayer = previousPlayer;
        Globals.config = previousConfig;
        Player.clearRuntimeRegistries();
        Region.clear();
        for (const location of createdLocations) {
            Location.removeFromIndex(location);
        }
    }
});

test('installed vehicle setters publish final vehicle and retry a committed region removal', () => {
    const previous = { player: Globals.currentPlayer, config: Globals.config, ready: Globals.contextPublicationReady,
        owner: Globals.getTurnPromptContext, capture: Globals.captureContextBeforeChange,
        release: Globals.releaseContextBeforeChange, queue: Globals.queueContextUpdate,
        settled: Globals.releaseSettledContextOperationReceipt };
    Player.clearRuntimeRegistries(); Region.clear();
    Globals.contextPublicationReady = false;
    Globals.config = { ...previous.config, baseHealthPerLevel: 10 };
    const region = new Region({ id: 'vehicle_context_region', name: 'Ship', description: 'A ship.' });
    const location = new Location({ id: 'vehicle_context_room', name: 'Cabin', description: 'A cabin.', regionId: region.id });
    const player = new Player({ id: 'vehicle_context_player', name: 'Hero', location: location.id });
    Globals.currentPlayer = player;
    const sent = [];
    Globals.getTurnPromptContext = () => ({ runtimeGeneration: 1 });
    Globals.captureContextBeforeChange = () => 'capture';
    Globals.releaseContextBeforeChange = () => {};
    Globals.releaseSettledContextOperationReceipt = () => {};
    let fail = false;
    Globals.queueContextUpdate = input => { sent.push({ input, kind: player.currentVehicle?.vehicleKind }); if (fail) { fail = false; throw new Error('append failed'); } };
    Globals.contextPublicationReady = true;
    try {
        location.vehicleInfo = { pendingDestination: { rawText: 'Port|', regionName: 'Port' }, ETA: 100 };
        assert.equal(player.currentVehicle.vehicleKind, 'location');
        assert.equal(sent.at(-1).kind, 'location');
        region.vehicleInfo = { pendingDestination: { rawText: 'Port|', regionName: 'Port' }, ETA: 120 };
        assert.equal(player.currentVehicle.vehicleKind, 'region');
        assert.equal(sent.at(-1).kind, 'region');
        fail = true;
        assert.throws(() => { region.vehicleInfo = null; }, /committed.*append failed/);
        assert.equal(player.currentVehicle.vehicleKind, 'location');
        const failed = sent.at(-1);
        region.vehicleInfo = null;
        const attempts = sent.filter(event => event.input.operationId === failed.input.operationId && event.input.operationVersion === failed.input.operationVersion);
        assert.equal(attempts.length, 2);
        const retried = attempts[1];
        assert.equal(retried.input.operationId, failed.input.operationId);
        assert.equal(retried.input.operationVersion, failed.input.operationVersion);
        assert.equal(retried.kind, 'location');
        location.vehicleInfo = null;
        assert.equal(player.currentVehicle, null);
        assert.deepEqual(sent.at(-1).input.changes[0].remove, ['vehicle']);
    } finally {
        Globals.contextPublicationReady = false; Globals.currentPlayer = previous.player; Globals.config = previous.config;
        Globals.getTurnPromptContext = previous.owner; Globals.captureContextBeforeChange = previous.capture;
        Globals.releaseContextBeforeChange = previous.release; Globals.queueContextUpdate = previous.queue;
        Globals.releaseSettledContextOperationReceipt = previous.settled; Globals.contextPublicationReady = previous.ready;
        Player.clearRuntimeRegistries(); Location.removeFromIndex(location); Region.clear();
    }
});
