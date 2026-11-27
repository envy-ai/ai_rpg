# Modals and Overlays (Chat UI)

Most modals live in `views/index.njk` and are wired up by the inline script or `public/js/chat.js`.

The dynamically created `.turn-event-recovery` modal pauses interactive player-action vehicle-route failures with three themed buttons: **Re-run turn**, **Accept and time-skip**, and **Don't process events**. It displays allowed/requested stops, the time-skip destination/duration, and expandable original error details. Acceptance relocates the player and companions without editing or moving the vehicle. Rerun is disabled without this request's starting autosave. The modal traps keyboard focus, requires an explicit choice, closes across tabs sharing the client id, and retains failed submissions for correction. See [TurnEventRecovery](../classes/TurnEventRecovery.md).

## Keyboard submission

Allocation formula evaluation treats a missing attribute-count override as unspecified, preserving the actual attribute count. For example, at level 4 with seven attributes, `ceil(level * (number_of_attributes / 2))` grants 14 points; base values totaling 81 spend 11 above the 70-point baseline, leaving 3. Gear-modified totals are displayed separately and are not charged as allocated base attributes.

The portrait's unspent-points warning is a keyboard-accessible button that fetches current player data and opens the character modal at its editable allocation controls. It focuses attributes when attribute points remain, otherwise skills. Point previews start from server-derived balances, subtract provisional spending, and include formula deltas for both pools. An empty skill list still displays the available skill pool. Apply Point Changes persists the assigned values through the existing player update endpoint and refreshes the portrait warning.

The lockpicking/open-container modal uses the shared `btn btn-secondary` (Cancel) and `btn btn-primary` (Try to Open) classes for themed button styling, including hover and disabled states.

- `public/js/modal-submit-shortcuts.js`, loaded by the shared head include on every application page, provides one delegated modal submission shortcut.
- Pressing Ctrl+Enter or Cmd+Enter in an editable modal control submits its nearest form through `requestSubmit()`, preserving native validation and the form's submit handler.
- Non-form data-entry modals declare their intended action with `data-ctrl-enter-submit`; this covers workflows such as fast travel, region repair, file uploads, crafting/salvage intent, NPC memories/goals, load game, world-profile auto-fill guidance, model addition, and chat-message editing.
- Search and inventory-filter controls without a form or explicit action remain non-submitting. In the barter modal, only the haggle field maps the shortcut to `Haggle`; filter fields never trigger `Commit Trade`.
- A disabled submit/action button leaves the shortcut inactive.

## New Game form-settings dialogs

PageFeedback and these New Game roots share the portable
[NativeDialog](../classes/NativeDialog.md) lifecycle through the shared head's
`widgets/overlays.js` adapter. Native top-layer/focus/Escape behavior stays intact;
request epochs, aborts, disabled controls and save/load rules remain in New Game.

`views/new-game.njk` supplies `#saveNewGameSettingsDialog` and `#loadNewGameSettingsDialog`; `public/js/new-game.js` shares their page-local open/close/pending lifecycle. Native `<dialog>` owns focus containment and background inertness, with explicit labelled shared `.modal__dialog` surfaces. Scoped `.new-game-settings-*` styles in `main.scss` provide wrapped names, radio cards, summary rows, and a scrolling body with reachable header/footer; phone footer actions stack.

Save has an above-control name label, a captured snapshot summary, Cancel/Close and Save. Enter or Ctrl/Cmd+Enter in the name field submits the separate save form. Load has an above-control search label, Clear, result count, full-name native radio choices, and an explicit Load action. Radio arrow/Space selects; Ctrl/Cmd+Enter on a choice or Enter on the primary button loads. Search has neither a submitting form nor a shortcut action.

Escape/Cancel/Close dismiss idle dialogs and restore trigger focus. Pending Save/Load prevents dismissal and disables dialog controls plus both page triggers. List fetching stays cancelable; a stale response cannot update a closed/reopened dialog. Failures retain the snapshot/name or selection, show persistent status, and open `AIRPG_PAGE_FEEDBACK.showError` above the workflow with the original stack and focus returned to an enabled workflow control. List failures also offer explicit Retry. No native browser prompt participates in these settings workflows.

## Global overlays and status

