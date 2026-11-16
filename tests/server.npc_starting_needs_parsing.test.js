const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const Globals = require('../Globals.js');
const Player = require('../Player.js');
const Utils = require('../Utils.js');
const TechniqueService = require('../TechniqueService.js');
const StatusEffect = require('../StatusEffect.js');
const { parseGeneratedNpcTechniques, isGeneratedNpcTechniqueError } = require('../GeneratedNpcTechniques.js');

const TEST_CONFIG = {
    strictXMLParsing: true,
    baseHealthPerLevel: 15,
    formulas: {
        character_creation: {
            attribute_pool_formula: 'ceil(level * (number_of_attributes / 2))',
            skill_pool_formula: 'level * ceil(number_of_skills / 5)',
            max_attribute: 'infinity',
            max_skill: 'infinity'
        }
    }
};

function loadNpcParsers() {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function getGeneratedNpcQuantityLimit() {');
    const end = source.indexOf('\nfunction buildNpcAttributePromptEntries() {', start);
    if (start < 0 || end < 0) {
        throw new Error('Unable to locate NPC starting-needs parsers in server.js');
    }

    const functionSource = source.slice(start, end);
    const players = new Map();
    const things = new Map();
    const context = {
        Utils,
        Globals: { contextPublicationReady: false, registerContextGeneratedEntity() {}, markContextGenerationFailure() {} },
        Player,
        StatusEffect,
        parseGeneratedNpcTechniques,
        Thing: require('../Thing.js'),
        console,
        config: {
            npc_generation: {
                max_quantity: 3
            }
        },
        players,
        things,
        Faction: { getByName: () => null }, factions: new Map(),
        normalizeFactionNameForLookup: value => String(value || '').trim().toLowerCase(),
        getRegisteredPlayerEntityFields: () => [],
        getPlayerExtensionFieldInputsFromSource: () => ({}),
        getPlayerXmlParserFields: () => [],
        getPlayerExtensionFieldInputsFromXmlNode: () => ({}),
        parseIntegerFromText(value) {
            const match = String(value ?? '').match(/-?\d+/);
            return match ? Number.parseInt(match[0], 10) : null;
        }
    };
    vm.createContext(context);
    vm.runInContext(
        `${functionSource}\nthis.parseLocationNpcs = parseLocationNpcs;\nthis.parseRegionNpcs = parseRegionNpcs;\nthis.resolveGeneratedNpcStartingNeedBars = resolveGeneratedNpcStartingNeedBars;
this.validateGeneratedNpcConstructionCandidates = validateGeneratedNpcConstructionCandidates;\nthis.resolveGeneratedNpcStartingHealth = resolveGeneratedNpcStartingHealth;\nthis.expandGeneratedNpcQuantityGroup = expandGeneratedNpcQuantityGroup;`,
        context
    );
    return context;
}

function createTempNeedBarDefs(needBarsYaml) {
    const tempBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-rpg-npc-starting-needs-'));
    const defsDir = path.join(tempBaseDir, 'defs');
    fs.mkdirSync(defsDir, { recursive: true });
    fs.writeFileSync(path.join(defsDir, 'need_bars.yaml'), needBarsYaml, 'utf8');
    fs.copyFileSync(path.join(__dirname, '../defs/attributes.yaml'), path.join(defsDir, 'attributes.yaml'));
    return tempBaseDir;
}

function withTempNeedBarDefinitions(needBarsYaml, run) {
    const previousBaseDir = Globals.baseDir;
    const tempBaseDir = createTempNeedBarDefs(needBarsYaml);

    Globals.baseDir = tempBaseDir;
    Player.reloadDefinitionCaches({ refreshInstances: false });

    try {
        run();
    } finally {
        Globals.baseDir = previousBaseDir;
        Player.reloadDefinitionCaches({ refreshInstances: false });
        fs.rmSync(tempBaseDir, { recursive: true, force: true });
    }
}

test('parseLocationNpcs captures starting need levels and applicability', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    const { parseLocationNpcs } = loadNpcParsers();
    try {
        const xml = `
<response>
  <npcs>
    <npc>
      <name>Dockhand Pell</name>
      <description>A tired dockhand.</description>
      <aiNotes>Pell warns dockworkers before a storm hits.</aiNotes>
      <disposition>N/A</disposition>
      <hiddenFromPlayer>true</hiddenFromPlayer>
      <startingNeeds>
        <needBar>
          <id>food</id>
          <isApplicable>false</isApplicable>
        </needBar>
        <needBar>
          <id>rest</id>
          <isApplicable>true</isApplicable>
          <startingLevel>45%</startingLevel>
        </needBar>
        <needBar>
          <id>mana</id>
          <startingLevel>60</startingLevel>
        </needBar>
      </startingNeeds>
      <startingHealthPercentage>55%</startingHealthPercentage>
    </npc>
  </npcs>
</response>`;

        const result = parseLocationNpcs(xml);
        assert.equal(result.npcs.length, 1);
        const npc = result.npcs[0];
        assert.deepEqual(JSON.parse(JSON.stringify(npc.needBarApplicability)), {
            food: false,
            rest: true,
            mana: true
        });
        assert.deepEqual(JSON.parse(JSON.stringify(npc.needBars)), [
            { id: 'rest', percentage: 45 },
            { id: 'mana', percentage: 60 }
        ]);
        assert.deepEqual(JSON.parse(JSON.stringify(npc.startingHealth)), {
            percentage: 55,
            deceased: false
        });
        assert.equal(npc.aiNotes, 'Pell warns dockworkers before a storm hits.');
        assert.equal(npc.disposition, 'N/A');
        assert.equal(npc.hiddenFromPlayer, true);
    } finally {
        Globals.config = previousConfig;
    }
});

