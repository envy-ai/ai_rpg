const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');

const Globals = require('../Globals.js');
const Utils = require('../Utils.js');
const HiddenDiscovery = require('../HiddenDiscovery.js');
const { assertNewLocationNameAvailable } = require('../LocationCreationNameGuard.js');
const { applyMinimumNewRegionLevel } = require('../utils/minimum-new-region-level.js');

function loadParseRegionStubLocations() {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function parseRegionStubLocations(xmlSnippet) {');
    const end = source.indexOf('\nfunction parseRegionVehicleDefinitions(xmlSnippet) {', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate parseRegionStubLocations in server.js');
    }

    const functionSource = source.slice(start, end);
    const context = { Utils, console, ...HiddenDiscovery };
    vm.createContext(context);
    vm.runInContext(`${functionSource}\nthis.parseRegionStubLocations = parseRegionStubLocations;`, context);
    return context.parseRegionStubLocations;
}

function loadParseRegionExitsResponse() {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function parseRegionExitsResponse(xmlSnippet) {');
    const end = source.indexOf('\nasync function renderRegionStubPrompt({', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate parseRegionExitsResponse in server.js');
    }

    const functionSource = source.slice(start, end);
    const context = { Utils, console, ...HiddenDiscovery };
    vm.createContext(context);
    vm.runInContext(`${functionSource}\nthis.parseRegionExitsResponse = parseRegionExitsResponse;`, context);
    return context.parseRegionExitsResponse;
}

function loadGenerateRegionExitStubs(options = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function generateRegionExitStubs({');
    const end = source.indexOf('\nasync function generateVehicleStubs({', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate generateRegionExitStubs in server.js');
    }

    const functionSource = source.slice(start, end);
    const ensureCalls = [];
    const pendingRegionStubs = new Map();
    const gameLocations = new Map();

    class StubLocation {
        static findByName() {
            return null;
        }

        constructor(data = {}) {
            Object.assign(this, data);
            this.id = data.id || 'stub-location-id';
            this.name = data.name || 'Unnamed Stub';
            this.stubMetadata = data.stubMetadata || {};
        }
    }

    const context = {
        runtimeGenerationId: 0,
        config: { minimum_new_region_level: '1' },
        currentPlayer: null,
        applyMinimumNewRegionLevel,
        console: options.console || console,
        Globals: { registerContextGeneratedEntity() {}, markContextGenerationFailure() {} },
        commitCurrentRegionConnectionChange: (_id, callback) => callback(),
        getBannedLocationNameSet: () => new Set(),
        isLocationNameBanned: () => false,
        Region: { getByName: options.getRegionByName || (() => null) },
        findRegionByNameLoose: options.getRegionByName || (() => null),
        findLocationByNameLoose: name => StubLocation.findByName(name),
        regenerateRegionNames: async () => {},
        normalizeRegionLocationName: (value) => String(value || '').trim().toLowerCase(),
        gameLocations,
        resolveFactionNameToId: () => ({ id: null }),
        connectExistingRegion: options.connectExistingRegion || (async () => {
            throw new Error('connectExistingRegion should not be called in this test');
        }),
        Location: StubLocation,
        generateRegionStubId: () => 'region_stub_test',
        clampLevel: (value) => value,
        directionKeyFromName: () => 'north',
        randomIntInclusive: () => 123,
        normalizeDirection: (value) => value,
        ensureLocationNameAllowed: async () => {},
        ensureExitConnection: (...args) => {
            ensureCalls.push(args);
            return { id: `exit_${ensureCalls.length}` };
        },
        pendingRegionStubs
    };
    vm.createContext(context);
    vm.runInContext(`${functionSource}\nthis.generateRegionExitStubs = generateRegionExitStubs;`, context);
    return {
        generateRegionExitStubs: context.generateRegionExitStubs,
        ensureCalls,
        pendingRegionStubs,
        gameLocations
    };
}

function loadConnectExistingRegion() {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function connectExistingRegion({');
    const end = source.indexOf('\n\nfunction parseRegionEntranceResponse(xmlSnippet) {', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate connectExistingRegion in server.js');
    }

    const functionSource = source.slice(start, end);
    const ensureCalls = [];
    const gameLocations = new Map();

    const context = {
        runtimeGenerationId: 0,
        console,
        chooseExistingRegionExit: async () => ({ name: 'Remote Gate' }),
        normalizeRegionLocationName: (value) => String(value || '').trim().toLowerCase(),
        gameLocations,
        currentPlayer: { level: 1 },
        ensureExitConnection: (...args) => {
            ensureCalls.push(args);
            return { id: `exit_${ensureCalls.length}` };
        }
    };
    vm.createContext(context);
    vm.runInContext(`${functionSource}\nthis.connectExistingRegion = connectExistingRegion;`, context);
    return {
        connectExistingRegion: context.connectExistingRegion,
        ensureCalls,
        gameLocations
    };
}

function loadRegionInstantiationHelpers(options = {}) {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const rollbackStart = source.indexOf('function rollbackFailedRegionInstantiation({');
    const rollbackEnd = source.indexOf('\nfunction parseRegionVehicleDefinitions(xmlSnippet) {', rollbackStart);
    const instantiateStart = source.indexOf('async function instantiateRegionLocations({');
    const instantiateEnd = source.indexOf('\nasync function chooseRegionEntrance({', instantiateStart);
    if (rollbackStart < 0 || rollbackEnd < 0 || instantiateStart < 0 || instantiateEnd < 0) {
        throw new Error('Unable to locate region instantiation helpers in server.js');
    }

    const aliasStart = source.indexOf('function getRegionInstantiationLocationAliases(');
    const aliasEnd = source.indexOf('\nfunction validateGeneratedRegionLocationNames(', aliasStart);
    assert.ok(aliasStart >= 0 && aliasEnd > aliasStart);
    const functionSource = [
        source.slice(aliasStart, aliasEnd),
        source.slice(rollbackStart, rollbackEnd),
        source.slice(instantiateStart, instantiateEnd),
    ].join('\n');
    const gameLocations = new Map();
    const gameLocationExits = new Map();
    let locationCounter = 0;
    let exitCounter = 0;

    class StubLocationExit {
        constructor(data = {}) {
            this.id = data.id || `exit_${++exitCounter}`;
            this.description = data.description || '';
            this.destination = data.destination;
            this.travelTimeMinutes = data.travelTimeMinutes;
            this.bidirectional = data.bidirectional !== false;
        }
    }

    class StubLocation {
        static get(id) {
            return gameLocations.get(id) || null;
        }

        static removeFromIndex() {}

        constructor(data = {}) {
            this.id = data.id || `loc_${++locationCounter}`;
            this.name = data.name || 'Unnamed Location';
            this.description = data.description || null;
            this.shortDescription = data.shortDescription || null;
            this.baseLevel = data.baseLevel ?? null;
            this.isStub = data.isStub !== false;
            this.regionId = data.regionId || null;
            this.controllingFactionId = data.controllingFactionId || null;
            this.generationHints = data.generationHints || {};
            this.stubMetadata = data.stubMetadata || {};
            this.exits = new Map();
        }

        addExit(direction, exit) {
            this.exits.set(direction, exit);
            gameLocationExits.set(exit.id, exit);
        }

        removeExit(direction) {
            return this.exits.delete(direction);
        }

        getExit(direction) {
            return this.exits.get(direction) || null;
        }

        getAvailableDirections() {
            return Array.from(this.exits.keys());
        }
    }

    const context = {
        runtimeGenerationId: 0,
        console: options.console || console,
        Globals: { registerContextGeneratedEntity() {}, markContextGenerationFailure() {} },
        gameLocations,
        gameLocationExits,
        pendingLocationImages: new Map(),
        pendingRegionStubs: new Map(),
        assertNewLocationNameAvailable,
        stubExpansionPromises: new Map(),
        regionEntryExpansionPromises: new Map(),
        regions: new Map(),
        Location: StubLocation,
        Region: {
            removeFromIndex: () => {},
        },
        LocationExit: StubLocationExit,
        normalizePendingRegionLocationIds: (value) => {
            if (!Array.isArray(value)) {
                return [];
            }
            return Array.from(new Set(value.filter(id => typeof id === 'string' && id.trim())));
        },
        normalizeLocationWeatherExposure: (value) => value ?? null,
        resolveFactionNameToId: () => ({ id: null }),
        clampLevel: (value) => value,
        normalizeRegionLocationName: (value) => String(value || '').trim().toLowerCase(),
        ensureLocationNameAllowed: async () => {},
        directionKeyFromName: (value, fallback = 'path') => String(value || fallback).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        getOppositeDirection: () => null,
        generateRegionExitStubs: async () => {},
        generateVehicleStubs: async () => {},
    };
    vm.createContext(context);
    vm.runInContext(
        `${functionSource}\nthis.instantiateRegionLocations = instantiateRegionLocations;\nthis.rollbackFailedRegionInstantiation = rollbackFailedRegionInstantiation;`,
        context
    );
    return {
        instantiateRegionLocations: context.instantiateRegionLocations,
        rollbackFailedRegionInstantiation: context.rollbackFailedRegionInstantiation,
        StubLocation,
        StubLocationExit,
        gameLocations,
        gameLocationExits,
    };
}

function toPlainJson(value) {
    return JSON.parse(JSON.stringify(value));
}

test('parseRegionStubLocations ignores nested vehicle destination location tags', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(Globals.config || {}), strictXMLParsing: true };

    try {
        const parseRegionStubLocations = loadParseRegionStubLocations();
        const xml = `
<region>
  <locations>
    <location>
      <name>Hangar Edge</name>
      <description>A docking edge.</description>
      <vehicles>
        <vehicle>
          <name>Shuttle</name>
          <destinations>
            <destination>
              <region>Anchorpoint Station</region>
              <location>Docking Bay 7</location>
            </destination>
          </destinations>
        </vehicle>
      </vehicles>
    </location>
    <location>
      <name>Debris Field Theta</name>
      <description>A dangerous salvage zone.</description>
    </location>
  </locations>
</region>`;

        const locations = parseRegionStubLocations(xml);

        assert.equal(locations.length, 2);
        assert.deepEqual(Array.from(locations, location => location.name), [
            'Hangar Edge',
            'Debris Field Theta'
        ]);
        assert.deepEqual(
            toPlainJson(Array.from(locations, location => location.exits)),
            [[], []]
        );
    } finally {
        Globals.config = previousConfig;
    }
});

test('parseRegionStubLocations parses per-exit travel times into integer minutes', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(Globals.config || {}), strictXMLParsing: true };

    try {
        const parseRegionStubLocations = loadParseRegionStubLocations();
        const xml = `
<region>
  <locations>
    <location>
      <name>Town Square</name>
      <description>The center of town.</description>
      <exits>
        <exit>
          <destination>North Gate</destination>
          <travelTime>5 minutes</travelTime>
          <hiddenFromPlayer>false</hiddenFromPlayer>
          <discoveryDifficulty></discoveryDifficulty>
        </exit>
        <exit>
          <destination>Clocktower</destination>
          <travelTime>1.5 hours</travelTime>
          <hiddenFromPlayer>false</hiddenFromPlayer>
          <discoveryDifficulty></discoveryDifficulty>
        </exit>
      </exits>
    </location>
  </locations>
</region>`;

        const locations = parseRegionStubLocations(xml);

        assert.equal(locations.length, 1);
        assert.deepEqual(
            toPlainJson(Array.from(locations[0].exits)),
            [
                { target: 'North Gate', hiddenFromPlayer: false, discoveryDifficulty: null, travelTimeMinutes: 5 },
                { target: 'Clocktower', hiddenFromPlayer: false, discoveryDifficulty: null, travelTimeMinutes: 90 }
            ]
        );
    } finally {
        Globals.config = previousConfig;
    }
});

test('parseRegionStubLocations normalizes explicit zero-minute exits to 1 minute', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(Globals.config || {}), strictXMLParsing: true };

    try {
        const parseRegionStubLocations = loadParseRegionStubLocations();
        const xml = `
<region>
  <locations>
    <location>
      <name>Town Square</name>
      <description>The center of town.</description>
      <exits>
        <exit>
          <destination>North Gate</destination>
          <travelTime>0 minutes</travelTime>
          <hiddenFromPlayer>false</hiddenFromPlayer>
          <discoveryDifficulty></discoveryDifficulty>
        </exit>
      </exits>
    </location>
  </locations>
</region>`;

        const locations = parseRegionStubLocations(xml);

        assert.equal(locations.length, 1);
        assert.deepEqual(
            toPlainJson(Array.from(locations[0].exits)),
            [
                { target: 'North Gate', hiddenFromPlayer: false, discoveryDifficulty: null, travelTimeMinutes: 1 }
            ]
        );
    } finally {
        Globals.config = previousConfig;
    }
});