- `#chatSpinnerStatusBar`: non-modal inline status strip rendered in the chat column between `#promptProgressDock` and `.input-area`. It is hidden when idle, displays status text with a small spinner to the left of italicized text, and is controlled by `window.showLocationOverlay(message)` / `window.hideLocationOverlay()`. Normal interface interaction stays available while it is visible. Showing or updating this strip preserves an open tooltip, so request-scoped `chat_status` updates between prompt-progress ticks do not interrupt a stationary hover. Tooltip dismissal remains owned by its existing hover, scroll, keyboard and modal lifecycle handlers. Request-scoped `chat_status` progress text uses this strip; tool-call stages name the exact tool being run and list every name for a parallel batch. Prompt-excluded result/debug entries such as `check-results`, `tool-call-debug`, and pending `npc-action` render as chat entries.
- Automatic post-turn summary failures arrive as targeted `summary_error` realtime messages. The chat client displays a blocking browser alert headed `Automatic summary failed` with the server stack trace. This event is separate from `chat_error`, so reporting a background failure does not alter the completed foreground chat request's lifecycle.
- Image model lifecycle failures arrive as broadcast `image_model_lifecycle_error` realtime messages even if no render jobs remain queued. The chat client opens the existing `AIRPG_PAGE_FEEDBACK.showError` dialog with the original stack and any underlying `AggregateError` stacks; Close or Escape dismisses it and returns focus.
- The first model `</think>` tag in a game session sends `model_think_tag_filtered`. The page feedback dialog explains that reasoning may be enabled or the model may have emitted the tag by mistake. Further closing tags are filtered for that session. Close or Escape dismisses the warning and restores focus.
- `.comfy-cache-monitor-warning`: blocking warning modal shown when post-render Cache Monitor VRAM release fails and the server falls back to full ComfyUI `/free` cleanup. It recommends installing or enabling the `comfyui-cache-monitor` custom nodes and explains that the fallback discards the system-RAM model cache. Its `Don't show this warning again on this browser` checkbox stores `airpg:hideComfyCacheMonitorFallbackWarning=true` in localStorage when the popup is dismissed, so the preference is browser-local and independent of saves and server configuration.
- `#playerInputRequestPanel`: non-modal floating panel used by the `requestUserInput` chat tool, confirmation-mode destructive chat-tool prompts such as `deleteThing`, and integer-mode forced skill-check rolls requested by `<f>` in action text. The server emits `player_input_request` to the prompt request's `clientId`, so every open tab with that client id shows the same question, confirmation, or roll request; posting an answer, confirmation, or cancellation to `/api/chat/user-input-response` closes it across those tabs. Multi-line questions render as separate readable lines, with simple `Label: value` lines emphasized. In confirmation mode the answer textarea/label are hidden and the server-supplied confirm/cancel labels are used. In integer mode the label changes to `Roll`, the textarea is replaced by a single-line numeric input, client and server validation require an integer, and invalid input leaves the panel open with an error. The panel has no backdrop, keeps `aria-modal="false"`, does not add `body.modal-open`, sits above the rest of the interface, and can be dragged by its header so the player can inspect other UI before answering.
- Prompt-progress dock (`#promptProgressDock`, rendered in `views/index.njk` between `#chatLog` and `.input-area`, controlled by `public/js/chat.js`):
  - Does not close `#loadGameModal` while prompt progress updates render, so load/save workflows stay open during ticking prompt updates.
  - Persists its state in `localStorage` under `airpg:promptProgressDockState`, defaulting to `one-line`.
  - Use **Retry Prompt** while a model request is active to interrupt its output and regenerate the response. A notice acknowledges the click. The compact row and open viewer show the retry number and follow the replacement. The character count drops back to the output retained from earlier steps. On a TinyBrain prompt, the mini status bar stays on the current checkpoint and parser attempt.
  - Supports `collapsed` (4px glowing aggregate progress bar), `one-line` (longest-running prompt row), and `table` (full prompt table with sticky header and three visible body rows before vertical scrolling). Horizontal overflow follows the current rows; the client does not retain the widest table encountered during the page session.
  - The dock is visible when idle; the one-line empty state shows only an italic translucent `no prompts running` label plus mode controls.
  - The one-line state uses the prompt progress fill as the whole row background and shows tightly spaced transparent borderless SVG prompt actions before the prompt name, then received characters, floored approximate percent text such as `~42%`, and right-aligned mode controls. Prompt action icons stay fully bright on hover/active and gain a slight white drop-shadow glow. At non-mobile widths the prompt name uses 60% of the row, renders at font weight 600, and appends `(and N more)` when additional prompts are running.
  - The mode controls use white `assets/material-icons/misc/compress.svg` and `assets/material-icons/misc/expand.svg`: clicking the collapsed bar opens one-line, one-line compress returns to the bar, one-line expand opens the table, and table compress returns to one-line.
  - Completed ordinary prompts hold at 100% for 250 ms with a slightly brighter single pulse glow before clearing. Every `TinyBrainPromptRunner` program, including player actions and event checks, reuses one stable row and prompt id while accumulating decoded-character received counts against one fixed whole-run expected target. It uses the ordinary curve—75% at the expected total, then asymptotically approaching 100%—and remains unchanged when the next stage starts because neither accumulated output nor the target resets. Between model requests, that row stays blue at its current fraction and continues to show the accumulated character count and percentage; it returns to normal progress coloring when the next stage begins. Retry/cancel are disabled during the blue no-request gap, while view remains available. The final group clear uses the ordinary 100% completion pulse.
  - Each expanded table row includes progress fraction, received characters, elapsed/timeout/latency, retries, and eye/cancel/retry actions. Target-character, average-output, run-count, and average-rate values are present in the progress payload/stats, but the table does not display `Target`, `Avg Out`, `Runs`, or `Avg/s` columns.
  - Progress-only updates patch the existing bar, cell text, and action states in place. Table rows are keyed by prompt id; the compact row retains its nodes while its prompt id is unchanged. Eye/retry/cancel buttons therefore keep their identity and keyboard focus across ticks, including a tick between pointer-down and click. Dock structure changes only when its mode or displayed prompt identity changes; actions read the latest entry rather than a captured previous tick.
  - Each prompt row includes an eye action that opens a new modeless floating viewer window with one combined text pane: the full prompt is amber, the live streamed response is cyan, and parse-failed response text is retained in order in red. Request messages are labeled and shown chronologically, so staged prompts keep each prior assistant response before the user checkpoint that follows it instead of grouping all assistant responses at the end. Model names longer than 10 characters use the first 10 characters plus `...` in both the tracker table and viewer subtitle, with the full identifier retained as hover text. The viewer header includes a `Copy Prompt` button plus a `Follow` checkbox, which is checked by default when a viewer opens.
  - Prompt viewers use `role="dialog"` with `aria-modal="false"`, have no backdrop, and do not add `body.modal-open`, so the rest of the interface stays interactive. Multiple viewers can be open at once; each keeps its last prompt/response snapshot after the prompt leaves the live tracker and stays open until its own close button is clicked. Completed progress entries bypass the normal 500 ms render throttle, ensuring the viewer captures the final streamed token before the 250 ms completion clear. Sequential requests sharing a `progressGroupId`, as TinyBrain checkpoints do, now reuse the same stream-progress id; the group lookup remains supported for compatibility and keeps an opened viewer attached throughout the run.
  - Each viewer supports header dragging, native resize, and an internal vertical scrollbar when the combined text pane overflows. When `Follow` is checked, that viewer's combined prompt/response pane stays scrolled to the bottom as throttled stream updates render.
  - Received-count cells are character based and displayed without a unit label.
- Modal prompt-progress bar (`.modal__prompt-progress`, injected by `public/js/chat.js`): while any prompt is running, a thin (4px) glowing aggregate progress bar is pinned across the bottom of every open `.modal[aria-hidden="false"] .modal__dialog`, mirroring the dock's `collapsed` aggregate fraction so a modal waiting on the LLM shows the same progress signal as the chat screen. When every remaining entry is a TinyBrain inter-stage waiting entry, the modal aggregate is blue while retaining the entries' cumulative aggregate fraction. The bar is injected as the last flex child of the dialog (no per-modal markup) by `updateModalPromptProgressBars()`, refreshed on every progress render tick, and removed when no prompt is active. A `MutationObserver` on `aria-hidden`/`hidden` toggles adds the bar to a modal that opens mid-prompt. The fill reuses `getPromptProgressAggregateFraction()`.
- `#npcModalBackdrop`, `#questEditBackdrop`, `#craftingModalBackdrop`, `#salvageIntentBackdrop`:
  shared backdrops used to dim the page for certain modals.

