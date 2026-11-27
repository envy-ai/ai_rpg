# GeneratedNpcTechniques

New NPC XML may contain an optional `startingTechniques` collection with distinct
`techniqueId` children. `parseGeneratedNpcTechniques(node, { quantity })` validates
the direct fields, catalogue references, and quantity groups before NPC creation.
Unknown IDs and duplicate entries are errors. Quantity copies can share a
catalogue definition while retaining separate learned state. Omission or an empty collection selects no existing definitions
in this XML; automatic initial authoring may still propose appropriate techniques.
The parser also checks the selected definition's latest revision against the world's configured skills. This covers both its main check and each effect's check, including opposed and defense skill references. A missing skill rejects the NPC response inside the standard correction loop or the affected TinyBrain profile checkpoint. The correction can omit the optional reference or select a compatible catalogue ID. Actor-specific requirements still run during initialization, once the actor exists.
Rejection names the NPC and the offending `<startingTechniques>/<techniqueId>[index]`, explains that only exact canonical technique IDs are valid, and gives a listed ID or omission as a repair. Discipline IDs/names, skills and technique display names are not translated into technique IDs. When the public catalogue is empty, the prompt explicitly asks for an omitted or empty collection. Shared single, region, location, hostile-presence and TinyBrain NPC prompts show public technique IDs in nested XML outside their response scaffold; no JSON catalogue is embedded in the XML example.

`applyGeneratedNpcTechniques(actor, techniqueIds)` learns these existing common
definitions through `TechniqueService.learn`, with stable actor/technique operation
IDs and generation provenance. Initial learning pays no use cost and does not cast.
Prerequisites remain authoritative. Failures retain their original cause and use
`NPC_TECHNIQUE_INITIALIZATION_FAILED` so the existing NPC fallback paths cannot
silently conceal missing technique mechanics.

Single, location, and region NPC generation call
`initializeGeneratedNpcTechniquesForGameplay(actors, options)` after skills,
abilities, equipment and quantity expansion. Hostile arrival uses the same
gameplay boundary after its spawn commits. The boundary batches
[StartingTechniques](StartingTechniques.md) authoring, including the XML-selected
existing definitions in the same atomic initial acquisition response. Appropriate
novel definitions can therefore exist before the character's first action. Each
character receives independent learned state. Hostile presence construction keeps
its synchronous existing-reference acquisition and rollback; automatic novel
authoring follows the committed spawn before arrival narration.

The underlying `initializeGeneratedNpcTechniques` still throws on failure. The
gameplay boundary returns `{ initialized: true, receipts }` on success. If the
standard or TinyBrain `starting_techniques` prompt has already emitted a terminal
`prompt_failed` notification, it logs the full original error and returns
`{ initialized: false, error, promptFailure }`. NPC generation and hostile-arrival
narration can then finish; no initial-technique receipt or partial technique or
discipline mechanics are installed. The failure window keeps the reporter's
message and backtrace. Explicit cancellation, fixed-input validation errors,
commit failures and unrelated prompt failures still propagate. An exact saved
hostile-arrival retry can revisit missing initialization through its existing
pending-actor selection; ordinary next turns do not gain a retry path.

The shared base context supplies, and location/region NPC prompts render, public
catalogue definitions as nested discipline groups with exact IDs, names and optional stored
short descriptions. Full descriptions and revisions remain in authoritative
service state; no count cap or description fallback is applied. Empty groups are
omitted so an empty public lookup keeps its explicit no-ID guidance.

The shared prompt include `_includes/npc-starting-techniques.njk` supplies public
catalogue definitions for sparse, role-appropriate reuse. Automatic initial
authoring uses one prompt per character batch, rather than one extra prompt per
individual copy. Later techniques still use ordinary discovery, training and
story acquisition; existing saved characters are not retroactively initialized.