test('parseRegionStubLocations rejects malformed region XML instead of returning an empty blueprint', () => {
    const parseRegionStubLocations = loadParseRegionStubLocations();
    const malformedXml = `
<region>
  <regionDescription>A frozen borderland.
  <locations>
    <location>
      <name>North Gate</name>
      <description>An icebound gate.</description>
    </location>
  </locations>
</region>`;

    assert.throws(
        () => parseRegionStubLocations(malformedXml),
        /Failed to parse region stub XML strictly/i
    );
});

test('parseRegionStubLocations rejects a well-formed region with no location entries', () => {
    const parseRegionStubLocations = loadParseRegionStubLocations();

    assert.throws(
        () => parseRegionStubLocations('<region><locations></locations></region>'),
        /at least one direct <locations><location> entry/i
    );
});

test('parseRegionStubLocations defaults omitted exit discovery metadata visible and preserves explicit hidden metadata', () => {
    const parseRegionStubLocations = loadParseRegionStubLocations();
    const visible = parseRegionStubLocations(`<region><locations><location><name>North Gate</name><exits>
      <exit><destination>Cellar</destination><travelTime>2 minutes</travelTime></exit>
    </exits></location></locations></region>`);
    assert.deepEqual(JSON.parse(JSON.stringify(visible[0].exits[0])), {
        target: 'Cellar',
        hiddenFromPlayer: false,
        discoveryDifficulty: null,
        travelTimeMinutes: 2
    });

    const hidden = parseRegionStubLocations(`<region><locations><location><name>North Gate</name><exits>
      <exit><destination>Cellar</destination><travelTime>2 minutes</travelTime><hiddenFromPlayer>true</hiddenFromPlayer><discoveryDifficulty>very-hard</discoveryDifficulty></exit>
      <exit><destination>Garden</destination><travelTime>1 minute</travelTime></exit>
    </exits></location></locations></region>`);
    assert.equal(hidden[0].exits.find(exit => exit.target === 'Cellar').hiddenFromPlayer, true);
    assert.equal(hidden[0].exits.find(exit => exit.target === 'Cellar').discoveryDifficulty, 'Very Hard');

    assert.throws(
        () => parseRegionStubLocations(`<region><locations><location><name>North Gate</name><exits>
          <exit><destination>Cellar</destination><travelTime>2 minutes</travelTime><hiddenFromPlayer>true</hiddenFromPlayer></exit>
        </exits></location></locations></region>`),
        /discoveryDifficulty is required for a hidden target/
    );
    assert.throws(
        () => parseRegionStubLocations(`<region><locations><location><name>North Gate</name><exits>
          <exit><destination>Cellar</destination><travelTime>2 minutes</travelTime><hiddenFromPlayer>false</hiddenFromPlayer><discoveryDifficulty>hard</discoveryDifficulty></exit>
        </exits></location></locations></region>`),
        /discoveryDifficulty must be null when hiddenFromPlayer is false/
    );
});

