# Quest reward implementation

Status: **implemented and verified** against the shared companion and all five implementation plans. The [72-group acceptance record](quest_rewards_implementation_verification.md) maps the original requirements to current source and native assertions. No required implementation work remains.

## Delivered behavior

- [Technique learning and upgrades](quest_technique_rewards_implementation_plan.md): quest learning bypasses acquisition prerequisites, preserves use requirements, and atomically grants missing explicit discipline access. Already-known techniques keep their mechanics; upgrades grant one additional compatible increment with durable replay.
- [Faction favor rewards](quest_faction_favor_rewards_implementation_plan.md): repeatable quest access slots into existing favor availability and cooldowns without another reputation tier, changing standing, or activating the service at grant time.
- [Individual favors](individual_favors_implementation_plan.md): repeatable services from exact character providers, granted by quests, events or checked tools; guaranteed supplies, currency, needs restoration, healing and recharge/ammunition refill share native effect and receipt handling. Other services use permitted normal LLM events/tools.
- [Character ownership](character_location_region_ownership_implementation_plan.md): one direct player/NPC owner per location or region, independent of faction and containment. Checked gains/transfers/releases, source-ordered replay, pending-region/stub preservation, creation seeds, inspection, editor and map projections are integrated.
- [Large scenery rewards](quest_large_item_rewards_implementation_plan.md): detached functional scenery creates a durable delivery entitlement at completion. An inline card requires an explicit region/location delivery or confirmed decline before another gameplay action; unvisited and vehicle destinations follow the same live-directory eligibility rules.

## Shared integration

| Area | Authoritative implementation / documentation |
| --- | --- |
| Admission, continuation settlement, save and replacement | [GameplayMutationGate](../classes/GameplayMutationGate.md), [RewardGameplayRuntime](../classes/RewardGameplayRuntime.md), [RewardGameplayHttp](../classes/RewardGameplayHttp.md) |
| Exact identities and receipt-backed results | [RewardIdAllocator](../classes/RewardIdAllocator.md), [QuestRewardResults](../classes/QuestRewardResults.md), [QuestRewardStateGuard](../classes/QuestRewardStateGuard.md) |
| Private offers, safe editor round trips and decisions | [QuestConfirmationManager](../classes/QuestConfirmationManager.md), [QuestRewardPreview](../classes/QuestRewardPreview.md), [QuestRewardApi](../classes/QuestRewardApi.md) |
| Save preflight, historical IDs and hydration | [RewardStatePersistence](../classes/RewardStatePersistence.md), [Utils](../classes/Utils.md) |
| Checked tools, relevant XML context and event presentation | [RewardToolOperations](../classes/RewardToolOperations.md), [RewardPromptContext](../classes/RewardPromptContext.md), [RewardEventPresentation](../classes/RewardEventPresentation.md) |
| Native editor, delivery, profile and map UI | [QuestRewardEditor](../classes/QuestRewardEditor.md), [QuestRewardPresentation](../classes/QuestRewardPresentation.md), [CharacterPropertyUi](../classes/CharacterPropertyUi.md) |

Standard, TinyBrain and grouped event paths use the same strict domain codecs and accepted source identities. Domain receipts remain authoritative after partial failure, removal of access or later ownership changes. Public projections exclude prepared mechanics, source passages, private journals and accepted-command metadata. Typed history and detached candidates reserve IDs before hydration allocation; saved named/UUID identities remain intact.

Ordinary mutations, completion/retry, favor use, property changes, delivery decisions and snapshot capture share admission. Canonical input responses can resume their waiting parent, disconnected requests retain settlement, and old-generation work cannot commit after replacement. Cached delivery reconciliation avoids repeated whole-history scans. No new polling or always-on diagnostic audit was added.

## Final verification

- **300/300 affected non-browser tests passed**, including real domain transactions, native mixed quest completion/retry, exact event guards, all three event modes, checked tools/seeds, save/write/load/hydrate, actual Express HTTP admission, ownership promotion, functional modded scenery, rollback and replay. [Exact commands and coverage](../../tmp/reward-core-test-report.md); [final output](../../tmp/reward-frozen-final-tests.log).
- **10/10 browser tests passed** in the final single run of both current specs. They exercise the rendered shell, shared widgets, native modal/map/profile flows, searchable delivery controls at narrow width, stale responses, draft retention and explicit destructive/decline confirmations. [Browser report](../../tmp/reward-browser-test-report.md).
- **64 JavaScript files passed syntax checks** in the coordinator's final checks; native view rendering and embedded script checks also passed in the browser fixtures. Local links and code fences were checked for the reward/favor/ownership documentation.
- A fresh authoritative SCSS compilation matched the delivered `public/css/main.css`. [Build log](../../tmp/quest-rewards-final-scss.log). The required [generated UI mockup](../../tmp/reward-ui-mockups/quest-rewards-favors-mockup.png) preceded UI implementation.
- Final native appearance was inspected in the [quest editor](../../tmp/quest-native-reward-modal.png), [technique editor](../../tmp/quest-native-technique-modal.png), and [mobile pending delivery card](../../tmp/reward-delivery-pending-mobile.png). The earlier externally mounted fragment screenshot was a fixture artifact; native modal colors and bounds were verified separately.

All test commands used the required systemd 16 GB/no-swap wrapper, with user scope for browser runs. Browser API transport is mocked; service, persistence and HTTP fixtures execute native modules. No live model session or user's running-game journey is claimed. The running server was not restarted, no live save was loaded, and no git operations or manual log deletion were performed.

Broader knowledge/access/title/world-change rewards, finite favor debt/expiry, ownership inheritance/economy and general reward scripting remain outside these five plans, as originally specified.
