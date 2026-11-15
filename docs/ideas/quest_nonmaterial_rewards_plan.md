# Non-Material Quest Rewards Plan

## Implementation Status

For implementation of the five linked plans, use the [shared implementation companion](quest_rewards_shared_implementation.md). This broader source retains the copied material and additional future reward ideas.

The shared typed registry, persisted quest fields, narrative notes, per-benefit application ids, completion summaries, confirmation/editor/list UI, generic field mutation, and explicit pending-reward retry flow are implemented. Registered mechanics are `party-member` and the deliberately narrow `knowledge/route` subtype. The other proposed types and broader knowledge subtypes remain intentionally disabled and fail validation until their authoritative service, access, knowledge, ownership, title, or world-change systems and registered definitions exist.

The [technique rewards and upgrades implementation plan](quest_technique_rewards_implementation_plan.md) describes the proposed integration with the existing authoritative technique-learning and personal-improvement services, including automatic discipline access. That integration is planned, not implemented.

The [quest faction-favor rewards implementation plan](quest_faction_favor_rewards_implementation_plan.md) covers additional repeatable favors integrated into the existing faction-favor system, unlocked for the rewarded player without a reputation-tier requirement. That integration is also planned, not implemented.

The [individual favors implementation plan](individual_favors_implementation_plan.md) covers repeatable services provided by individual characters, granted through quests or events and integrated with the existing favor system. It remains planned.

The [character location and region ownership implementation plan](character_location_region_ownership_implementation_plan.md) covers player/NPC ownership, acquisition and transfer events, and location/region property rewards. This ownership system and its quest integration remain planned.

The companion [large-item quest reward plan](quest_large_item_rewards_implementation_plan.md) covers physical scenery rewards such as crafting benches, processors, harvest points and containers, with a mandatory delivery-location or confirmed-decline decision. It is a separate physical reward path, not a grant of location/region ownership, and remains planned.

## Shared implementation contracts

Status: proposed prerequisites shared by the five implementation plans linked above; none of the contracts in this section are implemented by this document. Implement these focused boundaries first, then domain adapters, then quest/event/API/UI integration. Do not let parallel feature slices introduce competing locks, ID policies or result maps.

### Gameplay, rewards and runtime exclusion

`api.js`'s `withGameplayRequestSettlement` tracks actual handler settlement for busy/load-drain handling, including disconnected requests. **It is not a mutex.** Manual completion and reward retry currently run asynchronous unwrapped handlers: checking `rewardClaimed` before awaited generation and setting it later permits overlapping awards. Existing tracking alone cannot guarantee exclusion.

Add one shared runtime-scoped gameplay/reward exclusion boundary, keyed by canonical player for player-owned work. It covers normal gameplay, all completion origins/manual completion/retry, large-item delivery/decline, favor grant/activation, administrative ownership changes, and save snapshot/runtime replacement. World-affecting commits also use the shared runtime mutation gate, so different actors cannot race the same property/catalogue. Keep this scoped to these integrations; no unrelated engine redesign.

Use one lock order everywhere: runtime lifecycle admission, runtime mutation gate, then player operation gate(s), sorting canonical player IDs if several are involved. External requests acquire admission before registering active work; they must not wait for a parent turn while registered as work that the parent/load path is itself draining. Delivery/decline performs a busy preflight **before registering itself** and returns a retryable busy response while its creating turn/completion/postprocessing remains active. Recheck under the acquired gate to close admission races. Do not wrap first and then wait for the active set to empty, which includes the decision itself.

Nested completion/grant calls from an already admitted gameplay turn reuse an unforgeable internal operation context; they never reacquire a non-reentrant gate or drain their parent. Public requests cannot supply this context. Preserve native cancellation and request-bound input-response settlement: a response needed by an awaiting turn cannot queue behind that turn's gate, and only its verified canonical request may resume that continuation. Serialize the full reward attempt, including awaited preparation and claimed/applied bookkeeping; recheck canonical quest, runtime generation and player identity after awaits and before any commit. Concurrent retries return busy or the committed result under the same protocol, rather than both passing an early claimed check.

