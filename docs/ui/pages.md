# UI Pages and Routes

This page maps server-rendered routes to templates, shared page chrome, injected data, and page-local scripts/styles.

## Shared Head And Header

- Shared head tags live in `views/_includes/head-common.njk`: `charset`, viewport, `title`, favicon, `/css/main.css`, and the deferred `/js/pending-load.js` script.
- Top-level page templates (`index`, `new-game`, `config`, `settings`, `mods`, `lorebooks`, `debug`, `player-stats`) include `views/_includes/head-common.njk`.
- Top-level pages include `views/_includes/app-header.njk` for the shared app header. `views/_navigation.njk` is a compatibility shim that includes the same header partial.
- The brand container remains `180px` wide across tablet and desktop layouts instead of growing with the viewport; above the tablet breakpoint (`min-width: 901px`), the header reserves that same compact column and right-aligns the primary navigation and Play-page Save/Load actions in one wrapping control flow. It stays on one row when space permits and wraps based on the controls' actual width, keeping the game actions after Tools without overlap or clipping near medium desktop widths.
- At mobile widths (`max-width: 768px`), the Adventure location panel uses `10px` of inner padding so its primary content has more horizontal room without tightening nested cards or controls.
- At phone widths (`max-width: 540px`), the shared header is fixed to the viewport and collapses to the brand, one contextual Play-page game action, and an accessible Menu/Close toggle. The main page loses its outer horizontal gutters, preserves the body's vertical spacing, and uses 50px of container top padding for the fixed header. The expanded navigation overlays a dimmed page without changing document layout; outside click, Escape, or navigation closes it, and keyboard focus stays within the open menu.
- The Play page adds `/js/mobile-adventure-nav.js`. At `540px` and below it fixes the existing global icon bar below the header, adds keyboard-accessible Location/Chat/Player & Party navigation plus context-specific subtabs, measures the fixed stack to reserve content space, and moves the existing prompt-progress dock to a viewport-fixed root position. It restores that same dock node to the chat container when the viewport widens.
- The shared favicon target is `/assets/fluentui-emoji/crossed_swords_color_classic.svg`; on the Play page, active prompt progress temporarily replaces it with a canvas-rendered progress favicon and restores the static SVG when prompts clear.
- `public/js/pending-load.js` checks `GET /api/pending-load` on `DOMContentLoaded`. A pending load intent redirects non-play pages to `/?pendingLoad=1#tab-adventure`, posts `/api/load` with `fromPendingLoad: true`, clears the intent with `DELETE /api/pending-load` after a successful load, and reloads the play page at `/#tab-adventure`.
- That same existing read supplies the latest successful load's transient `loadWarningsId`/`loadWarnings` receipt, including startup CLI loads. After any pending redirect/load finishes, the destination page groups all warnings in the shared `PageFeedback.dialog('Save loaded with warnings', text)` popup. Backend messages include actor name/ID, saved Health/reference maximum and restored value/current maximum. The save has already loaded and gameplay continues; this is a warning rather than an Operation stopped error. Safe text, focus return and Escape use the native feedback dialog. A per-tab `sessionStorage` receipt ID suppresses repeats across reloads; a new successful load has a new ID. HTTP and realtime handlers do not separately display warnings, so manual saves, autosaves, rollback, debug loads and pending restart loads share one delivery owner without new polling.

## Main Chat Interface

- Route: `/`
- Template: `views/index.njk`
- Styles: `/css/main.css`, `/css/map.css`, plus mod styles from `ModLoader.getModClientStyles()`.
- Scripts:
  - Vendor/domain libraries: `/vendor/cytoscape.min.js`, `/vendor/layout-base.js`, `/vendor/cose-base.js`, `/vendor/cytoscape-fcose.js`, `/vendor/cytoscape-euler.js`, `/vendor/nunjucks.js`, `/vendor/markdown-it.min.js`, `/vendor/json-viewer.js`.
  - App scripts: `/js/cytoscape-convex-hull.js`, `/js/lightbox.js`, `/js/image-manager.js`, `/js/currency-utils.js`, `/js/formula-evaluator.js`, `/js/attribute-skill-allocator.js`, `/js/turn-state-diff-drawer.js`, `/js/chat.js`, `/js/map.js`, `/js/world-map.js`, `/js/relationship-graph.js`, `/js/player-stats.js`.
  - Mod client scripts from `ModLoader.getModClientScripts()`.
