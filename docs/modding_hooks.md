# Modding Hooks

## Overview
Runtime mods register behavior through the shared `ModExtensionRegistry`. `ModLoader` gives each `mod.js` a scoped `register(scope)` object, so registrations are namespaced to the active mod through helpers such as `scope.registerChatTool(...)`, `scope.registerXmlEvent(...)`, and `scope.registerEntityField(...)`.

Registry-backed hooks are process-local. The enabled mod set is fixed at startup; changing mod enablement on disk requires a restart before runtime hooks, defs overlays, static assets, scripts, styles, or validators change.

## Gameplay and Runtime Lifecycle

- `scope.registerGameplayRequestGuard(fn)` registers a synchronous guard receiving `{ req, currentPlayer, runtimeGenerationId }` before API `POST`, `PUT`, `PATCH`, and `DELETE` handlers. Guards run in registration order, including for mod routes, and choose their own path exclusions. Throw an `Error` with optional `statusCode`/`status` and `code` to reject the request; the response includes its message and original stack. Unregistered guards leave ordinary gameplay unchanged. Allow lifecycle/control routes such as load, new-game, and cancellation when enforcing exclusive gameplay ownership.
- `scope.registerRuntimeResetContributor(fn)` registers a synchronous callback receiving `{ reason, runtimeGenerationId, currentPlayer }` whenever runtime generation advances for new-game or load/rollback. Use it to invalidate transient runs and outstanding decisions. Errors remain explicit and abort the affected operation; no saved execution state is automatically restarted.
- `scope.registerTurnCompletionContributor(fn)` registers a synchronous callback receiving `{ req, responseData, statusCode, currentPlayer, runtimeGenerationId }` at the final `/api/chat` response boundary, after response-time due vehicle/scheduled-event work and memory scheduling. It is notified at most once per chat request, before JSON is sent, even if the browser disconnected. Active-turn tracking remains until the async route actually exits, rather than releasing on browser disconnect. The generation belongs to the original request; compare it with the live generation before committing mod state. Error payloads and recovery outcomes require inspection: HTTP success alone is not proof of a fully successful turn. Preflight quest/ability gates notify this hook with their original error payload and status; they do not submit or complete a gameplay turn. Hook errors propagate; previously applied game mutations are not rolled back.
- `scope.registerGameplayRequestSettlementContributor(fn)` registers a synchronous callback receiving `{ req, currentPlayer, runtimeGenerationId }` when a canonical quest-confirmation or player ability-submission handler actually settles, including after a browser disconnect. It runs in the handler's `finally` with the player and generation captured at entry. These operations join the same active-gameplay busy/load-drain barrier as chat turns; response close does not release them. This hook observes settlement, not success, and does not count a gameplay turn. Callback errors propagate through Express; release of the drain barrier always runs.
- All lifecycle registration helpers require functions and reject asynchronous contributors. Throwing preserves the original error; an empty registry is a no-op.
- `scope.getRuntimeGenerationId()` returns the live process-local generation. Validate it at submission, rather than trusting a decision-time snapshot across loads.
- `scope.isGameplayBusy()` reports an active chat/quest-confirmation/ability-submission handler, player movement lock, continuity task, or game load/new-game preparation. Check immediately before acquiring exclusive run ownership so a new controller cannot overlap an existing manual turn or choice.
- `await scope.waitForTurnContextWork()` settles tracked plot summary/expander/analysis, supplemental/offscreen notes, mystery cleanup, tonal evaluations, travel/party memories, and threshold-triggered history summaries, including their application work. It also observes errors caught during ordinary chat world-time snapshots, autosave checkpoints, status-effect/need-bar updates, corpse processing and attack/plausibility checks, main-entry summaries, location-memory updates, event and quest checks/application, post-event location resolution, enforced travel, random events and NPC turns, and synchronous continuity scheduling. A normal HTTP response does not hide those failures from settlement. Errors already reported through response maintenance/quest error arrays or recovery branches are not recorded again, and optional prose polish, notification and image failures do not gate settlement. It excludes image jobs and player-only improvement suggestions. It rejects on runtime replacement or an observed continuity error, preserving the original error. Observed errors are consumed by the wait and cleared on runtime reset. Load and new-game share a busy barrier acquired before preparation and released in the actual handler finally, including after disconnects. Both advance the runtime generation, cancel outstanding prompts/input/image work, and drain accepted chat/choice handlers and old-generation context work before configuration/world mutation. New-game holds the barrier through calendar, ability-option and intro preparation and reuses the already-advanced generation for registry reset. The replacement operation itself does not join the gameplay set it drains. Concurrent runtime-changing requests are rejected with HTTP 409; cancellation/drain failures preserve the original stack and release the barrier.