Load/new-game replacement preserves the native order: close admission, advance runtime generation and cancel old prompt/input/image work, then drain accepted old-generation operations **without holding the mutation/player gates they need to finish**. Take the exclusive lifecycle lease for world replacement and index rebuilding only after that drain; reuse the replacement's already-advanced generation, then reopen admission. Ordinary save snapshot capture uses the coherent mutation boundary without advancing runtime generation, cancelling work or replacing the world. Nested autosaves reuse their parent operation context. Rejected old-generation work cannot install candidates or grant rewards. Release all leases and settlement tracking in `finally`; do not add polling beyond native drain behavior. Verify parent/nested completion, disconnected requests, cross-tab completion/retry/delivery, save capture and replacement races without deadlock.

### Exact allocation and global favor identities

The existing `IdGenerator.next(type, name)` generates name-derived IDs from at most three words; `nextNamed` also truncates the emitted stem even though its reuse key compares the full name. Neither API implements the repository's required new reward ID policy by itself.

Add a narrow shared allocation adapter: new technique, favor, reward-benefit, large-reward, delivery and allocated domain-operation IDs use `IdGenerator.nextSequential(category)` with explicit categories such as `technique`, `favor`, `quest_reward_benefit` and `quest_large_item_reward`. Register resulting domain IDs through `IdGenerator.register(type, id)` where a native type exists; otherwise reserve through `registerSequential`. Hydration reserves every supplied/reserved ID before allocating missing identities. Tuple-derived quest operations retain their deterministic identity rather than receiving a new counter on retry. Preserve all existing saved/pending IDs and references, including older named or UUID IDs; no rewrite is authorized.

For disciplines, first compare **full** `IdGenerator.normalizeName(title)` against installed and staged titles and reuse the exact existing ID. Otherwise construct exactly `discipline_` plus that full normalized title, validate nonempty normalization, check identity conflicts, and reserve it with `IdGenerator.register('discipline', id)`. Do not call `nextNamed` or truncate to three words. A conflicting ID with a different canonical title rejects for explicit reconciliation; preserve the existing saved identity. Apply this adapter at relevant native creation/candidate boundaries so constructors cannot allocate another identity later.

Favor IDs must be unique across **all factions and individual definitions**, including detached candidates and retired reservations. Current per-faction validation and first-match `Faction.findFavor` do not establish that invariant. Add one runtime-wide installation/reservation index keyed by favor ID and qualified provider; consult it at generation, import, full-list edits, regeneration, quest/event installation and hydration. Replacing the same canonical definition is permitted; another provider or another definition using that ID fails with both paths/providers. Preflight the incoming union before installation. Legacy cross-provider collisions produce an actionable load/import error; preserve IDs rather than silently rewriting cooldown/grant references. Rebuild the index at load/reset/mutation boundaries, with no recurring whole-world scan.

### One reward result schema

Introduce `Quest.rewardBenefitResults` once as a map keyed by stable benefit ID (missing legacy field becomes an empty map; a present non-map rejects), with one versioned normalizer and private serialization contract shared by all receipt-backed benefit handlers. A proposed entry keyed by the existing benefit ID is:

```js
{
  version: 1, benefitId: 'quest_reward_benefit_1', type: 'faction-favor',
  questId: 'quest_4', actorId: 'char_player',
  requestFingerprint: 'canonical-immutable-request',
  operation: { domain: 'favor-grant', operationId: 'stable-operation' },
  outcome: 'applied', // or already-satisfied; domain details are typed extensions
  display: { label: 'Saved historical reward', summary: 'Access granted.' }
}
```

