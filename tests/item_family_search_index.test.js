'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ItemFamilySearchIndex = require('../ItemFamilySearchIndex.js');
const ItemCatalogue = require('../ItemCatalogue.js');
const Thing = require('../Thing.js');

const family = (id, name, shortDescription = '', description = '') => ({
    id, name, minimumRarity: 'common', maximumRarity: 'common', rarities: ['common'],
    variants: [{ name, rarity: 'common', itemOrScenery: 'item', shortDescription, description: description || 'An ordinary item.', unscaledAttributeBonuses: [] }]
});
const names = results => results.map(result => result.family.name);

test('retrieval ranks name over short and full descriptions, with Unicode, reordered and typo recall', () => {
    const index = new ItemFamilySearchIndex({ synonyms: {} });
    index.rebuild([
        family('name', 'Cobalt Sealant Foam'),
        family('short', 'Repair Cylinder', 'Cobalt sealant foam'),
        family('full', 'Chemical Cartridge', '', 'Cobalt sealant foam'),
        family('unicode', 'Café Éclair')
    ]);
    const ranked = names(index.search({ name: 'cobalt sealant foam' }));
    assert.deepEqual(ranked.slice(0, 3), ['Cobalt Sealant Foam', 'Repair Cylinder', 'Chemical Cartridge']);
    assert.ok(names(index.search({ name: 'Foam Sealant' })).includes('Cobalt Sealant Foam'));
    assert.ok(names(index.search({ name: 'Selant Foam' })).includes('Cobalt Sealant Foam'));
    assert.ok(names(index.search({ name: 'cafe\u0301 eclair' })).includes('Café Éclair'));
});

test('direct synonym expansion adds recall without replacing literal terms and results stay bounded and detached', () => {
    const index = new ItemFamilySearchIndex({ synonyms: { adhesive: ['glue'], glue: ['adhesive'] } });
    index.rebuild([family('literal', 'Adhesive Tube'), family('synonym', 'Glue Tube'),
        ...Array.from({ length: 20 }, (_, i) => family(`other_${i}`, `Adhesive Kit ${i}`))]);
    const results = index.search({ name: 'adhesive tube' }, { limit: 8 });
    assert.ok(results.length <= 8);
    assert.equal(results[0].family.id, 'literal');
    assert.ok(results.some(result => result.family.id === 'synonym'));
    results[0].family.name = 'mutated outside index';
    assert.equal(index.search({ name: 'adhesive tube' })[0].family.name, 'Adhesive Tube');
    assert.deepEqual(index.search({ name: 'unmatchedxylophone' }), []);
});

test('index updates and staged overlay do not leak or leave stale postings', () => {
    const index = new ItemFamilySearchIndex({ synonyms: {} });
    index.upsert(family('first', 'Bronze Lantern'));
    assert.ok(names(index.search({ name: 'lantern' })).includes('Bronze Lantern'));
    index.upsert(family('first', 'Silver Compass'));
    assert.ok(!names(index.search({ name: 'lantern' })).includes('Bronze Lantern'));
    assert.ok(names(index.search({ name: 'compass' })).includes('Silver Compass'));
    const staged = family(undefined, 'Glass Lantern');
    const overlay = index.search({ name: 'lantern' }, { stagedFamilies: [staged] });
    assert.ok(names(overlay).includes('Glass Lantern'));
    assert.equal(overlay.find(result => result.family.name === 'Glass Lantern').family.id, undefined);
    assert.ok(!names(index.search({ name: 'lantern' })).includes('Glass Lantern'));
    index.remove('first');
    assert.deepEqual(index.search({ name: 'compass' }), []);
    index.clear();
    assert.equal(index.size, 0);
});

test('catalogue search tracks commit, transactional restore, clear and hydration', () => {
    Thing.clear();
    try {
        const rarity = Thing.getAllRarityDefinitions()[0].key;
        const record = family(undefined, 'Obsidian Telescope');
        record.minimumRarity = record.maximumRarity = rarity;
        record.rarities = [rarity]; record.variants[0].rarity = rarity;
        const before = ItemCatalogue.captureTransactionalState();
        const [saved] = ItemCatalogue.commitFamilies([record]);
        const serialized = structuredClone(ItemCatalogue.toJSON());
        assert.ok(ItemCatalogue.searchFamilies({ name: 'obsidian telescope' }).some(result => result.family.id === saved.id));
        ItemCatalogue.restoreTransactionalState(before);
        assert.deepEqual(ItemCatalogue.searchFamilies({ name: 'obsidian telescope' }), []);
        ItemCatalogue.hydrate(serialized);
        assert.ok(ItemCatalogue.searchFamilies({ name: 'obsidian telescope' }).some(result => result.family.id === saved.id));
        ItemCatalogue.clear();
        assert.deepEqual(ItemCatalogue.searchFamilies({ name: 'obsidian telescope' }), []);
    } finally { Thing.clear(); }
});