test('parseLocationNpcs resolves generated NPC starting techniques through the strict canonical catalogue helper', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    TechniqueService.reset();
    TechniqueService.addDiscipline({ id: 'npc-technique-discipline', name: 'Field Training', description: 'Common field training.', publicAccess: true });
    TechniqueService.addDefinition({
        id: 'npc-technique-canonical', disciplineId: 'npc-technique-discipline', name: 'Field Guard', description: 'A defensive stance.',
        semanticKey: 'field guard', aliases: [], provenance: { kind: 'editor', reason: 'NPC parser fixture.' },
        revisions: [{ revision: 1, target: { kind: 'self' }, check: { kind: 'automatic' }, costs: [], effects: [{ id: 'guard', kind: 'buff', status: { name: 'Guard', description: 'A defensive stance.', duration: 3, attributes: [{ attribute: 'Strength', modifier: 1 }], skills: [], needBars: [] } }] }]
    }, { origin: 'editor' });
    try {
        const { parseLocationNpcs } = loadNpcParsers();
        const parsed = parseLocationNpcs('<response><npcs><npc><name>Field Guard</name><description>A trained guard.</description><disposition>N/A</disposition><startingTechniques><techniqueId>npc-technique-canonical</techniqueId></startingTechniques></npc></npcs></response>');
        assert.deepEqual(JSON.parse(JSON.stringify(parsed.npcs[0].startingTechniques)), ['npc-technique-canonical']);
        const captureError = (operation) => {
            try {
                operation();
            } catch (error) {
                return error;
            }
            assert.fail('Expected operation to throw.');
        };
        const unknownTechniqueError = captureError(() => parseLocationNpcs('<response><npcs><npc><name>Unknown Guard</name><disposition>N/A</disposition><startingTechniques><techniqueId>unknown-technique</techniqueId></startingTechniques></npc></npcs></response>'));
        assert.match(unknownTechniqueError.message, /not an exact canonical technique ID in the current world catalogue/);
        assert.equal(unknownTechniqueError.code, 'NPC_TECHNIQUE_INITIALIZATION_FAILED');
        assert.match(unknownTechniqueError.cause.message, /unknown-technique.*not an exact canonical technique ID in the current world catalogue/);
        assert.equal(isGeneratedNpcTechniqueError(new Error('Prompt retry wrapper.', { cause: unknownTechniqueError })), true);

        const disciplineError = captureError(() => parseLocationNpcs('<response><npcs><npc><name>Guard</name><disposition>N/A</disposition><startingTechniques><techniqueId>npc-technique-discipline</techniqueId></startingTechniques></npc></npcs></response>'));
        assert.match(disciplineError.message, /npc-technique-discipline/);
        assert.match(disciplineError.message, /discipline/i);
        assert.match(disciplineError.message, /techniqueId/i);
        assert.match(disciplineError.message, /omit|empty|technique/i);
        for (const empty of ['', '<startingTechniques/>', '<startingTechniques></startingTechniques>', '<startingTechniques>  </startingTechniques>']) {
            const result = parseLocationNpcs(`<response><npcs><npc><name>Guard</name><disposition>N/A</disposition>${empty}</npc></npcs></response>`);
            assert.deepEqual(JSON.parse(JSON.stringify(result.npcs[0].startingTechniques)), []);
        }

        const duplicateTechniqueError = captureError(() => parseLocationNpcs('<response><npcs><npc><name>Duplicate Guard</name><disposition>N/A</disposition><startingTechniques><techniqueId>npc-technique-canonical</techniqueId><techniqueId>npc-technique-canonical</techniqueId></startingTechniques></npc></npcs></response>'));
        assert.match(duplicateTechniqueError.message, /must be distinct/);
        assert.equal(duplicateTechniqueError.code, 'NPC_TECHNIQUE_INITIALIZATION_FAILED');
        assert.match(duplicateTechniqueError.cause.message, /must be distinct/);
        assert.equal(isGeneratedNpcTechniqueError(new Error('Unrelated parser issue.')), false);
    } finally {
        TechniqueService.reset();
        Globals.config = previousConfig;
    }
});