Use common outcomes `applied` or `already-satisfied`, with a typed domain outcome such as `already-unlocked`/`already-owned` in the validated display extension. Each handler validates typed domain/target/recipient display extensions; reject unknown populated structure and mismatched quest/benefit/request identities. Domain receipts are the mutation authority; this common record is a detached immutable fulfillment/presentation snapshot, never another ownership/access journal. Techniques retain native learn/improve receipts and write the common projection only when quest presentation needs it. Faction favors need a durable grant receipt owned with their definitions/grant service, surviving awarding quest deletion; the common map cannot be their only replay authority.

Look up the domain receipt before live eligibility/target checks. Commit domain state and receipt atomically; write the common result in that unit where possible, otherwise repair the projection from the authoritative receipt before appending `appliedRewardBenefitIds`. Registry validation and satisfaction must honor committed receipts even if the projection or applied-ID write was interrupted. An independent already-owned/unlocked outcome still records a domain receipt/result. Protect all committed identities from editing, including the receipt-before-bookkeeping gap. Missing legacy maps normalize empty without inventing historical grants; malformed populated maps fail. Large-item delivery keeps its separate `largeItemDeliveries` decision schema and uses the shared exclusion/identity boundary rather than masquerading as a benefit result.

### Confirmed service effects and LLM resolution

User-confirmed initial guaranteed service effects are supplies (`grant-item`), currency (`grant-currency`), needs restoration (`restore-needs`), **healing** (`heal`) and **recharge/ammo refill** (`refill-item`). Share one effect registry across faction and individual adapters. Existing faction route/travel effects keep their native territorial rules; initial individual favors do not inherit faction territory authority. Normalize effect params and target branches through the one shared registry/codec. XML uses nested effect parameters (`magnitude` for healing; `mode` and conditional `amount` for refill), never embedded JSON; the activation target carries exact `itemId` independently of definition params. Reject unknown fields, duplicate elements, mixed branches and nested scalar content. Optional scalars consistently treat omission/self-closing/blank/whitespace as absent while preserving explicit `0`/`false`; required branch fields stay required. Errors name the rejecting path, reason and valid repair. TinyBrain validates the same syntax and rules before checkpoint acceptance. New typed guarantees must be fully implemented before such definitions can validate; unsupported typed guarantees fail explicitly rather than silently becoming narration.

For `heal`, use strict params `{ magnitude: 'small' | 'medium' | 'large' | 'all' }`, applying only to the activation's canonical beneficiary. Reuse/extract the native `Events._estimateHealingAmount` calculation as a pure shared helper and apply through `Player.modifyHealth(amount, reason)` and its maximum-health lifecycle. Preparation captures actor identity, health/max-health and validated calculated amount; recheck immediately before commit. This is recovery for living actors, with no resurrection or removal of statuses. Preserve native numeric behavior without adding clamping. Receipt snapshots retain requested magnitude, resolved amount, before/after health and actual delta, including a valid no-change full-health outcome.

For `refill-item`, require an exact activation target `{ itemId }`, selected from the beneficiary's owned charged items or correctly linked installed modules through `ItemChargeService.assertOwned`; a definition requires the native target-selection path. Params select `{ mode: 'full' }` or `{ mode: 'amount', amount: positiveNumber }`; reject mixed branches. Amount means units added, with discrete safe-integer and continuous exact-decimal rules. The native Thing has **one** `chargePool` and no independent pool ID: target the exact Thing ID and snapshot its pool mode, capacity, unit, ammoType/costPerUse when present and current amount. Display units and per-use cost/available uses when defined; do not invent a new pool identity or usage system.

Full refill sets the exact existing capacity; partial refill uses native decimal addition to derive the absolute new amount and rejects over-capacity requests. Call `ItemChargeService.adjust({ actor: beneficiary, itemId, amount: absoluteResult, operationId })`, retaining its ledger receipt. Never create a pool, increase capacity, guess compatibility, change cost-per-use or add a clamp. Recheck owner/module-parent links, runtime, exact pool and selected source after asynchronous preparation. Provider-supplied refill consumes no player loose ammo: `reload` is for a definition explicitly requiring a selected owned compatible loose-ammunition source and its native consumption. Validate any such explicit source through native ownership/ammoType/count checks; never invent a provider economy, provider funds/technique payment or an implicit player payment.