test('synthetic ten-thousand-family retrieval remains bounded across an update', { timeout: 30000 }, () => {
    const { performance } = require('node:perf_hooks');
    const fs = require('node:fs');
    const index = new ItemFamilySearchIndex({ synonyms: {} });
    const records = Array.from({ length: 10000 }, (_, i) => family(`synthetic_${i}`, `Artifact ${i}`, '', `A manufactured object number ${i}.`));
    records.push(family('needle', 'Zirconium Sensor Array', 'A diagnostic sensor'));
    const start = performance.now();
    index.rebuild(records);
    const built = performance.now();
    const results = index.search({ name: 'zirconium sensor array' });
    const searched = performance.now();
    assert.ok(results.length <= 8);
    assert.equal(results[0].family.id, 'needle');
    index.upsert(family('needle', 'Quartz Sensor Array'));
    assert.equal(index.search({ name: 'quartz sensor array' })[0].family.id, 'needle');
    fs.mkdirSync('tmp', { recursive: true });
    fs.writeFileSync('tmp/item-family-search-benchmark.json', JSON.stringify({ families: records.length,
        buildMs: built - start, queryMs: searched - built, resultCount: results.length }, null, 2));
});

test('bundled dictionary supplies direct WordNet synonym recall', () => {
    const index = new ItemFamilySearchIndex();
    index.upsert(family('gum', 'Mucilage'));
    assert.ok(index.search({ name: 'glue' }).some(result => result.family.id === 'gum'));
});

test('distinctive terms outrank ubiquitous words and repeated rarity prose', () => {
    const index = new ItemFamilySearchIndex({ synonyms: {} });
    const generic = family('generic', 'Repair Kit', '', 'kit repair '.repeat(400));
    generic.variants.push({ ...generic.variants[0], rarity: 'rare' });
    index.rebuild([generic, family('specific', 'Pyroclastic Repair Kit'),
        ...Array.from({ length: 15 }, (_, i) => family(`kit_${i}`, `Repair Kit ${i}`))]);
    assert.equal(index.search({ name: 'pyroclastic repair kit' })[0].family.id, 'specific');
});

test('offline synonym loader reports missing, tampered and malformed resource packages', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const crypto = require('node:crypto');
    const Synonyms = require('../ItemFamilySynonyms.js');
    fs.mkdirSync('tmp', { recursive: true });
    const dir = fs.mkdtempSync(path.join(process.cwd(), 'tmp', 'synonym-fixture-'));
    assert.throws(() => Synonyms.load({directory: dir}), /Required offline item-family synonyms.*provenance/i);
    const source = path.join(process.cwd(), 'data', 'item-family-synonyms', 'provenance.json');
    const manifest = JSON.parse(fs.readFileSync(source, 'utf8'));
    fs.writeFileSync(path.join(dir, 'provenance.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, manifest.asset), 'tampered');
    assert.throws(() => Synonyms.load({directory: dir}), /SHA-256.*regenerate/i);
    const malformed = Buffer.from('{broken');
    manifest.assetSha256 = crypto.createHash('sha256').update(malformed).digest('hex');
    fs.writeFileSync(path.join(dir, 'provenance.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, manifest.asset), malformed);
    assert.throws(() => Synonyms.load({directory: dir}), /Required offline item-family synonyms/i);
    const invalid = Buffer.from(JSON.stringify({ version: 1, entries: { glue: ['glue'] } }));
    manifest.assetSha256 = crypto.createHash('sha256').update(invalid).digest('hex');
    manifest.lemmaCount = 1;
    fs.writeFileSync(path.join(dir, 'provenance.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, manifest.asset), invalid);
    assert.throws(() => Synonyms.load({directory: dir}), /entries.*glue/i);
});