## Browser Gameplay Integration

- `window.AIRPG_CHAT.dispatchAutomatedMessage(text, options)` reuses ordinary HTTP submission, stream rendering, and refreshes. Optional `modRequest` is forwarded unchanged in `/api/chat`'s request body so a gameplay guard can validate mod-owned run/decision identifiers.
- `requireSuccessfulTurn: true` rejects empty input, pending quest/ability gates, transport failures, missing narrative results, server errors, quest/maintenance errors, and recovered/skipped/early-halted turns. It does not automatically resubmit recovered turns. A result error carries `turnPayload` and preserves the server stack when present. Existing callers retain their previous behavior when the option is omitted.
- `refreshChatHistory({throwOnError:true})` and `checkLocationUpdate({throwOnError:true})` validate HTTP/data and propagate original refresh/render errors. Strict automated submission uses these flags; location refresh also awaits player overview, party and location rendering. `window.updateInventoryDisplay(player,{throwOnError:true})` and `window.refreshParty({throwOnError:true})` propagate their underlying refresh errors. Ordinary manual callers keep their previous default behavior. Optional Story Tools refresh failures do not gate automatic protagonist decisions.
- `window.AIRPG_CHAT.registerPlayerInputRequestHandler(handler)` registers an ordered async handler receiving the realtime input-request payload. Resolve `true` after claiming the request or `false` to use the standard input/recovery UI. Other return types and thrown errors are explicit failures. The return value is an unsubscribe function. Core UI does not decide which questions a mod may answer; that policy belongs to the mod.
- `window.registerPlayerAbilitySelectionHandler(handler)` registers a synchronous ability-selection UI controller. It receives the resolved pending selection before option generation/modal display; return `true` to claim the interaction and close any obsolete human-selection modal, or leave it unclaimed for the normal UI. The registering controller must resolve the canonical choices through the existing validated submission API. Registration returns an unsubscribe function. The existing `requestPlayerAbilitySelectionFlow({pendingPayload,force})` reconciles the canonical result and still closes the modal when selection is complete.
- `requestUserInput` yields a staged prompt's retained queue reservation while awaiting an answer, because a mod input responder may itself run an LLM prompt. The parent reacquires its permits before continuing. Ordinary human input uses the same path; this does not authorize a mod to guess technical recovery choices or die rolls.
- Await the complete submission promise before selecting another action. The `chat_complete` realtime event occurs before final response-time processing, and prompt transport drain alone does not settle detached state application.

## Chat Tools
- `scope.registerChatTool({ definition, executor, allowedInRegularProse, allowedInGenericPrompt, mutatesWorld })` registers a live chat tool. Optional boolean `mutatesWorld` defaults to `false`; declare `true` for mutating tools so their original prompt scope qualifies when `chat_tools.mutating_prompts_only` is enabled. Existing prompt allowlists still control execution.
- `definition.function.name` must be unique and cannot collide with a built-in tool name reserved by the server.
- Tool definitions are collected at request time, filtered separately for regular prose prompts and generic prompts, and executed through the registry record's `executor`.
- Tool executors receive the same runtime context as built-in chat tools. Invalid arguments or incompatible game state should throw clear errors.

## Actor State and Settings
- Actors persist namespaced state in `Player.modState`.
- Use `actor.getModState(namespace)`, `actor.setModState(namespace, value)`, or `actor.updateModState(namespace, updater)`. Saves without mod state read a missing namespace as `{}`.
- `modState` namespaces and namespace values must be objects; invalid or non-serializable values throw.
- World profiles persist namespaced settings in `SettingInfo.modSettings`.
- Use `setting.getModSetting(namespace, key, defaultValue)` for active-world labels, formulas, resource ids, and asset paths.