Persist a server-owned activation operation and immutable request/result, with effect mutation IDs, beneficiary, qualified provider/favor, exact target/source, before/after values and native receipt references. Extend the shared activation lifecycle with durable receipt lookup before live validation so effect-commit/cooldown-write or response failures cannot heal/refill again. Native effect/ledger writes, activation receipt and cooldown need one scoped rollback-capable commit; retain original/cleanup errors. Async supply generation stays in its native prepare/apply lifecycle under the shared exclusion contract. This receipt contract governs actual service use, separately from quest entitlement receipts.

Use **both** prompt guidance and parser/application receipt checks against duplicate guaranteed effects. Narration receives authoritative applied results and instructions not to repeat them. Healing event parsing needs an exact favor-activation receipt/mutation reference analogous to technique receipts; verify actor, effect and actual delta before suppressing just that event. Charge uses the existing `chargeReceipt` validation with `operationId:charge:itemId` and exact actor/item/result; expose the native ledger operation in activation metadata. Standard, TinyBrain and grouped paths share these guards. Suppress neither unrelated healing/charge events nor the whole service turn.

Other service effects intentionally resolve through the ordinary LLM narration and permitted validated event/tool pipeline, which must make actual engine state updates where mechanics exist. This is a primary supported mode, not a fallback or a promise of decorative prose only. Respect active prompt tool policy, source authority, target scope and domain validation; a tool disabled for a prompt remains disabled. Definitions may describe the service but cannot embed arbitrary unchecked serialized tool calls. If an intended outcome cannot be represented by a supported native mutation, surface that limitation rather than claim it happened mechanically. Keep unresolved narrative commitments distinct from guaranteed effects and from already engine-applied results. Extend editor controls, XML schemas, target options, receipts and verification for both new guarantees before enabling them.

## Goal

Support quest rewards that are not items, currency, XP, faction reputation, or NPC disposition changes. Examples include recruiting a party member, receiving a service or favor, gaining access credentials, learning a recipe, unlocking a destination, or acquiring property.

## Proposed Model

Add a persisted `rewardBenefits` array to `Quest`. Each entry is a validated typed union rather than an arbitrary tool call:

```js
{
  id: 'ragna_support',
  type: 'party-member',
  targetId: 'npc_ragna_kaen',
  label: "Ragna Kaen's raid-certified combat support",
  description: 'Ragna joins the party with her Emberclaw gauntlets and Bloodmoon raid credentials.'
}
```

Initial benefit types:

- `party-member`: add an existing NPC to the player's party.
- `service`: ongoing service access; the confirmed initial implementation uses repeatable individual/faction favors below. Finite-use access is outside this scope.
- `favor`: repeatable provider-qualified favor access in the confirmed initial scope, rather than a consumed debt.
- `access`: grant a permit, credential, facility, or restricted-area entitlement.
- `knowledge`: unlock a recipe, ability, location, fast-travel destination, or important information.
- `property`: grant a home, workshop, vehicle, business, or similar persistent asset.
- `title`: grant a recognized rank, office, or honorific.
- `world-change`: apply a narrowly defined persistent favorable state change.

Purely descriptive promises with no authoritative mechanic should use a separate persisted `rewardNotes` array so the UI does not imply that free-form prose was mechanically enforced.

## Shared Handler Contract

Implement benefit behavior through a server-owned registry keyed by `type`. Each registered handler must provide:

- `normalize(entry, context)`: return the canonical persisted shape or throw a clear validation error.
- `validate(entry, context)`: resolve target ids and verify that the requested mechanic is supported before quest acceptance when possible.
- `isSatisfied(entry, context)`: determine whether the authoritative state already contains the benefit.
- `apply(entry, context)`: perform only the typed mutation owned by that handler.
- `summarize(entry, result, context)`: return structured, display-ready applied-result metadata for reward prose and UI refreshes.