- Data injected by `server.js`:
  - `chatHistory`, `currentPage`, `gameLoaded`, `player`, `availableSkills`, `currentSetting`.
  - `pointPoolFormulas`, `rarityDefinitions`, `needBarDefinitions`, `checkMovePlausibility`, `baseWeaponDamage`, `clientMessageHistory`.
  - `saveMetadata`, `vehicleDebugEnabled`, `thingImageBadges`, `thingContextActions`, `thingEditFields`, `modScripts`, `modStyles`.
- Inline script responsibilities:
  - Tab switching (`initTabs`), map and relationship graph triggers, party/faction/quest panels, Story Tools history paging/editor panels, Story Tools search/filter/highlighting, Scene Summaries, and Mystery Boxes.
  - Story Tools also hosts the read-only [ItemCataloguePanel](../classes/ItemCataloguePanel.md), loaded by `/js/item-catalogue.js` using `_includes/item-catalogue.njk` and shared native effect/table/form styling.
  - Location display, location/stub edit modals, NPC/player/thing edit flows, crafting/salvage/harvest modals, save/load modals, and turn state UI wiring.
  - Region edit modal fields for name, description, short description, parent region, average level, controlling faction, shared vehicle info, and `Region Secrets`.
  - Region weather edit modal from location/map context menus; it edits `Region.weather` through `/api/regions/:id` with dynamic-weather, per-season weather groups, and weather-type name/description/frequency/duration fields.
  - Calendar edit modal from location/map context menus; it loads `/api/calendar`, renders the `calendarDefinition` as structured fields for year name, months, weekdays, seasons/time descriptions, and holidays, saves through `PUT /api/calendar`, and refreshes world-time/current-location display after save.
  - Set-last-seen modal from main-location and map context menus; it accepts the same exact-time or relative-duration text as `/set_last_seen` and dispatches through the shared slash-command client path.
  - Image rendering helpers (`renderEntityImage`), tooltip helpers, mod-provided thing image badges, mod-provided thing context actions, and mod-provided thing edit fields.
- Player/NPC "View" modals reuse shared allocation partials for attributes/skills. NPCs use read-only controls; players can spend points through `/api/player/update-stats` with negative pools blocked and positive pools confirmed. Unspent pools are computed server-side from submitted level/attributes/skills.
- Location and region edit forms share `views/_includes/vehicle-info-fields.njk` for vehicle editing (`isVehicle`, icon, destination picker, ETA, fixed-route destinations, and Vehicle Exit). Location edits also expose Local Weather (`generationHints.hasWeather`) and region relocation controls backed by `/api/locations/:id/relocate`.
- Ordinary location stubs use the region selector in stub mode and save `targetRegionId` through `/api/stubs/:id`; region-entry stubs hide that selector. Stub descriptions may be empty.
- Vehicle destination pickers preserve unresolved pending targets until a user clears or replaces them. Active destination and fixed-route destination lists support region-only unresolved targets for trips/routes into not-yet-generated regions.
- Client-side name rendering applies a `font-size: 0.75em` span when character/item/scenery names exceed 40 characters.
- Load Game handles `MOD_ENABLEMENT_MISMATCH` with the Save Mods Differ modal. Extra-active and missing-active mod groups are shown separately; choices apply the save's mod configuration, retry with the running mod set, or cancel.
- Saves with missing or false `npcAliasesGenerated` metadata prompt for alias generation through `/api/npcs/generate-aliases` before reload.
- The shared player/NPC edit modal includes aliases, resistances/vulnerabilities, and NPC-only need-bar applicability checkboxes submitted through `PUT /api/npcs/:id`.

