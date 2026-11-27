# TechniqueXml

`TechniqueXml.js` shares typed nested XML decoding and authoring guidance across ability attachments, initial learned techniques, first-use authoring and narrative learning events. It does not install mechanics or replace domain validation.

- `parseTechniqueXmlValue(node, declaration, path)` decodes the existing finite typed contracts, rejecting attributes, unknown/duplicate fields, mixed object text, malformed booleans/numbers and JSON in object fields.
- `parseTechniqueDisciplineGroupXml(node, options)` resolves an enclosing parent before decoding its child entries; it returns `{ disciplineId, candidateDiscipline?, techniques }` using existing service DTOs.
- `flattenTechniqueDisciplineGroups(groups, { disciplines?, definitions?, maxTechniques? })` appends grouped entries in encounter order, staging canonical parents in the supplied detached catalogue. Optional `definitions` validates technique references against an authentic caller-prepared detached catalogue, including definitions approved for earlier starting characters; omission uses the live catalogue. An exact known technique ID carries its selected parent `disciplineId` even when the definition already belongs to another discipline; the service adds membership on commit. Existing associations are idempotent. Repeated IDs or normalized titles append children and retain the first canonical metadata.
- `resolveTechniqueDisciplineHeader` and the exported typed group/header/entry declarations share this contract with TinyBrain rosters and event authoring.
- `writeTechniqueXmlValue(node, value, declaration)` builds the same typed nested XML from authoritative DTOs, including native-tool normalization.
- `getTechniqueXmlInstructions({attachmentReferences=false,startingTechniqueAuthoring=false})` supplies shared XML mechanics examples, semantic area/mixed component recipes, weapon and utility effects, requirements, costs, checks, formulas and the failure-cost omission distinction. Attachment mode places known references directly on a status by ID; new candidates retain the enclosing discipline contract. Starting-authoring mode explains new-creature inline templates without an existing-NPC list and forbids invented saved identities. Other callers retain their existing grouped-reference and utility-selector guidance.

Parser errors include the field path and a correction for the rejected shape. Unsupported-field guidance uses the known schema (including enclosing `discipline`, forbidden repeated child parent IDs and server-owned fields), rather than classifying error messages. Numeric-only leaves request numeric text; formula-capable amount leaves also describe the formula-child alternative. Existing mechanics and optional-leaf omission rules remain enforced.

Typed object/list fields, discipline groups and technique entry siblings collect up to ten distinct actual problems through [ResponseValidation](ResponseValidation.md). Invalid partial decoding always throws before returning a DTO. Parent-dependent checks wait for a valid parent; malformed XML still fails at the strict document parser. Grouped attachment errors retain the status/discipline/technique path.

Model-output objects/lists use child elements throughout. Numeric amounts support either scalar text or a formula object with optional typed bindings. Existing saved/catalogue DTOs and HTTP JSON are unchanged. Omitted `failureCosts` retains normal costs; an empty list explicitly permits free failure. Domain parsers and detached learning/attachment preparation still validate actual actor facts, references, mechanics and application atomicity.

Optional and conditionally required leaves use an explicit shared `optionalEmptyLeaf` declaration: self-closing, explicitly empty and whitespace-only elements mean omission. Explicit zero, false and populated numeric/formula values remain values. The writer unwraps the same declarations. Attributes, unknown children, invalid nonempty scalar values and duplicate fields still reject, including an empty occurrence followed by a populated one.

| Context | Empty leaves treated as omitted |
| --- | --- |
| Authored candidate / parent | Candidate `shortDescription`; parent `disciplineId`, `name`, `description`, `publicAccess` |
| Fresh revision / target | Inner `revision` (singleton defaults to 1); `target.allowDead` |
| Requirement | `id`, `name`, `minimum`, `present` |
| Check | Every field except `kind` |
| Cost | `needId`, `direction`, `binding`, `itemId` |
| Effect | `amount`, `damageMode`, `stacking`, `refreshPolicy`, `potency` |
| Attachment or technique status | Attribute/skill `modifier`, `percentModifier`; `maxHealthPercent` |
| Outer attachment status / entry | Status `name`; entry `techniqueId`, `definitionRevision` |
| Nested status technique grant | Grant `id` only |
| Provenance | `sourceId`, `private`, `worldMinute`, `operationId` |
| Recipe | Legacy `kind`/selectors or `components/component` children with `kind`, actual skill/attribute/resource choices and status slot/name/description choices. |
| Formula binding | `name` (required by domain for skill/attribute bindings) |

This converts empty leaves into absent DTO properties; existing domain validators still require the fields selected by a requirement/check/cost/effect/recipe kind. A skill check still needs its skill/difficulty, a need cost its need ID, a technique damage/healing effect its amount, weapon damage its bonus/multiplier, resurrection its health, and each modifier entry at least one magnitude. Statuses still need mechanics. Required identity/name/description fields, kind discriminators other than the recipe's conditional kind/ID pair, formula text and binding variable/kind, pinned technique-grant references, and all managed balance snapshot leaves remain strict. Empty object wrappers remain objects, and list omission/emptiness semantics are unchanged.

Named layouts live in `schemas/xml/technique-candidate.schema.xml`, `technique-authoring-discipline.schema.xml`, `starting-technique.schema.xml` and the attachment schemas. `ability-attachments-selected.schema.xml` adds direct status `techniques/technique/techniqueId` references; `ability-attachments.schema.xml` retains its original contract for already-running consumers. Optional ID/reference/candidate branches remain conditional domain rules. Inner effect statuses permit only the existing finite technique grant references, not recursive newly authored candidates. Outer ability status names may be omitted when the existing StatusEffect parser accepts them.