## Terminal prompt failures

Terminal prompt failures open a new persistent modeless `.prompt-failure-viewer`
for each logical failed invocation on every app page. The shared
`widgets/prompt-windows.js` singleton supplies the same `createPromptViewerShell`
to running prompt viewers: draggable header, resize, independent close, no
backdrop, focus trap or body lock. Failure windows cascade by 40px and opening
them preserves the user's focus. X dismisses one window; Escape dismisses only
the window containing keyboard focus. Literal prompt/error text, known tool
counts with budget units, model attempts and expandable stack/cause details are
shown. Unknown counts read `Not recorded`. Duplicate realtime/HTTP delivery of
the same failure UUID opens one window; separate same-label failures open separate
windows. A foreground response carrying that envelope suppresses only its duplicate
blocking error dialog. See [PromptFailureReporter](../classes/PromptFailureReporter.md).
Recoverable cache diagnostics reuse this same window with the title **Cache error (continuing)**. They retain independent event IDs and stack details while the prompt/render operation continues, without changing terminal prompt ownership.

Standalone pages receive failures through PageFeedback's existing connection;
its `showError` also consumes safe prompt-failure envelopes without a duplicate
modal. Play retains its own existing Chat connection.

## Quest-decision reminder

- `#questDecisionReminderModal` uses the standard `.modal`, `.modal__dialog`, `.modal__header`, `.modal__body`, `.modal__footer`, and shared button classes.
- It opens only when a player attempts another turn while an inline quest offer remains pending; pending offers themselves do not interrupt reading or page load.
- **Keep reading** closes the reminder and retains the chat draft. **Review quest** closes it, scrolls to the oldest pending inline offer, and expands that offer.
- Accept and Decline live on the inline chat card and call `/api/quests/confirm`; closing the reminder never resolves the offer.

## Slash command uploads

- `#slashUploadModal`: reusable file-upload modal opened by slash-command reply actions of type `request_file_upload`.
- Implemented in `public/js/chat.js`; the modal reads selected file text client-side and posts it to `/api/slash-command/upload`.
- Intended for slash commands that need user-supplied files without hardcoding per-command upload UI.

## Entity image upload

- `#entityImageUploadModal`: reusable image upload modal opened from `Upload Image` context menu actions on locations, things, NPCs, and the player. It accepts PNG, JPEG, WebP, and GIF files, previews the selected file, posts its data URL to `/api/images/upload`, and replaces the target entity's current `imageId` with the returned upload image.
- Location uploads clear client-side weather/lighting variant display cache for that location so cached variants do not cover the uploaded base image.

## Editable image regeneration prompt

- `#entityImagePromptModal`: reusable prompt-edit modal opened from `Regenerate Image +` context menu actions on locations, things, NPCs, and the player. The client first posts the entity target to `/api/images/prompt`; the returned final prefixed prompt is placed in a white-text textarea with a translucent black-tint background for editing. The current image is not cleared during this prompt-generation phase.
- Submitting the modal posts the edited prompt to `/api/images/request` with `force: true`. After the request is accepted, the same placeholder/cache refresh paths used by immediate regeneration run for the target entity.

## Empty action confirmation

- `#emptyActionConfirmModal`: opened when the user submits the chat input with no text.
- Confirming resubmits through the normal chat send path with an explicit empty-action flag; cancel/close returns focus to `#messageInput`.
- The matching `/api/chat` request is a normal player-action continuation. Empty action text skips plausibility before prompt rendering and uses the player-action prompt branch for advancing the scene without player text.

## Quest editing

- `#questEditModal` + `#questEditBackdrop`
- Edits quest name, quest giver display name, paused/reward-claimed flags, description, secret notes, rewards, and objectives. The quest giver field is free text with current NPC names offered through a datalist. Item, faction reputation, and NPC disposition rewards use repeatable row editors; faction rows use faction selectors, and NPC disposition rows use NPC selectors plus disposition-type dropdowns from configured disposition definitions, with existing values preserved when option loading fails or a custom saved type is not in the definitions. NPC disposition reward reasons occupy a full-width second row.
- Save uses `/api/quest/edit`.
- Quest-board cards (active and completed) and inline quest offers show the recorded quest level. XP rewards are labeled **XP value**: the stored base value scales by quest level / player level when claimed, before normal player experience reduction. The editor exposes **Relative Level**, an integer offset from the saved origin location level, with a live derived-level preview. Saving sends the offset through `/api/quest/edit`; it does not replace the saved origin anchor. The existing Ctrl/Cmd+Enter form shortcut submits these fields.
- Active quest cards also provide **Edit**, **Pause/Resume**, **Mark Complete**, and **Abandon Quest** actions. **Mark Complete** confirms the operation, posts to `/api/quests/:questId/complete`, and returns to the Adventure tab only after reward processing succeeds. Stack-bearing reward failures remain on the quest tab and refresh it to expose **Retry Pending Rewards**.

## Faction creation

- `#factionCreateModal`: full new-faction form (name/home region/descriptions/tags/goals/assets/relations/reputation tiers).
- Submit path:
  - If fields are missing, calls `/api/factions/fill-missing` to complete blanks.
  - Then posts to `/api/factions` to create the faction.

## NPC views and management

Registered mod actor-status sections remain native read-only lists in the shared
character view. Modules entries display the contributed module name and base item;
Implants show the contributed item/slot, and Spells retain explicit zero level/cost
values. Their mechanical state and labels come from the actual registry providers;
no independent row actions or collection state are introduced. The [registered mod
parity plan](../superpowers/plans/2026-11-05-registered-mod-ui-parity.md) traces these
providers through the actual fields, badges, actions and page consumers.

