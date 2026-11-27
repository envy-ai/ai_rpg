# TechniqueBalancePolicy

`TechniqueBalancePolicy.js` compiles ordinary healing, optional standard damage, and version 2 area/mixed/status component recipes from engine-owned policy. `resolvePolicy(config)` reads `techniques.balance` and captures the numeric `baseWeaponDamage` reference (5 by default); `validatePolicy(policy)` rejects malformed versions, unknown fields, nonfinite/negative coefficients and invalid resource/improvement rules. A missing policy uses the shipped defaults, including older configurations. A present policy retains its existing required fields. Historical policies may omit the damage/status sections; resolution supplies independent shipped defaults, while saved version 1 snapshots remain unchanged. Configuration cannot set the derived `referenceBaseWeaponDamage` field.

The default healing formula is `round(2 * B + 3 * level + skill + 0.5 * attribute_modifier)`. The default cost is `ceil(100 / (1 + 0.05 * skill + 0.02 * level))`. Selected skills and attributes must exist on the actor; canonical identifiers come from `TechniqueFormulaVariables.keyFor`. Level and rank must be nonnegative and the evaluated denominator must be finite and positive. Effects must be finite and nonnegative. No clamping is added.

At B=5, level=3 and attribute modifier=4, ranks 3/5/7/10 produce healing 24/26/28/31 and costs 83/77/71/65. The default efficiency step multiplies base cost by 0.9, producing 75 cost at rank/level 3; the default power step adds 2 healing without changing cost. These are initial calibrated targets, not a guarantee of exactly two enemy hits across every matchup.

For saved version 1 revisions, `materializeRevision(raw, { actor, origin, config, policy })` accepts a canonical `recipe: { recipeId: "standard-healing", skillName, attributeName, resourceProfileId, effectId? }`; `effectId` defaults to `restore`. Recipe proposals omit numeric costs/effects, `failureCosts` and `balance`. The compiler supplies one healing effect and one configured need cost. Version 1 permits self/single targets; area or multiple effects use version 2. Existing requirements/checks are preserved. `materializeDefinition` applies this contract to each revision, and `validateRecipeProposal` checks the strict canonical recipe DTO independently.

The default resource profile `mana` explicitly selects active need ID `mana`, direction `decrease` and capacity `max - min = 1000`. Selecting a missing/inactive pool, conflicting direction or different capacity throws an exact profile/pool error. Other resource profiles require deliberate configuration; no pool is guessed, created or resized. Unavailable profiles are omitted from authoring options without preventing unrelated actors/settings from loading.

Authoring validation identifies eligible selector values when a choice is ambiguous, and explains when the actor has no offered facts/resources for a recipe. Profile errors retain the pool/direction/capacity mismatch and direct selection toward compatible offered profiles. Recipe errors explain supported target/check choices and engine-owned mechanics; automatic healing continues to require a recipe and deliberate custom nonhealing mechanics remain supported.

Component selector feedback identifies the exact zero-based field path, the
human component ordinal/kind and supplied status name/effect ID. It distinguishes
the skill scaling potency/cost from the actual stat a buff/debuff modifies,
lists the actor's eligible skills/attributes/profiles and locates the matching
XML leaf inside that component. Any concrete XML example is explicitly an
example, not a chosen/default mechanic. Independent selector problems in one
component are collected together under the existing ten-issue budget; affected
stat names are checked only after their skill/attribute kind resolves. Existing
single-eligible-choice inference and all accepted mechanics remain unchanged.

Compiled revisions contain `balance: { schemaVersion, recipeId, policy: { version, digest, snapshot }, selections, parameters }`. Snapshots contain only the selected recipe’s healing or damage coefficients, captured B, selected resource profile and allowed improvement rules. Selections include actual skill/attribute names, profile/need IDs and stable effect ID. Parameters contain base cost, cumulative healing bonus and ordered applied step IDs. SHA-256 uses canonical JSON keys. Actor level/ranks/modifiers remain dynamic formula inputs rather than saved scalar mechanics.

