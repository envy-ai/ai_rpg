# Per-prompt base-context projection audit — 2026-11-16

This follow-up audits the earlier [turn-flow audit](turn_prompt_flow_audit_2026-11-16.md) and conversational prompt outline against current source. Its question is narrower: **which accepted outputs actually change the rendered ordinary base, and in what form?** Persistence, a JavaScript context property, raw response XML, a task suffix and shared rendered text are distinct.

This is a static source audit, not a live-turn trace. No game implementation, configuration, save or service was changed; no model requests or game tests were run. This report and the documentation index are audit artifacts. The existing FigCraft graph was not changed by this follow-up.

## Meaning of base context and timing

Here **shared base** means text before `[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]` in `prompts/base-context.xml.njk:1021`, including the system prompt, `<gameState>`, later guidance and `<currentConditions>`. The selected task include, `<taskLocation>`, reference schemas and `<supplementalPromptHistory>` follow that boundary. Some caller-injected receipts are physically before the boundary even though they are not universally supplied by the builder.

Rows below describe a **later fresh build/render after successful commit**. Already-rendered requests and retained conversations do not update retroactively. Helpers can reuse older prepared context. Background jobs must finish and commit before a later build can show their results. Only `allNpcs` and `worldOutline` already have a general per-turn snapshot; other ordinary base fields are rebuilt. An active turn key delays index changes until the next key/reset.

A differing `locationOverride` already keeps the actual player's scene in shared context. The task's differing scene is emitted after the boundary. This corrects a claim in the old helper audit that a remote override necessarily changes the early shared actor cohort. The shared property/favor context also remains player-scoped; a remote task needs its own appropriate extra facts.

## Corrections and unexpected projection gaps

1. **Raw actor mechanics are not generally shared fields.** Actor HP/maxHP tags are commented out. Actor level/XP, attribute values/priorities, numeric skill ranks, numeric need balances/maxima, and skill-point budgets do not render. Skills are only names with rank greater than 1. Needs are configured current-threshold sentences, not balances. A change within one need tier or from skill rank 4 to 5 can leave those fields unchanged. Historical prose/notices may mention numbers, but are not complete current mechanical records.
2. **The ordinary player technique list is skipped.** The template's repertoire macro requires `character.id`; native `currentPlayerContext` does not contain `id`. Party and present NPC records do have IDs and can render their technique summaries. This is a native ordinary-builder gap, not a statement about every custom caller.
3. **Plot analysis is supplied but normally not rendered.** The template also requires `plotAnalysisHasContent`; the native builder never sets it. A repository-wide runtime JS/NJK search found the condition but no assignment. A custom caller could supply it. Plot summary and plot expander, in contrast, do render in dedicated tags despite their history-exclusion metadata.
4. **Saved exit durations do not currently reach ordinary exits.** The exit mapper omits `travelTimeMinutes`; the template defaults that missing value to `0 minutes`. Real durations can still reach task-specific travel contexts.
5. **Faction and quest records are partial.** Global factions omit directed relations/reputation tiers; player/NPC records omit faction standings/membership. Pending quest offers have no shared catalogue. Incomplete accepted quests omit paused state, IDs and most reward-fulfillment bookkeeping; completed quests leave the current list.
6. **Actor and item scope matters.** Remote actors are not full profiles. Compact item lists omit much of the authored mechanics; global item-family definitions are not a base catalogue. Pending container-generation seeds are not projected, so an unmaterialized seeded container can look empty.
7. **Caching-mode omission override has a limit.** The template ignores inventory/ability omission flags under caching, but builder-level omissions already empty the arrays. Restoring enclosing tags does not restore their content. Render-time-only flags behave differently.

These are findings, not fixes. An updates buffer that adds all raw saved mechanics would introduce information the ordinary base does not currently contain; that is a separate design choice.

## Projection key