A single fresh candidate revision may omit its known revision number; decoding supplies 1. Recipe kind/selectors use child elements; consistent canonical recipe/effect IDs remain optional inputs. Shared first-use layouts add `technique-intent.schema.xml` and `technique-provenance.schema.xml`. Engine preparation supplies reserved candidate/discipline identities and provenance; native tools keep their outer JSON protocol and carry the identical authored XML group in `disciplineXml`; saved/editor JSON DTOs remain unchanged.

## Discipline-first authoring

Fresh candidates request `shortDescription` using the same 5–10-word guidance as
the shared short-description prompt. The optional XML leaf permits older or
incomplete candidates and normalizes blank elements to omission. Shared candidate
instructions/declarations and the named candidate schema cover standard and
TinyBrain authoring without an additional generation call.

```xml
<disciplines>
  <discipline>
    <disciplineId>existing_discipline_id</disciplineId>
    <techniques><technique><techniqueId>existing_technique_id</techniqueId></technique></techniques>
  </discipline>
  <discipline>
    <disciplineId>profile_discipline_id</disciplineId>
    <techniques><technique><candidate><!-- name, description, semanticKey, revisions --></candidate></technique></techniques>
  </discipline>
</disciplines>
```

Automatic authoring receives the active world's placement choices as an escaped
XML list of canonical discipline IDs, names and descriptions. The model selects
the best match for a novel technique and uses the public **Miscellaneous**
discipline if no specific category fits. The shared parser validates that choice
and rejects authored parent metadata or an ID outside the allowed choices for a
new placement. An exact known technique can keep any existing membership, even
when that discipline is outside the current profile list. Adding a membership to
a known definition uses the current placement choices and retains its original
memberships. Public discipline access leaves technique qualifications and
resource costs in force.

A managed parent supplies only `disciplineId`. Callers without an active
placement policy can also supply `name`, `description`, optional
`accessRequirements` and optional `publicAccess` to author a parent. Empty
optional ID, name and description leaves mean omission. Populated authoring
metadata is incompatible with the existing-ID branch. Child candidates omit
`disciplineId`, IDs and provenance. New ability candidates and starting actors
use `disciplines`. Existing ability references can use
`techniques/technique/techniqueId` directly on the status. First-use operations
and novel learning events each contain one direct `discipline` with one child.
`definitionRevision` pins attachment catalogue references. New candidates use
revision 1. Empty actor/status collections are valid. A present parent needs a
child.

When a caller permits new parent metadata, an earlier newly defined parent can
be referenced by its title-derived ID later in the response. Repeated canonical
parents retain their existing metadata and rules. Acquisition validation still
applies. The parser rejects a model-authored `candidate.unique` field with
removal guidance. Decoding leaves world catalogue and actor state untouched.

Charge cost XML uses `<resource>charge</resource><binding>grantingItem</binding><amount>1</amount>` for the selected equipped item grant, or binding `ownedItem` plus `<itemId>` for one concrete owned item. Charge omits needId/direction; grantingItem omits itemId. The same strict nested cost declaration drives standard/TinyBrain candidate, attachment and event mechanics. Empty optional binding/itemId leaves mean omission; the charge branch still requires its selected binding and ownedItem identity.

Shared standard and TinyBrain authoring requires a technique that actually strikes with an equipped melee weapon to include its ordinary weapon damage once. Standard damage selects `<recipe><kind>damage</kind><damageMode>weapon</damageMode></recipe>`; mixed recipes put the same mode on the damage component for that strike. The compiler supplies the existing technique damage formula as bonus with multiplier 1. A status rider does not add another weapon hit. A weapon strike with only a status rider and no separate damage bonus uses the existing custom weapon effect (`multiplier: 1`, `bonus: 0`) beside the status, preserving established costs rather than inventing a standard damage bonus or resource cost. Unarmed maneuvers and contact spells without a weapon strike retain standalone damage; melee skill, name or range alone establishes no weapon strike. This guidance applies through the shared initial, attachment, event and first-use authoring paths, without changing existing catalogue identities or saved revisions.

The optional damage-recipe `damageMode` accepts `technique` or `weapon`. Omitted, self-closing, empty and whitespace-only XML scalars mean omission. Only damage recipes and damage components accept a populated selector. The typed declaration and named candidate schema preserve explicit saved mode selections and the component snapshot's `fixedAmount` and `percentAmount` status improvement fields when writing managed metadata.

Weapon damage authoring requires the effective attack check and actual toughness attribute, but no authored target-specific effectiveness rating. Existing optional saved check ratings remain valid; current-target damage assessment supplies execution ratings for weapon and other damage alike.

Nested technique effect statuses support `needBars/needBar` with `name`, optional
`delta` and optional `percentDelta` (at least one required), including native
numeric/formula rate amounts. `needBarMaximums/needBarMaximum` has `name` and finite
numeric `percentModifier`. Permanent outer ability statuses support capacity
modifiers but retain their existing prohibition on per-minute `needBars`.
These shared declarations apply to standard authoring and TinyBrain checkpoints.
Blank optional scalar leaves mean omission; explicit zero remains a value.
