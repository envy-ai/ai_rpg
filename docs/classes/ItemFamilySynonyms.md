# ItemFamilySynonyms

`ItemFamilySynonyms.load({ directory })` loads the required local
`data/item-family-synonyms/wordnet-2025.json` resource. It validates pinned source
identity, converter version, generated SHA-256, schema and lemma count against
`provenance.json`, then freezes and caches default data. Missing, malformed or
mismatched data throws a startup error naming the resource and rebuild command,
with the original cause. Runtime performs no downloads or provider/API calls.

The resource derives from Open English WordNet **2025-edition**, attributed to
the Open English WordNet team and Princeton WordNet. Original CC-BY-4.0 and
Princeton derivative notices are retained verbatim in the resource directory's
`LICENSE.md` and `WNDB_License.txt`. See its
[provenance/attribution README](../../data/item-family-synonyms/README.md).

The converter reads only XML `Lemma@writtenForm`, part of speech and
`Sense@synset`; it does not execute downloaded code. Nouns, adjectives and
adjective satellites contribute direct same-synset lemmas. Lemmas with more than
two eligible synsets are excluded to reduce polysemy. Normalized lemmas have at
most three words and eight lexically ordered alternatives. No glosses, antonyms,
hypernyms, other relations, or transitive expansions are included. Search applies
stricter per-query bounds and lower weights, documented in
[ItemFamilySearchIndex](ItemFamilySearchIndex.md).

Regenerate explicitly from the pinned local source:

```sh
python3 scripts/build-item-family-synonyms.py tmp/english-wordnet-2025.xml.gz
```

The builder rejects an unexpected source digest, emits deterministic UTF-8 JSON
and records source/asset digests, converter version and policy. Data updates are
deliberate maintenance changes requiring regenerated fixtures and metadata. The
2025 resource contains **72,661 lemmas**, uses **3,508,689 bytes**, and has asset
SHA-256 `c83478568b8089480c08df0a166e26a1d54a93467202f6d28baaafa752d08119`.

For example, `glue` shares a direct synset with `gum` and `mucilage`. `adhesive`
and `glue` occupy different synsets in this release; this resource deliberately
does not manufacture a relation between them. Synonyms improve recall while the
semantic judge retains responsibility for context and mechanical equivalence.
