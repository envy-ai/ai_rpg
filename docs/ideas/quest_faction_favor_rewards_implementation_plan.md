# Quest faction favor rewards: implementation plan

Status: implemented and verified. See the [progress ledger](quest_rewards_implementation_progress.md) and [acceptance record](quest_rewards_implementation_verification.md) for current source and verification evidence. The contracts below remain acceptance criteria.

## Shared prerequisites

Implement the [shared implementation contracts](quest_rewards_shared_implementation.md#shared-implementation-contracts) first: explicit gameplay/reward exclusion and runtime admission/drain ordering, exact sequential/full-title ID adapters, global favor identity validation where applicable, and one common `Quest.rewardBenefitResults` schema backed by authoritative domain receipts. Settlement tracking is not a mutex. Domain phases below depend on these contracts rather than introducing independent locks or result maps. Current delivery status is tracked in the [progress ledger](quest_rewards_implementation_progress.md); these contracts remain acceptance criteria.

## Confirmed result and behavior

Completing a quest can award permanent access to an additional faction favor without earning a new reputation tier. Novel favors are ordinary faction-owned definitions; existing favors may also be awarded by exact reference. Access belongs to the completing player. A grant bypasses only that favor's standing requirement, including after standing drops below zero. It changes neither standing nor anyone else's access. There is no new hostility gate.

Completion installs/grants the favor; it does not activate its effect, start/reset cooldown, or apply witness penalties. Afterwards, the existing activation path owns cooldowns, presence, required targets, typed effects, rival penalties, fast travel, narration and duplicate-effect guards. One canonical favor ID always means one cooldown, whether unlocked through reputation, one quest or several quests. Duplicate grants provide no extra charges. Unused grants do not expire. Abandoning/deleting the awarding quest does not revoke earned access.

A new favor is ready immediately unless its native presence or activation-time requirements block use. Global `faction_favors.enabled: false` still disables listing, prompt exposure and activation; existing definitions/grants persist and reward delivery can complete while disabled. Explicit favor/faction deletion revokes access. No favor-call consumable system or new reputation tier is needed. The shared service-effect scope additionally introduces guaranteed healing and recharge/ammo refill for both provider adapters; ordinary LLM service resolution remains supported under that contract.

## Current implementation and pressure points

- [FactionFavor.js](../../FactionFavor.js) requires every `minThreshold` to match a positive faction tier. [Faction.js](../../Faction.js) owns definitions, clones them through getters, and validates tier/favor replacements together. Definitions persist in `factions.json`.
- [FactionFavorService.js](../../FactionFavorService.js) locks by tier before checking cooldown/presence; it sorts and labels by threshold. [Player.js](../../Player.js) persists usage by favor ID. [FactionFavorEffectRegistry.js](../../FactionFavorEffectRegistry.js) owns prepare/apply and delivery rollback, including target-filled containers.
- [Events.js](../../Events.js) prepares quest XML before offer creation; its reward registry applies benefits before conventional rewards and immediately records successful benefit IDs. Completed quests retain explicit pending-reward recovery. [QuestConfirmationManager.js](../../QuestConfirmationManager.js) retains private candidates through accept/decline revisions and save/load.
- [api.js](../../api.js) currently selects backfill candidates only when the entire favor list is empty, then replaces that list. Regeneration requires the original threshold. Full-list edits remove obsolete cooldowns. These assumptions must change alongside availability.

## 1. Definition availability and player grants

Introduce a strict discriminated `availability` field on canonical favor records:

```js
availability: { kind: 'reputation', minThreshold: 20 }
// or
availability: { kind: 'quest-grant' }
```

The reputation branch requires exactly one finite threshold matching a current positive tier. The quest-grant branch forbids a populated threshold. Reject unknown kinds, unknown availability fields, conflicting old/new threshold declarations, and malformed objects. Never interpret threshold `0`, absent tiers, or a missing threshold as quest access. Legacy records containing only flat `minThreshold` remain valid reputation input, normalized into the reputation branch without changing IDs, thresholds, cooldowns or meaning. New writes serialize the canonical branch; audit every old threshold reader rather than maintaining two mutable authorities.

Add `Player` grant normalization, copy-returning accessors, grant/remove methods, constructor hydration and `toJSON/fromJSON` support. Proposed persisted map:

```js
factionFavorGrants: {
  favor_12: { factionId: 'faction_3', questId: 'quest_7', benefitId: 'quest_reward_benefit_4' }
}
```

Metadata records the first successful source; later grants preserve it. Missing legacy data means an empty map. Validate nonblank IDs and object shape without requiring global indexes during player construction. Ownership resolution occurs after world hydration.

Shared eligibility becomes: matching explicit player grant **or**, for reputation definitions only, the unchanged reputation-tier test. Quest-grant definitions without a grant remain locked regardless of standing. Then run existing cooldown/presence checks unchanged. Keep access resolution in the favor service for API, prompts and activation; do not duplicate the rule in quest UI or activation callers. Return explicit `accessSource`, requirement text and nullable tier metadata. Sort/group by availability kind and, only for reputation entries, threshold.

## 2. Detached quest preparation and immutable promises

Register benefit type `faction-favor` with two strict preparation branches. Common saved fields are stable benefit `id`, `type`, `factionId`, `targetId` (canonical favor ID), `label`, optional `description`, and private `prepared`. `prepared.mode` is `existing` or `new`; it stores a canonical mechanical snapshot/fingerprint. New mode additionally stores the complete detached definition with `availability.kind: 'quest-grant'`. Existing mode pins the exact faction/favor and promised mechanics, retaining its reputation availability unchanged.

Use a small `QuestFactionFavorRewards.js` adapter to prepare, validate, commit and project these records, composing the favor normalizer and quest registry. Avoid a second favor catalogue. Allocate new favor/benefit IDs with the shared explicit `IdGenerator.nextSequential` adapter only after the full response validates; reuse those reservations through offer retries, revisions and load. Models select server-provided existing IDs or author new content; they never invent authoritative IDs or fingerprints.

Normalize all sibling benefits before any live mutation. `normalizeFavor(..., { register: false })` supplies detached validation; extend it for the new branch and keep ID reservation separate from faction installation. New definitions remain solely in private pending/accepted quest data until completion. Decline/reaccept installs nothing and preserves the same proposal. Faction-wide name uniqueness remains case-insensitive. The shared runtime-wide favor-ID installation index checks every faction and individual provider at preparation/import/edit/hydration and award; current first-match `Faction.findFavor` is insufficient. A later name/ID collision rejects delivery rather than silently merging a different promise.

Existing-reference rewards support both reputation and already-installed quest-grant favors. Preparation rejects foreign/missing references and duplicate same-favor benefits within one quest. Across quests, exact references are allowed and idempotent. Do not deduplicate novel definitions by approximate wording.

Pin all gameplay fields, including availability, cooldown, target/presence rules and effect parameters; omit icon metadata from the fingerprint. Before first grant, changed/deleted referenced mechanics cause an explicit stale-promise error requiring an intentional quest edit/reprepare. Do not overwrite a live favor with an old snapshot. After a grant, normal administrative edits/regeneration affect the shared canonical definition and retain its ID/cooldown. Document that distinction in editing UI.

Extend `Quest` normalization/serialization, confirmation previews, same-name offer reuse and hydration. Public previews show faction/favor names, promised description, cooldown, presence/target restrictions, guaranteed effect summary, and “Permanent favor access; no reputation required”; private preparation details remain private. Unapplied edits reprepare explicitly. Benefits with an applied ID or a committed result cannot be removed/retargeted or have their prepared identity changed through API editing, generated existing-quest updates or generic field mutation. Those input paths cannot supply, clear or alter server-owned committed results.

## 3. Award, retry and persistence boundaries

Implement the registry's `normalize`, `validate`, `isSatisfied`, `apply` and `summarize` contract. `Events` supplies the canonical player, quest and faction lookup; authorization comes from that completed quest's saved benefit, never a caller-supplied bypass flag. Seal the revisable offer at the native reward boundary.

For an unapplied benefit, recover a matching domain receipt before any live grant/owner/definition checks. If none exists, check whether its canonical grant already exists before stale-definition checks. A matching existing grant fulfills access even if earned elsewhere; record an “Already unlocked” result, preserving usage and source. A missing/mismatched faction owner remains an error. Otherwise validate the pinned promise, then synchronously commit the novel definition, access grant and durable domain grant receipt as one small mutation unit. Retain those receipts independently of awarding quest lifetime, including already-unlocked outcomes. Project the single shared `quest.rewardBenefitResults[benefitId]` schema with typed actor/faction/favor facts, request fingerprint and operation reference; do not introduce a competing result shape. Prevalidate writes, snapshot the affected favor list, grant, domain receipt and common result entries, and restore them if any writer partially mutates then throws; preserve unrelated state. No asynchronous generation belongs in this commit. Propagate original causes; failed cleanup raises an aggregate error.

Registry validation checks a matching authoritative domain receipt before requiring live targets and repairs a missing common result projection; `isSatisfied` recognizes committed fulfillment; plain existing access reaches `apply` so its already-unlocked result is recorded without changing access. Verify satisfaction, record `appliedRewardBenefitIds`, and continue existing rewards. If commit succeeded but applied-ID bookkeeping failed, retry summarizes the saved result and finishes bookkeeping without installing again, even if an administrator deleted the favor meanwhile. If a later benefit fails, earlier grants remain usable and the quest stays pending. Recorded benefits summarize saved reward facts without regranting or demanding current eligibility. This also prevents an explicitly deleted favor from being recreated by later conventional-reward retries. Use only the focused domain grant receipt contract; no general transaction engine is required.

Persist definitions with factions, grants/usage/quest proposals/results with players, and pending proposals with confirmations. Legacy quests default the common result map to empty. Pre-feature applied benefit IDs retain their native semantics; never fabricate a grant receipt from a prepared snapshot. New favor rewards require the committed domain receipt, repairing missing common projections from it without demanding live targets. Extend `Utils` serialized-ID reservation to novel IDs inside both quests and pending offers before hydration allocates anything. Hydrate grant structure independently, then reconcile references only after factions, players and quests are installed; restore confirmations against the hydrated world. Preserve pending detached definitions rather than treating them as missing live favors.

Favor removal through full-list edits and faction deletion must clear that favor's grants and usage on **all** players. Extend existing load reconciliation for missing factions/favors and wrong faction ownership, report cleanup counts, and preserve legitimate detached proposals. Malformed populated grant/proposal data fails explicitly. Removing an earned quest never clears the grant. Missing targets in unapplied promises remain visible delivery errors, not invented replacements or narrative notes.

## 4. Native generation, editing and XML parity

Update `FactionFavorXml.js`, favor schema/includes and the relevant quest parser with strict direct-child parsing. A quest benefit selects exactly one nested branch: `<existingFavor><favorId>…</favorId></existingFavor>` or `<newFavor>…ordinary favor content…</newFavor>`, plus authoritative `<factionId>`. New-favor availability is known server-side: do not ask the model to repeat it. Reuse typed effect XML (`<effect>`, `<needBars><needBar>…`) rather than JSON parameters. Ordinary faction generation remains reputation-only; quest preparation is the explicit source of grant-only proposals.

Reject duplicate singleton elements, unknown fields, mixed branches, nested scalar content, invalid effect parameters and unsupported references inside the existing correction loop before offer/world mutation. Optional scalars treat omitted/self-closing/empty/whitespace equally as omission, preserving explicit `0` and `false` where valid. Empty structured objects/lists keep their own contracts; required branch fields never disappear through omission handling. Errors identify the field/path, problem and valid repair alternatives while retaining causes.

Extend `quest-generate.njk`, base-context quest serialization, reward-prose standard/TinyBrain includes and any TinyBrain result/parser projections that carry benefits. Current quest generation uses the shared XML route, not a separate quest-generation TinyBrain family: verify TinyBrain configurations reach the same parser and validator instead of adding a needless parallel authoring pipeline. Main-quest stage creation and housekeeping `createQuest` already reach this shared generation path. Use `LLMClient.logPrompt()` for new prompt calls and omit `<maxTokens/>`.

Update faction CRUD/upsert/profile normalization and shared favor editor to preserve availability on whole-list round trips. Tier edits validate only reputation favors against positive tiers; quest-grant favors cannot satisfy or modify that requirement. Regeneration preserves availability kind and, for reputation favors, exact threshold; update its prompt and “same tier” confirmation wording. Existing IDs and cooldowns remain.

Change every backfill selection/install guard, including creation and slash-command paths, from “no favors” to “no reputation-kind favors.” Recheck that condition at commit, then append generated reputation favors to the latest list, validating uniqueness. Preserve concurrent quest-installed definitions; never overwrite them or skip reputation backfill because they exist. Preserve runtime-replacement/stale-generation guards.

## 5. Presentation and delivery refresh

Extend existing quest reward editor in `views/index.njk` with faction selection, existing-favor selection and detached new-favor fields using shared favor form/effect controls. Preserve unsupported-by-current-editor saved entries rather than dropping them on save. Lock applied identities. Reuse native modal focus, Enter/Escape submission and accessible controls; produce the required UI mockup before implementation.

Update `public/js/faction-editor.js`, `public/js/faction-favors.js`, inline Factions rendering, quest cards, `public/js/chat.js` offer/reward formatting and server projections. Audit grouping/filtering, requirement labels, regeneration, menu visibility and empty states: grant-only favors need no positive-tier section. Show “Quest reward”/“Quest access” for granted access and “Requires quest reward” for ungranted grant-only definitions; keep ordinary tier labels for reputation access. Never render `undefined`, `NaN` or “Requires standing 0.”

Use existing favor icons, lazy generation, image adapter, uploads and regeneration by canonical ID. Awarded definitions become resolvable through `Faction.findFavor`; detached previews use the faction emblem until installation. Keep existing target entry, fast-travel destination picker and target-container hydration unchanged.

Benefit summaries request player/quests, factions and favor-menu refresh through existing completion, manual completion and retry response adapters. Emit/reuse native faction updates when installing definitions and deliver grant-only access changes to all connected views of the player. Refresh authoritative statuses after awards, standing changes, load and use; do not add polling. Preserve persistent error modals with original stacks for stale promises, commit failures and refresh failures. Reward prose remains presentation-only.

## 6. Verification and delivery order

Implement in six reviewable slices matching sections above: availability/grants; detached preparation/offers; completion/persistence; XML/generation/admin round trips; UI/refresh; focused regressions and docs. Each slice extends existing tests before wider integration. Update `FactionFavor`, `FactionFavorService`, `Player`, `Quest`, registry/confirmation, faction/quest API, serialization and UI docs plus the index.

Meaningful scenarios:

1. Old saves/flat thresholds retain reputation requirements; invalid/mixed branches reject. Grant-only definitions work without positive tiers; another player cannot use them.
2. Award at neutral/negative standing, then lower reputation again: only granted access survives; cooldown, presence, disabled config, target/effect validation and rival penalties remain native.
3. Existing-reference award while on cooldown, duplicate grants, lost bookkeeping and later-benefit failure never reset usage or duplicate definitions/effects. Completion itself activates nothing.
4. Decline/reaccept/save/load preserve novel IDs and snapshots without early installation. Mechanical edits conflict before first grant; icon-only edits do not. Applied edits cannot retarget rewards.
5. Tier changes/full-list edits/regeneration preserve both kinds; quest-only factions still receive reputation backfill. Concurrent installs survive. Favor/faction deletion cleans all players and retries do not resurrect recorded rewards.
6. Global favor-ID collisions across different factions/individual providers, imports/full-list edits/hydration, exact sequential allocation, common-result repair and simultaneous completion/retry/runtime replacement follow the shared contract. Strict XML and TinyBrain configurations cover malformed nesting, duplicate fields, wrong branch, `false`/`0`, empty scalars, invalid target-filled deliveries and correction before mutation.
7. Browser fixtures cover offers/editor/completed rewards, menu and Factions labels, keyboard use, icon controls, cooldown continuity, fast travel, reward retry and persistent stack-bearing errors.

Wrap every executing non-browser test command once:

```bash
systemd-run --wait --collect --pipe -p MemoryMax=16G -p MemorySwapMax=0 \
  -p "WorkingDirectory=$PWD" node --test <focused-test-files>
```

For browser verification, use `systemd-run --user --scope -p MemoryMax=16G -p MemorySwapMax=0 npm run test:e2e:headless` with the focused spec selection. Keep artifacts in `./tmp`, scripts in `./playwright_scripts`, syntax-check altered JavaScript, and compile generated CSS whenever SCSS changes. Do not restart the user's server without permission.

Planning validation is limited to documentation/source inspection and local link/fence checks. Runtime behavior, migrations, UI and tests remain implementation work.