Every benefit entry needs a stable id. Persist applied benefit ids on the quest so completion retries skip successful mutations while retrying only unapplied benefits. A handler must treat an already-satisfied state as success, but it must not silently reinterpret an unsupported or missing target.

## Handling By Benefit Type

### `party-member`

- Persist the canonical NPC id, display label, and optional role/context text.
- Validate that the target resolves to a living NPC and is eligible for party membership.
- Apply through the existing player party-membership API so location membership and party representation stay consistent.
- Treat an NPC already in the party as satisfied; do not add duplicates.
- Do not transfer the NPC's equipped or carried Things to the player.
- Emit actor and party refresh metadata. Save/load already persists party membership through player state.
- If the NPC is dead, deleted, or otherwise ineligible when completion occurs, fail that benefit clearly and leave it unapplied.

### `service`

The user confirmed **repeatable only** for individual services. Follow the [individual-favors plan](individual_favors_implementation_plan.md) and shared effect/receipt contract above, using the native favor activation/effect/cooldown lifecycle. Quest completion grants access without activating the service. Supplies, currency, needs restoration, healing and recharge/ammo refill are the initial guarantees; other services resolve through validated LLM events/tools with actual engine updates. Finite-use, expiry and debt-consumption mechanics are outside this implementation.

### `favor`

Quest-awarded faction favors and individual favors follow their dedicated plans linked above. Both provide repeatable unlocks, with provider-specific presence/availability and per-recipient cooldowns. Individual access has no remaining-use counter. An explicitly one-time promise is not silently converted to unlimited access; retain it as a narrative commitment until fulfilled through an ordinary supported outcome. No callable-debt state machine is part of these plans.

### `access`

- Add a persisted entitlement set keyed by a canonical access key, with source, label, scope, and optional expiry or revocation metadata.
- Require the access key to correspond to a registered gate, route, facility, activity, vendor privilege, or other access-controlled mechanic.
- Completion adds the entitlement; existing active entitlement is satisfied.
- Access checks in routes and gameplay systems query the authoritative entitlement set rather than matching prose.
- Revocation and expiry are separate mechanics and must not alter the quest's applied-benefit history.

### `knowledge`

- Use a registered subtype such as `recipe`, `ability`, `location`, `fast-travel`, `lore`, or `technique`, plus a canonical target id.
- Validate the target against the owning registry and apply through that system's existing unlock API.
- Existing unlocks are satisfied and are not duplicated.
- Recipe and ability unlocks must not create inventory Things. Location knowledge reveals information; fast-travel permission remains a separate flag when discovery alone is insufficient.
- Plain information without a mechanical registry target belongs in `rewardNotes` or a persisted lore/memory record, not a fake unlock id.

The implemented `knowledge/route` subtype reveals one exact existing directed hidden exit through the shared discovery helper. Its canonical id binds source location and exit, while a pinned destination rejects retargeted state. It does not mark the destination visited, expand a stub, reveal the reverse edge, or grant fast travel. Independent discovery before completion is idempotently satisfied. General location, recipe, ability, lore, and technique knowledge remain unsupported as quest benefits. Technique learning and personal improvement already have authoritative persisted state; the linked technique plan covers their quest integration.

### `property`

The user confirmed the dedicated ownership plan: one direct character owner per location/region, no propagation from regions to contained locations, and living recipients for new gains/transfers. Ownership is separate from faction control; vehicle property uses its Location/Region type. Other asset subtypes below remain outside the initial implementation.

- Use a registered subtype such as `location`, `region`, `vehicle`, `workshop`, `business`, or `outpost`, with a canonical entity id and ownership role.
- Validate that the entity exists, supports ownership, and is transferable under its owning model.
- Apply through the entity's ownership API, including any required faction, location, inventory, or vehicle index updates.
- Treat matching ownership as satisfied. Conflicting ownership must fail explicitly rather than overwrite another owner silently.
- Emit refresh metadata for every affected entity and persist ownership in that entity's normal save representation.