test('parseRegionExitsResponse defaults omitted connected-region discovery metadata visible', () => {
    const parseRegionExitsResponse = loadParseRegionExitsResponse();
    const visible = parseRegionExitsResponse(`<region><locations><location><name>Old Courtyard</name><regionExits>
      <stubRegion type="connectedRegion"><regionName>Buried Cloister</regionName><regionDescription>A sealed monastery.</regionDescription><relativeLevel>2</relativeLevel><travelTime>5 minutes</travelTime></stubRegion>
    </regionExits></location></locations></region>`);
    assert.equal(visible[0].hiddenFromPlayer, false);
    assert.equal(visible[0].discoveryDifficulty, null);

    const hidden = parseRegionExitsResponse(`<region><locations><location><name>Old Courtyard</name><regionExits>
      <stubRegion type="connectedRegion"><regionName>Buried Cloister</regionName><regionDescription>A sealed monastery.</regionDescription><relativeLevel>2</relativeLevel><travelTime>5 minutes</travelTime><hiddenFromPlayer>true</hiddenFromPlayer><discoveryDifficulty>easy</discoveryDifficulty></stubRegion>
    </regionExits></location></locations></region>`);
    assert.equal(hidden[0].hiddenFromPlayer, true);
    assert.equal(hidden[0].discoveryDifficulty, 'Easy');

    assert.throws(
        () => parseRegionExitsResponse(`<region><regionExits><stubRegion><regionName>Buried Cloister</regionName><relativeLevel>2</relativeLevel><travelTime>5 minutes</travelTime><hiddenFromPlayer>true</hiddenFromPlayer></stubRegion></regionExits></region>`),
        /discoveryDifficulty is required for a hidden target/
    );
});

