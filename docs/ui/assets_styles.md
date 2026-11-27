# Styling and Assets

## SCSS/CSS layout
- `packages/ui-widgets/styles/`
  - Independent SearchableSelect, FloatingTooltip, modeless-window and Lightbox rules,
    with no app token/font/style imports. NativeDialog relies on native browser
    modal behavior and adopts the host's existing markup/theme.
  - `index.scss` builds to `packages/ui-widgets/dist/widgets.css`; the selector mixin
    is included by `main.scss` at its existing cascade position. Workflow/technique
    themes remain app-owned. Root `npm run widgets:build` compiles package/specimen
    SCSS and regenerates classic JS adapters; also run `npm run scss:build:main`
    after changes affecting the application's imported styles.
  - [Portable package](../../packages/ui-widgets/README.md) documents direct ESM/SCSS
    use and the standalone specimen.
- `public/css/_globals.scss`
  - Color palette, gradient, font family, and mixins.
  - The default font stack starts with Roboto; `main.scss` imports the Google Fonts Roboto variable family and sets the default body width axis to `100` and font weight to `400`.
  - Primary UI palette is defined here (glass background, primary blue, etc).
  - Shared app-header theme tokens live here, including the header surface, border, hover/action/active/accent colors, focus ring, muted text, control height/radius, and compact spacing.