## New Game

- Route: `/new-game`
- Template: `views/new-game.njk`
- Styles: `/css/main.css` plus page inline styles.
- Scripts: inline navigation guard/default-data setup, `/js/formula-evaluator.js`, `/js/attribute-skill-allocator.js`, `/js/new-game.js`.
- Data injected by `server.js`: `newGameDefaults`, `currentSetting`.
- A world profile is required for this form. When `currentSetting` is absent,
  a native disabled fieldset locks every New Game control, including Save/Load
  Form Settings and Start, before JavaScript runs. Notices above and below the
  controls link to **Worlds** (`/settings`) and direct the player to apply a
  world profile. Header and Back links remain usable. The client prevents
  submission and skips allocator, realtime, and saved-form initialization in
  this state. The guard uses the page's world context, not whether a game save
  is loaded; a reviewed Stories draft can supply its own world profile.
- The form includes player name/description, level, starting month/day, start time (`0`-`23`, default `9`), class/race selectors with custom entries, starting location generation instructions, starting currency, attributes, and skills.
- Starting month is a one-based calendar position. A stored world-profile calendar supplies its month names and exact day counts; profiles without a stored calendar show `Month 1` through `Month 12` until the calendar is generated. Changing months rebuilds the required day selector without silently coercing an invalid prior day.
- Starting month, day, and time initially use the active world profile's defaults. Legacy profiles without those fields use month `1`, day `1`, and `09:00`.
- Starting Location Generation Instructions use the multiline placeholder template for region name, summary, rooms/locations, and region exits.
- Skills come from the active world profile's `defaultExistingSkills`, sort alphabetically in the allocation list, and can be edited on the form.
- Attribute/skill allocation markup comes from `views/_includes/attribute-allocation.njk` and `views/_includes/skill-allocation.njk`. Formulas come from `config.formulas.character_creation`; formula errors display in the warning area and disable submit.
- Pools can go negative, but submission is disabled until overspending is resolved. Positive unspent pools trigger a confirmation prompt. Submitted payloads include level/attributes/skills; unspent values are derived server-side.
- Submitting posts `/api/new-game` with `keepalive: true` and immediately navigates to `/#tab-adventure`; websocket status updates drive the overlay spinner while the page is visible.
- Terminal startup prompt errors use the existing shared modeless failure viewer on either page. `prompt_failed` and forwarded `new_game:error`/HTTP envelopes share UUID deduplication. Reviewed setup keeps its awaited request and passes safe prompt details to PageFeedback; the ordinary fire-and-navigate flow is unchanged.
- `Save Form Settings` / `Load Form Settings` use `/api/new-game/settings/save`, `/api/new-game/settings/load`, and `/api/new-game/settings/saves`; saved profiles include `startMonth`, `startDay`, and `startTime`.
- Loading saved form settings matches attributes/skills by name, definition label, and abbreviation aliases. Current attributes/skills without a loaded match reset to defaults.
- The two settings actions open native themed dialogs outside the New Game form. Save captures one allocator-ready snapshot, shows a concise summary, and proposes the existing date/player/level name; blank names retain the server default. Timestamp prefixes still create distinct saves.
- Load lists every server-ordered entry, searches case-insensitively over full save name/player/profile, and requires a visible radio selection followed by the explicit Load action. Filtering out a selection clears it; selecting/searching/canceling never changes form values. Saved profile metadata is context and does not switch the active profile.
- List loading, empty library, no matches, retryable list failure, and retained save/load failure have separate persistent statuses. Closing during list fetching aborts/invalidates that opening. Save/load submission blocks dismissal and duplicate actions; original error stacks are shown through shared PageFeedback.
- Loaded settings validate calendar availability before mutation; failures during allocator application restore the previous form/allocator state and expose any rollback error. Reviewed `draftToken` pages keep both settings actions disabled while reading the draft, after success, and after failure.
- Ordinary form enable/disable operations leave the world-guard fieldset's
  state intact. A valid reviewed draft can enable Start while keeping its
  individual fields locked.