| Key | Actual shared representation and important limits |
| --- | --- |
| **H — history** | Eligible committed text through `<olderStoryHistory>` / `<recentStoryHistory>`, with speaker/location/time/absence annotations and configured raw, line-summary or scene-summary windows. Not raw prompt logs/XML/tool dumps. System, ephemeral and diagnostic rows are excluded. Dedicated status/level notices are recent-only. Hidden notes can appear in retained raw history as `[Hidden from Player]`, but hidden rows are skipped by older summary fallback and scene-summary assembly. No guarantee a particular old note survives. |
| **A — actor** | `<player>`, `<playerParty><member>`, or `<currentLocation><npcs><npc>` according to actual scope. Name/description/class/race; statuses; qualifying skill names; abilities; inventory; needs; relationships. NPC/party additionally have IDs, death/hidden flags, disposition labels, personality/goals/AI notes and selected important memories. Player lacks several of those fields. HP/level/attributes/numeric balances omitted as above. NPC resistance/vulnerability tags are normally blank because the mapper does not populate them. |
| **T — techniques/abilities** | Abilities: current-save name, ability level and short description (full-description fallback). Party/present NPC techniques: name, stored short description and canonical ID only where ambiguity requires it. No full technique costs/checks/effects, discipline catalogue, revision pins or initialization receipts. Ordinary player technique omission applies. Pending ability options/attachment drafts absent. |
| **I — item/holder** | Player/party/present NPC inventories, local items/itemsInScene, scenery and recursively materialized contents. Current-save v3 portable lists are compact Markdown with name, rarity, absolute level, quantities, exact member IDs/counts, short descriptions, recorded values, equipped/charge/ammo/module/container state. Full mode additionally projects mapped mechanics/family IDs; compact mode omits ordinary effect/bonus/grant/mod payloads, weight/properties/family IDs and many flags. Scenery uses a separate narrower template branch. No remote-holder inventory or global family registry. |
| **S — current scene** | `<currentRegion>` name/description, conditional secrets, member-location names and connected-region names. `<currentLocation>` name/description/statuses, exit identity/direction/destination-name/description/hidden/vehicle fields, local actors/items/scenery. No general numeric difficulty/level, controlling faction, spawn settings, complete route graph or raw stub data. Exit-time mapper gap applies. |
| **W — world indexes** | `<allNpcs>` has name plus first sentence of short/full description, not IDs or full profiles. `<worldOutline>` has region/location short labels and per-location `Characters: ...` names. Both are frozen per turn key, including location membership, renames and short descriptions. They are not a full graph, faction-membership map or catalogue of stats/secrets/inventories. |
| **Q — ordinary quests** | `<player><quests>` has incomplete accepted quests: names/descriptions/levels/rewardXp/secretNotes/objective completed+optional+ordinal+description, selected reward-benefit fields, reward notes and giver. Paused incomplete quests remain but lack a paused marker. Completed quests disappear. No pending-offer catalogue, canonical quest/objective IDs, full rewards or fulfillment journals. Quest capacity is separate. |
| **M — main quest** | `<mainQuest>`: title, premise, current-stage objective/exit condition, hidden direction, hooks, role keys/names, established facts, pressure text and prominence. Enabled active story only; omitted from `main-quest-*` prompts. No full hidden truth, future stages/endings, bound role IDs, pressure deadlines or full stage history. |
| **F — factions/plans** | `<factions>` identity, descriptions, tags, goals and home-region name. Saved faction plans are a Markdown digest of role/plan/next steps/awareness constraints, explicitly future intentions. No structured directed ties, assets/violence, tier definitions or numeric actor standings. |
| **R — ownership/favors** | `<characterPropertyAndIndividualServices>`: relevant direct property owners, living recipients, individual entitlements and known provider definitions. `<repeatableFavors>`: eligible provider-qualified service IDs/names/short descriptions/status. Not all-world ownership or every locked/remote service. Current operation-context ownership/grant receipts can also render; active `favorActivation` requires explicit caller injection. |
| **C — conditions** | `<currentConditions>` world time/date/segment/season/holiday/light/weather; current represented vehicle name/description/trip flags/destination/pending-destination/remaining time; duplicated living NPC/party need sentences. No general pending scheduled-event/vehicle registry, complete vehicle routes or exact actor needs. |

## Main turn, extraction and execution