- Inventory-style outside drops use the visible direct `.modal__dialog` as their boundary, rather than the full-viewport `.modal` overlay. A desktop drag released on the backdrop therefore calls the existing current-location item drop flow. Desktop and wider-layout touch drags cache that panel at drag start, retain NPC owner context and per-item in-flight guards, and cancel for an inside-panel release, closed/hidden/detached source, or null/off-browser hit. Touch completion preserves specialized `onTouchDrop` priority and passes its captured drag state after normal cancellation clears the global state; container/module targets retain native handling. Missing source panel markup raises an explicit error. No drag-end fallback, implicit unequip or additional drop endpoint is used.
- `#npcInventoryModal`: shared player/NPC character inventory listing with filters. At widths up to `768px`, item lightboxes show `Drop` and `Give to...`; they reuse the three-dot menu's drop and searchable recipient-selection workflows with the currently displayed character as the source owner. `Give to...` closes the lightbox before opening the chooser, while `Drop` closes it only after a successful transfer.
- `#containerOpenCheckModal`: blocking pre-open prompt for containers with `requiresCheckToOpen: true`. It asks the player to describe how they try to open the container, posts the attempt to `/api/things/:id/container/open-check`, shows an in-modal progress/status line while the prompt resolves, and opens `#thingContainerModal` only when the response reports `opened: true`. When the server response also reports `permanentlyOpened: true`, the returned container has `requiresCheckToOpen: false` so future opens skip this modal. The resulting prose is written to visible chat and event-checked by the server before the UI refreshes chat history.
- `#thingContainerModal`: two-column thing-container inventory modal using the shared thing-list renderer for current player inventory and selected container contents; at `860px` and below it stacks those panels at their natural content height and scrolls the top-aligned modal overlay, so neither panel nor the full dialog is capped by viewport height. While this mobile modal is open, the app header drops below the normal modal backdrop/dialog layers so the container title and close control remain visible and clickable. Opening a container with unhydrated `containerContents` seeds shows a vendor-style loading spinner and `Container contents are being generated...` in the contents column until `GET /api/things/:id/container` returns, so the normal empty text is reserved for a loaded empty container. Containers with `requiresCheckToOpen: true` are routed through `#containerOpenCheckModal` before this inventory modal is shown. Drag/drop and shift-click on viewports wider than `768px`, narrow-mobile taps on non-control card areas including images, `Add all`, or `Remove all` move whole stacks; item dragging is disabled only at `768px` and below so swipes scroll the modal, while touch capability alone does not disable dragging on wider layouts. Nested containers reuse the same modal with a breadcrumb/back stack. Dragging an item out of either column on a wider layout drops it into the current location through the normal item drop route, detaching container contents from the open container first. Distinct dragged item moves can process concurrently; same-item and bulk moves are guarded, and late responses are ignored unless they target the active container modal session. `Add all`/`Remove all` operate only on the currently visible filtered items in their column, send one bulk API request, and use preflight validation for equipped items and self-containment. Successful prompt-free transfers refresh chat history after the server records a visible `container-transfer` story entry such as `Baato put Flare into Cargo Crate.` or `Baato retrieved Flare from Cargo Crate.`, and those entries are available to base-context history.
- `#moduleWorkbenchModal`: opened from the bundled modules mod's upper-left `modular.svg` badge on module-compatible items. It shows loose module items from the owner inventory and the current location in the inventory column without visible source chips, greys out modules that cannot fit any open slot on the selected base item, highlights only compatible slots during drag, and supports installing modules into empty slots or removing installed modules from occupied slots. At widths up to `768px`, loose-module image lightboxes expose `Install item`, which uses the same first-compatible-open-slot installer and is disabled when no compatible slot remains. Installing across inventory/location sources transfers the module to the base item's holder. Stacked base items and modules each contribute exactly one newly split singleton to the installed pair, leaving their source stack reduced by one. Successful direct installs also return a visible `module-install` history entry, then refresh both Adventure chat and Story Tools. The badge itself displays occupied/total slots in its upper-right corner, for example `1/3`.
- Location container cards are also direct drop targets: dragging a loose location item, or a current-player inventory item from an inventory-style modal, onto a container card moves that item into the container and highlights the card during hover.
- `#barterModal`: two-column barter interface opened from the trade icon on eligible current-location or party-member NPC cards, after a lightweight `Barter with <name>?` confirmation so expensive stock/pricing prompts do not start accidentally. At `760px` and below its columns stack at natural content height and the top-aligned modal overlay scrolls, keeping the full inventories, summary, haggle controls, and footer reachable without viewport-height caps or nested inventory-grid scrolling. While this mobile modal is open, the app header drops below the normal modal backdrop/dialog layers so the trade title and close control remain visible and clickable. While the session prompt and stock generation are running, both inventory columns show loading spinners and hide empty-inventory text. The modal reuses the shared thing-list renderer for player sell offers and merchant buyable stock, shows both actors' currency, stages trades by click or desktop drag/drop without moving items until commit, renders item prices as persistent coin badges on item images in every view mode, hides unavailable offers by default behind per-column checkboxes, and commits through `/api/npcs/:id/trade/commit`. Mobile/touch swipes over offer cards scroll instead of dragging; normal non-image taps retain the existing offer action, while tapping the image opens the item lightbox with `Add to trade` or `Remove from trade` according to current pending state. Both routes use the same quantity modal for stacks. Pending source items are darkened in their owner column while pending copies appear highlighted in the receiving column. Desktop shift-click/shift-drag also opens quantity selection for stacks. If the merchant cannot cover their owed currency, a confirmation modal can accept the trade for only the merchant's available currency. The haggle row posts free-text offers to `/api/npcs/:id/trade/haggle`, displays the opposed-check result and merchant response, renders haggle history as chat-like boxes with the speaker label above the response text, and reprices the session unless the NPC refuses further trading. Committing a trade closes the modal after the transaction response, refreshes chat history to show the standalone `⚖️ Trade` event-summary block listing items/currency exchanged, and processes the merchant's queued NPC action payload separately; being refused after haggling or closing a haggled-but-uncommitted session also concludes the trade and lets the merchant take a normal NPC action.
- `#playerAbilitiesModal`: player-only ability picker opened from the chat sidebar Abilities button or the `A` hotkey. It fetches fresh `/api/player` data through the same sidebar refresh path as View/Inventory, uses `aria-modal="false"`, does not show `#npcModalBackdrop`, and does not add `body.modal-open`, so the page is not blurred. Abilities render alphabetically by name as clickable `.npc-view-ability-card` entries matching the View modal format; each shows a bold escaped `shortDescription` and the full escaped `description`/legacy `text`, suppressing a normalized duplicate. Clicking one inserts `[Ability Name]` at the current cursor/selection in `#messageInput`.
- `#playerSkillsModal`: player-only skill picker opened from the chat sidebar Skills button or the `S` hotkey. It fetches fresh `/api/player` data through the same sidebar refresh path as View/Inventory, uses `aria-modal="false"`, does not show `#npcModalBackdrop`, and does not add `body.modal-open`, so the page is not blurred. Skills render as clickable `.skill-card` entries matching the View modal rank-card format, ordered by rank and then alphabetically by name; clicking one inserts `[Skill Name]` at the current cursor/selection in `#messageInput`.
- `#playerTechniquesModal`: the player discipline picker uses the shared [ModelessChooser](../classes/ModelessChooser.md) lifecycle, alongside abilities and skills. Full-width sidebar discipline buttons or `T` open it; repeated `T` cycles disciplines outside text entries. Owned learned/equipped techniques retain descriptions and source-specific costs/effects/blockers, including blocked learned and ambiguous equipment cases. Clicking or Enter/Space inserts `[Technique Name]` at the chat cursor without submitting. The shell passes pointer events through to the rest of the page, including the composer; no backdrop or page blur is added. Ability and technique icons use the shared [ActionImages](../classes/ActionImages.md) adapter.
- `#npcViewModal`: character overview (attributes, skills, faction info, gear, alphabetized read-only ability cards with active/passive/triggered color coding and both bold short/full descriptions, status, plus read-only resistances/vulnerabilities text boxes).
  - Installed implant sections reuse the Equipment list's slot/name layout, image icons, rarity styling, full item hover tooltips, lightbox and owner-aware context actions. The native attachment provider opts in with `presentation: 'equipment'`; each `itemId` resolves only against the viewed character's inventory, preserving same-name identities and multiple implants per slot. Missing inventory references surface a persistent page error instead of a fabricated item card. Mod-configured section labels remain intact, and spell/module status sections retain their existing formatting. No additional tooltip or modal lifecycle is introduced.
  - Ability attachments and granted-technique rows in ability, character-status, and item-status presentation resolve grant IDs through an authoritative technique catalogue name map. The chat page embeds a safely escaped initial ID-to-name snapshot; technique panel/sidebar and modal requests use the shared `TechniqueCatalogue.load` lifecycle, which prevents an older response from replacing a newer accepted snapshot. Opening the player abilities or character view modal awaits a fresh catalogue response before rendering. Location and both party renderers await catalogue hydration when incoming statuses reference names absent from the page snapshot, including NPC abilities generated after a new game starts on the same page. Grant records and saves retain IDs only. An unresolved reference after hydration stops the render, opens the persistent page error modal with its stack, and rejects the render promise rather than displaying a raw ID.
  - The Attributes section starts with a read-only Calculated Attributes grid sourced from detailed `attributeInfo`, showing each attribute after equipment, status, and mod bonuses; values render green when above base, red when below base, and white when unchanged.
  - Base attributes and skills use the shared allocation partials from the New Game UI.
  - Section order is Skills, the `Apply Point Changes` action row, and a Faction section above Equipment in the modal body.
  - In NPC view mode, the Faction section shows that NPC's faction name.
  - In player view mode, the Faction section lists all factions with resolved reputation tier labels and tier perks as benefits.
  - Attribute and skill allocation areas use the modal body's single scroll container.
  - NPCs render those controls in read-only mode, with visible server-derived unspent attribute/skill point totals.
  - Player view mode enables spending unspent attribute/skill points directly in the modal, with live skill-pool previews that include formula deltas from provisional edits (for example, Intelligence bonus effects in the skill pool formula).
  - Player save flow blocks submit on negative pools and prompts confirmation if positive pools are left.