## System Configuration

- Route: `/config`
- Template: `views/config.njk`
- Styles: `/css/main.css`, `/css/config.css`.
- Scripts: `/js/config.js` plus inline helpers.
- Data injected by `server.js`: `config`, `modConfigs`, `modelOptions`, local-model discovery state, `savedMessage`, `errorMessage`, `configSaveTarget`, `gameConfigOverrideYaml`, and `gameLoaded`.
- The app header nav label is `System`; the page title is `System Configuration`. Add-model and workflow preset-name dialogs compose shared ModalStack dismissal/visibility. Model cancel restores the prior selection and model-selector focus; preset names resolve once through their owning workflow promise. Existing body locks remain and no new focus trap is added.
- Seven top-level tabs separate `Server`, `AI`, `Story Engine`, `Gameplay`, `Image Generation`, global `Image Prompts`, and `Current Game` concerns. The Server-through-Image-Prompts tabs remain one form, so the visible tab's explicit save button validates and submits the complete system configuration without losing values on hidden tabs.
- The AI tab groups Essentials, the selected Provider Connection, Local Model Lifecycle, Prompt Context, and Generation & Reliability into the same ordinary `config-section` containers used by the other tabs. Backend selection still controls which connection fields are visible: `openai_compatible` displays endpoint/API-key inputs, while Codex, Cline, and Kimi expose their respective bridge controls only when selected. Shared AI controls include model swap options and the global `ai.sysprompt_append` textarea.
- Image Generation has its own top-level tab containing the canonical Generate/Edit workflow editor. Its workflow, model, encoder, VAE, LoRA, sampling, generation-resolution, and preset controls reuse the same shared form-grid, form-group, button, section-container, and section-spacing primitives as the Story Engine page; the shared World Profiles editor uses those primitives too. Image Edit omits resolution fields because edit jobs preserve the source image dimensions. Searchable model/encoder/VAE/LoRA choice inputs are presentation-only and serialize solely through each editor's typed workflow JSON field, so they do not leak untyped widget keys into `/config`. Standard Flux Klein edits also expose a default-on Flux KV-cache checkbox, hidden for Qwen and custom workflows. Preset **Save As** uses a shared modal and accepts a bare name without `.yaml`; Load/Save/Save As persist through the config-independent `image-workflow-presets.yaml` store. The former legacy image-generation field collection is no longer rendered on this page.
- Image Prompts exposes the global character, location, item, and scenery `imagegen.image_prompt_instructions` values as full-width textareas with explicit string type hints. Its save button uses the same complete system form and active-target behavior. The panel explains that nonblank World Profile → Image Prompt Generation fields override these global fallbacks.
- The shared workflow editor removes optional LoRAs missing from a successfully loaded live ComfyUI list before form or preset saves; failed discovery preserves selections. World Profile loading dispatches workflow-field changes so the same editor refreshes and reconciles that profile's selections. See [standard_image_workflows.md](../standard_image_workflows.md#settings-application).
- World Profiles submit the shared editor's hidden generation/edit workflow JSON values as parsed objects, alongside exact boolean Use global settings values. Clearing the form retains checkbox and hidden boolean input values after native reset so a later create/edit still submits valid flags. Malformed or missing workflow values stop the save on the Image Workflows tab with a field-specific correction; an offline ComfyUI options request does not turn a valid saved workflow object into a string.
- LoRAs use a full-width add/remove table with each row's own numeric strength. The Add LoRA dropdown reuses the shared multi-term search; selected filenames are excluded from add choices. Config form validation delegates input/change events so correcting or removing dynamically added invalid strength rows restores save-button eligibility. Row/preset replacement explicitly notifies that validation boundary. Blank/invalid strengths also block preset writes; zero and negative values remain valid.
- Model, text encoder, text encoder type, VAE, sampler, and scheduler use the [shared native dropdown widget](../classes/SearchableSelect.md) with case-insensitive, space-separated substring filtering. All search terms must match, in any order; searching preserves the selection. Sampler, scheduler, and encoder-type options come from live ComfyUI node schemas. Blank encoder type preserves the workflow default; explicit types update supported standard/custom loader nodes.
- The Generate workflow list includes **Standard: MOSS Image** (`moss`), using core VAE loading/decoding with Flux 2 latents and supporting prompt-list batches. The same choice appears in World Profiles; existing saved model, LoRA, and sampling choices remain available when selecting the family.
- Directly below the top-level tab bar, the page displays the exact YAML file that system-form saves will modify. A session `/reload_config` override wins over the startup CLI override, which wins over root `config.yaml`. Image workflow preset controls always read and write the separate root `image-workflow-presets.yaml` store.
- For an OpenAI-compatible configuration with either a local startup script or a loopback endpoint, the AI model dropdown and mod model dropdowns contain only unique IDs returned by the running llama.cpp router's `/models` endpoint. The page displays discovery failures instead of silently using `model_swap_options`; remote and CLI configurations retain the editable configured list and Add Model flow.
- Gameplay Tuning includes Debug Tool Calls, Show Hidden Notes in Story Tools, and the compatibility prompt-check toggle for attack/skill checks.
- The `Current Game` tab exposes a fixed-width YAML textarea for the loaded game's runtime config override. Edits remain local and visibly marked unsaved until **Save Game Configuration** is pressed; that explicit action uses `PUT /api/game-config-override`, reloads merged config, and persists the raw YAML as `gameConfigOverride.yaml`. The editor is disabled until a game is loaded.
- Every successful system-form save first copies the exact previous selected target into the Git-ignored `config-backups/` directory. Preset replacement similarly backs up the standalone preset file. Backups retain comments and formatting; rewritten YAML continues through `js-yaml` and therefore does not retain comments.

