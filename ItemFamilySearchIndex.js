const ItemFamilySynonyms = require('./ItemFamilySynonyms.js');

const FIELDS = ['name', 'shortDescription', 'description'];
const DEFAULT_WEIGHTS = Object.freeze({ name: 5, shortDescription: 2, description: 1 });
const STOP_WORDS = new Set('a an and are as at be by for from has in is it its of on or that the their this to was were with'.split(' '));
const clone = value => JSON.parse(JSON.stringify(value));
const identity = text => text.trim().normalize('NFC').toLowerCase();
const words = text => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
const folded = term => term.normalize('NFKD').replace(/\p{M}+/gu, '');
const forms = term => [...new Set([term, folded(term)])];
const phrase = text => words(text).map(folded).join(' ');
const grams = term => {
  const chars = Array.from(`^${term}$`);
  const result = new Set();
  for (let i = 0; i + 2 < chars.length; i += 1) result.add(chars.slice(i, i + 3).join(''));
  return result;
};
const textValue = (value, path, { required = false } = {}) => {
  if (value === undefined || value === null) {
    if (required) throw new Error(`${path} requires nonblank text.`);
    return '';
  }
  if (typeof value !== 'string' || (required && !value.trim())) throw new Error(`${path} requires ${required ? 'nonblank ' : ''}text.`);
  return value.trim();
};

/** Transient weighted-field postings. Retrieval never establishes identity. */
class ItemFamilySearchIndex {
  #catalogue;
  #synonyms;
  #weights;
  #documents = new Map();
  #postings = new Map();
  #trigrams = new Map();
  #names = new Map();
  #lengthTotals = { name: 0, shortDescription: 0, description: 0 };

  constructor({ catalogue = null, synonyms = ItemFamilySynonyms.load(), weights = DEFAULT_WEIGHTS } = {}) {
    if (catalogue && typeof catalogue.searchFamilies !== 'function') throw new Error('ItemFamilySearchIndex.catalogue requires searchFamilies(query, options).');
    ItemFamilySynonyms.validateEntries(synonyms);
    for (const field of FIELDS) {
      if (!Number.isFinite(weights[field]) || weights[field] <= 0) throw new Error(`ItemFamilySearchIndex.weights.${field} must be a positive finite number.`);
    }
    this.#catalogue = catalogue;
    this.#synonyms = synonyms;
    this.#weights = { ...weights };
  }

  get size() { return this.#catalogue ? this.#catalogue.familyCount : this.#documents.size; }

  #prepare(family) {
    if (!family || typeof family !== 'object' || Array.isArray(family)
        || typeof family.id !== 'string' || !family.id.trim()) throw new Error('ItemFamilySearchIndex.family.id requires a nonblank family reference.');
    const name = textValue(family.name, `families.${family.id}.name`, { required: true });
    if (!Array.isArray(family.variants)) throw new Error(`families.${family.id}.variants must be an array.`);
    const sources = [{ field: 'name', path: 'name', rarity: null, text: name }];
    const distinct = { shortDescription: new Set(), description: new Set() };
    for (const [index, variant] of family.variants.entries()) {
      if (!variant || typeof variant !== 'object' || Array.isArray(variant)) throw new Error(`families.${family.id}.variants[${index}] must be an object.`);
      for (const field of ['shortDescription', 'description']) {
        const text = textValue(variant[field], `families.${family.id}.variants[${index}].${field}`);
        if (!text || distinct[field].has(text)) continue;
        distinct[field].add(text);
        sources.push({ field, path: `variants[${index}].${field}`, rarity: variant.rarity ?? null, text });
      }
    }
    const termFields = new Map();
    const fieldTerms = Object.fromEntries(FIELDS.map(field => [field, new Set()]));
    for (const source of sources) {
      source.terms = new Set();
      for (const word of words(source.text)) {
        for (const term of forms(word)) {
          if (STOP_WORDS.has(term)) continue;
          source.terms.add(term);
          fieldTerms[source.field].add(term);
          if (!termFields.has(term)) termFields.set(term, {});
          const frequencies = termFields.get(term);
          frequencies[source.field] = (frequencies[source.field] || 0) + 1;
        }
      }
    }
    return { family: clone(family), id: family.id, name, sources, termFields,
      lengths: Object.fromEntries(FIELDS.map(field => [field, fieldTerms[field].size])) };
  }

