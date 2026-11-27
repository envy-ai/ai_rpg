# Modules Mod

`mods/modules` provides socket-style item modules. Equippable base items define configured module slots, module items install into matching open slots, and installed modules contribute their attribute bonuses plus target/equipper status effects through the equipped base item.

## World Profile Settings
- The `Modules` world-profile tab has an `applyPreset` action plus editable `displayLabel`, `itemLabel`, and `slotTypes`.
- `slotTypes` is a positive row-edited list of `{ id, label, description }`. Slot type ids start with a letter and contain only letters, numbers, underscores, or hyphens; ids are unique case-insensitively.
- Labels default to the id, descriptions default to an empty string, and blank/null settings resolve to the default module slot type.
- Presets live in `mods/modules/presets.yaml`: Module, Crystal, Mod, and Materia. The `modules` preset id is the required default used during mod registration, so it must remain present.
- Runtime module labels and slot types read the live setting through the inherited `scope.currentSetting` accessor and `SettingInfo.getModSetting(...)`, avoiding full world-profile snapshots. An explicit `context.setting` still takes precedence and may be a live setting or a serialized prompt snapshot. Reads are uncached, so setting changes apply immediately to descriptions and validation.

## Thing Fields And Validation
- `moduleSlots`: array of entries on equippable base items, one per slot. When exactly one slot type is configured, omit each entry's `type`; native parsing/storage fills its canonical ID. With multiple configured types, specify an exact configured ID. An optional string `label` is display-only.
- `moduleType`: configured slot type for installable module items. Blank strings, `N/A`, `none`, and `null` are treated as not-a-module values.
- `installedModuleIds`: non-empty unique installed module Thing ids on a base item.
- `moduleInstalledOnItemId`: backlink from an installed module item to its base item.

These fields are registered first-class Thing extension fields, serialize at top level, and are available through `Thing.getExtensionField(...)` / `Thing.setExtensionField(...)`. They are exposed to item XML prompts/parsing, `createThing`, `updateObjectFields`, and the item editor. Prompt/tool descriptions list active configured IDs and distinguish the one/multiple-type rules. With one type, two slots may be requested as:

```xml
<moduleSlots>
  <moduleSlot/>
  <moduleSlot><label>Optional display label</label></moduleSlot>
</moduleSlots>
```

An empty slot object/element means one slot, while empty `<moduleSlots/>` means zero slots. Omitted, self-closing, empty and whitespace-only `<type>` values infer the sole configured ID and persist explicitly. With multiple configured types, each slot must include `<type>exact_id</type>`. Populated unknown strings, display labels and nonstring values remain errors with the field/index and valid alternatives. The XML schema keeps type structurally optional for the one-type branch; semantic validation enforces the multiple-type branch. `moduleType` remains a separate explicit marker; ordinary items never become modules implicitly. Text containing JSON or unexpected collection structure still fails.

The registered `normalizeValue` hook fills only the sole known type in object entries before candidate persistence. It preserves populated legacy IDs, malformed entries and ambiguous missing types during hydration for the existing read-only audit, while parsed and whole-Thing validation reject invalid new candidates. Existing populated labels and IDs are retained; no settings or save files are rewritten by this change.

Validation rejects module slots on non-item or non-equippable Things, unknown slot types, malformed slot entries, malformed installed-id arrays, duplicate installed ids, and module items that also define module slots. Install/remove operations reject missing owners, missing stable ids, self-installation, equipped module items, already-installed modules, wrong requested slot types, full slots, missing inventory/location ownership, stale installed-module references, and legacy stacked base items that already carry installed-module links.

A populated registered field that clears the normal equipment slot, such as `implantSlot`, makes an item non-equippable for module-slot validation even when generated XML also contains `<slot>`. When this causes a module-slot rejection, the error names the populated field and value and explains both valid corrections: clear that field and provide a normal equipment slot for modular gear, or remove `moduleSlots` for the field-compatible item. Items with no such populated field retain the ordinary missing-slot error.

