# ItemFamilySearchIndex

`ItemFamilySearchIndex` retrieves canonical portable-item family candidates for
semantic review. A retrieval score is evidence of relevance, never identity or
permission to merge designs. Observed item definitions and live Things are not
indexed. Derived postings are process-local and are not saved.

## Public contract

`new ItemFamilySearchIndex({ catalogue: ItemCatalogue })` creates a synchronous
facade over the catalogue-owned index. `search(query, { limit = 8,
stagedFamilies = [] })` returns at most `limit` detached
`{ family, score, evidence, exactName }` records. Query text may be a name string
or an object with `name`, `shortDescription`, `description`, and `designIntent`.
Limits must be integers from 1 through 64. No hits is a successful empty array;
invalid input and search failures throw.

For isolated indexes, omit `catalogue` and use `upsert(family)`, `remove(id)`,
`rebuild(families)`, `clear()`, and `size`. Changed families are copied once at
upsert. Upsert validates text before removing the old record; rebuild prepares a
replacement before publishing it. Missing legacy optional descriptions contribute
no terms. Populated nontext descriptions reject with their family/variant path.
An explicit `synonyms` lemma-to-array object supports deterministic fixtures;
otherwise the required [bundled dictionary](ItemFamilySynonyms.md) loads locally.
Validated synonym objects and their arrays are frozen and memoized by identity.
Catalogue facades must be changed through their owning catalogue.

Staged families overlay saved families with the same identity-normalized name.
Saved and staged candidates share combined corpus size, document frequencies and
field-length statistics; overridden saved records are excluded from those
statistics. Missing staged IDs receive internal posting references such as
`staged_1`; these never appear in returned family records. The returned family
preserves its original ID, including explicit null or omission for uncommitted
new families. Only that invocation can see its overlay. Callers own proposal and
candidate references within their session. An overlay does not commit anything.

## Retrieval and evidence

Identity uses trim/NFC/lowercase. Retrieval tokenizes Unicode letters and numbers,
normalizes punctuation/whitespace, and adds NFKD/diacritic-folded token forms.
Compatibility forms retrieve candidates without changing saved identity.

Name, short-description and full-description fields have weights **5:2:1**.
Query fields use the same precedence; compact `designIntent` uses the short
description weight. Distinct text per variant field is retained once per family.
Family-level term document frequencies, logarithmic term-frequency saturation,
and average field-length normalization prevent repeated tiers or long prose from
overwhelming precise names. Exact identity adds 25; an equal normalized retrieval
phrase adds 12 and a contained phrase adds 4. Token matching is independent of
word order. Shared character-trigram token postings provide typo evidence at
0.18 weight, requiring two shared trigrams and Dice similarity at least 0.6.

Meaningful query words and recognized two/three-word phrases expand through
direct dictionary alternatives. At most four alternatives per source lemma and
24 alternatives across the query receive 0.3 literal weight. Original query
terms remain. A small fixed function-word stoplist suppresses low-information
matches. Neither descriptions nor dictionary relations expand at indexing time;
there is no recursive synonym expansion.

Each evidence record has `field`, `path`, `rarity`, `text`, `matchedTerms`, and
`match` (`literal`, `synonym`, `trigram`, or a comma-separated combination).
Evidence includes at most six source snippets of 360 characters, with the
original variant path and rarity. This is a search excerpt, not a substitute for
reviewing mechanical constraints in the returned family.

Token/trigram postings generate the candidate union. Queries never enumerate or
clone the entire saved catalogue and never calculate edit distance against all
families. A bounded top-K insertion selection gives deterministic score/ID ties.
Full detached family copies are allocated only for the shortlist. Mutations touch
changed-family postings and field statistics; clear, hydration and transactional
restoration explicitly replace/rebuild derived state. See
[ItemCatalogue](ItemCatalogue.md) for revision ownership.