`validateManagedRevision(revision, actor?)` verifies strict metadata, snapshot digest, step-derived parameters and exact canonical costs/effects without consulting live configuration. With an actor it also checks selected facts, active pool/capacity, positive denominator and resolved effects. Saved revisions therefore retain their policy across reloads. Domain normalization validates present metadata throughout histories and receipts; absent historic metadata remains valid.

New automatic full managed revisions must match the current authoring policy and contain no pre-applied improvements. Automatic unmanaged healing rejects even if its provenance claims `editor`. Trusted callers must explicitly pass `origin: "editor"` to author custom mechanics. Existing catalogue matching/loading/use remains compatible with historic custom formulas.

`compilePersonalImprovement({ learned, proposal: { stepId, reason? }, actor })` uses the owner's saved snapshot and appends a configured efficiency/power step. Evidence and operation receipts are owned by `TechniqueService`. Automatic managed improvements must use this DTO rather than arbitrary full mechanics.

`getAuthoringContext({ actor, policy })` exposes bounded recipe/profile options, actual formula facts, current step options. Selected numeric previews use the existing server preview API. This projection does not expose unrelated configuration. Learned source context separately exposes the owner's saved improvement steps and applied IDs.

## Semantic authoring and standard damage

Model-authored `recipe` objects select `kind: "healing"` or `kind: "damage"` and actual `skillName`, `attributeName`, `resourceProfileId` only where a choice exists. `validateAuthoringRecipeProposal` accepts this envelope and consistent voluntarily supplied canonical `recipeId`/`effectId`; contradictory kind/ID pairs reject. `resolveAuthoringRecipeProposal(proposal, { actor, policy })` fills exactly-one eligible selections and known recipe/effect identities. No eligible option or an omitted ambiguous choice throws; there is no best-skill inference or resource fallback. Direct `validateRecipeProposal` and compiler/editor DTOs retain their canonical contract.

`compileDamageRecipe` uses independent `damage.standard` coefficients, initially equal to the shipped healing coefficients, and the selected existing resource profile’s cost formula. It emits one damage effect with default effect ID `strike`; healing retains `restore`. An explicit optional `recipe.damageMode` chooses `technique` or `weapon` for damage only. Standalone mode emits the canonical formula as `amount`; weapon mode emits the same formula as `bonus`, `multiplier: 1`, and no `amount`, so native execution adds the actual selected weapon damage once. Weapon mode requires an attack check and an actual target `toughnessAttribute`. Standard damage requires an explicit self/single target and nonautomatic check. Omitted mode retains standalone damage and does not add ordinary weapon damage; neither mode supplies a difficulty. Deliberate custom damage remains supported even when a recipe is available, including existing free/health/need costs, automatic checks where valid, area and mixed effects. Selecting a standard recipe never silently converts an invalid proposal into custom mechanics.

Explicit damage mode is stored in `balance.selections.damageMode` and retained by canonical recompilation and personal improvements. Historical selections without this field keep their exact standalone mechanics, snapshot and digest; no inference from a skill, attack name or descriptive `attackType` changes them. Empty optional XML mode leaves mean omission, while populated invalid modes reject with their field path and valid choices. Healing and status components reject a populated damage mode.

Damage snapshots carry `damage` coefficients and `damageBonus`; old healing snapshots/digests retain their original shape and `healingBonus`. Both use immutable saved snapshots for installed revisions and personal improvements. The full actor-aware context exposes available recipe kinds; the compact shared recipe catalogue remains identical for actors with the same policy, while actual eligible resource profiles are actor-specific.

Recipe shape, kind/ID consistency, optional populated values and actor skill/attribute/resource selection errors share the [ten-issue collector](ResponseValidation.md). For example, ambiguous omitted skillName and attributeName are reported together; malformed effectId can accompany those independent selector failures. Invalid populated selectors retain actual actor choices or the original resource-profile mismatch guidance. Compilation aggregates independent actor fact/resource checks and rejects before constructing managed mechanics; it does not choose replacement facts or pools. Policy configuration and dependent managed-snapshot checks remain strict and may fail first.

## Version 2 component recipes