## World Profile Settings
- `scope.registerSettingTab({ id, label, description, order })` declares a World Profiles editor tab.
- `scope.registerSettingField({ namespace, key, label, type, defaultValue, description, tabId, options, persist, action, normalize })` declares a mod setting field.
- Fields with `tabId` render in the matching mod tab. Fields without `tabId` render in the Prompt Guidance `Mod Settings` block for compatibility with tabless fields.
- The Worlds UI renders `string`, `text`, `number`, `object`, `array`, and `select` fields. Object and array fields use JSON textareas.
- Select `options` use `{ value, label, description? }`. Action options can include namespaced `settings` values and `confirmMessage`.
- Fields default to `persist: true`. Use `persist: false` with `action: "applyPreset"` for a selector that asks for confirmation, copies option `settings` into editable fields, and skips saving the selector value.
- `normalize` must be a function when supplied. The registry stores it in field snapshots for mod-side use; the Worlds UI save path persists rendered values without invoking it.

## Prompt Context and Prompt Instructions
- `scope.registerBaseContextContributor(fn, { placement = "shared" } = {})` contributes arbitrary mod context. Default `shared` contributions retain their original early `modContext` placement. Choose `scene` for roster/location-dependent references: the server puts them in `modSceneContext`, after older history/world index/factions and before the current region. Invalid placements throw; contributors keep their existing context argument and registration order within each placement. Both ordinary and TinyBrain prompts use the same base wrapper.
- `scope.registerSceneSummarizeContributor(fn)` contributes scene-summary guidance. The function receives `{ fullHistoryLines }` for the current chunk and returns a string or `null`; non-empty strings render in both standard and TinyBrain scene-summary prompts. Only startup-enabled mods register contributors.
- `scope.registerPlayerActionPromptStep({ id, step, text, tinyBrainText?, order? })` appends an instruction to `prompts/_includes/player-action.njk`. `tinyBrainText` supplies the smaller instruction used by the staged template and falls back to `text` when omitted.
- Player-action `step` accepts only `1` or `3`. Step `1` entries render after built-in `1f`; step `3` entries render after built-in `3k` in the GLM editing/pruning sequence.
- The `id` is scoped to the registering mod; duplicate ids for the same mod throw. The server assigns labels automatically per stage: step `1` starts at `1g`, and step `3` starts at `3l`.
- `order` is optional. When omitted, registration order is used; when provided, it controls sorting before automatic numbering.
- In `player-action.tinybrain.njk`, each registered step is its own `llmparse('mod_step_<number>')` checkpoint, so phrase `tinyBrainText` as a direct request for an immediate non-empty answer. The answer and any tool results remain available to later prompt steps.
- `scope.registerGenerationPromptInstruction({ id, generationType, generationTypes, text, textProvider, order? })` contributes instructional text to item, location, and/or region generation prompts.
- `generationType` accepts `item`, `location`, or `region`; `generationTypes` accepts a list. Item instructions render in single-item, container-content, inventory, and location item/scenery generation prompts. Location and region instructions render in their respective generator prompts.
- Use `text` for static guidance or `textProvider(context)` for dynamic guidance. Providers receive the prompt-render context plus shared maps such as `things`, and may return an empty string to omit the instruction for that render. Non-string provider results throw.

## XML Events
- `scope.registerXmlEvent({ tagName, eventKey, promptSchema, parser, handler })` registers an event-check XML tag.
- `tagName` is matched case-insensitively during XML parsing. `eventKey` is the structured outcome key used by the parser and handler maps.
- `promptSchema` may be an XML example string or `{ name, description, xml }`. Object schemas require `xml`; `name` defaults to the tag name when omitted.
- Registered schemas render in `prompts/_includes/events-xml.njk` under `modEventPromptSchemas`.
- Direct child XML under the registered tag is converted to an object-shaped JSON raw payload. Repeated child tags become arrays. The registered `parser` receives that raw payload string, and the registered `handler` runs during the normal outcome application pass.
- Unregistered XML tags throw `Unknown event XML tag`. Parser errors fail the XML event-check parse. Handler failures are reported by the event pipeline in the same pass as built-in outcome handler failures.