- `public/css/main.scss`
  - Base layout and the bulk of component styling for the chat UI.
  - Read-only dialog tables use `.data-table` inside a keyboard-focusable `.data-table-scroll` region with an accessible label. Use a caption, scoped column/row headers and shared `.btn` actions. This tabular-details pattern is separate from inventory collection tables with entity actions/dragging; the technique formula-variable dialog is its current specimen. It inherits Roboto, modal colors, visible focus styling and horizontal overflow on narrow screens.
  - New Game's `.new-game-controls` resets native fieldset spacing and minimum
    width. Missing-world notices reuse `.status-message.info`, with scoped
    `.new-game-world-notice` spacing, a dark surface with white text, and
    underlined Worlds links above and below the disabled controls.
  - The shared `.app-header` uses SCSS placeholder inheritance (`%app-header-control-base`, `%app-header-control-interactive`, `%app-header-link-surface`, `%app-header-action-surface`, `%app-header-accent-surface`) plus CSS custom properties on `.app-header` for theme color overrides without rewriting component selectors. Header controls are namespaced and do not depend on generic `.btn` styles.
  - The app header renders a dark glass band with a crossed-swords SVG brand mark, primary nav labels `Play`, `New Game`, `Worlds`, `Mods`, `Lorebooks`, `System`, a native `Tools` disclosure, and chat-only `Save` / `Load` actions. The brand container stays `180px` wide on tablet and desktop. Above `900px`, its matching stable grid column gives the right-aligned navigation and game actions the remaining width; those controls share one content-driven wrapping flow so Save/Load follows Tools without overlap and the controls naturally remain on one row when they fit. Tablet-width viewports move nav to a horizontally scrollable second row. Phone-width viewports use a fixed compact top row and an overlaid two-column navigation panel with a page-dimming scrim; the open Tools menu expands inside that panel.
  - Play Save uses the native disabled state when no game is loaded, and `aria-busy` keeps it disabled during saving and its existing feedback hold. The existing mobile action mirrors that state; no separate disabled styling or observer is introduced. Debug's independent save control retains its own lifecycle.
  - The chat tab bar uses icon-only `.tab-button` controls with shared `.tab-button__icon` sizing, transparent button chrome, and a flush `.tab-bar` layout with no gap or bottom margin plus a subtle inset shadow.
  - At `540px` and below, the global icon bar, Adventure primary navigation, and the active smaller Adventure subnavigation form a measured fixed stack beneath the app header. CSS state attributes hide only inactive original Adventure panels/sections. The same live prompt-progress dock is fixed to the viewport bottom across all global tabs, and its measured height (including its safe-area padding) reserves content space.
  - The phone Chat pane uses `10px` horizontal/bottom log padding while retaining its `56px` control clearance, plus `10px` composer padding. Its dynamic viewport height subtracts the measured fixed header, navigation and prompt dock. The log absorbs available space and scrolls; the composer and status bar do not shrink, keeping Suggest actions and Send reachable. Player, Party, and Trackers share a `10px` sidebar inset; inner component padding is unchanged.
  - The Favorites tab uses `.favorites-panel` as a dark rounded content box matching the Factions tab detail-panel treatment: `18px` radius, translucent dark background, subtle white border, internal padding, and a soft dark shadow. Favorite cards include `.favorite-location-card__travel-time` as a compact route-time line between the region metadata and description.
  - The relationship graph tab reuses the map tab sizing rules and adds `.relationship-graph-panel`, `.relationship-graph-status`, and `.relationship-graph-status--error` for its Cytoscape container and explicit loading/empty/error states.
  - The map fast-travel action modal styles use `.map-fast-travel-confirm-modal`, `.map-fast-travel-summary`, and `.map-fast-travel-action-text`; Region Map, World Map, and Favorites player travel use that modal before the prompt-backed fast-travel flow continues, while character-menu story-tool teleports bypass it.
  - Live skill/attack check chat bubbles use `.check-results-*` and `.check-result-*` classes for grouped rows, collapsed `<details>` summaries, status/error/cache-hit borders, and expanded detail bodies that reuse the existing skill/attack breakdown markup.
  - `.llm-reasoning-debug-message` gives titled TinyBrain audit disclosures a teal accent and a visible keyboard focus outline. The Markdown body appears below the summary when opened.
  - Player input variants use `.user-input-question`, `.user-input-generic`, `.user-input-creative`, `.user-input-forced-event`, and `.user-input-comment` on the existing `.message` bubble. Questions/meta/creative/forced-event variants use dark slate/violet/amber/warm-red surfaces, white Roboto text, visible borders and normal bubble sizing. Comments retain ordinary user-message Markdown/geometry with a subtly muted blue-grey `rgba(112, 166, 192, 0.3)` background and no extra border. Their type label/filter identity remains, while only the displayed control `#` and first separator space are hidden; saved/editor text is unchanged. These rules live in `main.scss` and compile into `main.css`.
  - The play-page spinner/status feedback uses `.chat-spinner-status-bar` between the prompt-progress dock and chat input. It is hidden by default, switches to `.is-visible` for flex layout, uses a small `.chat-spinner-status-bar__spinner`, italic text, and `pointer-events: none` so it does not block chat or sidebar interaction. Request-scoped chat progress text is rendered in this same strip.
  - The one-line prompt-progress tracker places tightly spaced eye/cancel/retry controls before the prompt name, keeps those white SVG icons fully bright with a slight white glow on hover/active, gives the prompt name a fixed 60% desktop allocation with medium-bold weight and ellipsis overflow, appends `(and N more)` when multiple prompts are running, and relaxes the label width on mobile.
  - Prompt-progress viewer windows are modeless `.prompt-progress-viewer` floating dialogs with `pointer-events: auto`, no backdrop, draggable headers, native resize, and stacked auto-anchored offsets so opening multiple prompt snapshots does not force the rest of the interface inert.
  - Terminal failures use the shared prompt-viewer shell with `.prompt-failure-viewer`, a warm-red reason panel, readable dark-surface count tiles and expandable stack details. Its content scrolls independently; narrow-screen anchoring keeps both running and failed viewers inside the viewport horizontally.
    The shared head loads `widgets/prompt-windows.js` for this same shell on Play and standalone pages; PageFeedback subscribes to terminal failures outside Play.
  - The player-input request panel uses `.player-input-request-panel.is-confirmation` when a destructive chat tool asks for confirmation; that mode hides the answer label and textarea while keeping the same draggable modeless panel styling and server-supplied confirm/cancel buttons.
  - The Adventure-tab location panel keeps the shared glass `.container` styling but overrides the nested `.location-block .container` shape so only the bottom-right corner remains rounded.
  - At `768px` and below, the Adventure location panel reduces that container's padding from `20px` to `10px`, increasing usable horizontal space without changing nested content padding.
  - The main Adventure layout uses a flush `.chat-wrapper` with no inter-column gap.
  - The Adventure-tab `.chat-sidebar` outer panel also keeps only the bottom-right corner rounded.
  - Desktop Adventure layout exposes slim `.adventure-resize-handle` separators for the location and player/party columns. They use `col-resize`, highlight on hover/focus/drag, disable text selection while dragging, and are hidden in the stacked narrow layout.
  - The nested `.chat-wrapper` sets `min-width: 0` so wide chat descendants do not make the middle chat column exceed the width left by the resized side panels.
  - On narrow/mobile layouts, the Adventure stack clears the desktop fixed-height/inner-scroll chain (`.main-content` / `.tab-panels` / `#tab-adventure` / `.adventure-content` / `.chat-wrapper`) so `.location-block > .container` and `.chat-sidebar` grow with content.
  - The chat sidebar Abilities picker uses `.player-abilities-modal`, `.player-abilities-grid`, `.player-abilities-card`, and `.player-abilities-empty` hooks. It inherits the shared modal dialog surface and `.npc-view-ability-card` styling from the View modal, but the scoped player-abilities rules do not add backdrop blur.
  - The chat sidebar Skills picker uses `.player-skills-modal`, `.player-skills-grid`, `.player-skills-card`, and `.player-skills-empty` hooks. It inherits the shared modal dialog surface and `.skill-card` rank-card styling from the View modal, but the scoped player-skills rules do not add backdrop blur.
  - The chat sidebar tracker list uses `.chat-trackers-*` and `.chat-tracker-card*` hooks. `percentage` and `x_out_of_total` tracker cards add `.chat-tracker-card--progress` plus `--tracker-progress-percent` so `main.scss` can draw a clamped display-only background progress fill under the name/value row. Tracker card edit/delete controls are absolutely positioned overlays with no reserved card padding, use the top local tracker-card stacking layer, then fade in on hover/focus.
  - Compact thing-list popovers promote their owning `.thing-list-panel` with a temporary `.thing-list-panel--popover-open` stacking class so location item/scenery text cannot paint above an open filter or sort popup.
  - Open item context menus use the `.entity-context-menu--floating` body-level positioning class while open, so Scenery menus can paint above the Things section and modal inventory/crafting menus are not clipped by scroll containers; the floating menu width shrinks to the widest visible option.
  - Closed entity context menus are outside layout from the moment the cards are rendered. This keeps their height out of the scroll range in inventory, location, crafting, module workbench, container, barter, and NPC lists. The menu is laid out when opened and remains anchored to its trigger.
  - Thing-list icon surfaces opt out of native mobile long-press image/callout behavior (`-webkit-touch-callout`, image drag, and selection). Modal item icons retain native touch scrolling; modal custom touch dragging and native drag starts are disabled only on viewports `768px` wide or narrower, while wider layouts retain drag/drop even on touch-capable computers.
  - The thing-container inventory modal uses `.thing-container-modal__*` classes for a wide two-column layout, compact visible-item bulk buttons, dashed drag/drop zones, breadcrumb buttons, touch-drag ghost styling, and generated-content loading spinner sizing that reuses the barter modal loading pattern. At `860px` and below, its panels stack at natural height and the top-aligned overlay scrolls instead of limiting the dialog or item grids to viewport height. The barter modal uses the same natural-height outer-scroll pattern at `760px` and below.
  - Character view ability cards use `.npc-view-ability-*` classes and visually mirror the player level-up ability selector cards without inheriting the selector's clickable/selected behavior. Shared `.ability-type-*` classes color-code active/passive/triggered ability names, uppercase type labels, and NPC editor ability type controls.
  - Ability cards append `.npc-view-ability-attachments` summaries. The native `.ability-attachments-dialog` reuses shared modal, form, button, and technique mechanics controls; scoped fieldsets keep each permanent effect and its technique entries together. Modifier rows expose fixed and percentage fields, and phone widths stack controls while retaining a scrolling body and reachable footer. The authoritative source is `public/css/main.scss`.
  - Compiled output: `public/css/main.css`.