The `installedModuleIds` registered field validates every entry at the Thing persistence boundary. Non-string, blank, and duplicate ids therefore fail during Thing construction, save hydration, or field updates instead of remaining latent until a base-context prompt tries to render the item.

The mod also registers `ItemModuleSystem.validateItemModuleFields(...)` as a whole-Thing validator. The validator resolves slot types through the same active-setting accessor used by prompts and tools, so validation follows the setting's configured module vocabulary. Candidate creation, update, alteration, and recreation therefore reject contradictory module state before commit. Save hydration runs the same validator as a read-only audit and warns about invalid legacy records without repairing them.

## Prompt, Tool, And Event Hooks
- The mod registers a dynamic item-generation prompt instruction. Item-generation prompts count persisted Things with non-empty `moduleSlots` as modular items and persisted Things with a meaningful `moduleType` as module items, including installed modules because they remain real Things.
- If there are fewer than two module items per modular item, the prompt receives guidance naming the current gap and asking the generator to make at least one generated item use the active module item label, such as `Module`, `Crystal`, `Mod`, or `Materia`.
- Chat tools `installModule({ actorName?, baseItemName, moduleItemName, slotType?, reason? })` and `removeModule({ actorName?, baseItemName?, moduleItemName, reason? })` operate on inventory items by actor name or the current player. They are available in regular prose and generic-prompt tool sets.
- XML events `<moduleInstalled>` and `<moduleRemoved>` perform the same inventory-backed operations during event checks. Their raw payloads are parsed as JSON-shaped registered XML event payloads.
- Thing context actions `modules:install-module` and `modules:remove-module` run through `POST /api/mod-thing-context-actions/:actionId`. Action payloads use `baseItemId`, `moduleItemId`, `slotType`, `baseItemSource`, and `moduleItemSource` to resolve player inventory, NPC inventory, and loose current-location items. The response returns the updated actor (serialized with its fresh inventory), and the client re-renders the open inventory modal in place for that actor — player or NPC — via `refreshAfterModThingContextAction()`, so an installed or removed module is reflected without a manual inventory refresh. (The player inventory view reuses the NPC inventory modal, so both cases share the same re-render path.) A successful direct install also returns a durable `module-install` assistant entry such as `Avery installs Smartlink into Pulse Rifle.`; the browser refreshes both Adventure chat and Story Tools, and the entry remains eligible for base-context history. Chat-tool and XML-event installs intentionally do not create this direct-UI entry.
- The base-context contributor exposes the active module labels and slot types under `modContext`. The actor-status contributor exposes installed-module summaries in actor prompt/client status sections.
- Module base context is escaped nested `<moduleSystem>` XML, including configured slot IDs, rather than a JavaScript object string. Family-v3 authoring reuses the native registered-field renderer, so its variants receive the same module vocabulary and single-type omission rule as ordinary item generation. Generator descriptors omit the known type child only for prompts; parser/schema descriptors still accept explicit typed entries. Fixed-name family authoring continues to omit world-wide module-count balancing instructions.
- A Thing-prompt contributor (`scope.registerThingPromptContributor`) makes every item that is output in full in base context also list the modules installed in it. `ItemModuleSystem.getInstalledModulesPromptXml(baseItem, { resolveThing })` resolves the item's `installedModuleIds` to their module items (by id, so it works in any inventory or location) and returns an `<installedModules>` XML block that `mapItemContext()` embeds as `item.modPromptXml` inside the full `<item>` output. Installed module items remain hidden from standalone inventory listings; they appear only nested inside their base item.