### `title`

- Add a persisted player title record with a canonical title key, display name, granting authority, and active/inactive state.
- Existing title ownership is satisfied. Equipping or displaying a title is separate from earning it.
- If titles carry mechanics, reference a registered title definition whose effects are derived by the normal stat/perk system; do not embed arbitrary modifiers in the quest.
- Revoked or inactive titles remain in history with their current state.

### `world-change`

- Require a registered world-change subtype and a strictly validated payload. Do not accept arbitrary property paths, generic tool names, or free-form mutation instructions.
- Each subtype owns target resolution, preconditions, mutation, idempotency, refresh metadata, and persistence. Examples might include opening a named route, establishing a faction outpost, or permanently repairing a specific facility.
- Prefer an existing domain API whenever the world change maps to one. Add a new subtype only when no narrower benefit type fits.
- Store a durable change key in the affected world state so `isSatisfied` can verify the outcome without relying only on the quest's applied-benefit list.
- Fail the benefit if current world state conflicts with its preconditions; never force an incompatible overwrite as a reward fallback.

### `rewardNotes`

- Persist trimmed display text only; reject blank entries.
- Show notes in confirmation, quest details, completion summaries, and relevant prompt context.
- Apply no mutation, require no handler, and never count a note as proof that a mechanic was granted.
- Mark notes presented when the quest reward completes, while retaining them permanently with the completed quest.

## Completion Behavior

1. Normalize and validate benefit entries when a quest is created, edited, or loaded.
2. Recover an existing domain receipt/result before requiring live targets; otherwise resolve canonical ids and validate fresh application.
3. Dispatch each benefit to a dedicated server-owned handler; never execute arbitrary serialized tool calls.
4. Make handlers idempotent. An already-satisfied benefit, such as an NPC already being in the party, counts as successfully applied.
5. Record stable benefit ids as applied so a partial failure can be retried without duplicating earlier effects.
6. Set `rewardClaimed` only after every structured reward and benefit has been applied successfully.
7. Generate reward prose only from the authoritative applied results, preserving the existing presentation-only reward-prose boundary.

## Ragna Example

Ragna should be represented as a `party-member` benefit. Her Emberclaw gauntlets remain her equipment, and her Bloodmoon credentials remain part of her capabilities; neither should become a player inventory item. If her credentials also grant the player independent raid access, add a separate `access` benefit for that entitlement.

## Implementation Areas

- Extend `Quest` normalization, serialization, hydration, and editing with `rewardBenefits`, `rewardNotes`, and per-benefit application state.
- Add the shared benefit-handler registry and typed handler contract before enabling any generated benefit type.
- Add any required authoritative player entitlement, service/favor, title, and ownership state with save hydration and migrations.
- Extend quest-generation prompts and parsers in both standard and TinyBrain paths.
- Add typed completion handlers and structured completion summaries in `Events`.
- Add benefit previews to quest confirmation, quest editing, and active/completed quest displays.
- Include the new fields in generic prompt field mutation where appropriate.
- Update quest/API/UI documentation and save compatibility notes.

## Verification

- Unit-test every benefit type's validation, persistence, application, and idempotency.
- Contract-test every handler's `normalize`, `validate`, `isSatisfied`, `apply`, and `summarize` behavior.
- Test mixed conventional and non-material rewards, including partial failure followed by retry.
- Test unknown/deleted targets as explicit completion errors rather than silent skips.
- Test repeatable favor access/cooldowns, the guaranteed healing/refill targets and receipts, permitted LLM service updates, conflicting property ownership and registered world-change preconditions. Expiry/finite-use mechanics remain outside these implementation plans.
- Verify shared exclusion/admission/reentrancy and runtime replacement races, global cross-provider favor ID collisions and common result normalization/recovery before integrating domain plans.
- Test confirmation and quest-list rendering for mechanical benefits and narrative-only notes.
- Add an end-to-end recruitment quest proving that the NPC joins once, retains their equipment, and survives save/load.