- `#npcDispositionModal`: adjust dispositions.
- `#npcNeedsModal`: compact need-bar value editor with one icon/name, colored slider, and numeric input row per active need.
- `#npcMemoriesModal`: edit important memories.
- `#npcGoalsModal`: edit goals.
- `#npcEditModal`: full NPC edit form (attributes, skills, abilities, status effects, faction membership, resistances, vulnerabilities, AI notes, and behavioral disposition).
  - The shared player/NPC editor includes the persisted final `imagePrompt` field.
  - Abilities in the edit form are alphabetized by name, include a required short description field, and have name/type fields color-coded by active/passive/triggered type.
  - NPCs also expose per-character need-bar applicability checkboxes here; unchecked bars are removed for that NPC, and re-enabling them restores the bar at `100`. This section is omitted for the player.
  - NPCs expose a `Willing to trade` checkbox that writes `willingToTrade` through `PUT /api/npcs/:id`.
  - The Behavioral Disposition textarea edits the persisted singular `disposition` field used for animal-level or less intelligent NPCs. Blank or `N/A` values clear it.
- `#addNpcModal`: generate and add a new NPC (optional reference image and AI-notes seed).

## Item / scenery editing

- `#thingEditModal` edits item and scenery metadata, bonuses, on-hit/equip effects, and flags. Submitting an edit sends the controls that changed. Existing slot spelling and typed metadata survive unrelated edits, including a null weight displayed as an empty field. The first on-hit and equipper effects can be edited individually while the item keeps its other effects. The rarity dropdown displays a label and submits the tier key.
  - Includes a short description field directly under the main description.
  - Edit mode includes `imagePrompt`; create mode hides it and leaves new Things blank.