## Actor Contributors
- `scope.registerActorStatusContributor(fn)` contributes actor profile/status sections. Contributions are exposed as `modStatusSections` in prompt context, `/api/player`, client actor profiles, and detailed `/api/npcs/:id` character status responses.
- Character view detail refreshes preserve existing `modStatusSections` when a partial detail response omits them, so attribute/details refreshes do not erase mod-owned sections from the modal.
- `scope.registerAttributeModifierContributor(fn, { equipment = false } = {})` adds numeric attribute modifiers. Use `equipment: true` to include a contribution in the wearer's [equipped attribute bonus formula](config.md#equipped-attribute-bonuses).
- `scope.registerStatusEffectContributor(fn)` contributes continuous actor status effects used by `Player.getStatusEffects()`.
- `scope.registerThingTargetStatusEffectContributor(fn)` contributes additional target status effects for an actor/item pair during attack handling. The modules mod uses this for installed module target effects.
- `scope.registerThingPromptContributor(fn)` contributes mod-owned XML embedded inside a Thing's full base-context representation. `fn(thing, context)` receives the resolved Thing and a context (`{ things, Thing, resolveThing }`) and returns an XML string (or `null`/empty to contribute nothing); returning a non-string fails loud. `mapItemContext()` in `prepareBasePromptContext()` collects the fragments (via `ModExtensionRegistry.collectThingPromptContributions`) and exposes them as `item.modPromptXml`, which the full `<item>` blocks in `prompts/base-context.xml.njk` render. The modules mod uses this to list the modules installed in each item whenever that item is output in full. Because module items are resolved by id through `resolveThing`, this works for items in any inventory or location (no actor required).
- `scope.registerInventorySyncContributor(fn)` lets mods clean actor mod state after inventory replacement or removal. `Player` invokes these contributors through the registry inventory-sync path.
- `scope.registerStartupValidator(fn)` runs after mods and merged definitions load. Validator failures are wrapped with the mod name and stop startup.

## Entity Fields
- `scope.registerEntityField(...)` declares first-class mod-owned fields on core entities. Runtime integration currently supports `entityType: "thing"` and `entityType: "player"`.
- `scope.registerEntityValidator({ entityType, name, validator })` registers a whole-entity invariant. `validator(entity, context)` runs after field normalization and before every `ThingMutationService` commit; throwing rejects the complete candidate. Validators also run during the read-only hydration audit. Names are unique per mod/entity and failures remain explicit.
- Supported field types are `string`, `number`, `integer`, `boolean`, `array`, and `object`.
- Registered Thing fields persist as top-level `Thing` JSON, are available through `thing.getExtensionField(fieldName)` / `thing.setExtensionField(fieldName, value)`, and are installed as direct instance accessors when possible.
- Registered Player fields persist as top-level `Player` JSON, are available through `player.getExtensionField(fieldName)` / `player.setExtensionField(fieldName, value)`, and are installed as direct instance accessors when possible.
- Optional `validateValue(value, context)` runs after core field-type normalization and before a Thing or Player value is persisted by construction, save hydration, or setters. It receives `{ entity, entityType, fieldName }` and should throw a clear error for malformed values.
- `Thing.fromJSON(...)` restores only fields registered in `Globals.modExtensionRegistry` at hydration time. Mods that own Thing fields must register them before save hydration.
- `Player.fromJSON(...)` restores only fields registered in `Globals.modExtensionRegistry` at hydration time. Mods that own Player fields must register them before save hydration.
- Entity field names cannot collide with built-in fields for their entity type or runtime properties, and must be JavaScript-style property names.
- For Thing fields, `exposeToCreateTool` adds the field to the live `createThing` schema and forwards the value into the generator seed. After generation, the runtime writes the value back onto the created Thing so it persists even if the generator omits it.
- `exposeToUpdateTool` lets generic prompts patch the field through `updateObjectFields({ objectType: "thing", fields: { ... } })`.
- For Player fields, `exposeToCreateTool` adds the field to the live `createNpc` schema and forwards it into NPC generation. `exposeToUpdateTool` lets generic prompts patch the field through `updateCharacterFields(...)` or `updateObjectFields({ objectType: "character", fields: { ... } })`.
- `toolSchema` supplies the JSON schema used for that field in `createThing` or `createNpc`. Use it for structured array/object fields that need item shapes, required keys, or `additionalProperties: false`; the registered description or `descriptionProvider` still supplies active prompt text.
- `exposeToGeneratorPrompt` adds the field to the shared generated item XML scaffold, including craft, process, salvage, harvest, inventory, location-thing, container-content, and generic item generation prompts that include `_includes/item.njk`. It requires `xmlPrompt.placeholder`; `xmlPrompt.tagName` defaults to the field name.
- `exposeToXmlParser` reads that XML tag from generated item/scenery output and maps it back onto the registered Thing field. Parser-only fields can omit the placeholder and still use the default tag name.
- Array/object fields can declare `xmlPrompt.collection` with `itemTagName` and child `fields` (`fieldName`, optional `tagName`, `type`, and `required`). The shared prompt renderer emits nested elements and the parser accepts only that declared structure. Nonempty text without the expected item elements and unexpected child tags fail structural validation.
- For Player fields, `exposeToGeneratorPrompt` adds the field to NPC generation and character-alter XML scaffolds. `exposeToXmlParser` reads the tag back from generated NPC XML and character-alter XML.
- An optional string `xmlPrompt.reference` supplies generation-only reference text. `_includes/player-generator-field-references.njk` renders nonempty references once in each NPC creation/character-alteration prompt, independently of the field placeholder, shared base context, and tool description. Other templates must explicitly include this shared reference renderer to consume it.
- `exposeToEditModal` adds the field to the shared item/scenery edit modal. Use `edit: { label, placeholder, description, inputType, order }` to control the form field. Supported edit input types are `text`, `textarea`, `number`, and `checkbox`.
- For Player fields, `exposeToEditModal` adds the field to a `Mod Fields` section of the character (NPC) edit modal, using the same `edit: { label, placeholder, description, inputType, order }` metadata. Values are read from and written to the registered field (`player.setExtensionField`), round-trip through `PUT /api/npcs/:id`, and appear in NPC payloads serialized for the client. Empty inputs clear the stored value.
- Dynamic `descriptionProvider` and `xmlPromptPlaceholderProvider` callbacks are evaluated by default when field snapshots are requested. Non-string provider return values throw; `null` and `undefined` keep the registered fallback text. When both properties reference the same callback, it is evaluated once per field snapshot and its result is shared across both prompt surfaces. Registry reads can pass `resolveDynamicText: false` to retain static text without invoking providers; routine Thing/Player field access, hydration and serialization use this option. Prompt/tool/UI snapshots keep the default dynamic behavior, and value validation is unaffected.
- `clearThingSlotWhenPresent: true` clears the built-in `Thing.slot` equipment field when the registered field has a meaningful value in create, update, API payload, and generation paths. Attachment-style mods use this so special item systems do not expose normal gear equip controls.
- Registered item XML tags cannot reuse built-in item XML tags such as `slot`, `rarity`, `attributeBonuses`, or `containerContents`.

