# chat_tool_calls

The native tool registry now exposes checked property and individual favor operations alongside existing entity lookup/creation tools. All ordinary tool declaration, checkpoint policy, correction, caching and shared gameplay admission rules continue to apply.

`changeCharacterOwnership({command:'gain'|'transfer',targetKind:'location'|'region',targetId,recipientCharacterId,authority?,reason})` requires exact existing IDs and established completed evidence. Transfer requires owner-consent, delegated-authority, adjudication or explicit-seizure; gain forbids an authority branch and requires unowned property unless independently already satisfied. The server binds expected owner/revision. Administrative release remains an explicit admin action. Raw revision/provenance/operation history, receipts and force flags are not accepted.

`getCharacterOwnership({targetKind,targetId})` reads safe direct owner state. `listOwnershipCandidates({targetKind?,propertyQuery?,characterQuery?})` explicitly searches canonical locations/regions, location stubs/pending regions and living PC/NPC recipient IDs including off-location actors. Neither expands, visits, discovers or grants anything. Compact moreInfo now preserves safe direct/containing owner facts without private journals; explicit includeFullState retains other existing debug fields while the new ownership journal/private source remains redacted.

`listIndividualFavorProviders({providerCharacterId?,beneficiaryCharacterId?})` reads provider-qualified native definitions, archived/deceased display and the selected beneficiary's unlocked flags. `grantIndividualFavor({providerCharacterId,beneficiaryCharacterId?,existingFavorId?|newFavorXml?,reason})` chooses exactly one existing reference or complete `<newFavor>` native definition. It reuses FactionFavorXml and IndividualFavorGrants, requires established permanent repeatable evidence, and grants access without activating/healing/refilling anything. XML definitions contain nested ordinary favor/effect fields; IDs/provider/receipt fields and JSON embedded in XML reject. Beneficiary defaults server-side to the current player, then persists explicitly in the command.

New mutations save accepted native commands through [RewardToolOperations](RewardToolOperations.md) before commit. Same call/source input reuses prepared terms and domain receipts; changed input under the same accepted ID rejects even in the native in-memory result cache. A→B→C ownership replay leaves C intact. Responses include exact safe authoritative receipt references and normal mutation metadata; runtime context carries committed ownership/grant facts into later narration/event extraction. Exact receipt notifications suppress matching echoes without hiding independent changes.

`createRegionStub`, `createLocationStub` and `createExit` accept optional `ownership:{ownerCharacterId,reason}`. They validate a living exact recipient, established evidence, admitted source and source identity before native asynchronous creation. After the native target exists, they perform a checked receipt-backed gain on its exact canonical entity; region-entry ownership targets the pending/live region ID, independently of its doorway Location. They cannot transfer an existing conflicting owner or inject raw ownership state. Native stub/exit creation retains its established graph lifecycle; this extension does not add a new transaction engine around all creation side effects. Ownership itself retains its synchronous rollback-capable commit and explicit error/retry behavior.

Standard regular prose declares the new tools through ChatToolPolicy. TinyBrain retains its native lookup-only narrowing, including the three new read lookups, while parsed ownership/favor events reach the same domain services. Generation/tool-disabled/restricted prompts receive no extra mutation permission. Direct server-owned executor calls need an exact tool ID/source round, actual source text when no canonical user row exists, and shared admitted gameplay context.

Known seed targets are preflighted through the native ownership precondition validator before graph mutation. A region seed never treats a matching ordinary Location as ownership of its containing Region; mismatched kind/name bindings reject explicitly. Location-stub placement can use a canonical pending region without expansion, preserving the separate child stub's direct ownership. Final commit rechecks the exact resolved entity and living recipient under the shared gate.

## Technique rejection in player action correction

`useTechnique` still requires `actor`, `intent` and a nonempty `targetIds` list
for an ordinary operation. In a main player action, a correction can offer
`useTechnique({reject:true})` as a separate shape for a recorded living/dead
target mismatch. Its sole flag settles that pending attempt from engine-owned
data and returns blocked feedback without a mutation receipt. Other tool
contexts reject an explicit rejection request.