## Mods

[ModManagerUi](../classes/ModManagerUi.md) composes native configured-enable checkboxes with shared collection/status ownership, preserving explicit save/refresh and restart semantics.

- Route: `/mods`
- Template: `views/mods.njk`
- Styles: `/css/main.css`, `/css/config.css`.
- Script: inline mod-manager script.
- Data injected by `server.js`: `modState` from `ModManager.buildModManagerState()`.
- The page lists discovered valid mods with configured enablement checkboxes, runtime active indicators, mod contents (`mod.js`, `defs`, or metadata only), and restart-required messaging.
- `Save Mod Selection` sends `PUT /api/mods/enabled`, writes `config.yaml`, refreshes the displayed mod state, and reports whether restart is required.
- `Refresh` fetches `GET /api/mods/manager` and rerenders the list.

## World Profiles

- Route: `/settings`
- Template: `views/settings.njk`
- Styles: `/css/main.css`, `/css/settings.css`.
- Script: inline settings CRUD/editor script.
- Data injected by `server.js`:
  - `currentPage`, `defaultExistingSkills`, `defaultExistingSkillsError`, `defaultFactionCountFallback`, `unifiedTonalScaleDefinition`, `unifiedTonalScaleError`, `attributeOptions`.
  - `modSettingFields` for ungrouped mod fields and `modSettingTabs` for tabbed mod fields.