- `#thingStackCombinerModal`: AI-backed item stack combiner wizard opened from real item-holder list headers. It shows one suggested same-quality group at a time, renders each stack with its image/count badge and the standard item hover tooltip, lets clicking a stack choose the keeper, and provides Back, Clear Selection, Cancel, and Next/Skip/Finish controls. Finishing submits selected groups to `/api/things/combine-stacks`; skipped groups are left unchanged. For groups with incidental mechanical differences, the selected keeper's mechanics apply to the full combined quantity.
- Stack-combiner item images open the native full-image lightbox with the complete shared item tooltip and the relevant owner's equipped comparisons. Image clicks/taps inspect without changing the selected keeper; the remaining card still selects the keeper. Escape closes the viewer before the underlying combiner. Item level text is light grey in both hover tooltips and lightbox details.
- `#inventoryTooltip` and `#partyTooltip`: floating tooltips for entity cards.
  - Both delegate to [FloatingTooltip](../classes/FloatingTooltip.md). Their app
    wrappers retain rich-content formatting, mobile suppression and explicit-open
    policy; Party adds its panel scroll target. Position, 180ms hover bridge,
    overflow interaction, Escape/window scroll and teardown share one controller.
  - Shared inset effect cards present NPC/location statuses, ability attachments, and item target/equipper effects with title, duration badge, description, and a Stat/Change table only when mechanical rows exist. Fixed and percentage changes keep individual signs; need deltas display per world minute; granted techniques use canonical catalogue names. Equipper effects are labeled `While equipped`. Inflicted finite durations use canonical minutes as `days/hours/minutes` with zero-value units omitted.
  - Floating tooltips cap their height to the viewport and scroll internally when effect cards are long. The hover bridge permits moving from a source card into its tooltip to scroll; leaving the tooltip or pressing Escape closes it.
  - Item tooltips show attribute bonuses and equipper status effects whenever those fields are present, including items installed through mod systems that do not use normal equipment slots.
  - Hovering an equippable item also stacks additional tooltip cards below it for currently equipped items in compatible slots (player gear in world/location context; viewed actor gear in inventory modal context).
  - Status effect need bar selectors normalize Health and need bar display names to their ids.

## Location and region editing

- `#locationRegionFixerModal`: blocking movement repair modal shown when preflight or `/api/player/move` reports `code: "location_region_membership_conflict"`. It displays the affected location as `name (id)`, lists each containing region as `name (id)`, posts the selected region to `/api/location-region-membership-conflicts/:locationId/resolve`, then resumes the original movement flow after the duplicate memberships are removed.
- `#locationEditModal`: edit location name/description/level/status effects, controlling faction, vehicle fields, and the containing region. Location and region stubs load and display their short descriptions from the location presentation field or stub metadata, and save long and short descriptions independently through `PUT /api/stubs/:id`. Stub descriptions and stub short descriptions may be left empty to clear their respective presentation text. Changing the Region selector for a hydrated location saves normal location edits first, then calls `POST /api/locations/:id/relocate` to move the location server-side so `location.regionId` and the source/destination `Region.locationIds` stay in sync. Pending regions are shown as disabled `unstub first` options for hydrated locations. Ordinary location stubs also show the Region selector and save it through `PUT /api/stubs/:id` as `targetRegionId`, allowing live or pending-region ownership changes without exit cleanup; region-entry stubs keep the selector hidden because their target region is their identity. When a hydrated selected region differs from the current one, the modal shows a relocation-cleanup section with inbound/outbound direct exits from `GET /api/locations/:id/relocation-options`; selected exits are removed during relocation and a checkbox can make the moved location the target region entrance.
  - Hydrated locations include editable `imagePrompt`; stub mode hides it and keeps the field blank.
- `#regionEditModal`: edit region name/description/parent/level, controlling faction, and vehicle fields.
  - Both include a short description field directly under the main description.
  - Status-effect duration fields accept shared minute-canonical duration input such as `4 hours, 15 minutes`, `1d11h30m`, or bare minute counts.
  - Both include a shared vehicle editor partial with an `Is Vehicle` checkbox that enables/disables fields, a single-select destination picker, a `Vehicle Exit` select rendered as `inside -> outside`, and a fixed-route destinations picker (add/remove list with live substring suggestions, capped at 10 matches). The destination picker edits the active trip target: `currentDestination` for resolved trips and `pendingDestination` while the vehicle is underway. Unresolved named pending targets render in the picker before they resolve to a concrete `locationId`, and region-only pending targets are preserved unless the user explicitly clears or replaces them. Both destination areas also include `New Region` buttons: the active destination button creates a region-only unresolved `pendingDestination`, while the fixed-route button adds a `pending-region:<region name>` route entry that points at that not-yet-generated region name until a timed arrival resolves it. Region edit vehicle-exit options are limited to exits that leave the region.
