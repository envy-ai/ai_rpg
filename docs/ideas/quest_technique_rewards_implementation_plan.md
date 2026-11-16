# Quest Technique Rewards and Upgrades Implementation Plan

Status: implemented and verified. See the [progress ledger](quest_rewards_implementation_progress.md) and [acceptance record](quest_rewards_implementation_verification.md) for current source and verification evidence. The contracts below remain acceptance criteria.

## Shared prerequisites

Implement the [shared implementation contracts](quest_rewards_shared_implementation.md#shared-implementation-contracts) first: explicit gameplay/reward exclusion and runtime admission/drain ordering, exact sequential/full-title ID adapters, global favor identity validation where applicable, and one common `Quest.rewardBenefitResults` schema backed by authoritative domain receipts. Settlement tracking is not a mutex. Domain phases below depend on these contracts rather than introducing independent locks or result maps. Current delivery status is tracked in the [progress ledger](quest_rewards_implementation_progress.md); these contracts remain acceptance criteria.

## Goal and scope

Let a quest promise and deliver permanent learned techniques and personal technique upgrades through the existing typed reward-benefit pipeline. Awarding either benefit also establishes durable explicit access to its discipline if the player lacks that access. This must work for private disciplines without making them public, for saved pending offers, and after a partially successful reward attempt.

Reuse `Quest.rewardBenefits`, `QuestRewardBenefitRegistry`, `TechniqueService`, the shared technique XML authoring codec and balance compiler, existing quest confirmation/editor/completion UI, and the explicit pending-reward retry endpoint. A quest reward does not execute a technique, spend casting resources, advance time, consume a combat action, alter another actor, or revise the shared catalogue's existing mechanics.

## Existing contracts and concrete limitations

| Area | Existing behavior and consequence |
| --- | --- |
| Typed benefits | [Registry](../../QuestRewardBenefitRegistry.js:23) requires `normalize`, `validate`, `isSatisfied`, `apply`, and `summarize`; currently only party recruitment and `knowledge/route` are registered. Its [generic satisfied shortcut](../../QuestRewardBenefitRegistry.js:92) skips `apply`, so learned-state checks alone cannot implement receipt recovery. |
| Quest application | [Events](../../Events.js:6136) applies benefits before conventional rewards and immediately records each successful benefit ID. A later failure leaves rewards pending. Recorded benefits are summarized without being reapplied. [Quest](../classes/Quest.md) persists benefits and applied IDs in player saves. |
| Learning and discipline access | [TechniqueService.learn](../../TechniqueService.js:1289) supports staged novel definitions and trusted `establishDisciplineAccess`. It retains already learned personal mechanics. However, its discipline grant currently runs only for a newly learned entry: an already learned technique without explicit access needs a focused extension. Calling `grantDiscipline` separately would lose atomicity. |
| Acquisition policy | [Acquisition validation](../../TechniqueService.js:1239) separates discipline access, revision acquisition requirements, trainer/item checks and mechanics validation. Starting techniques have a broader initialization exception; trusted quest rewards need their own explicit acquisition bypass without changing ordinary learning. |
| Upgrades | [TechniqueService.improve](../../TechniqueService.js:1479) appends a personal revision with history. Automatic upgrades require meaningful unused evidence; managed upgrades use a saved-policy step rather than arbitrary mechanics. Quest completion needs a narrow authorization of its own, not fake training evidence or `origin: 'editor'`. |
| Managed component upgrades | [Balance compiler](../../TechniqueBalancePolicy.js:550) supports `stepId` and, for component recipes, `effectId`. The [receipt validator](../../TechniqueService.js:357) currently permits only `stepId`/`reason`, and the event adapter also needs auditing if reused. Fix this mismatch before enabling component reward upgrades. |
| Receipts and notifications | [Service operations](../../TechniqueService.js:1280) replay saved operations; [observer delivery](../../TechniqueService.js:46) happens after commit and can throw with `committedOperationId`. Learning publishes notices; `improve` currently returns a clone without publishing one. The undelivered-notice set is process-local, not a saved outbox. |
| Offers | [QuestConfirmationManager](../../QuestConfirmationManager.js:311) retains private candidates and makes public previews. Its benefit projection currently understands party/route data, so it would strip technique-specific fields. Acceptance/decline revisions must preserve the same prepared reward and identities. |
| XML | [Quest parsing](../../Events.js:19128) uses recursive tag searches, including physical reward `item` and quest name/description. Nested technique mechanics can reuse those tags; scope quest fields and collections to their actual parents before embedding candidates. |
| TinyBrain | [Family registry](../../TinyBrainPromptFamilies.js:3) has quest reward prose and main-quest generation families, but no separate side-quest generation family. TinyBrain extraction/tool paths still reach the shared `received_quest` generator. Do not assume an existing `quest-generate.tinybrain.njk`. |

The native service is sufficient for mechanics, history and most transaction behavior. Missing pieces are the quest-owned preparation/authorization boundary, combined access handling for all reward outcomes, strict receipt metadata/recovery, and reward authoring/presentation adapters. Existing quest reward summaries own presentation for these awards; no parallel technique catalogue, notification outbox or generic reward scripting engine is needed.

## Confirmed product semantics

The user confirmed the acquisition bypass, already-known handling and additional compatible increment below. These are implementation requirements, not claims about existing behavior.

1. **Permanent learning.** A learning reward pins a canonical technique and definition revision when offered. If only equipment/status access exists, the reward creates independent learned knowledge. If already learned, it preserves the complete personal revision, history and evidence, even when those differ from the offer's pinned base. It never resets or rebases the player's technique.
2. **Automatic explicit discipline access.** Both learning and upgrade rewards ensure one explicit `disciplineAccess` record, even if access was previously only public, qualification-based, or temporarily granted by an ability. If missing at first application, add it atomically with the benefit, including an already-learned outcome. Existing access and its provenance remain intact. A later revocation after the benefit commits is respected: retries do not grant access again.
3. **Confirmed acquisition bypass.** Trusted quest learning substitutes for discipline access and bypasses revision acquisition prerequisites, including acquisition-only level, class/race, trainer/item or other learning gates. It does not execute a technique. Preserve actor identity/eligibility for the award, valid definitions, schema, sources/references/resources and every use-time requirement; ordinary nonquest learning keeps its gates. Record actual quest/story provenance rather than fabricating a trainer/item teaching source. Preview reports genuine delivery blockers, not bypassed acquisition prerequisites. Already-learned outcomes retain mechanics/history and atomically add missing explicit discipline access.
4. **One promised managed increment.** An upgrade targets an already learned technique and a saved-policy `stepId`, plus `effectId` when necessary. Apply that same increment to the current compatible personal revision, not an old full revision captured at offer time. Normal intervening upgrades must be preserved. An independently acquired matching step does not satisfy this reward: the quest promises one additional increment, exactly once under its own receipt. Separate quests can award the same step separately.
5. **Compatibility, not permanent revision freezing.** Pin the saved policy digest, recipe kind/schema and selected component identity. A later compatible personal upgrade is allowed. A policy rebase, conversion to custom, deleted/changed target component, forgotten technique, or incompatible reset fails with the exact conflict and review guidance. Do not substitute another step or silently use a new policy. Validate that compilation changes the selected mechanic meaningfully; a no-op is not a successful upgrade.
6. **Custom upgrades are a separate explicit branch.** Support a prepared custom personal revision only against an exact base-mechanics fingerprint. Never install it over intervening changes. Its authoring must declare a supported mechanical improvement that the server can verify, rather than accepting any valid revision as an “upgrade.” Start with narrowly defined changes to existing effect magnitudes or fixed costs whose beneficial direction and constraints can be validated; retain unrelated checks, effects, costs and requirements. Reject unsupported semantic rewrites with instructions to choose a supported change or a managed step. Broader custom transformations are a product extension, not an unvalidated fallback. If the base changes, retain the pending reward and require explicit review/repreparation before application.
7. **No substitute rewards.** Do not automatically replace an already-known technique with XP/currency, learn a different technique, or upgrade a different component. Do not silently convert a learning reward into an upgrade. Duplicate rewards for the same technique within one quest are rejected initially; a future deliberate learn-then-upgrade chain needs an explicit contract rather than relying on array order.
8. **Independent benefit commits.** Each technique benefit is atomic, including its access record and receipt. As with existing benefits, the whole quest is not one transaction: an earlier successful benefit remains after a later reward fails. Completion prose describes immutable applied results and never triggers technique event extraction.

Confirmed requirements: trusted quest acquisition bypasses learning prerequisites; already-known learning retains personal mechanics and establishes missing discipline access; a managed upgrade awards one additional compatible increment. Custom changes remain restricted to verifiable improvements.

## Persisted reward contract

Register two explicit benefit types: `technique-learn` and `technique-upgrade`. Keep `knowledge/route` unchanged. All technique rewards have a stable server-assigned benefit `id`, `targetId` (canonical technique ID), `label`, optional `description`, and a versioned `prepared` payload. No model-supplied operation ID, actor ID, authorization flag, property path or tool name is accepted.

The internal saved shape is ordinary typed data, for example:

```js
{
  id: 'quest_reward_benefit_1', // shared integer allocator; preserved through editing/load
  type: 'technique-upgrade',
  targetId: 'technique_12',
  label: 'Stronger Ember Lance',
  description: 'Your practice strengthens its damaging component.',
  prepared: {
    version: 1,
    disciplineId: 'discipline_pyromancy',
    mode: 'managed-step',
    policyDigest: 'saved-policy-digest',
    recipeSchemaVersion: 2,
    recipeFingerprint: 'stable-recipe-and-component-identity',
    improvement: { stepId: 'power', effectId: 'effect_ember_damage' }
  }
}
```

`technique-learn.prepared` pins `definitionRevision` and its mechanics fingerprint. For a novel reward it additionally owns a detached canonical discipline/definition proposal, materialized and validated with the normal authoring policy before the offer is shown. An existing parent or semantic match is reused during preparation. Persist the materialized policy snapshot: future config reloads do not change promised mechanics. Do not ask the model to emit these fingerprints, versions, receipts or known identities.

The `custom-revision` upgrade branch stores its exact base fingerprint, typed supported-change declaration and fully validated target mechanics. The server assigns the next personal revision number at actual commit. A revision counter alone is not a comparison of strength or identity; never use `currentRevision >= promisedRevision` as satisfaction.

Keep prepared payloads private in offers. Public previews expose only safe display facts: technique/discipline names and IDs, learn/upgrade distinction, the promised change, automatic discipline access, and relevant eligibility/blocker text. They must also display detached novel techniques without querying a nonexistent installed catalogue entry.

## Ordered implementation phases

### 1. Preparation, normalization and immutable promises

- Add a focused `QuestTechniqueRewards.js` domain adapter with strict typed normalization, detached preparation, compatibility validation, stable request fingerprinting, safe previews and receipt-derived summaries. It composes `TechniqueService` and the registry; `Quest` remains a data model.
- Extract/reuse detached candidate materialization from the service's authoring/learning preparation. Do not call `learn`, starting initialization, `addDefinition`, or live catalogue mutation to prepare an offer. Use the shared explicit `IdGenerator.nextSequential` adapter for new technique/benefit IDs; new discipline IDs use exact `discipline_${IdGenerator.normalizeName(fullTitle)}` construction/registration and full-title reuse, never the truncated `next`/`nextNamed` path. Preserve existing saved IDs and references. Candidate retry reservations must be stable, and pending candidate IDs must be reserved again on hydration.
- Normalize the entire quest response and prepare every technique benefit before creating a confirmation or mutating an existing quest. A failed sibling candidate installs no catalogue records, access or learned entries. Freeze/clone prepared payloads at the native boundary and compare their canonical mechanical fingerprints before use.
- For novel targets, retain proposals in pending/accepted quest data until actual award. Installation at award must be in the service transaction. Reuse canonical identities during preparation; if a conflicting catalogue identity appears later, reject with a specific conflict rather than overwrite or silently retarget a promised ID.
- Extend `Quest` serialization/normalization, private confirmation candidates, preview projection, acceptance snapshots, same-name pending-offer reuse and decision revision handling. Reacceptance/save-load must not regenerate mechanics or reallocate IDs.
- Edits to an unapplied reward must explicitly prepare a new valid payload. Keep benefit IDs stable for unchanged entries and reject semantic retargeting after **either** an applied ID **or** a matching committed technique receipt exists. This covers the gap between service commit and quest bookkeeping. Apply this guard in API editing, generated existing-quest updates and generic field mutation; edits cannot clear receipts by clearing applied IDs or toggling `rewardClaimed`.

Exit criterion: an offered/saved promise has deterministic identities and mechanics, but has granted nothing.

### 2. Native quest authorization and atomic technique commit

- Add narrow server-owned service entry points for quest learning/upgrades, backed by the existing learn/improve transaction helpers. The adapter verifies the canonical current player's ownership, completed quest, exact persisted benefit and prepared fingerprint. The service receives validated quest authorization, not a caller-controlled XML/API boolean. The trusted quest entry point explicitly bypasses acquisition-only prerequisites while preserving use-time gates and source/reference/schema validation. Ordinary learning and evidence-based improvements keep their existing gates.
- Use provenance `kind: 'story'` with the canonical quest ID as `sourceId`, a grounded completion reason and server world time. Preserve actual existing provenance on already learned entries/access. No evidence is fabricated or consumed from unrelated training. Persist the quest/benefit authorization identity in the committed receipt so an evidence-free upgrade can be validated on hydration without widening ordinary improvement permissions.
- Extend combined learning/access commit to handle newly learned, already learned and upgrade outcomes. Snapshot and roll back learned entries, access, evidence/history and staged catalogue additions on a mutation failure. Prepare/validate receipts before mutable writes. An incomplete rollback propagates an aggregate error explicitly forbidding blind retries, following existing service behavior.
- Managed upgrades call `BalancePolicy.compilePersonalImprovement` on the current compatible learned entry. Preserve previous complete mechanics in history and append exactly one personal revision. Validate selected `effectId`, unchanged saved policy/recipe identity, referenced resources/formulas and a meaningful selected-mechanic change before commit.
- Implement custom upgrades only through the declared supported-change branch and exact-base guard above. Existing revision validation remains necessary but is not sufficient proof of improvement. Do not use catalogue revision or personal reset/rebalance APIs to deliver a reward.
- Extend strict receipt request validation for quest metadata and `improvement.effectId`; preserve old receipts without new fields. Keep the existing `learn`/`improve` receipt kinds unless a concrete validator limitation requires otherwise. Store the original immutable reward request separately from the actual before/after execution revision so replay compares intent, not newly computed current mechanics.
- Factor the existing native transaction helpers so the trusted quest entry points commit receipts without invoking the independent-learning observer. Quest completion already owns their visible summaries and prose. Keep ordinary learning, initial learning and their observer behavior unchanged; do not expose a notification-suppression flag to model XML, tools or public APIs.

Exit criterion: each benefit commits access and its learned/personal state together, or none of them; a retry can never apply a second increment.

### 3. Completion integration and recovery

Derive an unambiguous operation key from the tuple `(questId, benefitId, playerId)` using a server-owned canonical encoding, for example a namespaced encoded tuple. Never derive it from an array index, mutable quest label, turn ID or newly allocated retry ID. Store/validate the request fingerprint with the receipt; reuse with different intent is an explicit error.

Application order:

1. Seal that quest's revisable offer and resolve the canonical persisted benefit.
2. Look for its committed receipt **before** current acquisition/upgrade preconditions. Verify original quest, benefit, actor, target and fingerprint. A replay after ordinary progression, forgetting, access revocation or configuration change returns the original result; it does not regrant mechanics/access.
3. If absent, validate the prepared reward against current state and commit the service transaction once. An already learned outcome still records the quest operation and, if needed, commits discipline access atomically.
4. Record the quest applied-benefit ID and build the immutable result summary from that receipt. If bookkeeping fails after service commit, an explicit retry recovers the receipt and finishes bookkeeping without repeating mechanics.
5. Continue conventional rewards and existing claimed/presentation handling. A later error leaves earlier benefit receipts/applied IDs intact. A presentation failure after a completed award does not reset `rewardClaimed`.

Integrate with the five-operation registry without allowing its `isSatisfied` shortcut to skip the receipt protocol. Because generic registry application invokes `validate` first, the technique handler's validation must recognize a matching committed operation before checking current eligibility. Define technique `isSatisfied` as a completed matching operation, not mere possession. Its satisfied/summarize path returns the receipt's immutable result. Recorded applied IDs must summarize saved receipts without running eligibility checks or reapplying the benefit. Do not change party/route satisfaction semantics to accommodate techniques.

Use existing quest benefit results and completion summaries as the sole announcement owner for quest technique awards, with immutable before/after upgrade display data retained in their receipts. Reward prose remains presentation-only. Persisted receipts support completed quest details after reload; hydration does not replay announcements. Presentation/storage errors follow the existing quest error path and cannot regrant a technique or upgrade. Ordinary non-quest observer errors retain their current repair contract; no saved notification subsystem is added for this feature.

Return technique/catalogue/player refresh metadata through `questRewardBenefitResults` and existing completion/manual-completion/retry response adapters. Existing persistent error popups retain original stack/cause and identify the quest/benefit, offending path, problem and valid correction. A missing target or policy conflict must remain visible, not become a narrative note or silent success.

Exit criterion: lost quest bookkeeping and save/load recover through **Retry Pending Rewards** without repeat learning, upgrade or discipline grants; later presentation errors preserve committed rewards.

### 4. XML authoring and standard/TinyBrain parity

Extend the shared quest generator's `<rewards><benefits>` contract with explicit `<techniqueLearn>` and `<techniqueUpgrade>` entries. Learning uses the existing discipline-first codec:

```xml
<techniqueLearn>
  <label>Learn Ember Lance</label>
  <discipline>
    <disciplineId>discipline_pyromancy</disciplineId>
    <techniques><technique><techniqueId>technique_12</techniqueId></technique></techniques>
  </discipline>
</techniqueLearn>
<techniqueUpgrade>
  <techniqueId>technique_12</techniqueId>
  <label>Strengthen Ember Lance</label>
  <improvement><stepId>power</stepId><effectId>effect_ember_damage</effectId></improvement>
</techniqueUpgrade>
```

For novel learning, replace the reference with the shared nested `<candidate>` layout and, when needed, new discipline metadata. Do not invent a second mechanics schema or put JSON inside XML. Expose custom upgrades with an explicit mutually exclusive custom-change branch after its strict server validator exists; unsupported branches fail with supported alternatives.

- Supply the actor's learned technique IDs/current mechanics, saved available improvement steps/components, relevant public catalogue outline, formula/resource facts and discipline metadata through existing compact projections. Engine-resolved fields and operation IDs stay out of model output. A known reference supplies its exact ID rather than fabricated mechanics or evidence.
- Reuse `TechniqueXml`, shared candidate/discipline declarations and named schemas. Require exactly one learning child and enforce reference/candidate and managed/custom exclusivity. Optional scalar omission, empty/self-closing/whitespace normalization, explicit `0`/`false`, populated-value validation and object/list distinctions follow existing contracts.
- Convert quest parsing to direct-child traversal for affected quest/reward fields before accepting nested candidate XML. Reject unknown/duplicate/misplaced benefit children with contextual paths. Include regression candidates with nested `name`, `description`, `item` and resource structures to prove they cannot become quest text or physical rewards.
- Run detached domain preparation inside the existing response-validation/correction budget; return field-specific problem-and-fix feedback. All new prompt calls use `LLMClient.logPrompt()`, native cancellation/logging/retry infrastructure and default token limits, with no new `<maxTokens/>`.
- Preserve the current shared side-quest generation path for both standard and TinyBrain callers rather than adding a family merely for this feature. Update standard/TinyBrain event, housekeeping/tool and main-quest stage guidance where they propose quests so they can request technique rewards and avoid independently granting the same promised reward. Reward prose templates in both modes consume authoritative results only.
- If per-technique TinyBrain expansion becomes necessary, reuse the starting-technique roster/checkpoint parsing pattern with a quest-owned context, validate each checkpoint syntactically and semantically before acceptance, supply known roster/actor/parent fields locally, and commit no checkpoint independently. This is a deliberate future staging choice, not a second required generation pipeline.

Exit criterion: the same supported reward contracts work through all existing quest entry points in both response modes, including novel candidates and correction retries.

### 5. Existing UI, persistence and documentation

- Extend `/api/quests/reward-benefit-options` with authoritative learnable references, learned upgrade targets, saved-policy steps and component selectors. Keep exact IDs; never offer an equipment-only source as an already learned upgrade target. Existing pending choices remain displayed when current options change, with explicit blockers.
- Extend the existing quest editor in `views/index.njk`, its [ReaderRows/createField integration](../classes/QuestEditor.md), inline confirmation cards, active/completed quest cards and reward summary adapters. Show “Learn,” “Upgrade,” the discipline, promised change and automatic discipline access. Lock mechanically committed entries even when quest application bookkeeping is pending.
- Reuse shared technique display/editor components for details. Installed rewards can open the existing technique inspector/editor by exact ID; uninstalled novel previews use their detached prepared display data and must not accidentally invoke a live mutation route. Follow [TechniqueCatalogue](../classes/TechniquesPanel.md) request ordering and existing refresh events after newly installed definitions.
- Make labels accessible, preserve focus/keyboard behavior and use existing error/confirmation shells. Add SCSS only if existing styling cannot express the new rows, and compile corresponding CSS when changed. No separate reward dashboard or new modal shell is required.
- Use the single shared `Quest.rewardBenefitResults` normalizer for any common projection, retaining native technique receipts as authority. Save benefits/prepared candidates and application/result metadata through `Quest`/player saves and private `pendingQuestConfirmations.json`; save committed receipts/catalogue through `techniques.json` and access through `Player`. Audit `Utils` save/hydration ordering so detached candidates validate without being mistaken for missing installed active references.
- Legacy quests/offers without technique rewards keep their exact claimed state and behavior. Legacy receipts lack new optional quest fields and remain valid. No load-time authoring, retroactive discipline grants or inferred upgrades. Corrupt new prepared state/receipts fail clearly before installation rather than being dropped or treated as applied. Preserve existing IDs, policy snapshots and receipt history.
- Update `Quest.md`, `QuestRewardBenefitRegistry.md`, `TechniqueService.md`, `TechniqueEvents.md` if its adapter changes, `TechniqueXml.md`/schemas, `QuestConfirmationManager.md`, quest and serialization API docs, quest/technique UI docs, and `docs/README.md`. Update the broader [non-material rewards plan](quest_nonmaterial_rewards_plan.md) to identify the new registered types and remaining unsupported knowledge subtypes.

## Verification and acceptance

Use focused service/registry/parser tests followed by completion/API/save/UI integration. Reuse fixtures in `tests/technique_service.test.js`, `tests/technique_balance_policy.test.js`, `tests/technique_events.test.js`, `tests/quest_confirmation_persistence.test.js`, existing quest benefit/completion tests and quest editor/list UI tests. Add dedicated tests for the new adapter rather than duplicating implementation assertions.

Required cases:

- New known/novel learning despite unmet acquisition-only level/class/race/trainer/item prerequisites; use-time/source/reference/schema checks and ordinary nonquest gates preserved; existing/new/private/public discipline; temporary ability access; equipment-only technique; already learned upgraded/custom mechanics unchanged with missing explicit access added atomically; later revocation respected on retry.
- Shared exclusion handles simultaneous manual completion/retry/gameplay, nested completion and load replacement without duplicate rewards/deadlock; allocation preserves saved IDs, uses numeric new techniques, and distinguishes full discipline titles sharing their first three words.
- Failed access/learned-state writes and staged catalogue installation: full per-benefit rollback, original cause, no leaked definition/access/receipt; explicit incomplete-rollback failure.
- Managed power, efficiency and multi-component/status upgrades; exact `effectId`; invalid/ambiguous selector; unavailable policy step; no-op; no invented/consumed training evidence; ordinary learning/improvement gates unchanged.
- Intervening compatible upgrade retained; identical step from another source still permits this one additional reward; incompatible policy/rebase/component change rejected; custom base conflict never overwrites current mechanics; repeated quest retries never append another revision.
- Stable operation identities across save/load, accept/decline/reaccept, repeated completion extraction, reordered benefit lists and renamed labels/techniques. Changed intent under an existing operation key fails. Applied IDs and committed-but-unrecorded receipts both prevent retargeting.
- Service commit followed by quest-bookkeeping failure, repeated retry failure, eventual recovery and save/load without a second upgrade or announcement. Quest entry points use quest summaries without publishing independent-learning notices; ordinary non-quest observer behavior remains unchanged. Failure before commit yields no receipt. A receipt is replayed before now-stale acquisition conditions are consulted.
- Partial mixed rewards, later benefit/conventional/presentation failure, explicit retry, manual completion and `/quest_check`; authoritative summaries preserve the original upgrade result after later player progression. Existing party/route behavior remains correct.
- Pending novel offer save/load with no installed catalogue entry; acceptance and revision preserve its exact materialized promise; rejected/declined offers grant nothing; conflicting catalogue insertion is explicit; older saves load without model calls or retroactive changes.
- Strict nested XML reference/candidate/custom branches, optional empty scalars and explicit zero/false, duplicates/unknown fields, correction guidance and nested-tag isolation. Exercise standard/TinyBrain event/tool/housekeeping/main-quest routes and reward prose; no duplicated post-completion `techniqueChange` mutations.
- Browser behavior for offer preview, editor selectors/locks, completion/partial-error/retry, new catalogue refresh and technique detail access. Use existing UI fixtures plus a focused end-to-end reward journey; test keyboard and supported narrow layout where new rows affect presentation.

Run every command executing tests inside the required memory-limited systemd wrapper. For example, non-browser focused tests:

```bash
systemd-run --wait --collect --pipe \
  -p MemoryMax=16G -p MemorySwapMax=0 \
  -p "WorkingDirectory=$PWD" \
  node --test tests/quest.technique_rewards.test.js tests/technique_service.test.js
```

For the focused browser test, use the user scope:

```bash
systemd-run --user --scope -p MemoryMax=16G -p MemorySwapMax=0 \
  npm run test:e2e:headless -- tests/e2e/quest-technique-rewards.spec.js
```

Those new test filenames are proposed, not existing files. Store artifacts in `./tmp` and standalone Playwright scripts in `./playwright_scripts`. Syntax/lint-check changed JavaScript/templates as applicable. Server restart and live save mutation are not prerequisites for unit/fixture verification; request separate authorization if a later live test requires restarting the user's server, and never load a save during that restart.

Delivery is complete when accepted quests deliver the displayed learning/upgrade promise once, explicit discipline access commits with that promise, normal progression is preserved, all existing quest entry points and response modes support the contract, saved pending/partial states recover deterministically, and failures remain visible with actionable causes.
