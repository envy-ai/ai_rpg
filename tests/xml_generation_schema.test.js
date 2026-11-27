const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadXmlGenerationSchema, compileXmlGenerationSchema } = require('../XmlGenerationSchema.js');
const fixtures = path.join(__dirname, 'fixtures', 'xml-generation-schema');

test('named schema files compile cardinality, nested references and named extensions', () => {
    const fragment = loadXmlGenerationSchema('extra.schema.xml', { baseDirectory: fixtures });
    const root = loadXmlGenerationSchema('roster.schema.xml', { baseDirectory: fixtures, extensions: { extraFields: [fragment] } });
    assert.equal(root.name, 'roster');
    const byName = Object.fromEntries(root.children.map(child => [child.name, child]));
    assert.deepEqual([byName.owner.min, byName.owner.max], [1, 1]);
    assert.deepEqual([byName.note.min, byName.note.max], [0, 1]);
    assert.deepEqual([byName.item.min, byName.item.max], [1, Infinity]);
    assert.deepEqual([byName.tag.min, byName.tag.max], [0, Infinity]);
    assert.deepEqual([byName.rarity.min, byName.rarity.max], [0, 1]);
    assert.deepEqual(byName.item.children.map(child => child.name), ['name', 'description']);
    assert.equal(byName.owner.description.trim(), 'Owner name');
});

test('schema compiler rejects invalid cardinality, duplicate child names and unresolved extensions', () => {
    for (const source of ['<root><x optional="maybe"/></root>', '<root><x/><x/></root>', '<root><extensions source="missing"/></root>']) {
        assert.throws(() => compileXmlGenerationSchema(source), undefined, source);
    }
});

test('file references must exist and match the named child', () => {
    assert.throws(() => compileXmlGenerationSchema('<root><item ref="missing.schema.xml"/></root>', { resolveReference: () => { throw new Error('missing schema'); } }), /missing schema/);
    assert.throws(() => compileXmlGenerationSchema('<root><other ref="item.schema.xml"/></root>', { resolveReference: () => loadXmlGenerationSchema('item.schema.xml', { baseDirectory: fixtures }) }), /name|root|other|reference/i);
    assert.throws(() => loadXmlGenerationSchema('cycle.schema.xml', { baseDirectory: fixtures }), /cycl/i);
    assert.throws(() => loadXmlGenerationSchema(path.join(fixtures, 'item.schema.xml'), { baseDirectory: fixtures }), /relative/i);
    assert.throws(() => loadXmlGenerationSchema('../../AGENTS.md', { baseDirectory: fixtures }));
});

test('bare cardinality flags do not rewrite field names or quoted description text', () => {
    const root = compileXmlGenerationSchema('<root><optional/><multiple/><note optional>mentions multiple and optional</note><entry multiple/></root>');
    assert.deepEqual(root.children.map(child => child.name), ['optional', 'multiple', 'note', 'entry']);
    assert.equal(root.children[2].description, 'mentions multiple and optional');
    assert.equal(root.children[2].min, 0);
    assert.equal(root.children[3].max, Infinity);
});

test('production batch and single-item schemas preserve empty-batch and exact-one contracts', () => {
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const { getThingGenerationSchemaExtensions } = require('../ThingGenerationSchema.js');
    const extensions = getThingGenerationSchemaExtensions({ registry: null });
    const batch = loadXmlGenerationSchema('items.schema.xml', { extensions });
    const single = loadXmlGenerationSchema('single-item.schema.xml', { extensions });
    assert.equal(new XmlClosingTagGuard({ schema: batch }).inspect('<items></items>'), null);
    assert.ok(new XmlClosingTagGuard({ schema: single }).inspect('<items></items>'));
    const one = '<items><item><name>N</name><description>D</description><shortDescription>S</shortDescription></item></items>';
    assert.equal(new XmlClosingTagGuard({ schema: single }).inspect(one), null);
    const two = '<items><item><name>N</name><description>D</description><shortDescription>S</shortDescription></item><item><name>M</name><description>D</description><shortDescription>S</shortDescription></item></items>';
    assert.ok(new XmlClosingTagGuard({ schema: single }).inspect(two));
});

test('enabled mod fields are loaded from named fragment files and omitted when disabled', () => {
    const ModExtensionRegistry = require('../ModExtensionRegistry.js');
    const { getThingGenerationSchemaExtensions } = require('../ThingGenerationSchema.js');
    const registry = new ModExtensionRegistry();
    registry.registerEntityField({ modName: 'implants', entityType: 'thing', fieldName: 'implantSlot', type: 'string', exposeToXmlParser: true, xmlPrompt: { placeholder: 'Implant slot' } });
    const enabled = loadXmlGenerationSchema('item.schema.xml', { extensions: getThingGenerationSchemaExtensions({ registry }) });
    const disabled = loadXmlGenerationSchema('item.schema.xml', { extensions: getThingGenerationSchemaExtensions({ registry: new ModExtensionRegistry() }) });
    assert.ok(enabled.children.some(child => child.name === 'implantSlot'));
    assert.ok(!disabled.children.some(child => child.name === 'implantSlot'));
});

