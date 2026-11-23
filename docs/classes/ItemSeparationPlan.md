# ItemSeparationPlan

The initial generated-part roster uses the shared
[item-proposal novelty guidance](ItemBatchGenerationPlan.md): ask for at least
25% new designs among freely chosen portable entries, rounded up, with more
allowed. Established whole objects and narrated identical units remain fixed;
the prompt cannot invent contents or materials to meet this guidance. Empty
plans and later accepted-scenery expansion retain their existing behavior.
This is prompt-only guidance, with no novelty enforcement or family guarantee.

`ItemSeparationPlan.js` adapts the native `LocationThingGenerationPlan` compact
mixed-item roster to explicit separation. `parseItemSeparationPlan(response,
{portableOnly,rarityDefinitions})` accepts one strict `<thingsPlan>` root. For a
portable/inventory-bound source, `itemOrScenery` is known and omitted/blank values
are bound to `item`; a populated conflicting kind fails at its row/path. All
native duplicate/unknown-field, nested-scalar, optional omission, configured
rarity, positive count, relative-level and portable-description checks remain
in the native parser. Empty `<thingsPlan/>` is an explicit no-change result.

`server.separateThingByPrompt` uses `thing-separate-v4.njk` and
`thing-separate-plan-v4.schema.xml`. The model identifies distinct whole outputs
or counted portable units, not raw materials. Portable rows request only unknown
name, compact designIntent, rarity, count and relative level. Runtime parsing
requires intent for a newly proposed portable design, then bounded semantic
matching can reuse an interchangeable family or retain a distinct new design. Scenery rows additionally choose their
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