| Prompt / named stage | In shared base? | How; what does not enter automatically |
| --- | --- | --- |
| `player_action` | **H + affected fields** | Final stored passage enters H; committed tool/check/technique/movement effects affect A/T/I/S/Q/R/C only to the extent those projections expose them. Drafts, plans and complete roll/cost receipts are not general shared fields. `committedTechniqueResults` / feedback can render before the boundary only when the caller supplies them. |
| `creative_mode_action` | **H + affected fields** | Same distinction for accepted prose and actual permitted tool/Events changes; no automatic dump of its complete response or mechanics. |
| `question` | **H when stored/eligible** | Answer text, not an independent state snapshot. Common due work may separately change projected state; that is not an effect of the answer itself. |
| `generic_prompt` | **Conditional H + tool effects** | Normal `@` eligible history; `@@` rows carry history exclusion; `@@@` rows are not stored. Actual tool effects still project normally. All-entry task supplements are after the boundary and are not a new shared history block. |
| `generic_prompt_nocontext` | **No ordinary result history/state** | Its stored request/answer are marked excluded from base history; no tools. Separate common response-time work can still change shared fields. |
| `event_checks` main extraction | **Committed effects only, plus eligible H** | Proposals become ordered native mutations only after event/need validation. Resulting fields follow A/I/S/Q/M/R/C/mysteries/trackers; authored-but-unapplied XML and raw result objects do not render. Mechanical summaries enter H only if stored and eligible. |
| `event_checks` technique-reference selection / TinyBrain `technique_selection` | **No** | Chosen canonical details are task/continuation reference material, not learned techniques or performed actions. |
| `need_bar_event_checks` | **Partial A/C** | Changed threshold sentences and applicable need-status condition/mechanics. Exact balances/capacities are not ordinary shared fields. Same-threshold changes can leave shared text identical. |
| `housekeeping` | **Projected committed changes** | Relationship labels, tracker lines, supported actor/scene/quest changes, etc. Its diagnostic tracker/relationship history rows are excluded. Its current-turn pending offers and merged work history are task suffixes, not ordinary base fields. |
| `while_you_were_away` | **S/A/I/C + conditional H** | Actual direct arrivals/departures/item/need changes project by current scope; private return summary can appear as hidden raw history and public return prose as ordinary H. Absence snapshots/last-seen arrays/selection reasoning remain task inputs. |
| `scheduled_event_resolution` | **Effects + conditional H; no queue** | Successful tool mutations project normally. Happened summaries may enter hidden raw H and public prose enters H where produced. Skipped state/pending or resolved scheduler records have no shared queue block. |
| `next_npc_list` | **No** | Selection/order is conversation/task control only. Later actual NPC actions are separate. |
| `npc_plausibility` | **No independent field** | Intended action is task-local. Only actual later consequences or stored final prose reach shared state/H. |
| `technique_intent` | **No for selection; partial for effects** | Chosen attempt stays task-local. If its executor commits learning/execution, T and relevant resulting fields may change; full definitions/ratings/receipts do not appear globally. |
| `attack_precheck` | **No** | Preparatory attack decision/references only. |
| `attack_check` | **Partial effects / H** | Native applied statuses/death flags and stored final narrative/event evidence can appear. Raw HP values/roll numbers do not become ordinary current-stat fields merely because this prompt ran. |
| `technique_damage_effectiveness` | **No independent field** | Ratings remain attempt/receipt/continuation facts. Actual later effects follow their projected state paths. |
| `npc_action` | **H + affected fields** | Published NPC prose and applied Events/tools. Updated remote full profiles and omitted mechanics are not automatically added. |
| `random_event` | **H + affected fields** | Stored final event prose and native consequences. Chosen/remaining seeds and planning answers stay task/native control data. |
| `random_event_seed_location` | **No** | Saved location random-event seed catalogue is not in S or W. |
| `random_event_seed_region` | **No** | Saved regional seed catalogue is likewise absent. |

