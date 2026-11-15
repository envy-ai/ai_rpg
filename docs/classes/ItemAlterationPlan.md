# ItemAlterationPlan

Two pure XML parsers support permanent item alteration without mutating any Thing.
The caller owns logged completions, native queue/retry ownership, family sessions,
candidate validation and one atomic commit after all selected quantities pass.

`parseItemAlterationPlan(response, {rarityDefinitions,fixed,schema})` accepts:

```xml
<itemAlterationPlan><level>2</level><rarity>rare</rarity><additionalChanges>false</additionalChanges></itemAlterationPlan>
```

`fixed` may bind any of these three fields. Omitted, self-closing, empty and
whitespace-only known scalars use that fixed value; populated conflicting echoes
reject. Unknown fields remain required. Absolute levels are positive safe integers,
rarity labels/keys normalize to configured keys, and booleans are explicit true or
false. False survives binding. Unknown/duplicate fields, attributes and nested
scalar markup fail with field and corrective guidance.

The first decision asks whether the **request adds permanent changes beyond level
and rarity**, without comparing against an unavailable canonical target. Resolve
or extend that target family tier next. If additionalChanges is false, rematerialize
the exact canonical target while preserving compatible instance state; skip step two.

`parseItemModification(response, {originalName,targetRarity,rarityDefinitions,
fixedName,parseItems,schema,familySchema})` accepts:

```xml
<itemModification><name>Distinct Modified Name</name><item><description>Durable design description.</description></item></itemModification>
```

The item contains every applicable unknown intrinsic native field. The new name
is required unless fixed by the request, and must differ from the source name
after trim/NFC/case normalization. Count, absolute level, rarity and duplicate
name fields inside item are not requested. The parser composes the existing
`parseItemFamilyV3` with a server-bound single-tier family envelope and native
`parseItems` validation, preserving original failures. The caller checks/reuses a
compatible existing differently named family or stages this new single-tier design.

Versioned includes `item-alteration-plan-v3` and `item-modification-v3` use the
ordinary base-context wrapper and matching named XML schemas. Inputs are
`itemAlterationRequest` (plain text) and `itemAlterationContextXml` (server-escaped
nested XML containing the full original state, known fields and, for step two,
the resolved target canonical baseline). Do not embed JSON or raw player/model
strings into trusted markup. There are no tools or max-token overrides.

`preparePortableAlterationByPrompt` runs both logged, bounded XML stages and
resolves a missing canonical rarity tier before building the phase-two baseline.
The event handler obtains this detached plan **before** a partial stack split;
`commitTo` checks the same source mechanics, real holder, selected quantity,
runtime epoch and saved family fingerprint. Level/rarity-only changes use the
target tier's canonical mechanics. A further permanent design uses a distinct
name and either reuses an exactly matching saved family or commits a new
single-tier family. Scenery continues through the native scenery alteration.

Incompatible charge, equipment, module or container state stops with an error.
Compatible current charge retains its absolute amount. When a target variant
adds a charge pool to several selected uncharged units, the commit retains one
selected ID and places one count-one native copy for each other unit in the
same holder. Each starts at canonical `initialAmount`; any failure restores the
original selected Thing, family catalogue and owned copies.