test('parseRegionNpcs captures starting need levels and applicability', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    const { parseRegionNpcs } = loadNpcParsers();
    try {
        const xml = `
<response>
  <npcs>
    <npc>
      <name>Archivist Nera</name>
      <location>Archive Hall</location>
      <aiNotes>Nera seals the stacks if fire is mentioned.</aiNotes>
      <disposition>extremely territorial; warns before attacking</disposition>
      <hiddenFromPlayer>false</hiddenFromPlayer>
      <startingNeeds>
        <needBar>
          <id>focus</id>
          <isApplicable>true</isApplicable>
          <startingLevel>72</startingLevel>
        </needBar>
        <needBar>
          <id>lust</id>
          <isApplicable>no</isApplicable>
        </needBar>
      </startingNeeds>
    </npc>
  </npcs>
</response>`;

        const result = parseRegionNpcs(xml);
        assert.equal(result.npcs.length, 1);
        const npc = result.npcs[0];
        assert.deepEqual(JSON.parse(JSON.stringify(npc.needBarApplicability)), {
            focus: true,
            lust: false
        });
        assert.deepEqual(JSON.parse(JSON.stringify(npc.needBars)), [
            { id: 'focus', percentage: 72 }
        ]);
        assert.equal(npc.aiNotes, 'Nera seals the stacks if fire is mentioned.');
        assert.equal(npc.disposition, 'extremely territorial; warns before attacking');
        assert.equal(npc.hiddenFromPlayer, false);
    } finally {
        Globals.config = previousConfig;
    }
});

test('parseRegionNpcs captures deceased starting health state', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    const { parseRegionNpcs } = loadNpcParsers();
    try {
        const xml = `
<response>
  <npcs>
    <npc>
      <name>Corpse-Lantern Warden</name>
      <location>Archive Hall</location>
      <disposition>N/A</disposition>
      <startingHealthPercentage>deceased</startingHealthPercentage>
    </npc>
  </npcs>
</response>`;

        const result = parseRegionNpcs(xml);
        assert.equal(result.npcs.length, 1);
        const npc = result.npcs[0];
        assert.deepEqual(JSON.parse(JSON.stringify(npc.startingHealth)), {
            deceased: true
        });
    } finally {
        Globals.config = previousConfig;
    }
});

