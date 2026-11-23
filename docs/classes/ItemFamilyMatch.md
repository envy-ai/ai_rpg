# ItemFamilyMatch

`parseItemFamilyMatches(response, requests)` accepts strict child-only
`itemFamilyMatches` XML with exactly one `match` per proposal. Every match has a
unique one-based `row` and either one supplied `familyReference`, or
`createNew=true`. A colliding new design requires a distinct `newName`.
Unknown/duplicate/nested fields, malformed XML, invalid row/reference/boolean
values and mixed branches fail with actionable field guidance. Empty optional
scalars mean omission; explicit false is recognized but does not select creation.

`formatItemFamilyMatchRequests` renders only bounded retrieved candidates.
`candidateSummary` supplies the exact requested tier, or endpoint evidence and an
explicit missing-tier marker when extension is needed. It retains complete
descriptions, structural mechanics, registered fields and authoritative unscaled
bonuses. Retrieval references are row-local; an unsaved staged family has no
fabricated canonical ID.

`server.matchStandardItemFamilies` uses the ordinary base-context wrapper with a
task suffix, the caller's metadata/configuration and native queue owner.
Caller itemContext/additionalLore/abilityContext and request notes are escaped
task guidance, preserving known crafting/player intent without another question
or a shared-prefix change. It logs
accepted and rejected attempts with `LLMClient.logPrompt`, requests strict XML
without tools, and checks candidate mechanical compatibility plus the existing
new-name policy inside bounded parser correction. New designs may be chosen
even on high-scoring or exact-name candidates when their intended form/use or
distinguishing mechanics differ. Similarity never forces reuse.

String item type labels compare after trimming, NFC normalization and
lowercasing. The canonical spelling is preserved. A genuine constraint conflict
identifies the selected reference, displayed row, offending field, and both
values. The correction asks for a compatible supplied `familyReference` or
`createNew=true` with a distinct `newName` when the proposed name is already in
use. The original constraint error remains the cause. Split matching requests
use the row numbering shown in their own prompt.

The shared standard/TinyBrain matcher prompt requires affirmative evidence of
the same interchangeable design, including physical form, function, processing
stage and distinguishing features. The candidate must be usable as the proposed
output itself without further crafting or reinterpretation. When equivalence is
uncertain or not established, the prompt chooses `createNew=true` rather than
the nearest candidate. Shared material, broad purpose, grade, value or stats
alone are insufficient: a precision-cut plate with mounting holes and chamfered
edges is distinct from a polished ingot used to make it. The matcher must not
rename or reinterpret the requested output to fit a retrieved family.

Genuine aliases and cosmetic wording differences still permit proven equivalent
designs to reuse a family, and a missing requested rarity tier can still extend
that same design. This is prompt guidance only: candidate retrieval, mechanical
validation, explicit identity-bound requests, existing family IDs and native
placement remain unchanged. It introduces no novelty quota or automatic
new-family rule and does not repair earlier accepted substitutions.

Task evidence has a 48,000-character budget. Multi-row requests split
recursively; an oversized single row raises an explicit host error without
truncation or a silent new-family decision. Host template/budget errors are
fatal to the outer TinyBrain stage and preserve their original causes. Completed
matching is followed by [ItemReuseService](ItemReuseService.md) authoring only
unknown designs/tiers and native detached validation/placement.