test('generated region exits reject missing and fractional offsets but retain explicit zero', () => {
    const parse = loadParseRegionExitsResponse();
    const xml = offset => `<region><regionExits><stubRegion><regionName>Harbor</regionName>${offset}<travelTime>5 minutes</travelTime></stubRegion></regionExits></region>`;
    assert.throws(() => parse(xml('')), /relativeLevel.*integer/i);
    assert.throws(() => parse(xml('<relativeLevel>1.5</relativeLevel>')), /relativeLevel.*integer/i);
    assert.equal(parse(xml('<relativeLevel>0</relativeLevel>'))[0].relativeLevel, 0);
});

test('pending-region generation uses parser-guided retries before consuming the blueprint', () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('async function expandRegionEntryStub(stubLocation) {');
    const end = source.indexOf('\nfunction assertRegionEntryFinalizationIntegrity({', start);
    assert(start >= 0 && end > start, 'Unable to locate expandRegionEntryStub in server.js');
    const expansionSource = source.slice(start, end);

    assert.match(expansionSource, /runPromptWithParseRetries\(\{/);
    assert.match(expansionSource, /maxAttempts:\s*resolveConfiguredPromptMaxAttempts\(config\?\.ai/);
    assert.match(expansionSource, /parse:\s*responseText\s*=>\s*\{[\s\S]*parseRegionStubLocations\(responseText\)/);
    assert.match(expansionSource, /Generated region stub location[\s\S]*missing required <hasWeather>/);
    assert.doesNotMatch(expansionSource, /retainRejectedResponse:\s*false/);
    assert.doesNotMatch(source, /retainRejectedResponse:\s*false/, 'server XML retry owners retain rejected answers');
    assert.match(expansionSource, /buildRetryInstruction:\s*error\s*=>/);
    assert.doesNotMatch(expansionSource, /Region stub generation returned no locations/);
});

test('parseRegionExitsResponse parses stubRegion travel times into integer minutes', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(Globals.config || {}), strictXMLParsing: true };

    try {
        const parseRegionExitsResponse = loadParseRegionExitsResponse();
        const xml = `
<location>
  <name>Town Square</name>
  <regionExits>
    <stubRegion type="connectedRegion">
      <regionName>Clockwork Quarter</regionName>
      <regionDescription>A district of gears.</regionDescription>
      <relativeLevel>2</relativeLevel>
      <relationshipToCurrentRegion>Adjacent</relationshipToCurrentRegion>
      <travelTime>1.5 hours</travelTime>
      <hiddenFromPlayer>false</hiddenFromPlayer>
      <discoveryDifficulty></discoveryDifficulty>
    </stubRegion>
  </regionExits>
</location>`;

        const exits = parseRegionExitsResponse(xml);

        assert.equal(exits.length, 1);
        assert.deepEqual(
            toPlainJson(exits),
            [
                {
                    name: 'Clockwork Quarter',
                    description: 'A district of gears.',
                    relativeLevel: 2,
                    relationship: 'Adjacent',
                    exitLocation: 'Town Square',
                    exitVehicle: null,
                    controllingFaction: null,
                    hiddenFromPlayer: false,
                    discoveryDifficulty: null,
                    travelTimeMinutes: 90
                }
            ]
        );
    } finally {
        Globals.config = previousConfig;
    }
});

test('generateRegionExitStubs applies parsed travel time to new pending region exits without persisting it on the stub record', async () => {
    const {
        generateRegionExitStubs,
        ensureCalls,
        pendingRegionStubs,
        gameLocations
    } = loadGenerateRegionExitStubs();

    const sourceLocation = {
        id: 'source-location-id',
        name: 'Town Square',
        getAvailableDirections: () => [],
        getExit: () => null
    };
    gameLocations.set(sourceLocation.id, sourceLocation);

    const region = {
        id: 'region-id',
        name: 'Market Ward',
        locationIds: [sourceLocation.id],
        parentRegionId: null,
        entranceLocationId: sourceLocation.id
    };
    const stubMap = new Map([
        ['town square', sourceLocation]
    ]);

    await generateRegionExitStubs({
        region,
        stubMap,
        settingDescription: 'Bustling market city',
        regionAverageLevel: 5,
        predefinedDefinitions: [
            {
                name: 'Clockwork Quarter',
                description: 'A district of gears.',
                relativeLevel: 2,
                relationship: 'Adjacent',
                exitLocation: 'Town Square',
                exitVehicle: null,
                controllingFaction: null,
                travelTimeMinutes: 45
            }
        ]
    });

    assert.equal(ensureCalls.length, 1);
    assert.equal(ensureCalls[0][2].travelTimeMinutes, 45);

    const pendingStub = pendingRegionStubs.get('region_stub_test');
    assert.ok(pendingStub);
    assert.equal(Object.prototype.hasOwnProperty.call(pendingStub, 'travelTimeMinutes'), false);
});

test('generateRegionExitStubs ignores connected-region definitions that point at the current region', async () => {
    const warnings = [];
    const region = {
        id: 'region_skyhawk',
        name: 'The Skyhawk Express',
        locationIds: ['loc_engine'],
        parentRegionId: null,
        entranceLocationId: 'loc_engine',
    };
    const {
        generateRegionExitStubs,
        ensureCalls,
        pendingRegionStubs,
        gameLocations
    } = loadGenerateRegionExitStubs({
        console: {
            ...console,
            warn: (...args) => warnings.push(args.join(' '))
        },
        getRegionByName: (name) => name === region.name ? region : null
    });

    const sourceLocation = {
        id: 'loc_engine',
        name: 'Engine Room',
        getAvailableDirections: () => [],
        getExit: () => null
    };
    gameLocations.set(sourceLocation.id, sourceLocation);
    const stubMap = new Map([
        ['engine room', sourceLocation]
    ]);

    await generateRegionExitStubs({
        region,
        stubMap,
        settingDescription: 'A train-like atompunk airship',
        regionAverageLevel: 5,
        predefinedDefinitions: [
            {
                name: 'The Skyhawk Express',
                description: 'The same vehicle-region, mistakenly listed as a connected region.',
                relativeLevel: 0,
                relationship: 'Adjacent',
                exitLocation: 'Engine Room',
                exitVehicle: null,
                controllingFaction: null,
                travelTimeMinutes: 1
            }
        ]
    });

    assert.equal(ensureCalls.length, 0);
    assert.equal(pendingRegionStubs.size, 0);
    assert.ok(warnings.some(message => /self-referential region exit/i.test(message)));
});

test('connectExistingRegion mirrors parsed travel time onto both directions for existing regions', async () => {
    const {
        connectExistingRegion,
        ensureCalls,
        gameLocations
    } = loadConnectExistingRegion();

    const sourceLocation = {
        id: 'source-location-id',
        name: 'Town Square',
        baseLevel: 5
    };
    const remoteLocation = {
        id: 'remote-location-id',
        name: 'Remote Gate'
    };
    gameLocations.set(remoteLocation.id, remoteLocation);

    await connectExistingRegion({
        region: {
            id: 'source-region-id',
            name: 'Market Ward',
            averageLevel: 5
        },
        sourceLocation,
        existingRegion: {
            id: 'target-region-id',
            name: 'Clockwork Quarter',
            locationIds: [remoteLocation.id]
        },
        definition: {
            travelTimeMinutes: 30,
            exitVehicle: null,
            relativeLevel: null
        }
    });

    assert.equal(ensureCalls.length, 2);
    assert.equal(ensureCalls[0][2].travelTimeMinutes, 30);
    assert.equal(ensureCalls[1][2].travelTimeMinutes, 30);
});

test('instantiateRegionLocations reuses matching pending-region locations', async () => {
    const {
        instantiateRegionLocations,
        StubLocation,
        gameLocations
    } = loadRegionInstantiationHelpers();
    const preserved = new StubLocation({
        id: 'loc_hidden_garden',
        name: 'Hidden Garden',
        regionId: 'pending_hedge',
        isStub: true,
        stubMetadata: { regionId: 'pending_hedge' }
    });
    gameLocations.set(preserved.id, preserved);
    const region = {
        id: 'pending_hedge',
        name: 'Hedge Maze',
        averageLevel: 5,
        locationBlueprints: [
            {
                name: 'Hidden Garden',
                description: 'A hidden garden in the maze.',
                shortDescription: 'A hidden garden.',
                exits: [{ target: 'Fountain Court', travelTimeMinutes: 4 }],
                relativeLevel: 0
            },
            {
                name: 'Fountain Court',
                description: 'A court around a dry fountain.',
                shortDescription: 'A dry fountain court.',
                exits: [],
                relativeLevel: 0
            }
        ],
        locationIds: [],
        addLocationId(id) {
            if (!this.locationIds.includes(id)) {
                this.locationIds.push(id);
            }
        }
    };

    const stubMap = await instantiateRegionLocations({
        region,
        regionAverageLevel: 5,
        preservedLocations: [preserved],
    });

    assert.equal(stubMap.get('hidden garden'), preserved);
    assert.equal(region.locationIds.includes('loc_hidden_garden'), true);
    assert.equal(stubMap.createdLocationIds.has('loc_hidden_garden'), false);
    assert.equal(
        Array.from(gameLocations.values()).filter(location => location.name === 'Hidden Garden').length,
        1
    );
    assert.equal(preserved.stubMetadata.stubDescription, 'A hidden garden in the maze.');
    assert.equal(preserved.getAvailableDirections().length, 1);
});

test('instantiateRegionLocations preserves pending-region locations omitted by generated blueprints', async () => {
    const {
        instantiateRegionLocations,
        StubLocation,
        gameLocations
    } = loadRegionInstantiationHelpers();
    const preserved = new StubLocation({
        id: 'loc_hidden_garden',
        name: 'Hidden Garden',
        regionId: 'pending_hedge',
        isStub: true,
        stubMetadata: { regionId: 'pending_hedge' }
    });
    gameLocations.set(preserved.id, preserved);
    const region = {
        id: 'pending_hedge',
        name: 'Hedge Maze',
        averageLevel: 5,
        locationBlueprints: [
            {
                name: 'Fountain Court',
                description: 'A court around a dry fountain.',
                shortDescription: 'A dry fountain court.',
                exits: [],
                relativeLevel: 0
            }
        ],
        locationIds: [],
        addLocationId(id) {
            if (!this.locationIds.includes(id)) {
                this.locationIds.push(id);
            }
        }
    };

    const stubMap = await instantiateRegionLocations({
        region,
        regionAverageLevel: 5,
        preservedLocations: [preserved],
    });

    assert.equal(stubMap.get('hidden garden'), preserved);
    assert.equal(region.locationIds.includes('loc_hidden_garden'), true);
    assert.equal(gameLocations.has('loc_hidden_garden'), true);
});

test('instantiateRegionLocations warns and skips self-referential location blueprint exits', async () => {
    const warnings = [];
    const {
        instantiateRegionLocations,
        gameLocations
    } = loadRegionInstantiationHelpers({
        console: {
            ...console,
            warn: (...args) => warnings.push(args.join(' '))
        }
    });
    const region = {
        id: 'region_skyhawk',
        name: 'The Skyhawk Express',
        averageLevel: 5,
        locationBlueprints: [
            {
                name: 'Engine Room',
                description: 'A rattling engine room.',
                shortDescription: 'A rattling engine room.',
                exits: [{ target: 'Engine Room', travelTimeMinutes: 1 }],
                relativeLevel: 0
            }
        ],
        locationIds: [],
        addLocationId(id) {
            if (!this.locationIds.includes(id)) {
                this.locationIds.push(id);
            }
        }
    };

    const stubMap = await instantiateRegionLocations({
        region,
        regionAverageLevel: 5,
    });

    const engineRoom = stubMap.get('engine room');
    assert.ok(engineRoom);
    assert.equal(engineRoom.getAvailableDirections().length, 0);
    assert.equal(gameLocations.size, 1);
    assert.ok(warnings.some(message => /self-referential location exit/i.test(message)));
});

test('rollbackFailedRegionInstantiation does not delete preserved pending-region locations', () => {
    const {
        rollbackFailedRegionInstantiation,
        StubLocation,
        StubLocationExit,
        gameLocations,
        gameLocationExits
    } = loadRegionInstantiationHelpers();
    const preserved = new StubLocation({
        id: 'loc_hidden_garden',
        name: 'Hidden Garden',
        regionId: 'pending_hedge',
        isStub: true,
        stubMetadata: { regionId: 'pending_hedge' }
    });
    const created = new StubLocation({
        id: 'loc_generated',
        name: 'Generated Court',
        regionId: 'pending_hedge',
        isStub: true,
        stubMetadata: { regionId: 'pending_hedge' }
    });
    const outside = new StubLocation({
        id: 'loc_outside',
        name: 'Outside',
        regionId: 'source_region',
        isStub: false,
        stubMetadata: null
    });
    gameLocations.set(preserved.id, preserved);
    gameLocations.set(created.id, created);
    gameLocations.set(outside.id, outside);
    preserved.addExit('generated', new StubLocationExit({ destination: created.id }));
    outside.addExit('generated', new StubLocationExit({ destination: created.id }));

    rollbackFailedRegionInstantiation({
        region: {
            id: 'pending_hedge',
            name: 'Hedge Maze',
            locationIds: [preserved.id, created.id],
            entranceLocationId: null
        },
        preserveLocationIds: [preserved.id],
        context: 'test rollback'
    });

    assert.equal(gameLocations.has(preserved.id), true);
    assert.equal(gameLocations.has(created.id), false);
    assert.equal(preserved.getAvailableDirections().length, 0);
    assert.equal(outside.getAvailableDirections().length, 0);
    assert.equal(gameLocationExits.size, 0);
});