test('NPC XML quantity defaults to one, strips non-numbers with warning, and clamps to config maximum', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    const { parseLocationNpcs } = loadNpcParsers();
    try {
        const xml = `
<response>
  <npcs>
    <npc>
      <quantity>4 guards</quantity>
      <name>Meridian Grunt</name>
      <disposition>N/A</disposition>
    </npc>
    <npc>
      <name>Plain Clerk</name>
      <disposition>N/A</disposition>
    </npc>
    <npc>
      <quantity>N/A</quantity>
      <name>Confused Scout</name>
      <disposition>N/A</disposition>
    </npc>
  </npcs>
</response>`;

        const result = parseLocationNpcs(xml);

        assert.equal(result.npcs.length, 3);
        assert.equal(result.npcs[0].quantity, 3);
        assert.equal(result.npcs[1].quantity, 1);
        assert.equal(result.npcs[2].quantity, 1);
        assert.equal(warnings.some(line => /quantity.*Meridian Grunt.*4 guards/i.test(line)), true);
        assert.equal(warnings.some(line => /quantity.*Confused Scout.*N\/A/i.test(line)), true);
    } finally {
        console.warn = originalWarn;
        Globals.config = previousConfig;
    }
});

test('NPC XML parsers accept omitted and empty dispositions and reject duplicates', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    const { parseLocationNpcs, parseRegionNpcs } = loadNpcParsers();
    const originalWarn = console.warn, originalDebug = console.debug;
    console.warn = () => {}; console.debug = () => {};
    try {
        for (const parse of [parseLocationNpcs, parseRegionNpcs]) {
            const xml = field => `<response><npcs><npc><name>Wolf</name>${field}</npc></npcs></response>`;
            assert.equal(parse(xml('')).npcs[0].disposition, null);
            assert.equal(parse(xml('<disposition> </disposition>')).npcs[0].disposition, null);
            assert.equal(parse(xml('<disposition>N/A</disposition>')).npcs[0].disposition, 'N/A');
            assert.equal(parse(xml('<disposition>Wary of strangers</disposition>')).npcs[0].disposition, 'Wary of strangers');
            assert.throws(() => parse(xml('<disposition>N/A</disposition><disposition>N/A</disposition>')), /at most one direct <disposition>/i);
        }
    } finally { console.warn = originalWarn; console.debug = originalDebug; Globals.config = previousConfig; }
});

