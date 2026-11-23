const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RESOURCE_DIRECTORY = path.join(__dirname, 'data', 'item-family-synonyms');
const SOURCE_SHA256 = '9ca6d1dcb75f822fdd66617f7d9da48142ace38dd544d6ad5e2feca1674ad3fe';
let bundled;
const validatedEntries = new WeakSet();

/** Required local, pinned direct-synset dictionary; never downloads data. */
class ItemFamilySynonyms {
  static validateEntries(entries) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
      throw new Error('item-family synonyms.entries must be a lemma-to-alternatives object.');
    }
    if (validatedEntries.has(entries)) return entries;
    for (const [lemma, alternatives] of Object.entries(entries)) {
      if (!lemma.trim() || !Array.isArray(alternatives) || !alternatives.length || alternatives.length > 8
          || alternatives.some(term => typeof term !== 'string' || !term.trim() || term === lemma)
          || new Set(alternatives).size !== alternatives.length) {
        throw new Error(`item-family synonyms.entries[${JSON.stringify(lemma)}] requires 1–8 distinct, nonblank direct synonyms excluding the lemma.`);
      }
    }
    for (const alternatives of Object.values(entries)) Object.freeze(alternatives);
    Object.freeze(entries);
    validatedEntries.add(entries);
    return entries;
  }

  static load({ directory = RESOURCE_DIRECTORY } = {}) {
    if (directory === RESOURCE_DIRECTORY && bundled) return bundled;
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'provenance.json'), 'utf8'));
      if (manifest.version !== 1 || manifest.release !== '2025-edition' || manifest.converterVersion !== 1
          || manifest.sourceSha256 !== SOURCE_SHA256 || manifest.asset !== 'wordnet-2025.json'
          || !/^[a-f0-9]{64}$/.test(manifest.assetSha256)) {
        throw new Error('provenance.json must identify converter 1 and the pinned Open English WordNet 2025 artifact.');
      }
      const bytes = fs.readFileSync(path.join(directory, manifest.asset));
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== manifest.assetSha256) {
        throw new Error('wordnet-2025.json SHA-256 does not match provenance.json; regenerate the complete resource package.');
      }
      const payload = JSON.parse(bytes.toString('utf8'));
      if (payload.version !== 1) throw new Error('wordnet-2025.json requires supported version 1.');
      this.validateEntries(payload.entries);
      if (Object.keys(payload.entries).length !== manifest.lemmaCount || !manifest.lemmaCount) {
        throw new Error('wordnet-2025.json lemma count does not match the nonempty pinned resource.');
      }
      for (const alternatives of Object.values(payload.entries)) Object.freeze(alternatives);
      const entries = Object.freeze(payload.entries);
      if (directory === RESOURCE_DIRECTORY) bundled = entries;
      return entries;
    } catch (cause) {
      throw new Error(`Required offline item-family synonyms could not load from ${directory}: ${cause.message} Restore the bundled resource or rebuild with scripts/build-item-family-synonyms.py.`, { cause });
    }
  }
}

module.exports = ItemFamilySynonyms;