- The app header nav label is `Worlds`; the page title is `World Profiles`. The API and internal ids use `settings`.
- Basics includes **Level up restores health**. It is on by default. Turn it off and update the profile to preserve the same HP percentage when characters gain levels.
- Character Options has a Technique Disciplines editor. Enter a name and description for each category and choose whether its discipline access is public. Applying a profile makes that list available to automatic technique generation. An empty list uses only public Miscellaneous for new techniques. Existing profiles can keep using their saved world disciplines through the legacy mode.
- The layout is master/detail: left world-profile library and right editor panel.
- The library panel includes search across name/theme/genre/tone/difficulty, sort controls, and selection-scoped `Edit`, `Apply`, `Clone`, and `Delete` actions.
- Editor tabs are `Basics`, `New Game Defaults`, `Tone Scale`, `Factions`, `Character Options`, `Prompt Guidance`, optional mod-owned tabs, `Calendar`, `Image Prompt Generation`, and `Image Prefixes`. The Image Prompt Generation fields are setting-scoped overrides for the global per-target prompt-writer instructions, while Image Prefixes are applied to final render prompts. The sticky action bar keeps `Clear`, `Create/Update`, and `Auto-Fill Blank Fields` reachable.
- Mod setting fields with registered tabs render in their own World Profiles tab. Ungrouped mod fields render in Prompt Guidance under `Mod Settings`. Registered select fields render as dropdowns, array/object fields serialize through the generic mod-settings payload, non-persisted `applyPreset` action fields require confirmation, and the bundled modules mod uses a custom row editor for its `slotTypes` array.
- Tone Scale renders axes from `defs/unified_tonal_scale.yaml`. Dropdowns include defined levels plus generated half-step midpoint choices; if any tonal axis is selected, every axis needs a numeric level. Optional comments save in `setting.unifiedTonalScale`.
- Factions includes `Number of Factions`, a settings-local faction editor, `Pre-Generate Factions` through `/api/settings/factions/generate`, and `Auto-Fill Selected` through `/api/settings/factions/fill-missing`.
- The default Starting Location Generation Instructions field mirrors the New Game multiline placeholder.
- New Game Defaults includes calendar-aware Default Start Month and Default Start Day selectors plus a Default Start Time hour (`0` through `23`). The selectors track the Calendar tab's month order and day counts; the saved values prefill New Game.
- Default Existing Skills is prefilled from `defs/default_skills.yaml` for blank profiles.
- Character Options includes required Hiding Attribute and Perception Attribute selects from defined attributes, plus optional Hiding Skill and Perception Skill selects populated from the Default Existing Skills textarea.
- Calendar stores optional `setting.calendarDefinition` data through a structured editor with year name, Months, Weekdays, Seasons, and Holidays. Season entries include separate image-ready Vegetation Description and Interior Description fields used by outdoor/sheltered and enclosed-interior seasonal edits. The in-game calendar modal exposes the same fields. It includes add/remove/reorder controls, dynamic month/day selectors, stale-reference validation, `/api/settings/calendar/generate`, `/api/settings/calendar/default`, and blank-state behavior for calendar generation during new-game setup. Its field schemas, row construction and draft traversal share the application-owned [CalendarEditor](../classes/CalendarEditor.md) with Play; Worlds retains its strict references, absent-definition policy and save ownership.
- Auto-Fill Blank Fields can append setting-specific skills when the skills list is empty or contains only baseline defaults. Its guidance/reference-image dialog uses shared ModalStack Escape/visibility ownership while retaining its existing no-scroll-lock policy, initial textarea focus, captured generate button and close-before-generation sequence.
- Prompt Guidance includes `Custom Slop Words`; single-word entries feed slop-word checks and multi-word entries feed configured ngram checks.
- Prompt Guidance also includes optional **NPC Naming Guidance**, using the shared full-width labeled textarea/help-text pattern and ordinary mouse/Tab access. It persists with the profile, supports blank-field XML autofill, and guides generated NPC names without changing explicitly supplied names.
- Editing a profile and changing its name creates a profile id for the new name while the original profile remains available.
- Deleting a profile removes in-memory and persisted copies; deleted profiles remain absent after page refresh.

## Lorebooks

- Route: `/lorebooks`
- Template: `views/lorebooks.njk`
- Styles: `/css/main.css`, `/css/lorebooks.css`.
- Script: `/js/lorebooks.js`.
- Data injected by `server.js`: `currentPage`. Lorebook data loads through `/api/lorebooks` calls.
- Upload/delete dialogs compose shared ModalStack root-backdrop/Escape dismissal and visibility, preserving their existing no-lock/no-trap and API outcome behavior. The page script is deferred so shared owner registration exists before initialization.