test('generated NPC quantity expansion numbers NPCs and copies stack-compatible equipped gear per NPC', () => {
    const previousConfig = Globals.config;
    Globals.config = { ...(previousConfig || {}), ...TEST_CONFIG };
    const { expandGeneratedNpcQuantityGroup, players, things, Thing } = loadNpcParsers();
    try {
        const location = {
            id: 'loc_quantity_test',
            npcIds: [],
            addNpcId(id) {
                if (!this.npcIds.includes(id)) {
                    this.npcIds.push(id);
                }
            }
        };
        const sourceNpc = new Player({
            name: 'Meridian Grunt',
            description: 'Meridian Grunt keeps watch.',
            shortDescription: 'Meridian Grunt on guard.',
            isNPC: true,
            location: location.id
        });
        const rifle = new Thing({
            name: 'Heavy Pulse Rifle',
            description: 'A heavy pulse rifle.',
            thingType: 'item',
            slot: 'hands'
        });
        const armor = new Thing({
            name: 'Patrol Armor',
            description: 'A suit of patrol armor.',
            thingType: 'item',
            slot: 'body'
        });
        things.set(rifle.id, rifle);
        things.set(armor.id, armor);
        sourceNpc.addInventoryItem(rifle, { suppressNpcEquip: true });
        sourceNpc.addInventoryItem(armor, { suppressNpcEquip: true });
        assert.equal(sourceNpc.equipItem(rifle), true);
        players.set(sourceNpc.id, sourceNpc);
        location.addNpcId(sourceNpc.id);
        const created = [sourceNpc];
        const npcContexts = [{ npc: sourceNpc, name: sourceNpc.name }];

        const expanded = expandGeneratedNpcQuantityGroup({
            npc: sourceNpc,
            npcData: { quantity: 3 },
            targetLocation: location,
            created,
            npcContexts
        });

        assert.equal(expanded.length, 3);
        assert.deepEqual(JSON.parse(JSON.stringify(expanded.map(npc => npc.name))), [
            'Meridian Grunt 1',
            'Meridian Grunt 2',
            'Meridian Grunt 3'
        ]);
        assert.deepEqual(JSON.parse(JSON.stringify(location.npcIds)), JSON.parse(JSON.stringify(expanded.map(npc => npc.id))));
        assert.deepEqual(JSON.parse(JSON.stringify(created.map(npc => npc.name))), JSON.parse(JSON.stringify(expanded.map(npc => npc.name))));
        assert.equal(npcContexts.length, 3);

        const inventoryNames = expanded.map(npc => npc.getInventoryItems().map(item => item.name).sort());
        assert.deepEqual(JSON.parse(JSON.stringify(inventoryNames)), [
            ['Heavy Pulse Rifle', 'Patrol Armor'],
            ['Heavy Pulse Rifle', 'Patrol Armor'],
            ['Heavy Pulse Rifle', 'Patrol Armor']
        ]);

        const equippedWeaponIds = expanded.map(npc => npc.getEquippedItemIdForType('hands'));
        assert.equal(new Set(equippedWeaponIds).size, 3);
        assert.deepEqual(JSON.parse(JSON.stringify(equippedWeaponIds.map(id => things.get(id)?.name))), [
            'Heavy Pulse Rifle',
            'Heavy Pulse Rifle',
            'Heavy Pulse Rifle'
        ]);
    } finally {
        Globals.config = previousConfig;
    }
});

test('generated NPC starting percentages remain percentages until effective capacities are known', () => {
    const { resolveGeneratedNpcStartingNeedBars } = loadNpcParsers();

    withTempNeedBarDefinitions(`
need_bars:
  rest:
    name: Rest
    player: true
    party: true
    non_party: true
    min: 0
    max: 1000
    initial: 1000
  mana:
    name: Mana
    player: true
    party: true
    non_party: true
    min: 0
    max: 500
    initial: 500
`, () => {
        const resolved = resolveGeneratedNpcStartingNeedBars([
            { id: 'rest', percentage: 45 },
            { id: 'mana', percentage: 60 }
        ]);

        assert.deepEqual(JSON.parse(JSON.stringify(resolved)), [
            { id: 'rest', percentage: 45 },
            { id: 'mana', percentage: 60 }
        ]);
        assert.deepEqual(JSON.parse(JSON.stringify(resolveGeneratedNpcStartingNeedBars([{ id: 'rest', percentage: 0 }], { strict: true }))), [{ id: 'rest', percentage: 0 }]);
        for (const percentage of ['', '   ', null, false]) {
            assert.throws(() => resolveGeneratedNpcStartingNeedBars([{ id: 'rest', percentage }], { strict: true }), /percentage/i);
        }
    });
});

test('generated NPC starting health resolves percentages and deceased state', () => {
    const { resolveGeneratedNpcStartingHealth } = loadNpcParsers();

    assert.deepEqual(
        JSON.parse(JSON.stringify(resolveGeneratedNpcStartingHealth({ percentage: 45, deceased: false }, 1000))),
        {
            health: 450,
            isDead: false,
            persistWhenDead: false
        }
    );

    assert.deepEqual(
        JSON.parse(JSON.stringify(resolveGeneratedNpcStartingHealth({ deceased: true }, 1000))),
        {
            health: 0,
            isDead: true,
            persistWhenDead: true
        }
    );
});

