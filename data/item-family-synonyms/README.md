# Offline item-family synonyms

This modified, reduced resource is derived from **Open English WordNet 2025**,
copyright the Open English WordNet team, based on or incorporating Princeton
University WordNet. Attribution is given to both projects. The derived database
is distributed under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/),
subject to the applicable original Princeton WordNet notices. The supplied
[LICENSE.md](LICENSE.md) and [WNDB_License.txt](WNDB_License.txt) reproduce the
pinned upstream notices, including warranty disclaimers and preservation terms.

- Official source: https://en-word.net/static/english-wordnet-2025.xml.gz
- Release: https://github.com/globalwordnet/english-wordnet/releases/tag/2025-edition
- Source size: 11,363,503 bytes.
- Source SHA-256: `9ca6d1dcb75f822fdd66617f7d9da48142ace38dd544d6ad5e2feca1674ad3fe`.
- Converter: `scripts/build-item-family-synonyms.py`, version 1.
- Asset SHA-256: `c83478568b8089480c08df0a166e26a1d54a93467202f6d28baaafa752d08119`.
- Asset: `wordnet-2025.json`, 72,661 lemmas, 3,508,689 bytes.

Modifications retain only normalized noun/adjective/satellite lexical forms with
direct same-synset alternatives: no glosses or semantic relations. Lemmas longer
than three words or 80 characters, shorter than three characters, or occurring
in more than two eligible synsets are excluded. Alternative ordering is Unicode
lexical order, capped at eight. Text uses NFC, lowercase and Unicode word
tokenization. Output ordering and serialization are deterministic. All omitted
upstream content and format changes are intentional reductions for local search.
The original notices' historical year labels are preserved verbatim.

From the repository root, with the pinned source already present locally:

```sh
python3 scripts/build-item-family-synonyms.py tmp/english-wordnet-2025.xml.gz
```

The command performs no downloads, rejects a source-hash mismatch and writes the
derived asset plus [provenance.json](provenance.json). Runtime requires the
bundled asset; it never fetches replacements. See
[loader documentation](../../docs/classes/ItemFamilySynonyms.md).