- `public/css/_item-catalogue.scss`, included by `main.scss`, styles the [ItemCataloguePanel](../classes/ItemCataloguePanel.md) list/detail composition using shared forms, buttons, effect cards and read-only tables. It provides a 35/65 desktop split and phone detail drill-in with Back at 540px and below. Its output is included in `main.css`.
- `public/css/_status-effect-editor.scss`, loaded after the legacy row rules in `main.scss`, places the shared [StatusEffectEditor](../classes/StatusEffectEditor.md) labels above their controls. Description and modifier lists span the desktop grid; narrow layouts stack fields. Static item cause-effect fields retain their existing layout.
- `public/css/_input-theme.scss`, emitted last by `main.scss`, supplies the temporary
  shared app input-contrast override: textual/data inputs, textareas, selects and
  native options use a solid dark `#0f172a` background and white text, with readable
  `#cbd5e1` placeholders and disabled options. `color-scheme: dark` also themes
  native number spinners and select chrome. App-owned `--airpg-input-*` properties
  hold these colors. Narrow `!important` color/background declarations cover
  component and inline colors even when page styles load after `main.css`; borders,
  focus/error treatment, disabled opacity, geometry and behavior stay local.
  Checkbox, radio, range, color, button, submit/reset, file, image and hidden input
  roles are excluded. Portable widget defaults are unchanged. Author changes in
  this SCSS partial and run `npm run scss:build:main` for the shared compiled output.
- `public/css/settings.scss`
  - World Profiles page layout and field styling, including the structured Calendar tab editor rows, sub-tabs, dynamic select stale-state styling, and compact responsive layouts.
  - The modules mod's `slotTypes` setting uses `.modules-slot-types-editor` row controls in the Worlds editor for add/remove/edit behavior while persisting as the normal namespaced `modSettings.modules.slotTypes` array.
  - Compiled output: `public/css/settings.css`.