  upsert(family) {
    if (this.#catalogue) throw new Error('Update the owning ItemCatalogue, rather than its search facade.');
    // Prepare before touching old postings so invalid replacement is atomic.
    const document = this.#prepare(family);
    this.remove(document.id);
    this.#documents.set(document.id, document);
    const normalized = identity(document.name);
    if (!this.#names.has(normalized)) this.#names.set(normalized, new Set());
    this.#names.get(normalized).add(document.id);
    for (const field of FIELDS) this.#lengthTotals[field] += document.lengths[field];
    for (const term of document.termFields.keys()) {
      if (!this.#postings.has(term)) {
        this.#postings.set(term, new Set());
        for (const gram of grams(term)) {
          if (!this.#trigrams.has(gram)) this.#trigrams.set(gram, new Set());
          this.#trigrams.get(gram).add(term);
        }
      }
      this.#postings.get(term).add(document.id);
    }
    return this;
  }

  remove(id) {
    if (this.#catalogue) throw new Error('Update the owning ItemCatalogue, rather than its search facade.');
    const document = this.#documents.get(id);
    if (!document) return false;
    this.#documents.delete(id);
    const normalized = identity(document.name);
    this.#names.get(normalized).delete(id);
    if (!this.#names.get(normalized).size) this.#names.delete(normalized);
    for (const field of FIELDS) this.#lengthTotals[field] -= document.lengths[field];
    for (const term of document.termFields.keys()) {
      const posting = this.#postings.get(term);
      posting.delete(id);
      if (posting.size) continue;
      this.#postings.delete(term);
      for (const gram of grams(term)) {
        const terms = this.#trigrams.get(gram);
        terms.delete(term);
        if (!terms.size) this.#trigrams.delete(gram);
      }
    }
    return true;
  }

  clear() {
    if (this.#catalogue) throw new Error('Clear the owning ItemCatalogue, rather than its search facade.');
    this.#documents.clear(); this.#postings.clear(); this.#trigrams.clear(); this.#names.clear();
    this.#lengthTotals = { name: 0, shortDescription: 0, description: 0 };
  }

  rebuild(families) {
    if (this.#catalogue) throw new Error('Rebuild the owning ItemCatalogue, rather than its search facade.');
    if (!Array.isArray(families)) throw new Error('ItemFamilySearchIndex.rebuild requires a family array.');
    const replacement = new ItemFamilySearchIndex({ synonyms: this.#synonyms, weights: this.#weights });
    for (const family of families) replacement.upsert(family);
    this.#documents = replacement.#documents; this.#postings = replacement.#postings;
    this.#trigrams = replacement.#trigrams; this.#names = replacement.#names;
    this.#lengthTotals = replacement.#lengthTotals;
    return this;
  }

  #query(query) {
    if (typeof query === 'string') query = { name: query };
    if (!query || typeof query !== 'object' || Array.isArray(query)) throw new Error('Item-family search query requires named text fields.');
    const terms = new Map();
    const sequences = [];
    for (const field of [...FIELDS, 'designIntent']) {
      const text = textValue(query[field], `itemFamilySearch.query.${field}`);
      const sequence = words(text);
      sequences.push(sequence);
      const weight = (field === 'designIntent' ? this.#weights.shortDescription : this.#weights[field]) / this.#weights.name;
      for (const word of sequence) for (const term of forms(word)) {
        if (!STOP_WORDS.has(term)) terms.set(term, Math.max(terms.get(term) || 0, weight));
      }
    }
    const literal = new Map(terms);
    const visited = new Set();
    let expansionCount = 0;
    for (const sequence of sequences) {
      for (let start = 0; start < sequence.length && expansionCount < 24; start += 1) {
        for (let length = 3; length >= 1 && expansionCount < 24; length -= 1) {
          if (start + length > sequence.length) continue;
          const source = sequence.slice(start, start + length).join(' ');
          if (visited.has(source) || STOP_WORDS.has(source)) continue;
          visited.add(source);
          const alternatives = Object.hasOwn(this.#synonyms, source) ? this.#synonyms[source] : [];
          const sourceWeight = Math.max(...sequence.slice(start, start + length).map(term => literal.get(term) || 0));
          for (const alternative of alternatives.slice(0, 4)) {
            if (expansionCount >= 24) break;
            expansionCount += 1;
            for (const word of words(alternative)) for (const term of forms(word)) {
              if (!STOP_WORDS.has(term) && !literal.has(term)) terms.set(term, Math.max(terms.get(term) || 0, sourceWeight * 0.3));
            }
          }
        }
      }
    }
    return { name: textValue(query.name, 'itemFamilySearch.query.name'), terms, literal };
  }

  #search(query, limit, excludedNames = new Set(), statistics = null) {
    const { name, terms, literal } = this.#query(query);
    const corpusSize = statistics?.size ?? this.#documents.size;
    const lengthTotals = statistics?.lengthTotals ?? this.#lengthTotals;
    const scores = new Map();
    const add = (id, amount, term, match) => {
      const document = this.#documents.get(id);
      if (excludedNames.has(identity(document.name))) return;
      if (!scores.has(id)) scores.set(id, { id, score: 0, matches: new Map() });
      const result = scores.get(id);
      result.score += amount;
      if (term) result.matches.set(term, match);
    };
    const contribute = (term, queryWeight, match) => {
      const posting = this.#postings.get(term);
      if (!posting) return;
      const frequency = statistics ? statistics.documentFrequency(term) : posting.size;
      const idf = Math.log(1 + (corpusSize - frequency + 0.5) / (frequency + 0.5));
      for (const id of posting) {
        const document = this.#documents.get(id);
        let fieldScore = 0;
        for (const [field, count] of Object.entries(document.termFields.get(term))) {
          const average = lengthTotals[field] / corpusSize || 1;
          const frequency = 1 + Math.log(count);
          const lengthNormalization = 0.25 + 0.75 * document.lengths[field] / average;
          fieldScore += this.#weights[field] * frequency * 2.2 / (frequency + 1.2 * lengthNormalization);
        }
        add(id, idf * fieldScore * queryWeight, term, match);
      }
    };
    for (const [term, weight] of terms) contribute(term, weight, literal.has(term) ? 'literal' : 'synonym');
    // Visit tokens sharing query trigrams, then their postings; never calculate
    // edit distance or loop over every family. Typos are weaker than synonyms.
    for (const [term, weight] of literal) {
      if (Array.from(term).length < 4) continue;
      const queryGrams = grams(term);
      const overlap = new Map();
      for (const gram of queryGrams) for (const candidate of this.#trigrams.get(gram) || []) {
        if (!terms.has(candidate)) overlap.set(candidate, (overlap.get(candidate) || 0) + 1);
      }
      for (const [candidate, count] of overlap) {
        const similarity = 2 * count / (queryGrams.size + grams(candidate).size);
        if (count >= 2 && similarity >= 0.6) contribute(candidate, weight * 0.18 * similarity, 'trigram');
      }
    }
    if (name) {
      for (const id of this.#names.get(identity(name)) || []) add(id, 25, null, 'exact');
      const queryPhrase = phrase(name);
      // Phrase boosts only inspect families reached through postings/exact name.
      for (const result of scores.values()) {
        const candidatePhrase = phrase(this.#documents.get(result.id).name);
        if (candidatePhrase === queryPhrase) result.score += 12;
        else if (queryPhrase && (` ${candidatePhrase} `).includes(` ${queryPhrase} `)) result.score += 4;
      }
    }
    const compare = (left, right) => right.score - left.score || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
    const best = [];
    for (const result of scores.values()) {
      let position = 0;
      while (position < best.length && compare(best[position], result) <= 0) position += 1;
      if (position < limit) { best.splice(position, 0, result); if (best.length > limit) best.pop(); }
    }
    return best.map(result => {
      const document = this.#documents.get(result.id);
      const evidence = [];
      for (const source of document.sources) {
        const matchedTerms = [...source.terms].filter(term => result.matches.has(term));
        if (!matchedTerms.length) continue;
        const firstMatch = matchedTerms.map(term => source.text.toLowerCase().indexOf(term)).find(index => index >= 0) ?? 0;
        const start = firstMatch > 100 ? firstMatch - 100 : 0;
        evidence.push({ field: source.field, path: source.path, rarity: source.rarity,
          text: source.text.slice(start, start + 360), matchedTerms,
          match: [...new Set(matchedTerms.map(term => result.matches.get(term)))].join(',') });
        if (evidence.length === 6) break;
      }
      return { family: clone(document.family), score: result.score, evidence,
        exactName: Boolean(name && identity(document.name) === identity(name)) };
    });
  }

  search(query, { limit = 8, stagedFamilies = [] } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new Error('itemFamilySearch.limit must be an integer from 1 through 64.');
    if (!Array.isArray(stagedFamilies)) throw new Error('itemFamilySearch.stagedFamilies must be an array.');
    if (this.#catalogue) return this.#catalogue.searchFamilies(query, { limit, stagedFamilies });
    if (!stagedFamilies.length) return this.#search(query, limit);
    const staged = new ItemFamilySearchIndex({ synonyms: this.#synonyms, weights: this.#weights });
    const stagedOriginals = new Map();
    const excluded = new Set();
    for (const [index, family] of stagedFamilies.entries()) {
      const id = family?.id || `staged_${index + 1}`;
      staged.upsert({ ...family, id });
      stagedOriginals.set(id, family);
      excluded.add(identity(family.name));
    }
    const removedIds = new Set();
    const lengthTotals = Object.fromEntries(FIELDS.map(field => [field, this.#lengthTotals[field] + staged.#lengthTotals[field]]));
    for (const name of excluded) for (const id of this.#names.get(name) || []) {
      removedIds.add(id);
      for (const field of FIELDS) lengthTotals[field] -= this.#documents.get(id).lengths[field];
    }
    const documentFrequencies = new Map();
    const statistics = { size: this.size + staged.size - removedIds.size, lengthTotals,
      documentFrequency: term => {
        if (!documentFrequencies.has(term)) {
          const savedPosting = this.#postings.get(term);
          let count = (savedPosting?.size || 0) + (staged.#postings.get(term)?.size || 0);
          for (const id of removedIds) if (savedPosting?.has(id)) count -= 1;
          documentFrequencies.set(term, count);
        }
        return documentFrequencies.get(term);
      } };
    const saved = this.#search(query, limit, excluded, statistics);
    if (!staged.size) return saved;
    const overlay = staged.#search(query, limit, new Set(), statistics);
    return [...saved, ...overlay].sort((left, right) => right.score - left.score
      || (left.family.id < right.family.id ? -1 : left.family.id > right.family.id ? 1 : 0)).slice(0, limit)
      .map(result => stagedOriginals.has(result.family.id)
        ? { ...result, family: clone(stagedOriginals.get(result.family.id)) } : result);
  }
}

ItemFamilySearchIndex.DEFAULT_WEIGHTS = DEFAULT_WEIGHTS;
module.exports = ItemFamilySearchIndex;