## Thing Image Badges
- `scope.registerThingImageBadge({ id, fieldName, fieldValue, label, iconUrl, imageUrl, renderMode, position, order, assetPathSetting, labelSetting })` adds a client-rendered overlay badge to item/scenery images.
- `fieldName` can refer to a first-class registered Thing field or legacy metadata. Empty strings, `N/A`, and `none` do not trigger the badge. `fieldValue` is optional and narrows the match to a specific value.
- Exactly one of `iconUrl` or `imageUrl` is required. URLs must come from `scope.getModAssetUrl(...)`, which serves files from `mods/<mod>/assets` under `/mods/<mod>/assets/...`.
- `renderMode: "mask"` renders the asset as a white CSS mask with a slight glow, which is suitable for monochrome SVG icons. `renderMode: "image"` renders the asset directly, which supports raster images such as PNG, JPEG, GIF, and WebP. `auto` masks `iconUrl` and renders `imageUrl` directly.
- `assetPathSetting` can point at a namespaced world-profile setting whose string value overrides the registered badge asset path at render time. `labelSetting` can override the badge label from a world-profile setting. Both references use `namespace`, `key`, and optional `defaultValue`.
- `position` may be `top-left`, `top-right`, `bottom-left`, or `bottom-right`. Built-in item action badges use the normal bottom-left badge bar.

## Thing Context Actions
- `scope.registerThingContextAction({ id, label, fieldName, fieldValue, contexts, order, handler })` adds a server-backed entry to item/scenery context menus.
- `fieldName` can refer to a first-class registered Thing field or legacy metadata. Empty strings, `N/A`, and `none` do not trigger the action. `fieldValue` is optional and narrows visibility to a specific value.
- `contexts` is an optional allow-list such as `player-inventory`, `npc-inventory`, `npc-equipment`, or `location`. An empty list allows the action anywhere the client renders a Thing context menu.
- The browser posts to `/api/mod-thing-context-actions/:actionId` with the Thing id, UI context, and owner hints. The registry executes the registered handler with `{ action, thing, actor, currentPlayer, context, requestBody, players, things, locations, Globals }`.
- Handlers should throw explicit errors for invalid context, missing owners, incompatible items, or failed operations. The route returns the refreshed Thing and actor payload when available so the client can refresh inventories and profile sections.