- `public/css/config.scss`
  - System Configuration and Mods page tab layout, config content spacing, and YAML override textarea sizing.
  - Compiled output: `public/css/config.css`.
- `mods/modules/public/css/modules.scss`
  - Styles installed-module tooltip/lightbox rows, including the small module icon shown to the left of each module name, plus module slot-type editor rows.
  - Compiled output: `mods/modules/public/css/modules.css`.
- `public/css/lorebooks.css`
  - Lorebooks page styling (no SCSS source in repo).
- `public/css/map.css`
  - Shared container styling for Region and World map tabs.

## Portable native foundations

[FoundationStyles](../classes/FoundationStyles.md) supplies declaration-only field,
button/icon, focus/disabled, surface, badge and table/scroll mixins. App selectors
include them at their existing cascade positions with explicit current values;
branding, fonts, responsive grids and domain colors stay local. Independent package
CSS exposes opt-in `.uiw-*` rules and local theme properties without restyling
unclassed controls. The standalone foundations specimen demonstrates default and
locally themed native controls plus long-content tables. See the
[foundation plan](../superpowers/plans/2026-11-05-portable-visual-foundations.md).

## Images
- `public/generated-images/` is the image output directory for entity images; persisted image IDs are displayed through `/api/images/:imageId/file` so PNG/JPEG/WebP/GIF files do not require extension-specific client URLs.
- `mods/<mod>/assets/` stores mod-owned image/icon assets served at `/mods/<mod>/assets/...`. Runtime hooks such as Thing image badges use `scope.getModAssetUrl(...)` to reference these files.
- `mods/modules/assets/module.svg` is the bundled installable-module badge icon and tooltip fallback thumbnail.
- `mods/modules/assets/modular.svg` is the bundled modular-item badge icon for items with module slots.
- `public/icons/` stores static UI icon assets (for example, `sword-shield.svg`).
- `assets/fluentui-emoji/crossed_swords_color_classic.svg` is the favicon and app-header brand mark. During active prompt progress, `public/js/chat.js` temporarily draws that mark into a canvas favicon over a dark blue bottom-to-top progress fill, then restores the static SVG when no prompts are running.
- Single-color SVG icon assets use `#ffffff` for their explicit fill/stroke color. Multicolor emoji/logo SVGs keep their original palette and gradient definitions.
- `assets/material-icons/misc/sword_shield.svg` combines the upper-right-pointing sword from Google's Material Symbols Outlined `swords` icon with its outlined `shield` icon. The 24px white SVG uses a transparent mask clearance around the sword to separate the overlapping shapes; black inside the luminance mask only cuts transparency and is not a visible color. Source links and modification notes are embedded in the SVG; the existing `assets/material-icons/LICENSE-2.0.txt` covers the Material source assets.
- `assets/material-icons/app-nav-icons/` stores mask-friendly app-header icons for New Game, System, Tools, Save, Load, Debug, and Player Stats. App-header masks also reuse existing game-tab icons for Play, Worlds, and Lorebooks, and `assets/material-icons/misc/puzzle.svg` for Mods.
- `assets/material-icons/game-tab-icons/relationship.svg` is the Relationships tab icon. It follows the same single-color white SVG convention as the other Play tab icons.
- `assets/material-icons/misc/compress.svg` and `assets/material-icons/misc/expand.svg` are used by the docked prompt-progress tracker mode buttons and rendered as white right-aligned controls in the one-line state. `assets/material-icons/misc/view_prompt.svg`, `restart.svg`, and `cancel.svg` are used by the prompt row action buttons, rendered as white icons on transparent borderless buttons. `visibility.svg` is the white eye icon for the chat bubble type filter. `merge.svg` is the white item-stack combiner control used in real item-list headers. `star.svg` and `star_solid.svg` provide matching outlined/solid star variants, including the borderless transparent current-location favorite toggle inset `4px` from the image corner.
- `public/js/image-manager.js` coordinates image job requests and updates.
- `public/js/lightbox.js` adapts the portable [Lightbox](../classes/Lightbox.md) to the full-screen viewer roots, PageFeedback errors and application overlay priority. Its SCSS mixin is included at the existing `main.scss` cascade position and also builds into the independent package stylesheet.
- [ImageFrame](../classes/ImageFrame.md) owns native image/placeholder replacement and lightbox-binding cleanup. Image jobs, badges and progress overlays remain application renderers.
- [CollectionView](../classes/CollectionView.md) supplies list/grid/table/count/empty presentation to the existing shared item renderer. Item rules and per-operation state remain its adapters.