- `#regionWeatherEditModal`: edit the current location's containing region weather definition from the location context menu.
- `#calendarEditModal`: tabbed field editor for the active `calendarDefinition`, opened from the location/map context menus. It loads `/api/calendar`, edits year name plus ordered months, weekdays, seasons (including the location-image-edit vegetation description) and time descriptions, and holidays, saves through `PUT /api/calendar`, and displays validation failures from the server without mutating the calendar.
- `#setLastSeenModal`: opened from the main-location and map location context menus. It prompts for the same exact-time (`H AM/PM` or `H:MM AM/PM`) or relative (`duration ago`) input supported by `/set_last_seen`, displays the selected location label, and submits through the shared slash-command execution path.
- `#mapFastTravelConfirmModal`: shared Route and Travel inspector for Region Map, World Map, Favorites, and completed route-knowledge rewards. It presents the explicit player-known route contract, ordered steps, total time or no-route state, and a hidden-safe blocker. Only reachable, visited, hydrated destinations expose the action textarea and an enabled Travel button; its grey placeholder reads `leave blank if taking no special action while moving`, while the actual value remains blank until entered. Accepted travel switches to Adventure, dispatches `/api/chat` when prose is nonblank, and teleports with server-revalidated travel-time accounting. The modal traps focus, supports Escape/backdrop close, restores trigger focus, and reflows into a scrollable single column on mobile. Character-menu story-tool teleports bypass it.
- `#newExitModal`: create or edit exits (new region/location, existing location, or an existing pending region's entrance, with editable travel time and optional image for new stubs). Exit edit mode exposes `imagePrompt`; create mode hides it so newly created exits remain blank until their image path needs a prompt. User-entered names for new locations/regions are validated server-side before creation; duplicate existing/pending world names, banned name fragments, and slop words return an alert and do not create a stub or exit.
- Summon NPC/item use the shared searchable chooser modal (`.npc-selection-modal`).
  - `Summon NPC` filters existing NPCs by name/location and executes immediately on row click.
  - `Summon Item or Scenery` filters by name, type, and origin and executes immediately on row click. Origins show the outer holder followed by any enclosing containers, for example `Bob's inventory › Cargo Crate › Tool Box`. Barter stock has its own label. Contents of a container at the destination remain selectable. Broken container links, cycles, and conflicting holders report a chooser error through the shared error UI.
  - Teleport and `Put in Inventory` target selection use the same chooser implementation, so these flows share the same typeahead-without-`select` behavior through the shared `window.showSearchSelectionModal(...)` helper.

- Shift-click moves whole stacks between the `#thingContainerModal` columns on wider layouts.

## Crafting / processing

The shared quantity dialog has a higher stacking level than ordinary crafting and barter modals. Its visible root therefore owns clicks, focus and Escape while selecting units, regardless of its earlier position in the page markup. The question ends with the current available maximum, for example `(3 maximum)`.

On servers without the family-quantity capability, craft/process stack assignment reuses `#barterQuantityModal` with default quantity one, a source-count maximum and craft/process wording. The shared helper accepts optional `title`, `message` and `owner` fields while preserving barter defaults, validates safe whole numbers, and requires the current dialog to finish before another opens. Enter applies; Escape/Cancel cancels. Slot names show selected counts. Selection leaves inventory intact. Closing/clearing the originating session or changing the destination slot invalidates stale choices. Submission checks the latest cached count and sends quantities; deduplication includes them. `Modify Location` retains one-unit selections. The server-rendered `craftingQuantitySelectionEnabled` capability keeps hot-updated views on one-unit behavior until the updated backend starts.

- `#craftingModal`: drag-and-drop crafting UI for craft/process and `Modify Location`; craft and process show an available-items/scenery picker that combines active player inventory with current-location items and scenery plus item contents inside current-location containers, including scenery-container contents; nested container contents are item-only. `Modify Location` uses optional selected player-inventory materials/tools. Craft, process, and location modification submits may run with no selected slot inputs when the player is relying on the station, location, abilities, or notes. Dragging an equipped player item into a slot asks whether to unequip it before assignment, then assigns the item only after the normal unequip request succeeds. On touch-capable viewports wider than `768px`, movement-threshold touch dragging remains available; touch release over a crafting slot assigns the dragged input through the same validation path as desktop drag/drop. At `768px` and below, tapping a picker image opens the item lightbox with an `Add item` action that assigns the item to the first open slot; ordinary non-image card taps remain a shortcut. Multiple crafting slots stay in a two-column grid on mobile. Ctrl/Cmd+Enter in the notes textarea triggers the primary prose submit button.
- `#salvageIntentModal`: optional prompt before salvage. With `familyQuantitySelectionEnabled`, salvage first opens the [shared family quantity table](../classes/FamilyQuantityPicker.md) for exact selected variants; one request submits all allocated members. Harvest retains exactly one target item. Ctrl/Cmd+Enter in the intent textarea triggers the primary prose submit button.

## Save/load

- `#loadGameModal`: choose manual or autosave and load.
  - Uses elevated z-order above all other overlays while open.
  - When the elevated load backdrop is active, any visible `.modal` is forced above it to prevent blur-layer occlusion of dialogs.
  - Confirm closes the modal immediately, then sends `/api/prompts/cancel-all` before `/api/load`.

## Player level-up ability draft

- `#playerAbilitySelectionModal`: player-only blocking modal used when one or more levels are missing required abilities.
  - Ability names and uppercase type labels use the shared active/passive/triggered color coding.
- Shows `Ability options for level-up are being generated` while option generation is in progress.
- Pending-selection notifications trigger a read-only refresh of the player and choices together before icon rendering. Superseded responses cannot overwrite a newer request's player/selection; an unloaded game cannot reopen the modal.
- Applies a dynamic top offset below header/tab controls so top-row UI buttons stay clickable during generation.
- Renders card options alphabetically by name for one level at a time and requires exactly `player_abilities_per_level` selections.
- Existing level abilities appear preselected and toggleable; generated options fill up to `player_ability_options_per_level`.
- Each option card places the shared lazy 64px ability icon/menu, selection button, and square `👎` toggle in separate hit targets. Image editing/regeneration does not select or decline. Selecting an option clears its declined state, and declining an option clears its selected state before submit.
- Card columns widen on desktop and fit the viewport on phones; descriptions and permanent-effect previews wrap within the selection button.
- Hover and keyboard focus on the selection button reuse the player ability chooser's full floating tooltip, including short/full descriptions and permanent effect cards. The card summary and tooltip read a pending option's detached `attachmentDraft.statusEffects`, showing numeric modifiers and proposed technique names; the tooltip uses the shared inset effect cards. Owned abilities use their installed `statusEffects`. Rerender, loading, submit and close dismiss that modal's active tooltip.
- Submit button is horizontally centered with `1.5em` bottom spacing.
- Submit advances to the next missing level (if any) and keeps gameplay blocked until all missing levels are filled.

## Image lightbox

- `#imageLightbox`: full-screen image viewer bound by `public/js/lightbox.js`. It supports image-only content and a sidecar details pane for things, NPC portraits, and the current location image. NPC and location lightboxes use the same escaped, item-style rich formatter as their hover tooltips, including applicable entity metadata, faction data, location danger level, dispositions/counts, and effects instead of a description-only card. A real upper-right `X` closes the viewer. On mobile the details pane stacks below the image in the shared scrollable viewer, and valid context-specific thing actions render in a shared button row above the image only at `768px` and below. Clicking the media pane, details pane, or transparent backdrop closes the viewer; Escape or a non-interactive keypress also dismisses it, while Tab and native button keyboard activation remain usable.

## Notes

- Most modals are toggled via `hidden` + `aria-hidden`.
- The inline script in `views/index.njk` contains the open/close logic and field wiring.
- `public/js/chat.js` owns the durable inline quest-offer cards, the standard-themed unresolved-quest reminder modal, and the shared slash upload modal flow.
- LLM prompt modals (`#addNpcModal`, `#thingEditModal` create mode, `#newExitModal`, `#craftingModal`, `#salvageIntentModal`) close immediately on submit; no visible waiting state is shown, and errors surface via `alert()` after closing. A craft, process, salvage, or harvest result classified as implausible is not shown as an error: the client displays a popup notification with the model-provided feasibility explanation and leaves state unchanged. Add NPC and Create Item/Create Scenery allow additional submissions while prior prompts are running. In Create Item/Create Scenery mode, `#thingEditType` and `#thingEditSlot` label their empty values as `Not specified`; selecting them leaves the generated seed's item/scenery type or slot unset.

## Shared persistent errors and standalone prompt feedback

[PageFeedbackController](../classes/PageFeedbackController.md) supplies escaped stack-bearing native dialogs, focus restoration/Escape behavior and strict prompt view/cancel/retry transport. Chat uses the shared error/action primitive while retaining its full prompt dock/mobile/viewer. Standalone registered mod pages show tracked job-owned progress without constructing Chat or claiming gameplay/input events.

Standalone consumers replace their own named snapshot with `setJobs(scope, jobs)` and use that same `ownerScope` for immediate `trackJob` updates. Clearing or replacing one scope leaves other consumers intact; omitted, terminal and paused records stop owning prompt rows. Stories includes current-project jobs, outline runs and owned transient New story generation. Library/story navigation or read-only saved projection removes project-job ownership; an active creation job remains scoped until completion or explicit cancellation/close.

## Stories dialog shell

All [Stories custom dialogs](../../mods/story-authoring/docs/StoryEditor.md#shared-dialog-shell) use one root-contained native `<dialog>` in the browser's top layer. They retain shared modal header/close chrome, forms and an optional form-associated footer, while a viewport-bounded body scrolls independently. The production glass container and page header cannot clip the modal title or controls. Shared PageFeedback errors open above the Stories dialog and restore focus to its preserved form. Escape, native cancellation, replacement and close share the editor's retained-draft lifecycle. Manual generation uses the same shell with an optional instructions form. Its narrow parent-suspension option retains and restores the exact New story body/footer DOM nodes, form listeners and focus, so Cancel does not discard or submit the underlying draft. Ctrl/Cmd+Enter targets only the currently active form.

Explicit `data-ctrl-enter-submit` targets also work in ordinary page forms: lookup stays inside the nearest dialog or form (document only for a target declared outside either). Automatic nearest-form Ctrl/Cmd+Enter remains restricted to modal controls; ordinary multiline text without an explicit target keeps normal editing semantics.

The Stories **Approve required story sections** dialog reuses that shell and optional footer to list the exact Play branch/scene queue approvals. Cancel receives initial focus; explicit Approve all and continue submits the captured scope and context, then resumes its prior Review/Prepare attempt. Cancel/Escape does not approve or synchronize game records; changed context requires new consent. See [StoryEditor](../../mods/story-authoring/docs/StoryEditor.md#approve-required-sections-and-continue).

## Shared technique dialogs

[TechniquesPanel](../classes/TechniquesPanel.md) adds one actor-agnostic native dialog lifecycle using shared modal/form chrome for Use, personal mechanics, catalogue creation/learning and discipline access. Native focus containment, Escape and restored trigger focus combine with existing Ctrl/Cmd+Enter submission and stack-bearing PageFeedback errors. Body scrolling preserves reachable actions on phones.

The active calendar and Worlds profile calendar compose the shared application-owned [CalendarEditor](../classes/CalendarEditor.md); seasonal tabs retain the same draft panels across reorder. NPC/Location effects and item target/equipper modifier fields use [StatusEffectEditor and ModifierEditor](../classes/StatusEffectEditor.md). Item fields without a visible control, including equipper duration, retain their stored metadata. Location offers attribute/skill modifiers matching its canonical incoming-effect normalization.


## Shared custom policy and remaining popups

[ModalStack](../classes/ModalStack.md) now owns top-owner Escape/Tab routing and
registered dismissal/pending/focus boundaries for Play/Chat custom shells. Native
top-layer dialogs retain key priority; nonmodal dialogs do not take it. Required
ability/recovery choices cannot gain generic Cancel. Existing no-trap/no-Escape
forms, staged barter/container decisions and pending guards remain explicit
policies. Feature callbacks retain draft cleanup, transport and save rules.

[AnchoredPopup](../classes/AnchoredPopup.md) also owns toolbar filter/sort/view,
Chat visibility and map edge/stub active lifetimes. It preserves their original
outside-event, selection and async action policy through options; layout and
viewport observers remain adapters. Header Tools uses native PopupDismissal. The
responsive mobile header retains desktop visibility/media-query/scrim state and
shares the exported focus-boundary utility. The full consumer register and
verification evidence remain in the UI widget merge master plan.

## Shared progress presentation and scrolling

[ProgressMeter](../classes/ProgressMeter.md) and
[ProgressMirrors](../classes/ProgressMirrors.md) now adopt existing prompt table,
collapsed/one-line and open-modal fill presentation. The same meter paints entity
image-generation overlays. Host progress curves, existing unknown/aggregate
normalization, TinyBrain waiting state, completion hold/pulse and throttle remain
unchanged. The library requires finite supplied fractions, keeps explicit zero and
adds no numeric clamp.

[ActionGroup](../classes/ActionGroup.md) retains native prompt controls across
snapshot updates; [SnapshotList](../classes/SnapshotList.md) reconciles Chat table
and standalone owned-job rows. App callbacks retain retries/cancel/pending policy,
IDs, scopes and connection ownership. [FollowScroll](../classes/FollowScroll.md)
shares queued-frame/selection mechanics across terminal and prompt viewers and
Chat's observed history log. Original per-owner readiness, Follow/force and
selection guards remain explicit; closing viewers cancels their queued frames.

[BusyButton](../classes/BusyButton.md), [StatusSurface](../classes/StatusSurface.md)
and [NoticeHost](../classes/NoticeHost.md) now share adopted native feedback
presentation. Busy exit receives current host eligibility, including mandatory
ability locks; status expiry cannot hide a newer error. The nonmodal spinner updates
its existing text child without dismissing stationary tooltips. Scene Illustration
uses PageFeedback's explicit shared notice host and persistent original-error UI.
Queue/request/job state remains app-owned.


## Family quantity selection

The server-rendered `familyQuantitySelectionEnabled` capability gates both the
browser allocation-service asset and the new table, so hot-updated views on an
older running server retain their established behavior. Crafting, processing and
salvage compose a transient registered ModalStack shell with a scrolling body and
reachable footer. Each rarity/absolute-level row has its ordinary native item icon
and owned hover tooltip, a quantity input and **0**, **1**, **max** shortcuts.
**All of everything** and **Zero everything** set all rows; a zero total cannot
apply. Initial selection is one unit at the lowest configured rarity/absolute
level; editing a slot preserves its quantities. If exactly one eligible unit is
available in total, the shared picker validates and selects it automatically
without opening the dialog or moving focus. Multi-unit stacks and families with
multiple available members retain the dialog. Enter or Ctrl/Cmd+Enter applies
the form, Escape/Cancel dismisses, and focus returns to the originating control.
See [FamilyQuantityPicker](../classes/FamilyQuantityPicker.md).