## Bundled Generic Helpers
- `modding/ActorAttachmentSystem.js` implements inventory-backed actor attachments. Installed entries store item ids under `actor.modState[namespace].slots[slotName]`; items remain in inventory.
- `modding/ActorActivatableSystem.js` implements learned actor records that can be activated by spending a need-bar resource through a formula.

## Bundled Mods
- `mods/implants` registers the first-class Thing field `implantSlot`, exposes it in generated item XML and the item edit modal, clears normal `Thing.slot` when an implant slot is present, adds `Install implant` / `Uninstall implant` context-menu actions, adds an `Implants` world-profile tab, registers `equipImplant` / `unequipImplant`, registers `<implantEquipped>` / `<implantUnequipped>`, contributes actor status sections, inventory sync, attribute bonuses, equipper status effects, base context, and a top-left badge for implant-compatible items. Compatible items require `Thing.implantSlot`; `Thing.slot` remains normal gear only.
- Implant-compatible item tooltips render stored attribute bonuses and equipper status effects without requiring a normal equipment slot, so their mechanical fields appear in the same tooltip sections as slot-based gear.
- The implants tab has editable `displayLabel`, `itemLabel`, and `badgeImagePath` settings, plus an apply-preset select backed by `mods/implants/presets.yaml`. The default `implants` preset uses item label `Implant` and `microchip.svg`; the `tattoo` preset uses item label `Tattoo Design` and `image.svg`.
- `mods/need-bar-lust` is a hybrid need-bar mod. Its defs overlay adds the `sex` / `Sexual Satisfaction` need bar, and its runtime hook registers stage-1 player-action prompt guidance for lust-driven NPC initiative and intimate-scene prose handling.
- `mods/modules` owns `mods/modules/ItemModuleSystem.js` for item-to-item module installation. Base items store installed module ids, module items store a backlink, and installed modules contribute additive attribute/status/target effects while the base item is equipped. The mod registers first-class module fields, item tooltip/lightbox module details with small module icons, `module.svg` installable-module badges, `modular.svg` modular-item badges, `installModule` / `removeModule`, `<moduleInstalled>` / `<moduleRemoved>`, a configurable `Modules` world-profile tab, inventory sync, attribute modifiers, equipper status effects, attack target status effects, item-generation guidance, and base context. The tab's slot-type list is configurable and may contain one or many positive entries.
- `mods/spells` adds a `Spells` world-profile tab, `generateSpell` / `castSpell`, `<spellLearned>` / `<spellCast>`, a mana need-bar overlay through defs, spell actor status sections, base context, a startup validator that requires the `mana` need bar, and per-world spell settings under `modSettings.spells`.

## Spell Cost Formula
The spells mod defaults to:

```text
baseCost * level
```

The formula receives:

- `level`
- `usageRank` (`low=1`, `medium=2`, `high=3`)
- `manaUsage` (same numeric value as `usageRank`)
- `baseCost`

The result must be a positive finite number. Values are not clamped.

## Standalone pages and reviewed setup

Enabled mods may register a namespaced `registerUiPage({id,path,template,title,navigationLabel,scripts,styles})`. The shared page shell provides head/header/theme, modal-submit shortcuts and PageFeedbackController; navigation remains visible without a game. Story semantics stay mod-owned. See [registry](classes/ModExtensionRegistry.md), [loader](classes/ModLoader.md) and [pages](ui/pages.md).

`registerNewGameDraftProvider(provider)` is a generic side-effect-free read and explicit reviewed Start handoff. Required methods read/prepare/stage/playerCreated/complete/failed pin sources, checkpoint canonical setup and install context before region/intro. Core `commitExistingWorldProtagonist` uses canonical creation/initialization/active-player setters under the lifecycle barrier without replacing the world/history. See [RuntimeReviewedSetup](classes/RuntimeReviewedSetup.md) and [RuntimeProtagonistSetup](classes/RuntimeProtagonistSetup.md).