## Shared modeless action choosers

[ModelessChooser](../classes/ModelessChooser.md) owns the common abilities, skills
and discipline technique picker lifecycle. `.modeless-chooser` passes pointer
events through its shell, while the shared dialog surface remains interactive.
`.action-card` and `.action-card-content` place a native insertion button beside
the [ActionImages](../classes/ActionImages.md) 64px lazy icon and independent image
menu. `.player-techniques-*`, `.technique-source`, `.technique-cost`,
`.technique-effect` and `.technique-availability` style the new discipline cards;
`.chat-player-disciplines` stacks full-width sidebar rows beneath the unchanged
four existing player controls; `.chat-player-discipline-row` places a 32px lazy
discipline icon/menu inside the picker button's visual bounds using sibling
controls, with an inset label and independent menu hit target, and
`.techniques-discipline-heading` pairs the same icon with overview headings.
The ability chooser's hover/focus details reuse `.tooltip-thing` and
`.tooltip-entity`; `.tooltip-ability` adds the existing type-colored border and
emphasizes a distinct short summary above the full description.
Shared status presentation uses `.tooltip-effect-section` and `.tooltip-effect-card`
inside existing tooltips. The inset navy card has a left accent, compact white
name, duration badge, muted description, and an optional semantic
`.tooltip-effect-card__table` with Stat/Change headings. Signed fixed and percent
values retain their own color classes. Zero modifier components are omitted from
effect tables and ability summaries; rows with no nonzero component are omitted.
Prose-only effects have no empty table.
The same classes serve NPC/location active effects, ability attachments, and
item target/equipper effects without widening the outer tooltip.
Shared floating tooltips stay within the viewport and scroll internally when
their content exceeds the available height. A short hover bridge keeps the
tooltip open while the pointer moves from its source to the scrollable card.
The blocking level-up card grid uses the same `.action-image` control as a sibling
of the selection button and thumbs-down button. Its responsive columns reserve
room for all three hit targets, and an open image menu stacks above nearby cards.
The shared image-menu trigger uses horizontal dots at the image upper-right,
transparent border/background and a visible keyboard focus outline. All authoritative rules remain in `main.scss`.

## Shared popup dismissal

[PopupDismissal](../classes/PopupDismissal.md) composes native `details`/`summary`
disclosures with capture-phase outside/action/Escape dismissal and exclusive
opening. ActionImages uses this lifecycle while retaining its existing transparent
upper-right trigger and themed panel styles. Thing, NPC, Location-image and
map-location context menus, collection toolbars, chat filters and map-edge menus
use [AnchoredPopup](../classes/AnchoredPopup.md) for their active subscriptions,
dismissal and portal cleanup. Their placement and domain actions remain
application adapters. Header Tools uses the native PopupDismissal service;
the responsive navigation drawer retains its layout controller and shares the
focus-boundary helper. The [master ledger](../superpowers/plans/2026-11-05-ui-widget-merge-master.md)
records their preserved policies and verification.

## Shared choice widget

The shared [SearchableSelect](../classes/SearchableSelect.md) widget uses
`.searchable-select__search` above a native `.searchable-select__select` for
single choices, or scrollable `.searchable-select__choices` for multiple
checkbox choices. Its styles live in `main.scss`, and the workflow editor
reuses the existing form-grid and form-group primitives.
Workflow grids use two columns with shrinking tracks on desktop and one column
at `768px` and below, including nested resolution fields. Workflow form groups
and native controls allow shrinking within their column so long model names
cannot push fields beyond the viewport.

The workflow's optional LoRAs occupy a full-width table with wrapping filenames,
compact numeric strength fields and remove buttons. The Add LoRA search/dropdown
reuses `SearchableSelect`, alongside an explicit add button that stacks below it
at `480px`. Component layout styles live in `.image-workflow-loras` in
`main.scss`; shared selection and row interaction behavior remains in the portable
widgets.

## Client templates

- `public/templates/plausibility.njk` is rendered in the browser via Nunjucks
  (used for plausibility insight tooltips).
- `views/popups/plausibility.njk` is the server-side copy.

## Vendor libraries (public/vendor)
Loaded on the chat page:
- `cytoscape.min.js` plus `layout-base.js`, `cose-base.js`, `cytoscape-fcose.js`, `cytoscape-euler.js`, and `public/js/cytoscape-convex-hull.js` for Region Map, World Map, and Relationship Graph rendering.
- `json-viewer.js`, vendored from `@andypf/json-viewer`, registers the `andypf-json-viewer` web component used for tool-call debug JSON sections. Result/Error `content` fields are pulled into adjacent `.tool-call-debug-content-field` preformatted blocks so escaped XML remains readable while the surrounding JSON stays inspectable.
- `markdown-it.min.js` for chat markdown rendering.
- `nunjucks.js` for client-side templating.
- `fitty.min.js` and `vaadin.js` are present in `public/vendor/` but are not included by the checked templates.