test('hostile response allows optional no-value fields but retains required NPC and configured attribute checks', () => {
    const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
    const start = source.indexOf('function validateHostilePresenceResponseXml(');
    const end = source.indexOf('\nfunction validateHostilePresenceDrafts(', start);
    const context = { Utils, attributeDefinitionsForPrompt: {} };
    vm.createContext(context);
    vm.runInContext(`${source.slice(start, end)}\nthis.validate = validateHostilePresenceResponseXml;`, context);
    const npc = '<quantity>1</quantity><name>Wolf</name><description>A wolf.</description><shortDescription>Wolf</shortDescription><role>hunter</role><class>beast</class><race>wolf</race><gender>N/A</gender><isHostile>true</isHostile><hiddenFromPlayer>false</hiddenFromPlayer><relativeLevel>0</relativeLevel><currency>0</currency><startingHealthPercentage>100</startingHealthPercentage><personality><type>Animal</type><traits>Wary</traits><goals><goal>Hunt</goal></goals></personality>';
    const wrap = value => `<response><npcs><npc>${value}</npc></npcs></response>`;
    assert.doesNotThrow(() => context.validate(wrap(npc), { maximumCount: 1 }));
    assert.doesNotThrow(() => context.validate(wrap(npc + '<faction/><disposition/><aiNotes/><resistances/><vulnerabilities/><healthAttribute/><startingNeeds/>'), { maximumCount: 1 }));
    assert.throws(() => context.validate(wrap(npc.replace('<isHostile>true</isHostile>', '')), { maximumCount: 1 }), /isHostile/);
    assert.throws(() => context.validate(wrap(npc + '<faction/><faction/>'), { maximumCount: 1 }), /faction/);
    context.attributeDefinitionsForPrompt = { Strength: {} };
    assert.throws(() => context.validate(wrap(npc), { maximumCount: 1 }), /Strength/);
});


test('staged NPC row uses native parser and detached construction preflight before registration', () => {
    const { parseLocationNpcCheckpoint } = require('../LocationNpcGenerationPlan.js');
    const { loadXmlGenerationSchema } = require('../XmlGenerationSchema.js');
    const { withTempPlayerEnvironment } = require('./helpers/needBarFixtures.js');
    const IdGenerator = require('../IdGenerator.js');
    withTempPlayerEnvironment({}, () => {
        const parser = loadNpcParsers();
        const schema = loadXmlGenerationSchema('location-npc-checkpoint.schema.xml', { extensions: { playerFields: [] } });
        const entry = { kind: 'npc', name: 'Pell', quantity: 1, description: 'A dock worker.' };
        const options = { schema, parseNpcXml: parser.parseLocationNpcs, validateCandidates: parser.validateGeneratedNpcConstructionCandidates };
        const counters = IdGenerator.snapshotCounters();
        const count = Player.getAll().length;
        const response = body => `<response><npcs><npc>${body}</npc></npcs></response>`;
        assert.throws(() => parseLocationNpcCheckpoint(response('<faction>None</faction><startingNeeds><needBar><id>missing-bar</id><startingLevel>40</startingLevel></needBar></startingNeeds>'), entry, options), /missing-bar/i);
        const accepted = parseLocationNpcCheckpoint(response('<faction>None</faction><startingTechniques/>'), entry, options);
        assert.equal(accepted.npc.name, 'Pell');
        assert.equal(accepted.npc.description, 'A dock worker.');
        assert.equal(accepted.npc.quantity, 1);
        assert.deepEqual(JSON.parse(JSON.stringify(accepted.npc.startingTechniques)), []);
        assert.equal(Player.getAll().length, count);
        assert.deepEqual(IdGenerator.snapshotCounters(), counters);
    });
});