## Debug

- Route: `/debug`
- Template: `views/debug.njk`
- Styles: `/css/main.css` plus inline styles.
- Scripts: external `pretty-json-custom-element`, `/js/image-manager.js`, and [DebugUi](../classes/DebugUi.md) for owned dynamic image/save presentation; injected JSON console output remains in the template.
- Data injected by `api.js`: `player`, `playerStatus`, `playerJson`, `totalPlayers`, `currentPlayerId`, `allPlayers`, `allLocations`, `allSettings`, `currentSetting`, `gameWorld`, `gameWorldCounts`, `currentPage`.

## Player Stats Editor

- Route: `/player-stats`
- Template: `views/player-stats.njk`
- Styles: `/css/main.css`.
- Scripts: `/js/image-manager.js`, `/js/player-stats.js`.
- Data injected by `api.js`: `player`, `currentPage`, `availableSkills`, `defaultUnspentSkillPoints`.

## Shared Navigation

- Template partials: `views/_includes/app-header.njk` and `views/_includes/app-header-nav.njk`.
- Compatibility shim: `views/_navigation.njk`.
- Primary nav order is `Play`, `New Game`, `Worlds`, `Mods`, `Lorebooks`, `System`, followed by a native `Tools` disclosure containing `Debug` and `Player Stats`.
- The `Tools` disclosure starts open/active on Debug and Player Stats pages. Returning from phone to desktop closes the mobile menu without reopening Tools, so a page or user can keep the disclosure closed and page controls remain accessible.
- The chat page action cluster includes `Save` and `Load` buttons with stable ids `saveGameBtn` and `loadGameBtn`; `New Game` is primary navigation, not a chat action button.
- On the collapsed mobile Play header, the contextual action is `Load` when the server reports no loaded game and `Save` after a game is loaded. The expanded menu retains both stable Save and Load controls. `public/js/app-header.js` owns menu behavior and exposes `window.setAirpgGameLoaded(boolean)` for authoritative no-reload game-state transitions such as new-game readiness.
- `setAirpgGameLoaded` emits `airpg:game-state-changed` with `{ gameLoaded }`; the catalogue uses this native lifecycle notification to clear old game data and invalidate pending reads.

## Registered mod pages

`/mods/<mod>/pages/<path>` and optional stable story/node path segments render the generic `views/mod-page.njk` shell and mod-local content template. Enabled registrations provide optional top-level navigation labels on all shared headers, including no-game pages. Explicit declared scripts/styles load with shared theme/header/shortcuts and PageFeedbackController. Play retains its existing realtime/progress owner. Story Authoring registers Stories at `/mods/story-authoring/pages/stories`; editor details remain in the mod's UI documentation.

`/new-game?draftToken=<mod>:<UUID>` renders reviewed profile/form data through a side-effect-free provider read. Fields are locked to the concrete reviewed draft; revising returns to the originating editor. Explicit Start posts draftToken, awaits canonical setup, and surfaces original errors/receipts instead of redirecting after a failed reviewed setup. Rendering the page never applies the profile or replaces runtime.

The Image Prompts configuration tab also exposes global ability and technique icon prompt-writer instructions. World Profiles has separate Ability Icon and Technique Icon fields in both Image Prompt Prefixes and Image Prompt Generation; these use the existing full-width textarea/form serialization and global override behavior.

Discipline category emblems have matching independent prompt-prefix and prompt-writer fields in World Profiles, plus `imagegen.image_prompt_instructions.discipline` in the global Image Prompts tab. The controls reuse the same textarea and form serialization pattern.

The [managed local LLM header control](../classes/ManagedLocalLlmController.md)
appears only for configured game-owned native Strata or llama startup managers.
It remains in the top row on desktop and phone, uses a readiness LED and native
keyboard button, and reports failures through the shared stack-bearing modal.

Play player/NPC/Location status-effect forms share [StatusEffectEditor](../classes/StatusEffectEditor.md), preserving hidden stored metadata and explicit zero modifiers while retaining their supported modifier kinds.