## Notes
- The chat UI relies on SCSS variables and mixins in `_globals.scss`.
- Markdown/prose tables in chat messages (`.message .message-content table`) use
  alternating row backgrounds (top row shaded at `rgba(0,0,0,0.25)`), `border-spacing: 0`,
  top-left cell alignment for all `th`/`td`, and default cell padding `0 1em` with reduced
  outer-edge horizontal padding (`0.2em`) on each row's first/last cell. Markdown-rendered
  tables are wrapped in `.message-table-scroll` so they span the content width and provide
  horizontal scrolling when content is wider than the message area.
- Markdown code fences / preformatted blocks in chat messages (`.message .message-content pre`)
  use `white-space: pre-wrap`, `overflow-wrap: anywhere`, and `word-break: break-word` so
  long lines wrap inside the message column instead of forcing horizontal overflow.
- New-exit map pills use `.turn-diff-drawer__new-exit-pill` inside the turn state-diff drawer and
  `.event-summary-new-exit-pill` in standalone/initial event-summary rows. Both share the compact
  rounded cyan pill treatment and keyboard-visible focus ring.
- What-changed body names use `.item-summary-name` and `.summary-entity-name`
  with bold weight 700; item names retain the configured `rarity-*` color classes.
  Entity chips and exit-navigation pills also use weight 700, while grouped
  character headers keep their existing bold styling. The source is `main.scss`.
- Item tooltip styling includes stacked tooltip cards (`.tooltip-thing-stack*`) so hovering an
  equippable item can show currently equipped compatible-slot items beneath the primary card.
- The shared image lightbox supports an optional two-pane thing-view mode driven by
  `.image-lightbox--details`, `.image-lightbox__media`, and `.image-lightbox__details`,
  reusing tooltip-card markup inside the right-hand pane. Desktop keeps the image
  in a left column capped to `67vw` and vertically centers the tooltip pane without stretching it
  full-height, while mobile switches the panes vertical and makes the overall viewer scrollable.
  Clicking either pane or the surrounding backdrop dismisses the lightbox.
- Shared theming primitives for entity cards/menus live in `public/css/main.scss`:
  `.entity-card`, `.entity-icon`, `.entity-image`, `.entity-name`,
  `.entity-context-menu-button`, `.entity-context-menu`, `.entity-context-menu-item`.
  Compatibility classes (for example `.location-entity-*`, `.inventory-*`, `.npc-card-menu*`)
  are emitted in templates/scripts, while unified styles bind to
  the shared `entity-*` classes.
- Shared portrait health bars include a `.health-bar-readout` overlay positioned directly
  above the bar, using white text with a black outline plus a subtle drop shadow; size is tuned
  per bar variant through CSS custom properties on `.health-bar`, `.chat-health-bar`, and
  `.npc-health-bar`. Readout text displays current/max health as upward-rounded integers even
  though the underlying health values may be fractional. Floating `.health-change-float`
  change numbers drift and fade over five seconds before the client removes them on the
  CSS animation end event.
- Health, need and vehicle travel fill widths use the portable `ProgressMeter`
  through the existing Play renderers. Health/need percentages retain their existing
  one-decimal rounding before presentation; host readouts, ARIA, bounds, colors,
  transitions and health-change animation remain authoritative. Known need/card
  rebuilds and removals destroy their meters, while final pagehide releases only
  resource roots and cached pagehide retains them. Tracker whole-card gradients
  and native item-charge progress keep their distinct rendering. See the
  [resource meter plan](../superpowers/plans/2026-11-05-resource-meter-consolidation.md).
- Portrait cards also share `.character-level-badge` for the top-left bare `L.<level>` text on player
  and NPC portraits, using a `3px` black stroke for readability. The player portrait adds `.chat-player-level-badge`, while the unspent-points
  warning triangle is anchored from the shared chat-health-bar geometry instead of the portrait's
  top-left corner so it sits lower-left, just above the bar.
- Portrait containers reserve their configured render aspect ratio through
  `--character-portrait-aspect-ratio`. NPC cards, party cards, and the character-view modal use
  that shared variable; `.chat-player-portrait` uses the separately injected
  `--player-portrait-aspect-ratio` because the player host has distinct overlay/layout behavior.
  Both variables are precomputed from the effective character image width/height before placeholders
  render, preventing empty portraits from starting square and resizing after image load. Responsive
  `.entity-card--npc` sizing uses the available half-row width as its flex basis (while retaining the
  shared minimum), so child image intrinsic size cannot make populated and empty NPC cards diverge.
