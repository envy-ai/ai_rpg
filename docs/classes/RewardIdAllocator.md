# RewardIdAllocator

`allocate(category,type?)` uses `IdGenerator.nextSequential(category)` and reserves the emitted identity through native `IdGenerator.register(type,id)` where a native type exists, otherwise `registerSequential`. `reserve(id,type?)` preserves supplied saved/pending names, numeric IDs and UUIDs without rewriting references.

`discipline(title,existing,suppliedId?)` compares the entire `IdGenerator.normalizeName(title)` against installed/staged titles, reuses an exact saved identity, or reserves exactly `discipline_${normalizedFullTitle}`. Ambiguous titles or conflicting identities reject with reconciliation guidance. No three-word truncation or `nextNamed` allocation is used.