## UI
- Module-compatible base item cards show the `modular.svg` badge in the upper-left image corner with an upper-right occupied/total slot count, such as `1/3`.
- Module item cards show the `module.svg` badge in the upper-left image corner.
- Tooltips and image lightbox details include an `Installed Modules` section. Each installed module row shows a small module icon to the left of the module name, and includes slot type, attribute bonuses, target effects, and equipper effects when present.
- The World Profiles page renders `slotTypes` with the modules row editor. The item editor renders module-specific controls for module slots and module type; setting a module type clears editable module slots for that item, and non-equippable items save with no module slots.
- Clicking the module-compatible badge opens the module workbench. The workbench filters the inventory column to loose modules from the owner inventory plus loose current-location items, tracks each module source internally, greys out modules that fit no open slot on the selected base item, highlights only compatible slots during drag, and supports installing modules into slots or removing installed modules.
- Occupied workbench slots show the installed module thumbnail with contained scaling so the full module image remains visible inside the small slot preview.
- Loose module item cards can also be dropped directly onto compatible modular item cards with a valid open slot. Valid modular card targets highlight during drag, and the drop uses the same install action as the workbench. Direct card drops require a single loose module item; stacked modules are installed through the workbench or context action path where one item can be split from the stack.
- Inventory panels, loose location item panels, the container modal player-inventory side, crafting pickers, barter offer lists, NPC memory prompts, character-alter prompts, and base-context inventory prompt sections hide installed modules as standalone items. The owning base item remains visible and exposes installed module details through its tooltip/lightbox.
- Context menus expose `Install Module` on compatible loose modules and `Remove Module` on base items with installed modules for player inventory, NPC inventory, and loose location items. Install prompts for a compatible base item or module item when more than one candidate exists; remove prompts for the installed module when the base item has more than one module.

## Mechanics
- Attribute bonuses from installed modules contribute through a registry attribute contributor when the base item is equipped.
- Module equipper status effects contribute through a registry status-effect contributor.
- Module target status effects contribute through a Thing target-status-effect contributor during attack handling.
- `ItemModuleSystem.getEffectiveAttributeBonus(...)` returns the listed base item bonus plus installed-module bonuses. The registry marks installed-module attribute contributions as equipment, so each equipped module host and its installed modules count toward the wearer's combined [equipment bonus](../config.md#equipped-attribute-bonuses).
- Inventory sync removes stale installed-module references when items leave an actor inventory. Direct install/remove mutations preserve actor health ratios when the actor provides `withHealthRatioPreserved(...)`.
- Installed modules remain raw Things held by the same holder as their base item: actor inventory for inventory-held base items, or the loose location item set for location-held base items. Installing across holders transfers the module to the base item's holder before linking it, so saves keep the module record and backlinks intact; display, prompt, and trade surfaces filter installed modules out instead of deleting them.
- Installation always links one module instance to one base-item instance. If the loose module, base item, or both are stacked, one single-count Thing is split from each applicable stack and the two singleton instances are linked. Each original stack remains loose with its count reduced by one; a source whose count was already one is used directly. Every new singleton is registered in the runtime Thing map so it persists in saves.
- Separate and Split Stack reject Things with either side of an installed-module relationship. Modules must be removed first, preventing copied base items from sharing one installed module id or copied modules from retaining one stale base-item backlink.

### Shared choice and slot ownership

Multiple-candidate context actions now use the existing searchable selection shell
inside async request preparation. No candidates still raises `No compatible …
found.`; a single candidate bypasses the chooser. Cancel/Escape/backdrop/replacement
preserves the former numbered prompt's `Choose a valid …` error contract. Selection
closes before resolving the chosen record, and all base/module/source/slot IDs and
server validation remain unchanged.

The actual module-workbench and crafting fixed-index roots compose CollectionView.
Entry drag/drop/remove listeners, tooltip identities and image/lightbox bindings
release on replacement/close. Crafting also releases its prior preview on in-place
assignment/removal. Workbench requests retain their originating session for local
slot/status/busy updates while page-live committed results still refresh global
state. An older completion cannot target a newly opened base-item session. Existing
native/touch/lightbox assignments and station/source context remain host-owned.