- Portrait condition indicators share the level-stack slot just below the bare `L.<level>` text.
  Dead NPC/party cards position a skull icon plus optional corpse countdown there, while alive
  actors with status effects that drain `Health` render a red blood icon from
  `assets/material-icons/misc/health_blood.svg` plus the summed `-x` per-round loss. These
  indicators use the same black-outline treatment instead of a pill background, with icons
  scaled to the line height via `1em` sizing so they track their adjacent text.
- Thing thumbnails on item/scenery cards also use a shared `.thing-count-badge` overlay in the
  lower-right corner of the image area. Items always show their persisted `count`; scenery
  hides the badge when `count === 1`.
- Thing thumbnails can also render mod-registered image badges through `registerThingImageBadge`.
  The shared renderer groups badges by image corner, keeps built-in action badges in the
  bottom-left badge bar, renders `mask` badges as white CSS masks with a subtle glow, and
  renders `image` badges directly for raster or full-color assets. The bundled implants mod
  uses this path to place a configurable badge in the upper-left corner of implant-compatible
  item images. Its default preset uses `mods/implants/assets/microchip.svg`; the tattoo preset
  uses `mods/implants/assets/image.svg`.
- The bundled modules mod uses separate badge assets: `modular.svg` for module-compatible base
  items and `module.svg` for installable module items. Both badges render in the upper-left image
  corner. Installed module summaries use `.modules-tooltip-module__*` classes in tooltip/lightbox
  content, and occupied module-workbench slot previews contain-scale installed module thumbnails
  so the full image remains visible inside the small preview. Direct modular-card drop installs use
  `.thing-module-drop-target.is-drop-hover` for the purple valid-target outline. Module-compatible badges can also render
  `.entity-image-badge__slot-count` in the badge's upper-right corner, using white text with a
  black shadow to show occupied/total slots such as `1/3`.
- Built-in container badges can render `.entity-image-badge__lock` when the Thing has
  `requiresCheckToOpen`; the lock uses `assets/material-icons/misc/lock.svg` as a CSS mask,
  `#ff4444` fill, and `62.5%` badge-relative sizing in the badge's upper-right corner.