## World and character creation

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `location_generation` | **S if current; W later otherwise** | Current scene uses full location description and mapped exits/statuses/populated entities. Remote target full facts are in `<taskLocation>`/generation continuation after the boundary. W uses only short labels/character names and waits for index refresh. Difficulty/control/spawn/raw stub metadata omitted. |
| `region_generation` | **S if current; W later otherwise** | Current region description, names and enabled secrets; relevant weather in C. Full regional mechanics, status effects, difficulty offsets, faction/control and future location details do not render wholesale. |
| `region_stub_locations` | **Partial S/W** | Committed region/member/doorway data can affect region names, local exits and later W. Full stub/entrance proposal remains task/saved data. |
| `region_level_offset` | **No direct numeric field** | No ordinary regional base/average/relative level. Indirect resulting item levels may appear in I; actor numeric levels still do not render. |
| `region_secrets` | **Conditional S** | `<currentRegion><secrets>` only for the relevant current region and `regions.secrets_enabled === true`. Remote full secrets remain task-specific; not a public discovery. |
| `existing_region_exit` | **No selection; partial consequences** | A committed local link can change current exit fields. Candidate roster/selected-index rationale and full remote graph do not render globally. |
| `region_arrival_selection` | **No selection; partial consequences** | Actual linked destination/move changes S/C and eventually W. Choice details are task-only. |
| `region_entrance_selection` | **No selection; partial consequences** | Same scoped entrance/link/scene consequences; no shared entrance-choice catalogue. |
| `set_travel_times` | **Normally not correctly** | Saved minutes exist, but the ordinary exit mapper fails to supply the template field and shared exits render `0 minutes`. Task travel facts can carry actual time independently. |
| `npc_generation_single` | **Scoped A/T/I; W later** | Actual present NPCs/party receive their limited character record. Remote actors receive only frozen index name/first-sentence description and location-name placement. Generated XML is not automatically shared history. |
| `location_npc_generation` | **Same per committed actor** | Remote population does not replace the player's shared scene. Explicit task scene/profile continuation carries the richer target data. |
| `region_npc_generation` | **Same per committed actor** | Region association does not expose every remote NPC profile/mechanical sheet in shared base. |
| `hostile_presence` | **Scoped A/T/I + W later** | Spawned local NPC records/hidden/death fields and initialization projections. Native hostility/faction membership/deficit/danger rolls are not independent ordinary actor fields. |
| `npc_progression_assignments` — priority phase | **No direct fields** | Attribute/skill priority lists and numeric attributes do not render. Consequences matter only where they alter another projected field. |
| `npc_progression_assignments` — skill allocation | **Partial A** | Only resulting skill names with rank >1. Exact ranks/points/budgets/priorities absent. A 4→5 rank increase can leave the base unchanged. |
| `npc_ability_assignments` | **Scoped T after application** | Applied ability summaries for player/party/present NPC, not remote full repertoires or raw ability-generation XML. |
| `npc_alias_assignments` | **No alias list** | Aliases affect resolvers/task lookups but do not have an ordinary shared field. |
| `npc_name_regen` | **Scoped name; W later** | Final canonical displayed name changes relevant A; frozen W may retain its old/absent name for the turn. Repair reasoning/alias rewiring absent. |
| `npc_name_regen_duplicate` | **Same** | No separate shared duplicate-resolution transcript. |
| `alter_npc` | **Only modified projected A/T/I fields** | Text/personality/goals/relationships/needs/abilities/status summaries/inventory can change. HP, numeric stats, level, aliases, full attachment/status recipes and faction membership remain omitted. |
| `alter_location` | **Scoped S; W later** | Current scene mapped description/exits/statuses/items/etc. Remote full changes remain task-local unless relevant short labels change W after refresh. Image invalidation is not a shared textual fact. |

