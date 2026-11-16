# Character location and region ownership: implementation plan

Status: implemented and verified. See the [progress ledger](quest_rewards_implementation_progress.md) and [acceptance record](quest_rewards_implementation_verification.md) for current source and verification evidence. The contracts below remain acceptance criteria.

## Domain implementation evidence

Domain implementation now exists in `CharacterOwnershipState`, `CharacterOwnershipService`, native `Location`/`Region` ownership serialization, and `QuestPropertyRewards`. This covers checked gain/transfer/release, ordered detached preparation, complete operation receipts, rollback and shared reward-result projection. Host events, API/tools/UI, pending-stub preservation, gameplay exclusion, save/load and native verification are complete; the acceptance record contains the current evidence.

## Shared prerequisites

Implement the [shared implementation contracts](quest_rewards_shared_implementation.md#shared-implementation-contracts) first: explicit gameplay/reward exclusion and runtime admission/drain ordering, exact sequential/full-title ID adapters, global favor identity validation where applicable, and one common `Quest.rewardBenefitResults` schema backed by authoritative domain receipts. Settlement tracking is not a mutex. Domain phases below depend on these contracts rather than introducing independent locks or result maps. Current delivery status is tracked in the [progress ledger](quest_rewards_implementation_progress.md); these contracts remain acceptance criteria.

## 1. Confirmed scope and policies

The user confirmed a single direct owner, no region-to-location ownership propagation, and living recipients for fresh grants/transfers. Each location or region has one optional canonical character owner. Player and NPC ownership use the same rules; a character may own several entities. `controllingFactionId` remains independent faction control. Preserve existing faction values and behavior; neither character ownership nor faction control implies the other.

Ownership is direct and explicit. Owning a region does not write ownership onto its locations, child regions, or subsequently generated locations. A directly owned location can have a different owner from its region. Moving a location between regions, changing region parents, or transferring a region changes no other ownership. Inspectors may display contextual “Containing region owned by …” separately, but there is no inherited/effective owner and no inherited ownership index.

Location-sized and region-sized vehicles use their ordinary entity type. Acquisition transfers no Things, NPCs, inventories, party membership, or vehicle operation rights. It grants no visits, discoveries, fast travel, access restrictions, income, upkeep, services, or faction standing. Such mechanics require later explicit designs. Ownership itself remains useful persistent world state for narrative facts, events, quests, and inspection.

New recipients must resolve by exact existing character ID and be living at commit. Existing owners may die or cease to exist in the actor registry: ownership remains attached to their identity. Death, corpse cleanup, deletion, and a killer's presence do not imply abandonment, inheritance, or conquest. Administrative clearing is an explicit checked release, separate from gain/transfer events.

## 2. Native integration and data contract

[Location](../classes/Location.md) already owns region links, controlling faction, stubs and save payloads; [Region](../classes/Region.md) owns parent links, blueprints and member IDs. Neither has canonical character ownership. `Player` represents both PCs and NPCs. Its inventory ownership and location membership are unrelated to ownership of world property.

Add an entity-owned `characterOwnership` record to `Location` and `Region`, with copy-returning accessors and internal checked commit/restore methods. Proposed shape:

```js
{
  ownerCharacterId: 'npc_mara', // null means unowned
  ownerIdentity: { name: 'Mara', isNPC: true }, // null when unowned
  revision: 2,
  lastChange: { operationId: 'ownership_operation_8', source: 'quest',
    questId: 'quest_4', benefitId: 'quest_reward_benefit_6', worldMinutes: 430 },
  operations: { /* immutable operation results keyed by operationId */ }
}
```

Revision is a nonnegative safe integer, advanced exactly once per actual owner change, without coercion or clamping. Historical results retain target kind/ID, normalized request fingerprint, before/after owner IDs and identity snapshots, before/after revisions, outcome, source identity and display facts. Preserve all receipts needed by replay; keeping only `lastChange` fails after later transfers. Receipts belong to the property, not a second mutable Player list. Already-satisfied results do not increment revision. Identity names are display snapshots, never lookup keys.

Expose `ownerCharacterId` as a read projection if useful; never maintain it separately from the canonical record. Character-owned-location/region lists are derived by service query, with an optional rebuildable index updated at mutation/load boundaries. Avoid world scans in recurring rendering or turn loops. Owner renames resolve live names when available and retain saved identity when unavailable.

`api.js` routinely removes dead NPCs from the world and calls `Player.unregister`. Retain the property's owner ID and snapshot through this cleanup. Display “Mara (deceased)” while the dead actor exists and “Mara (archived owner)” when absent, without resurrecting an actor or inventing an archive subsystem. Reserve historical owner IDs during load so future actors cannot reuse them. Transfer validation compares the historical owner ID even when that actor no longer exists; receiving ownership still requires a live recipient. UI actor deletion warns that property ownership is retained.

## 3. Shared mutations, authorization and replay

Introduce `CharacterOwnershipService.js` as the sole runtime mutation boundary, composing native entity accessors, maps and `Globals`. Provide `prepareGain`, `prepareTransfer`, `commit`, owner projections and owned-property queries. A prepared command contains exact target kind/ID, recipient, expected current owner and revision, source authorization, server operation ID and fingerprint. Gain requires an unowned target; transfer requires a different, specified current owner. Reject unknown IDs, wrong kinds, missing recipients, stale revisions and contradictory ownership before mutation. An explicit administrator release uses the same revision/receipt contract.

Bind known current owner/revision from authoritative preparation context; do not ask a model to repeat them. For narrated multi-step changes, simulate the ordered accepted commands against a detached ownership snapshot to bind each successive precondition. Recheck the live revision immediately before each synchronous commit. Prevalidate receipt/state writes and restore the affected property if either writer fails; retain original errors and causes. No async generation occurs inside commit.

Authorization is source-specific. Event extraction may record an explicit completed grant/transfer supported by the supplied narration, including a clearly established seizure or adjudication; mere occupancy, purchase discussions, death, aspirations or an unfulfilled promise do not qualify. Save the evidence/reason and source passage. A transfer's authority category distinguishes owner consent, established delegated authority, adjudication, and explicit seizure. These explain supported story outcomes rather than creating a new law simulation. Generic tools cannot supply an unchecked `force` flag. Administrative editing is a separately identified user action.

Check an existing operation receipt **before** current-owner, live-recipient or revision checks. Identical operation ID/fingerprint returns its historical result without changing current state; reused ID with different input fails. Thus A→B→C followed by replay of A→B leaves C owning the property. Independent requests that find their recipient already owning the exact target can succeed as `already-satisfied`, recording a fresh result without transferring again; this is not replay and must never overwrite another current owner. Record source/expected preconditions in the fingerprint, but distinguish this explicit satisfaction policy from CAS permission to mutate.

Reuse [EventReprocessor](../classes/EventReprocessor.md)'s `getCurrentPassIdentity()` source-entry/section pattern and deterministic child scopes, as item-charge events do. Allocate operation IDs with the shared explicit `IdGenerator.nextSequential` adapter and reserve them on hydration. Persist accepted normalized ownership commands, bound revisions and operation IDs in the saved pass before applying any ownership changes. On partial retry, reuse these prepared commands; re-extraction cannot allocate replacement IDs or reinterpret a committed change. Changed ownership candidates fail with source/path guidance. Completed passes remain skipped. Unknown legacy prose must not be assigned a historical ownership receipt; its first accepted command is a new checked operation.

This guarantees consistent saved snapshots and in-process retry, not persistence across a process crash before the next native save. Save state, receipts and replay metadata together through the existing snapshot path; do not claim a separate database transaction.

## 4. Generation, stubs, save/load and deletion

Extend constructors, `Location.getDetails/toJSON`, `Region.toJSON/fromJSON`, and `Utils`' explicit Location hydration list. Missing legacy ownership data means unowned revision zero; populated malformed records fail explicitly. Preserve legacy IDs and faction metadata. Hydrate structural ownership without requiring actors to be installed, then reconcile references after players, locations, live/pending regions and quests exist. Missing historical owners remain valid; malformed references or conflicting snapshots do not silently clear ownership.

Ordinary location stubs hold ownership on their Location record; `parseXMLSnippet`/`commitParsedSnippet` and `promoteFromStub` preserve it. Pending regions hold it on the canonical `pendingRegionStubs` entry under the future region ID. A region-entry Location is a doorway representation, not a second owner of that region: its region ownership control edits the pending target. Its own direct Location ownership, if exposed, must be explicitly labeled separately.

Carry the entire record into the resulting Region before deleting its pending record. Audit `api.js` expansion, generation seeds, connected-region creation, stub editing, and `Utils.rebuildPendingRegionStubs/mergeDuplicatePendingRegionStubs`: reconstruction cannot discard ownership; duplicate entries with incompatible owners, revisions or receipts fail for explicit reconciliation. Child stubs retain their own records. Generation never overwrites established ownership with newly invented output.

Initial generation can select an owner only from supplied existing character IDs and validated explicit seed/story facts; omit when unowned. Newly introduced characters must first be materialized through native generation and receive real IDs, then be selected. A property reward never invents a replacement world entity or expands a stub merely to grant it.

Deletion of owned properties/stubs requires the existing administrative deletion flow to show the owner and explicitly confirm destruction. Automatic last-exit cleanup preserves owned stubs/pending regions rather than dropping their state. Explicit deletion removes the entity, not its siblings, owner's other property, or completed quest history. Unapplied rewards then fail on missing targets; historical reward receipts still summarize the past and never recreate the property.

## 5. Ownership event contract and prompt coverage

Extend `Events.js` event definitions, XML tag mapping, strict field schemas, parser, handler ordering, context and summaries. Add `gainOwnership` and `transferOwnership` XML elements mapping into one ordered `ownership_change` payload union. Preserve source order across these tags; existing event-key aggregation must not turn gain→transfer into transfer→gain. Keep all changes to the same property in one ordered stream, including standard travel sections and grouped mode.

```xml
<events>
  <transferOwnership>
    <targetKind>location</targetKind>
    <targetId>loc_old_mill</targetId>
    <recipientCharacterId>npc_mara</recipientCharacterId>
    <authority>owner-consent</authority>
    <reason>The owner completes the deed transfer to Mara.</reason>
  </transferOwnership>
</events>
```

Gain uses the same target/recipient/reason fields and unowned precondition; transfer additionally requires an authority branch. Server context binds transferor and revision. Exact IDs are mandatory; names are display help only. Provide compact relevant property/character candidates with ownership facts, including off-location recipients and pending region IDs, through existing context/tool projections. Missing candidates require explicit lookup or correction, never fuzzy name resolution or invented IDs.

Update `events-xml.njk`, schema/context includes, base-context facts, and `events-xml.tinybrain.njk`. TinyBrain asks ownership questions in the eligible scene/location stage, with section allowlists and checkpoint parsers applying the same validation before acceptance. BETWEEN/tracker-only sections retain their existing restrictions. Extend grouped event extraction when `event_checks.use_xml === false`; all routes reach the same service. Avoid introducing another independent parser or tool-driven mutation during extraction.

Parse only permitted direct children; reject unknown/duplicate singleton fields, nested scalar content, attributes, wrong kinds and mixed branch data. Optional scalar omission includes absent, self-closing, empty and whitespace values; preserve valid `0`/`false`. Required branch fields remain required; empty lists/objects follow their own contracts. Errors name the rejecting path and explain valid repairs, including “use gain for an unowned target; transfer for its stated owner,” without suggesting invented authority. New prompt calls use `LLMClient.logPrompt()` and no `<maxTokens/>`.

Tool/admin changes already committed before narration provide authoritative operation results to event extraction. Match/suppress their ownership notifications by receipt, including quest awards, so prose cannot duplicate mutations. Do not suppress an unrelated independent transfer solely because its property appeared earlier.

## 6. Quest property benefits

Register `property` subtypes `location` and `region` in [QuestRewardBenefitRegistry](../classes/QuestRewardBenefitRegistry.md). Other property categories remain unsupported; vehicles use their Location/Region subtype. Saved benefit fields include stable ID, subtype, exact `targetId`, explicit `recipientCharacterId`, label/description, and private prepared gain/transfer terms. Generation defaults the recipient to the completing player **server-side**, then persists that explicit ID. Any existing eligible character may be selected instead; the quest itself remains on its native player owner.

Prepare the complete promise before confirmation, without changing ownership. Capture target, intended recipient, expected transferor/revision and authority source; the giver is not implicitly the owner or authorized transferor. A nonowner giver needs explicit established delegation/adjudication, not a promise-generated permission flag. Initial grants require genuinely unowned property. Reject unavailable or unauthorized transfers before presenting an offer. Acceptance reserves no property; revalidate at completion, so competing claims can make delivery fail pending an intentional quest edit.

Use nested XML benefit fields in `quest-generate.njk` and `Events._parseQuestXml/_resolveQuestRewardBenefits`, with strict direct-child validation shared across standard/TinyBrain configurations. Do not ask models for revisions, operation IDs or known default recipients. Preserve prepared identity and IDs through `QuestConfirmationManager` decline/reaccept, same-name reuse, save/load and generated existing-quest updates. Editing unapplied terms explicitly reprepares; applied or committed entries cannot be removed, retargeted or rewritten through quest API or `updateObjectFields`.

Completion dispatches directly to the ownership service before conventional rewards, following native benefit ordering and offer sealing. A stable quest/benefit-scoped operation receipt establishes fulfillment even after subsequent transfer, actor cleanup or property deletion. If current ownership independently matches the recipient, record an already-satisfied fulfillment; conflicting ownership/revision fails without force overwrite. Receipt recovery precedes live-target validation.

Persist a server-owned result through the single [shared `Quest.rewardBenefitResults` schema/normalizer](quest_rewards_shared_implementation.md#one-reward-result-schema), with typed property/recipient facts, request identity, operation reference and saved display facts. Implement that shared dependency before the property adapter; do not let feature order introduce another map contract. Property operation receipts are the world mutation authority; quest results provide durable reward presentation, not another ownership journal. Commit property state/receipt and quest result in one synchronous rollback-capable unit. Then append `appliedRewardBenefitIds`; lost bookkeeping recovers from the result/receipt rather than regranting.

Registry `isSatisfied` recognizes recorded fulfillment, allowing `apply` to record independent already-owned outcomes. Recorded rewards summarize historical facts without requiring present ownership. A later failed reward leaves earlier grants usable and `rewardClaimed=false`; use the existing explicit retry endpoint/card. Reward prose consumes committed summaries and remains presentation-only, including TinyBrain coverage validation. Never feed it through ordinary ownership event extraction.

## 7. API, UI, delivery and verification

Extend native location/region detail and map serializers, stub endpoints, character inspection/profiles, quest offers/editor/cards and completion/retry response adapters. Show direct owner separately from controlling faction and contextual region ownership. Character inspectors list derived owned locations/regions with exact IDs and stub status; add no separate dashboard. Reuse existing entity selection, modal, disclosure and error components. Owner selectors include the player and NPCs; manual transfer/release enters the shared gameplay/reward exclusion boundary and sends expected revision and exposes stale-edit errors. Preserve ownership during unrelated weather, vehicle, parent and full-form edits.

Route dedicated ownership tools and any allowlisted `updateObjectFields` changes through the service; reject raw revision/provenance/receipt writes. Creation/stub tools accept validated ownership seeds without bypassing checked initialization. Existing lookup tools expose ownership and eligible exact-ID candidates. Emit existing refresh mechanisms for affected property, prior/new actor, quest and region/world maps after mutation, including failure after partial success; add no polling. Provide keyboard selection, Enter submission and Escape cancellation. Produce required UI mockups before implementation; compile CSS after SCSS edits.

Implement in ordered slices: (1) model/service/replay identity; (2) save/load, actor cleanup, stubs and generation preservation; (3) event XML and standard/TinyBrain/grouped parity; (4) quest preparation, receipts and recovery; (5) native API/tools/UI projections; (6) focused integration checks and documentation. Update class docs for Location, Region, Player, Events, EventReprocessor, Quest, registry and the new service, API/UI docs, and the index. Effort is substantial because ownership is simple but replay, pending expansion and reward delivery cross existing boundaries; no new law/economy engine is required.

Meaningful checks cover PC/NPC gains/transfers; stale competing commands; independent already-owned outcomes; A→B→C replay before/after save; interrupted bookkeeping; ordered gain/transfer chains; source-scope collisions; dead/deleted historical owners and ID reservation; owned stub cleanup/expansion/merge conflicts; legacy faction preservation; invalid XML correction without mutation; all event modes/travel sections; declined/reaccepted/reloaded offers; nonplayer recipients; unauthorized giver promises; stale rewards; later-benefit failure/retry; receipt recovery after resale/deletion; presentation without regrant; browser editing, map/inspector labels, keyboard behavior and persistent stack-bearing errors.

Wrap each executing non-browser test command once:

```bash
systemd-run --wait --collect --pipe -p MemoryMax=16G -p MemorySwapMax=0 \
  -p "WorkingDirectory=$PWD" node --test <focused-test-files>
```

Browser checks use `systemd-run --user --scope -p MemoryMax=16G -p MemorySwapMax=0 npm run test:e2e:headless` with focused specs. Store artifacts in `./tmp`, scripts in `./playwright_scripts`, and syntax-check altered JavaScript. No server restart is needed to write this plan; future runtime restart requires permission and must not load a save automatically.

Current implementation, native persistence checks and remaining verification are tracked in the [progress ledger](quest_rewards_implementation_progress.md).
