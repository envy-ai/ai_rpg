# ItemFamilyLegacyRenamePrompt

The versioned `_includes/item-family-legacy-rename-v3.njk` prompt uses the ordinary
base-context wrapper with `promptType: 'item-family-legacy-rename-v3'`. Its named
response schema is `item-family-legacy-rename-v3.schema.xml`, with the XML contract:

```xml
<itemRenames><item><thingId>thing_1</thingId><name>Distinct existing-design name</name></item></itemRenames>
```

The caller supplies **server-serialized escaped nested XML** in
`itemFamilyRenameBatchXml`. Include the unresolved candidate IDs and their full
descriptions, stats, level, rarity, quantity, effects/modifiers/current state,
lock/rename reason, holder and original-name group. Include each group's keeper
and accepted siblings as explicitly read-only context plus all reserved names.
`itemFamilyRenameFeedbackXml` optionally supplies field-specific correction
issues, also serialized by the server. These two values are trusted markup,
never unescaped model or player strings and never embedded JSON.

The model changes names only, without inventing new design facts. Each row maps
to one existing stack/design record rather than a physical unit. On correction,
accepted rows stay reserved and only unresolved IDs are requested. Batch grouping,
the approximately-30-record target, row retention, one further attempt and the
approved `Original Name, L2, Common v2` collision form are service responsibilities.
Malformed XML consumes an attempt; cancellation or host errors are separate failures.

The integration must use the same strict schema and semantic parser in standard
and TinyBrain execution, log each request through `LLMClient.logPrompt()`, retain
the native queue owner, and leave live Things unchanged while preparing the draft.
This prompt requests no native tools and sets no maximum-token override.
