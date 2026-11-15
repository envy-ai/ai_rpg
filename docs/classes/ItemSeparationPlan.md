# ItemSeparationPlan

`ItemSeparationPlan.js` adapts the native `LocationThingGenerationPlan` compact
mixed-item roster to explicit separation. `parseItemSeparationPlan(response,
{portableOnly,rarityDefinitions})` accepts one strict `<thingsPlan>` root. For a
portable/inventory-bound source, `itemOrScenery` is known and omitted/blank values
are bound to `item`; a populated conflicting kind fails at its row/path. All
native duplicate/unknown-field, nested-scalar, optional omission, configured
rarity, positive count, relative-level and portable-description checks remain
in the native parser. Empty `<thingsPlan/>` is an explicit no-change result.

`server.separateThingByPrompt` uses `thing-separate-v3.njk` and
`thing-separate-plan-v3.schema.xml`. The model identifies distinct whole outputs
or counted portable units, not raw materials. Portable rows request only unknown
name, rarity, count and relative level. Scenery rows additionally choose their
kind and may carry a short description hint; only their unknown full definitions
are expanded through native roster binding and `parseThingsXml`. Absolute levels
use the request's frozen native reference level and accepted relative offsets,
with validation instead of numeric clamping.

The helper takes `{thing,portableOnly,baseReferenceLevel,prepareOutputs}` and
returns detached preparation plus its canonical session. A count greater than
one returns a physical-split marker without a model. For generated output it
calls `prepareOutputs(entries,{session})` after accepting the roster/scenery;
the API supplies `CanonicalItemOutputBatch.prepare` for all portable families
and native candidates. The helper retains one `LLMClient` queue reservation
through planning, parser correction, nested family authoring and final candidate
preparation. Standard and TinyBrain models receive the same tool-free structured
XML and strict semantic parser. Every model attempt is logged through
`LLMClient.logPrompt`; no `maxTokens` override or post-registration portable-name
prompt is added.