## Items, equipment and character progression

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `inventory_generation_<actor>` — roster/expansion | **I after commit** | Only actual records in rendered holders. Approved roster/detached candidates are not inventory. Remote NPC inventory is not globally listed. |
| `thing_generation_<label>` | **Scoped I/S after commit** | Final surviving stack IDs/counts/description/value/placement, rather than simply requested names or complete response XML. |
| `location_things_generation` | **Local I/S; remote task-only** | Actual local portable/scenery lists; remote target details can be shown after the boundary. W has no per-location object catalogue. |
| `thing_generator_contents_<container>` | **Recursive I after materialization** | Actual contents only where the parent container/holder renders. Pending seeds/unresolved generation status are omitted; an unmaterialized seeded container can look empty. |
| `item_family_generation` / `item-family-v3` | **No global family catalogue; partial I** | Authored family/tier only shows through committed instantiated items. Compact lists omit detailed effects/bonuses/grants/recipe/raw scaling; uninstantiated rarity extensions may leave base unchanged. |
| `item_alteration_plan_v3` | **No for the decision itself** | Final committed selected-quantity/tier/level/design changes affect I. A plan is not a separate shared field. |
| `item_alteration_family_extension_v3` | **Only instantiated I** | Missing tier definition alone is not shared. Full/compact item rules govern any resulting instance. |
| `item_modification_v3` | **Partial I after commit** | New identity/tier/description/state usually visible; mechanics-only changes can be invisible in compact mode. |
| `alter_thing` | **Scoped I/S** | Final mapped Thing/scenery fields; neither arbitrary metadata nor every authored mechanic is dumped. |
| `separate_thing` | **Scoped I after commit** | Resulting source/output quantities, IDs, holders and merges. The separation allocation/recipe itself stays task/operation data. |
| `thing_name_regen` | **Scoped I** | Final displayed item/scenery name, not a global item-name registry or repair transcript. |
| `equip_best` | **Equipped I + derived A/T** | Equipped-slot annotations and effective status/known-technique summaries where applicable. Exact gear bonus totals/raw attributes/HP are not independent shared fields. |
| `status_effect_generate` | **No for a definition; partial when attached** | Active actor/location statuses render name/description/duration. Only need-level statuses add their structured numeric conditional mechanics. Full-mode items have additional mapped effect data. No global status-definition catalogue. |
| `player_ability_options` | **No pending options** | Draft cards/attachment previews do not enter current abilities. Later applied choice changes T and effective statuses. |
| `levelup_abilities` | **Scoped T/A, not raw level/stats** | Accepted applied new abilities/statuses/grants; qualifying skill names may change. Current actor level/XP/attribute numbers/point allocations remain absent; eligible recent level notices are historical H only. |
| `ability_attachments` — reference selection | **No** | Read-only selected canonical techniques/revisions remain task/continuation facts. |
| `ability_attachments` — authoring | **Partial after application** | Effective status descriptions/durations and party/local NPC granted technique summaries. Pending previews/full recipe/revision pins absent; player repertoire gap applies. |
| `starting_techniques` | **Partial T after final batch commit** | Party/present NPC name/short-description repertoires, optional ambiguous IDs. No global disciplines/definitions/full costs/effects/initialization receipts; remote repertoires absent; ordinary player list currently skipped. |

## Quests, factions, ownership and favors

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `quest_generate` | **Q only once installed** | Ordinary new candidates are pending offers and absent from shared Q/history; system offer cards are excluded. Acceptance attaches Q. Main-quest stage quests attach directly; same-name existing quest may update. Pending-offer details are explicitly supplied only to relevant tasks such as housekeeping. |
| `quest_check` | **Q after application, not raw findings** | Applied partial objective completion changes objective booleans; completed quests disappear. Paused incomplete quests remain without a paused label. Complete checker XML/reasons/short summaries are not automatically shared state. |
| `quest_reward_prose` | **H; reward effects elsewhere** | Published reward prose in H. Actual currency/items/party/ownership/favors change their own projections. No complete shared reward journal, pending delivery ledger or numeric faction-standing field. |
| `main_quest_generate` | **M after active commit** | Compact current-stage guidance only, not full hidden truth/future stages/endings. |
| `main_quest_stage` | **M + attached Q + stored H** | Current objective/direction/hooks plus incomplete stage quest; stored stage prose enters H. Full stage linkage, seed/reward proposal and future plan remain task/saved state. |
| `main_quest_check` | **M/Q after native updates** | Current stage, established facts, bound role names, pressure text and prominence; stage advancement can replace Q. Full replan/evidence/deadlines/endings not shared. M is omitted from main-quest prompts themselves; their full GM state is after the boundary. |
| `main_quest_wrapup` | **H and disappearance of M** | Stored conclusion enters H; completed active storyline no longer has the ordinary M block. No full private ending/outcome journal. |
| `faction_generation` | **Partial F after commit** | Canonical identity/descriptions/tags/goals/home-region name. Full assets, violence, directed ties, tiers and artwork omitted. |
| `faction_relationship_generation` | **No structured faction edges** | May influence later native consequences/descriptive facts, but no ordinary relationship matrix in F. Full directed ties are explicit faction-authoring/maintenance inputs. |
| `faction_reputation_generation` | **No tier definitions/standing values** | Can indirectly alter eligible R rows; numeric tiers/standing are not globally rendered. |
| `initial_faction_standings_generation` | **No direct standing field** | Saved actor standings may change R eligibility. This setup prompt is adjacent to normal turn flow. |
| `faction_housekeeping` | **F plans + compact new factions** | Saved Markdown role/plan/next steps/awareness digest and committed faction records. Worksheets/proposals, assets/ties and pending developments remain bounded maintenance input/transcript. Plans explicitly do not establish accomplished events. |
| `faction_favors_backfill` | **Eligible R only** | Newly saved service definitions can add compact unlocked service rows. Locked definitions/full tier/perk/effect catalogues are not global F fields. |
| `faction_favor_regeneration` | **Eligible R only** | Updated visible service name/short description/status; full faction favor mechanics stay specific to activation/authoring unless another projection supplies them. |
| `individual_favor_regeneration` | **Relevant R** | Current entitlements/relevant provider definitions have richer descriptions, presence, cooldown, target/effect fields; unrelated remote providers remain absent. Provider-directory rows omit targetPrompt even though entitlement rows include it. |
| Ownership / individual service grant operations inside supported prompts | **Relevant R + current-context receipts** | Current local/containing-region/pending-doorway property owners and current player's entitlements. Operation-scoped ownership/grant receipts render when available; not every saved operation or property worldwide. |
| Favor activation associated with a turn | **Caller-injected block + projected effects** | Foreground caller supplies `<favorActivation>` with exact service/target/already-applied receipts/reaction. Builder does not attach that activation to every later request. Native cooldown/contents/need/travel consequences affect R/I/A/C/S within their projection limits. |

