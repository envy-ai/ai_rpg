#!/usr/bin/env python3
"""Build the pinned, offline direct-synset item-search dictionary (no downloads)."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import unicodedata
import xml.etree.ElementTree as ET

SOURCE_SHA256 = '9ca6d1dcb75f822fdd66617f7d9da48142ace38dd544d6ad5e2feca1674ad3fe'
SOURCE_URL = 'https://en-word.net/static/english-wordnet-2025.xml.gz'
CONVERTER_VERSION = 1


def normalize(text):
    return ' '.join(re.findall(r'[^\W_]+', unicodedata.normalize('NFC', text).lower(), re.UNICODE))


def build(source, output):
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        raise ValueError(f'{source}: SHA-256 {digest} does not match pinned WordNet 2025 source {SOURCE_SHA256}')
    senses = {}
    synsets = {}
    with gzip.open(source, 'rb') as stream:
        for _, element in ET.iterparse(stream, events=('end',)):
            if element.tag == 'LexicalEntry':
                lemma = element.find('Lemma')
                if lemma is None:
                    raise ValueError('LexicalEntry.Lemma is missing in pinned source')
                term = normalize(lemma.attrib['writtenForm'])
                if lemma.attrib['partOfSpeech'] in {'n', 'a', 's'} and 3 <= len(term) <= 80 and len(term.split()) <= 3:
                    ids = {sense.attrib['synset'] for sense in element.findall('Sense')}
                    senses.setdefault(term, set()).update(ids)
                    for synset in ids:
                        synsets.setdefault(synset, set()).add(term)
                element.clear()
            elif element.tag == 'Synset':
                element.clear()
    entries = {}
    for term in sorted(senses):
        # Common/polysemous lemmas are deliberately not expanded. No relations
        # between synsets are followed, and peers never expand recursively.
        if len(senses[term]) > 2:
            continue
        alternatives = sorted(set().union(*(synsets[synset] for synset in senses[term])) - {term})[:8]
        if alternatives:
            entries[term] = alternatives
    output.mkdir(parents=True, exist_ok=True)
    asset = (json.dumps({'version': 1, 'entries': entries}, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')
    (output / 'wordnet-2025.json').write_bytes(asset)
    manifest = {
        'version': 1, 'release': '2025-edition', 'converterVersion': CONVERTER_VERSION,
        'sourceUrl': SOURCE_URL, 'sourceSha256': SOURCE_SHA256,
        'asset': 'wordnet-2025.json', 'assetSha256': hashlib.sha256(asset).hexdigest(),
        'lemmaCount': len(entries),
        'policy': {'partsOfSpeech': ['n', 'a', 's'], 'relations': 'same synset only',
                   'maxSourceSynsetsPerLemma': 2, 'maxWordsPerLemma': 3,
                   'maxAlternativesPerLemma': 8, 'normalization': 'NFC lowercase Unicode words',
                   'alternativeOrder': 'Unicode lexical order', 'transitiveExpansion': False},
    }
    (output / 'provenance.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'lemmaCount': len(entries), 'assetBytes': len(asset), 'assetSha256': manifest['assetSha256']}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--output', type=Path, default=Path('data/item-family-synonyms'))
    args = parser.parse_args()
    build(args.source, args.output)