For each buff or debuff, `statusModifierKind` must be `fixed` or `percent`.
Place that field alongside `statusName` and `statusDescription` under the
single `recipe` or the particular `components/component` being authored.
`statusStatName` identifies the stat being changed. `skillName` identifies
the skill used to scale the technique. The correction message identifies the
missing status fields together, including their XML locations.

The semantic proposal is `recipe: { components: [{ kind, skillName?, attributeName?, resourceProfileId?, effectId?, statusStatKind?, statusStatName?, statusModifierKind?, statusName?, statusDescription?, damageMode? }, ...] }`. `kind` is `healing`, `damage`, `buff` or `debuff`. Numeric components choose an actor skill and attribute; status components choose an actor skill for resource efficiency, one affected actor skill or attribute, and `fixed` or `percent`. Status name and description are required authored presentation text. The actor-aware resolver fills only singleton eligible selectors and stable omitted effect IDs; duplicate IDs and invalid/ambiguous choices reject. A single status may use the same fields directly under `recipe`, with `kind: buff` or `debuff`. A single healing/damage recipe with an area target also compiles as version 2. All version 2 recipes use `recipeId: standard-components` after resolution. The canonical compiler is `compileComponentsRecipe`.

Every version 2 component retains the full standard healing or damage formula or one full status modifier. A damage component can explicitly select `damageMode: "weapon"`; its saved selection retains that mode and compiles the standard formula as a bonus with multiplier 1. Other damage components remain standalone. Mode changes neither the policy snapshot nor component pricing, and improvements continue to modify the appropriate bonus. Weapon components require the common attack check and target toughness attribute. Default status magnitude is +1 or −1 fixed point, or +5% or −5%, on one skill or attribute for three world minutes. Status effects use `stacking: refresh` and `refreshPolicy: stronger`. Damage and debuff components require a nonautomatic common check. Components inherit that common check and apply to every selected target under native execution semantics. There is no recipe component count cap; each component has a distinct effect ID. Mixed damage and healing therefore both apply to each selected target, rather than targeting separate friend and foe groups.

Each compiled version 2 cost entry is the selected profile's full actor-scaled formula plus `perTarget: true`. The service multiplies it by the actual selected target count before affordability and sums costs sharing a resource. Self/single count as one. For the sample actor with base 83 Mana, one component on three targets costs 249; two such components cost 498. Omitting `failureCosts` retains the full cost after all checks miss. The actor's selected active need profile must still match direction and capacity; standard recipes do not infer a health or item-charge conversion.

The saved `balance` has `schemaVersion: 2`, `recipeId: standard-components`, a digest-protected snapshot with an ordered `components` array, the captured reference value, each component's amount/status coefficients and resource profile, numeric and status improvement rules; ordered `selections.components`; and `parameters: { baseCosts, bonuses, appliedSteps }`. Every applied step records `stepId` and selected `effectId`. `efficiency` multiplies one component base cost; numeric `power` adds to one healing/damage component; `statusPower` adds a fixed point or five percentage points to one status component according to its chosen modifier unit. If more than one effect is eligible, the improvement proposal must include `effectId`. Version 1 snapshot shapes, digests, formulas and improvement semantics remain unchanged. Loaded version 2 revisions validate exact saved canonical costs/effects without consulting current configuration.

Resource-profile compatibility checks compare `referenceCapacity` against a
need's authored `baseCapacity` (or base bounds), while runtime affordability
continues to use effective min/max. A capacity status therefore does not rewrite
saved profile snapshots or increase authored fixed technique costs.

## Saved status schema compatibility

Version 2 canonical effect validation normalizes both the stored effect status
and the status recompiled from its saved policy through `Technique.normalizeStatus`.
This treats an older omitted `needBarMaximums` list and its current empty-list
default as the same mechanic. It validates raw compiler output and normalized
catalogue, learned, history and receipt revisions consistently without changing
saved costs, formula values, snapshot digests or improvement parameters.

Every populated modifier/rate/maximum entry remains part of the exact canonical
comparison, including explicit zero entries; extra mechanics still reject.
Generated costs retain exact comparison and per-target pricing. A rejection
reports the first differing cost/effect field path and explains restoring the
original generated revision or using a supported recipe revision/improvement.
Validation never rewrites the supplied saved revision.