## Continuity, history, formatting and adjacent prompts

| Prompt / named stage | In shared base? | How; limits |
| --- | --- | --- |
| `mystery_thread_check` | **Active mystery projection after commit** | Changed active thread status/summary/constraints/boxes and capacity; resolved threads leave the active list. |
| `mystery_box_update` | **Conditional active mystery projection** | Attached unresolved boxes' ID/name/keys/text under capped active threads. Standalone/unattached boxes and complete hidden planning transcripts are not universally rendered. |
| `mystery_box_cleanup` | **Removal/resolution/capacity changes** | Resolved boxes disappear, active/capacity state recomputes. Unbounded cleanup candidates are task-only. |
| `offscreen_npc_activity_daily`, `offscreen_npc_activity_weekly` | **Hidden raw H + actual scoped movement** | Stored activity summary may appear with hidden label; actual moved actor affects local cohort and W only at its next refresh. Remote full actor state absent. A report's claimed `[Moved]` is not proof movement committed: per-actor movement errors can be caught before report storage. |
| `npc_memories_<actor>` | **Selected local/party memories + A** | Only selected important-memory strings, goals and disposition labels for projected actors, not complete remote memory stores/raw XML. New canonical memory may not be chosen. |
| `choose_important_memories` | **Yes, projection change only** | Changes which existing memory strings later builds render. Does not change canonical memories and does not retroactively alter an already-rendered request. |
| `supplemental_story_info` | **Hidden raw H** | Stored story notes, no dedicated shared story-notes block. Hidden summaries can drop from older summary/scene-summary projection. |
| `plot_summary` | **Yes: `<plotSummary>`** | Latest nonempty stored content/summary selected independently of ordinary history exclusion/windows. No self-prompt exclusion on this tag. |
| `plot_expander` | **Yes: `<plotExpander>`** | Same latest-text path. This is story guidance, not an enacted-world-event claim. |
| `plot_analysis` | **Normally no, current flag gap** | Builder supplies analysis, but unset `plotAnalysisHasContent` suppresses its ordinary tag. If explicitly enabled by a custom caller: thread/complication descriptions and focus/main-quest markers, not the whole saved object. |
| `tonal_scale_evaluation` | **Yes: `<tonalScaleEvaluation>`** | Latest metadata text plus “N turns ago”; omitted from tonal-scale-evaluation itself. Its diagnostic history row remains excluded. |
| `improvement_prompt` | **No** | Administrative suggestions are hard-excluded diagnostic history and have no dedicated base tag. |
| `summarize_batch` | **Yes: H representation** | Changes selected per-entry summaries according to summary mode/windows; does not add new events. |
| `scene_summarize` | **Yes: H representation** | Scene ranges/summary/details/quotes/time/absence annotations replace covered history. Hidden note rows are not ordinary scene-summary content. |
| `slop_remover` | **Final stored text only** | H changes only if cleaned prose is committed/replaces a stored passage. Editing draft/diagnostics are not additional shared facts. |
| `<original_label>_rerun` | **Final stored text/effects only** | Accepted replacement passage in H; no separate shared retry transcript. Already committed mechanics retain their own projection/receipt handling. |
| `player_action_interruption_rewrite` | **Final H + existing event consequences** | Updated stored player narrative includes interruption; original XML, timing breakdown and rewrite drafts stay task-only. |
| `short_description_<type>` | **Type/scope-dependent** | Compact item/ability text; local/party technique summary; global NPC first-sentence description; W region/location labels; faction shortDescription. It does not replace full local NPC/location/region descriptions. Frozen W delays its index effects. |
| `image_prompt_generation` | **No ordinary shared asset fields** | Image prompt text/IDs/files/variants are not rendered by ordinary actor/item/scene sections. |
| `scene_illustration_prompt` | **No ordinary shared asset fields** | User-triggered image instructions/artwork are not shared narrative facts by themselves. |
| `game_intro` | **Stored H + actual initialized projections** | Opening prose and actual setup consequences only. No raw generation transcript. |
| `craft_player_action` | **Stored H + committed I/A consequences** | Crafting narrative/results and actual rendered-holder changes, not complete crafting allocations/recipes. Adjacent operation scope. |
| `location_modify_player_action` | **Stored H + scoped S/I consequences** | Actual committed mapped changes; full modification task/plans absent. Adjacent operation scope. |
| `player_action_open_container` | **Stored H + materialized I** | Accepted opening passage and actual contents/holder state; pending seed plan not shared. Adjacent operation scope. |
| `story_authoring_decision` | **No for the decision itself** | Proposed protagonist action/choice remains mod task state. Submitted ordinary gameplay later contributes eligible action/prose/effects. Mod-authored base contributions, if enabled, are a separate explicit extension. |