- Thing-list panels in NPC inventory, location item/scenery sections, crafting, module workbench, and container inventory share the
  inventory-style thing-card DOM builder in `views/index.njk`, with shared control/popup
  classes in `public/css/main.scss` such as `.thing-list-panel`, `.thing-list-panel__header`,
  `.thing-list-panel__controls`, `.thing-list-filters-shell`, `.thing-list-sort-shell`,
  `.thing-list-view-shell`, `.thing-list-filters-row`, `.thing-list-panel__icon-toggle`,
  `.thing-list-sort-option`, and `.thing-list-view-option`. Narrow panels switch to a
  popover-style filter shell anchored to the shared icon-only filter toggle button, while
  sort and view each stay in their own popup. The shared control icons come from
  `assets/material-icons/inventory-view-icons/filter.svg`,
  `assets/material-icons/inventory-view-icons/sort.svg`,
  `assets/material-icons/inventory-view-icons/view.svg`,
  plus the per-sort glyphs (including `sort_chronological.svg` and `sort_quantity.svg`)
  and the `cards.svg` / `table.svg` / `grid.svg` / `grid_small.svg` view icons in that same folder. The repeated toggle, sort-shell,
  and view-shell markup comes from the
  shared `views/_includes/thing-list-filter-toggle.njk` macros so panels stay in sync.
  Size-related tuning for shared item/scenery imagery is centralized in the
  `// Shared thing-view sizing tokens` block near the top of `public/css/main.scss`,
  covering the classic-card container, base icon size, grid/tile sizing, table image cell,
  overlay badge bar, count badge, action-icon list, and the item `•••` context-menu button.
  Shared view-mode presentation is handled by `.thing-collection-view--table`,
  `.thing-table`, `.thing-table-row`, `.thing-table-row__icon-cell`,
  `.thing-table-row__content`, `.thing-table-row__utilities`,
  `.thing-collection-view--grid`, `.thing-collection-view--small-grid`,
  `.thing-table-row__icon`,
  `.thing-action-icon-list`, `.thing-grid-tile`, `.thing-grid-tile__icon`,
  `.thing-grid-equipment-pill`, and `.thing-grid-equipment-feedback`; grid modes use a `1px` tile gap and a `2px`
  rarity-colored border on the image/icon itself. Inventory-style grid views that allow equipment actions render the slot label as a top-center pill, with a solid equipped state, an outlined available state, and centered `Equipped`/`Unequipped` fade feedback after toggles. `Small Grid` overrides those shared
  sizing tokens to `0.7x` with SCSS math so the tile, image, count badge, overlay badge bar,
  grid equipment pill, and context-menu button all shrink together without transform scaling. Table mode uses a real
  HTML table (`<table>/<tbody>/<tr>/<td>`) with collapsed borders; its image cell and row height use
  a shared `0.5x` scale derived from the base icon size, the title cell is explicitly left-aligned and vertically centered, and its `•••` context-menu button/menu are absolutely anchored from `.thing-table-row__content` instead of the utilities cell.
  Inventory-style tables additionally opt into `.thing-table__head` / `.thing-table__head-cell`
  for a blank icon header plus `Title`, `Level`, `Value`, `Equip`, and `Actions`, along with
  `.thing-table__col--level`, `.thing-table__col--value`,
  `.thing-table__col--equipment`, plus the matching `.thing-table-row__level`,
  `.thing-table-row__value`, `.thing-table-row__equipment`, `.thing-table-row__equipment-inner`,
  and `.thing-table-row__equipment-label` cell styles so `Level`, `Value`, and `Equipment Slot`
  render as dedicated columns, with the equipment cell hosting the `Equip` / `Unequip` button.
  Location item/scenery tables use the slimmer three-column variant. The shared default view is `Grid`;
  row and cell borders are styled as collapsed `2px` lines with zero spacing. The shared list container also gets semantic mode classes
  for downstream styling hooks: `.view-classic-mode`, `.view-table-mode`,
  `.view-grid-mode`, `.view-grid-mode-large`, and `.view-grid-mode-small`.
  Real item-holder panels additionally use `.thing-list-combine-toggle` for the AI-backed stack combiner, and the modal uses
  `.thing-stack-combiner-modal__*` plus `.thing-stack-combiner-card*` for the selectable keeper-card grid. Its footer stays on the shared
  `.modal__actions` and `.button` / `.button-primary` / `.button-secondary` modal button pattern.
  Crafting cards also add a red equipped-state outline via `.crafting-inventory-card.is-equipped`
  so equipped items are visually blocked from slot assignment until unequipped.
  `.crafting-inventory-card.is-non-empty-container` greys out non-empty containers that must be emptied
  before they can be selected as crafting inputs.
  The crafting inventory grid also carries the same `8px` top separation below filters as the
  player inventory grid for consistent spacing after the radio filter row.
- NPC memories/goals editors share `npc-list-editor-*` base classes for modal layout,
  row controls, and actions; compatibility `.npc-memories-*`/`.npc-goals-*` classes remain on
  markup for compatibility.
- Long names are handled client-side before render: when names exceed 40 characters,
  the UI wraps the name in a `<div class="entity-name-long">` so sizing/line-height is
  style-driven (`font-size: 0.75em`, `line-height: 0.85`, centered text); regular names
  use line-height `1.25`.
- Item/scenery card names also trigger the same compact-name wrapper when any word in the
  name is 12+ characters, even if the full name is under 40 characters.
- Skill allocation controls use `.skill-add-row` for inline add inputs and
  `.skill-remove-btn` for the compact remove button styling.
- Faction reputation tier thresholds in the faction editor use `.faction-tier-threshold`
  with a fixed input width of `6em` in `public/css/main.scss`.
- Settings editor tabs use `.editor-tabs` with a fixed height of `80px` in `public/css/settings.scss`.
- `.points-warning` reserves space for pool warning text so layout doesn't jump.
- Pool warning visibility is toggled with `visibility` (not `display`) so that reserved help-text height remains stable.
- Scrollbars are themed via the shared `@mixin themed-scrollbar` in `public/css/_globals.scss`; target width/height is `1ex`, with a rounded gradient thumb matching the primary blue/purple UI palette.

Entity image error handlers ignore already-detached images during page refresh. An attached failed image retains the existing visible placeholder; stale load events cannot dereference a removed parent.

The independent [Lightbox](../classes/Lightbox.md) now owns its exact structural
SCSS in `packages/ui-widgets/styles/_lightbox.scss`; `main.scss` includes that
mixin at the original cascade position. Its app adapter retains image/details and
mobile action providers, persistent original-error feedback and actual visual
keyboard ownership. [ImageFrame](../classes/ImageFrame.md) owns only native
image/placeholder replacement and binding disposal; imageManager jobs, URL/display
selection, badges and progress remain in the entity adapter. Detached image events
cannot overwrite newer frame content.