The standalone Player Stats page omits `statusEffects` from its save payload when no status editor is mounted, preserving existing server effects; Play’s player form mounts the same shared editor against its existing status-list markup.

Standalone and Stories dialog ownership, exact retained policies and affected verification are recorded in the [standalone dialog consolidation plan](../superpowers/plans/2026-11-05-standalone-dialog-consolidation.md).

Play Thing/NPC scalar mod controls share [ExtensionFieldEditor](../classes/ExtensionFieldEditor.md); metadata, bonuses, skills/abilities and module slots compose ReaderRows with their existing domain serializers. [FactionEditor](../classes/FactionEditor.md) shares asset/tier ownership across Play and Worlds while fixed sparse relations keep their Clear semantics. [AttributeSkillAllocator](../classes/AttributeSkillAllocator.md) composes native field construction while retaining point/rank rules. Worlds module drafts preserve current edits and surface malformed configuration through page feedback. Scope, verification and the required vehicle-choice follow-up are recorded in the [form field consolidation plan](../superpowers/plans/2026-11-05-form-field-consolidation.md).

Location/Region vehicle current-target and fixed-route fields share [NativeSuggestions](../classes/NativeSuggestions.md) around their existing inputs/buttons and CollectionView token presentation. Their Map/snapshot authority, unresolved targets, route order and ETA/exit validation remain vehicle adapters; late search/label results cannot overwrite cleared or replaced state. See the [vehicle choice plan](../superpowers/plans/2026-11-05-vehicle-choice-consolidation.md).

[Region weather rows](../classes/RegionWeatherEditor.md) compose nested ReaderRows/native fields with the existing focused validation and dynamic-weather payload. Stories scalar markup shares [native field construction and live-state HTML reflection](../classes/Field.md), retaining its distinct reviewed document/collection authority. See the [weather and typed field plan](../superpowers/plans/2026-11-05-weather-typed-field-consolidation.md).

[Region Secret rows](../classes/RegionSecretsEditor.md) and the [quest reward/objective editor](../classes/QuestEditor.md) share native fields and persistent ReaderRows ownership. Current reward targets remain present while async directories load, and removed rows release their listeners/delivery ownership. Domain serialization, identities and validation remain local; see the [quest/Region row plan](../superpowers/plans/2026-11-05-quest-region-row-consolidation.md).

[Choice surfaces](../classes/ChoiceSurfaces.md) compose CollectionView for entity search, native save options, New Game saved-form cards, mandatory ability drafts and stack keepers. Their immediate/explicit commit, pending, cardinality, ID and availability rules remain local. Conditional/Other/native secret controls remain a separately tracked follow-up in the [choice plan](../superpowers/plans/2026-11-05-choice-surface-consolidation.md).

New Game class/race custom entries now compose [OtherEntry](../classes/OtherEntry.md) with explicit editable eligibility, preserving reviewed locks during loading and Start retry. Config composes [native field-state and reveal bindings](../classes/Field.md) without clearing hidden provider values. New Game/Worlds dependent calendar choices share CollectionView content ownership while retaining their distinct invalid/stale policies. See the [conditional controls plan](../superpowers/plans/2026-11-05-conditional-native-controls.md).

Chat checks, grouped turn changes and Stories remembered disclosures/comparison/projections compose [StructuredDetails](../classes/StructuredDetails.md). Native details behavior and each host's formatting/routing/source authority remain intact. Plausibility markup has one authoring template in `views/popups`, copied deterministically to its existing browser asset path; see the [structured-reader plan](../superpowers/plans/2026-11-05-structured-reader-consolidation.md).

New Game saved-form dialogs invalidate their UI epoch on final pagehide. Pending
Save/Load responses and pre-open snapshot preparation can finish their existing
requests without touching disposed dialog/card/status owners. Load checks again
after allocator readiness before beginning the unchanged atomic form transaction.
Cached pagehide retains the live workflow and its normal completion behavior.