## Shared fields without their own prompt

Tracker mutations render `<trackers>` lines with id/name/type/value/hidden/relative-lastUpdated/guidance/note; their diagnostic update entries are excluded from H. Time ticks/weather/vehicle arrivals/status expiry/actual movement/equipment callbacks/corpse cleanup can change the same projections without issuing a prompt. Scheduling a pending event, changing actor raw stats, or consuming a random seed need not change shared text at all.

Thus a future frozen-base buffer should distinguish (a) changed shared projected facts/guidance, (b) new eligible published or hidden evidence, (c) representation-only changes, and (d) necessary authoritative task facts that were never in the shared base. These sets are not interchangeable. Full raw mechanics, pending offers, catalogue definitions and scheduler queues should not be presumed existing base content merely because a downstream task needs them.

## Source anchors and review evidence

- `server.js:8250` builder, `:9201` player projection, `:9278–9383` local/party actors, `:10374–10441` returned context, `:10463–10502` player/shared scene versus task override, `:10857` preparation; full entity and task projections are separate.
- `server.js:1738–1892`, `:5039`, `:8606–8677`: world labels, all-character index and per-turn freeze.
- `prompts/base-context.xml.njk:2–20` need-status and technique macros; `:211–251` indexes/factions; `:259–550` region/location/actors/items; `:554–815` player/quests/party; `:826–919` plot/main quest/mysteries/trackers/favors/history/guidance; `:922–1011` conditions; `:1021–1071` boundary and task tail.
- `Player.js:6159–6193` need sentences; `:3722` incomplete quest getter; `ItemContextProjection.js` compact/full actual-holder formatter; `_includes/item-context-v3.njk` native dispatch.
- `api.js:4174–4200` task-only pending offers; `:11100–11290` excluded stored plot rows; `:11932–12008` hidden supplemental notes; `:29471` active favor injection; `:40430–40668` favor authoring/regeneration.
- `_includes/main-quest-block.njk`, `MainQuestService.buildBaseContextBlock`, `_includes/faction-housekeeping-plans.njk`, `_includes/character-property-favors-v2.njk`, `_includes/faction-favors-rewards-v2.njk`, `RewardPromptContext.js` specify the exact compact quest/faction/right/service fields.
- `base_context_history.js` hard diagnostic exclusions versus ordinary history policy; `server.js:9850`, `:9992` hidden summary omissions and `:10322–10356` dedicated latest plot scans.

Independent source-review notes retained in `tmp/base-projection-entities-audit.md`, `tmp/base-projection-quests-audit.md`, and `tmp/base-projection-continuity-audit.md`. The coordinator independently checked the missing player ID, unset plot-analysis flag, omitted exit minutes, pending-offer injection, item modes, current-scene override, and plot/history paths. No rendered live-model prompt or deployed-process behavior was claimed as newly measured.