test('enabled modules fragment permits empty and repeated slots with optional type', () => {
    const ModExtensionRegistry = require('../ModExtensionRegistry.js');
    const { getThingGenerationSchemaExtensions } = require('../ThingGenerationSchema.js');
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const registry = new ModExtensionRegistry();
    registry.registerEntityField({ modName: 'modules', entityType: 'thing', fieldName: 'moduleSlots', type: 'array', exposeToXmlParser: true, xmlPrompt: { placeholder: 'slots', collection: { itemTagName: 'moduleSlot', fields: [{ fieldName: 'type', tagName: 'type', type: 'string', required: false }, { fieldName: 'label', tagName: 'label', type: 'string', required: false }] } } });
    const enabled = loadXmlGenerationSchema('item.schema.xml', { extensions: getThingGenerationSchemaExtensions({ registry }) });
    const disabled = loadXmlGenerationSchema('item.schema.xml', { extensions: getThingGenerationSchemaExtensions({ registry: new ModExtensionRegistry() }) });
    const prefix = '<item><name>x</name><description>y</description><shortDescription>z</shortDescription>';
    const slots = [ '<moduleSlots/>', '<moduleSlots><moduleSlot><type>a</type></moduleSlot><moduleSlot><label>L</label><type>b</type></moduleSlot></moduleSlots>' ];
    for (const content of slots) assert.equal(new XmlClosingTagGuard({ schema: enabled }).inspect(prefix + content + '</item>'), null);
    assert.equal(new XmlClosingTagGuard({ schema: enabled }).inspect(prefix + '<moduleSlots><moduleSlot><label>L</label></moduleSlot></moduleSlots></item>'), null);
    assert.ok(new XmlClosingTagGuard({ schema: disabled }).inspect(prefix + slots[0] + '</item>'));
});

test('partial references relax only direct fields without mutating the referenced schema', () => {
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const { getThingGenerationSchemaExtensions } = require('../ThingGenerationSchema.js');
    const item = loadXmlGenerationSchema('item.schema.xml', { extensions: getThingGenerationSchemaExtensions({ registry: null }) });
    const original = item.children.map(child => [child.name, child.min]);
    const root = compileXmlGenerationSchema('<root><item ref="item.schema.xml" partial="true"/></root>', { resolveReference: () => item });
    const guard = () => new XmlClosingTagGuard({ schema: root });
    assert.equal(guard().inspect('<root><item><rarity>Rare</rarity></item></root>'), null);
    assert.ok(guard().inspect('<root><item><chargePool><amount>0</amount></chargePool></item></root>'), 'a supplied nested object still requires its fields');
    assert.deepEqual(item.children.map(child => [child.name, child.min]), original);
    assert.ok(new XmlClosingTagGuard({ schema: item }).inspect('<item><rarity>Rare</rarity></item>'), 'normal full items retain required fields');
    assert.throws(() => compileXmlGenerationSchema('<root><item partial="true"/></root>'), /partial.*ref|ref.*partial/i);
    assert.throws(() => compileXmlGenerationSchema('<root><item ref="item.schema.xml" partial="invalid"/></root>', { resolveReference: () => item }), /partial/i);
});

test('conditional requirements validate references and schema declarations', () => {
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const item = compileXmlGenerationSchema('<item><kind optional="true"/><value optional="true"/><requires when="kind" equals="buff" children="value"/></item>');
    const make = partial => compileXmlGenerationSchema(`<root><item ref="item.schema.xml" partial="${partial}"/></root>`, { resolveReference: () => item });
    const xml = '<root><item><kind>buff</kind></item></root>';
    assert.ok(new XmlClosingTagGuard({ schema: make(false) }).inspect(xml));
    assert.equal(new XmlClosingTagGuard({ schema: make(true) }).inspect(xml), null);
    assert.ok(new XmlClosingTagGuard({ schema: item }).inspect('<item><kind>buff</kind></item>'));
    for (const source of [
        '<item><value optional="true"/><requires when="missing" equals="buff" children="value"/></item>',
        '<item><kind optional="true"/><requires when="kind" equals="buff" children="missing"/></item>'
    ]) assert.throws(() => compileXmlGenerationSchema(source), /not a singleton text child|undeclared/);
});

test('conditional selectors handle incremental text, XML text forms and rewinds', () => {
    const { XmlClosingTagGuard } = require('../XmlClosingTagGuard.js');
    const schema = compileXmlGenerationSchema('<root><kind optional="true"/><value optional="true"/><requires when="kind" equals="buff" children="value"/></root>');
    for (const selector of ['buff', 'b&#117;ff', '<![CDATA[buff]]>', 'bu<!-- split -->ff']) {
        const xml = `<root><kind>${selector}</kind></root>`;
        const scanner = new XmlClosingTagGuard({ schema });
        for (let end = 1; end < xml.indexOf('</root>'); end++) assert.equal(scanner.inspect(xml.slice(0, end)), null);
        assert.match(scanner.inspect(xml).message, /value/);
        assert.equal(scanner.inspect('<root><kind>damage</kind></root>'), null, 'a rewind clears the previously selected branch');
    }
});
