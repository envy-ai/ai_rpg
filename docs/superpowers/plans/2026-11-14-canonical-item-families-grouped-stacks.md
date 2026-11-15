# Canonical portable-item families and grouped item presentation

Implementation plan. The core design was independently reviewed; the legacy
keeper/lock/rename workflow was added afterward and its decisions are now
approved. Implementation and required verification are complete. The server
was restarted only after testing, Strata was verified loaded, and the newest
dated manual save was restored. Legacy keeper, rename, art and apply choices
remain explicit user actions; no live migration was automatically committed.
This document records the contract and verification evidence.
The reference image in `tmp/item-stack-reference.png` and
concept mockup in `tmp/item-stack-mockup.png` inform the interaction; the
requirements below govern where the mockup differs.

## Intended contract

Every newly generated **portable item**, including named and one-off items, has
one canonical family keyed by its exact normalized name. A family defines
intrinsic design by rarity; the existing native level-scaling rules materialize
the selected rarity at a frozen absolute level. The same family, rarity, and
absolute level therefore produce the same base mechanics. Rarity variants may
have different effects. Current charge, temporary effects, equipment state,
container contents, installed modules, holder, hidden state, and other mutable
instance facts stay on individual `Thing` records; they can prevent physical
stack merging without changing the canonical name. Permanent changes beyond a
family's selected rarity/level design require a new name and family. Ordinary
instance changes never rename an item.

The UI groups same-name records **within one real holder** for presentation.
Grouping does not merge different Thing IDs, levels, rarities, or instance states.
Only native same-name/same-checksum compatible Things may physically merge. The
approved family/rarity image is shared across levels; an aggregate card displays
the highest rarity currently present. Existing level and rarity calculation,
mechanics, explicit selected IDs, saves, and holder rules remain authoritative.

## Native starting point and ownership

| Current owner | Contract to reuse or change |
| --- | --- |
| `ItemCatalogue.js` and `Utils.js` | Saved `itemCatalogue.json` version 2 has archival observed definitions and inclusive rarity families. Families persist after the last copy is consumed. `commitFamilies` currently allocates a new family ID and rejects a changed same-name definition; extension needs same-ID transactional replacement with an optimistic original-family fingerprint check. Version 1/2 saves must load without rewriting live Things during hydration. |
| `ItemReuseService.js`, `server.js`, `ItemBatchGenerationPlan.js` | Reuse sessions, queue ownership, logged family XML authoring, roster retry, detached validation, native level/rarity scaling, and delayed family commit already exist. Today the model classifies `reusable`, a nonstandard answer bypasses the family, out-of-range rarity rejects, and several named/anonymous/craft paths bypass the roster. Remove those bypasses for portable items. |
| `Thing.js`, `ThingMutationService.js`, `Player.js`, `Location.js`, `ItemChargePool.js`, `ItemChargeService.js` | Thing IDs and holder membership are real state; native candidates do not allocate IDs. Same-checksum merge, split, charge, module links, contents, and replacement have separate invariants. Keep instance fields separate from family templates and use existing validation/rollback boundaries. |
| `Events.js`, `api.js`, `server.js` | Name-only event resolution currently takes the first matching Thing from a registry in some paths. Event alteration splits selected quantity before `alterThingByPrompt`; that prompt reauthors complete mechanics. Introduce holder-scoped selection and prepare canonical replacement before mutating a stack. |
| `views/index.njk`, `packages/ui-widgets/src/collection-view.js`, `packages/ui-widgets/src/anchored-popup.js` | `renderThingCollectionPanel` owns filtering, sorting, table mode, count, and eight shared holder views. `buildThingCollectionEntry` owns native card, tooltip, lightbox, image, context menu and actions. `CollectionView` owns entry disposal; `AnchoredPopup` can portal and close exclusively. Keep domain grouping and transfer policy in the app adapter, not in generic widgets. |
| `prompts/base-context.xml.njk` | Player, NPC, party, location, and container item sections currently repeat per-Thing lines such as `Widget: quantity 4; common level 2 ...`. Replace their item projections with one name group and explicit rarity/level/state/ID details, preserving separate holder boundaries and existing visibility filters. |

## Data and family invariants

1. Define a family variant as a **base template**: canonical name, rarity,
   generic reusable description/short description, raw unscaled bonuses,
   intrinsic permanent statuses, complete target/equipper effects and grants,
   type/slot/properties/value/weight, structural charge definition and fresh
   `initialAmount`, portable flags and registered definition fields. Exclude
   current amount, temporary statuses, holder/count, equipped state, actual
   contents, installed-module IDs/backlinks, source/grant identities, image jobs,
   and source-monster/story-specific prose. Keep existing narrative/source facts
   in their current event/history/metadata owner when needed; do not add a
   mandatory provenance ledger. Existing observations remain archival, not
   inferred raw templates.
2. Persist a stable `itemFamilyId` reference on newly materialized Things and
   keep the current family name/fingerprint metadata usable for existing saves.
   New family IDs use `IdGenerator` as now. A saved family keeps its ID when
   rarities are added; the game epoch and a normalized fingerprint of its
   original immutable variants make stale sessions and incompatible concurrent
   extensions fail before commit. No new revision counter is required.
   Family updates validate the entire resulting inclusive range and configured
   rarity order, not just the new variants. Preserve every existing tier byte for
   byte. A requested rarity outside the range extends from the nearest existing
   tier and fills **every missing intermediate rarity** through the requested
   tier; the model authors only those missing tiers. Ordinary new-family
   authoring chooses a sensible configured minimum and maximum rarity and
   supplies **every tier between them**. Only a newly renamed permanently
   modified design starts with its single resulting rarity. Neither branch
   asks whether the item is standard, nonstandard, or reusable. No
   classification or `reusable=false` branch appears in new model XML, prompts,
   or active family logic.
3. Move saved family art to one image pointer per family/rarity, independent of
   level. Allocate/request art only after placement or merge selects the live
   survivor, as the present image lifecycle requires. The existing item image
   API for a canonical live item resolves that family/rarity pointer; explicit
   regeneration updates that pointer and refreshes all matching displays, with
   world epoch and original-family fingerprint checks on async completion.
   Preserve generated asset files and metadata, and retain old per-Thing image
   references during legacy review. Explicit image upload for a canonical item
   targets the same shared rarity slot as regeneration. Do not copy an incoming
   item's image over a stack keeper.
4. Materialize a candidate from the complete family variant using the existing
   `scaleAttributeBonusesForItem`, effect enrichment, level computation and
   `ThingMutationService` validators. Never use a current live copy as an
   unscaled template. Same name/rarity/absolute level yields the same **base**;
   stack merge additionally checks native mutable-state compatibility (including
   charge/temporary statuses/module/container/equipment rules). Do not loosen
   those checks merely to make aggregate UI groups look like physical stacks.

## Generation program and XML contracts

Use one staged program for inventory, NPC/barter stock, container contents,
location items, named/event grants, and portable craft/process/harvest outputs.
Keep scenery on its current distinct path unless the result is explicitly a
portable item. The stage owner retains the existing prompt queue reservation,
retry budget, cancellation, game epoch, logging via `LLMClient.logPrompt`, and
standard/TinyBrain correction conversation. No prompt sets `maxTokens` or calls
tools. Never ask the model to repeat a roster field that the server has frozen.

1. **Roster.** Reuse the strict `itemsPlan` parser/schema with only per-entry
   `<name>`, `<count>`, `<rarity>`, and `<relativeLevel>` (plus existing
   explicitly required caller hints, if any). Example:

   ```xml
   <itemsPlan>
     <item><name>Widget</name><count>4</count><rarity>common</rarity><relativeLevel>0</relativeLevel></item>
   </itemsPlan>
   ```

   Construct this roster locally and validate it without a model call when a
   named request/seed already fixes all four fields; prompt only for unknown
   choices. Owner/location/scenery constraints, barter order, container seed minimums,
   zero/positive count rules, and strict unknown/duplicate-field diagnostics
   remain caller-specific. No description, mechanics, or standard/nonstandard
   question is requested here. After accepting the roster, resolve and freeze
   each entry's **absolute level** from its current owner/location reference
   using the existing native computation. A subsequent owner level/location
   change invalidates the prepared operation rather than silently rescaling.
2. **Lookup.** Resolve exact normalized family name and requested rarity in a
   session, returning the validated saved variant without a full completion
   where available. A missing family or rarity starts one family authoring
   checkpoint. The prompt supplies known name, target rarity, frozen level,
   existing family variants/range when extending, relevant setting/mod/rarity
   rules and source context as guidance, while instructing a generic durable
   design. It does not make the model restate owner, count or level. The server
   binds known family name, requested/assigned rarity tiers and per-item
   quantity/absolute level into the parser and detached candidate; an omitted
   known field is injected, and a populated conflicting echo is rejected.
   Ordinary
   initial authoring selects an inclusive minimum/maximum range containing
   the requested rarity and returns every tier in it. A newly renamed modified
   design initially returns only its resulting rarity. An extension returns
   exactly the missing contiguous tiers without reauthoring old tiers. A
   schematic extension:

   ```xml
   <itemFamilyExtension>
     <variants><item><!-- only unknown complete native design fields --></item></variants>
   </itemFamilyExtension>
   ```

   Ordinary initial `<itemFamily>` XML contains the model-chosen
   `<minimumRarity>`, `<maximumRarity>`, and exactly one complete design item
   per inclusive tier; the parser assigns the ordered tier keys and fixed
   family name after validating that range. The renamed-design branch already
   fixes both ends to its resulting rarity and asks only for unknown mechanics.
   These are range/design choices, never a reusable-item classification.

   The actual named schemas must require complete nested item mechanics, forbid
   `reusable`, revalidate effects/mod fields/charge, enforce any supplied echo
   of a fixed field and the exact missing rarity set, and report path plus
   valid repair. Existing family
   tiers are supplied as immutable context, not regenerated. Resolve in-flight
   identical requests once; two incompatible same-name proposals reject with
   original cause. No full-generation fallback follows a failed family parse.
3. **Commit.** Preflight the complete roster and all candidates without Thing
   IDs or catalogue mutation. Check game epoch, original-family fingerprint,
   owner/location and requested quantities again. Commit Things and placements
   through native transactional creation; merge only after actual placement and
   return surviving IDs. Commit the new/extended family in one coordinated
   transaction with that batch, restoring only this operation's Things and
   family snapshot on failure. No family variant is persisted because a model
   merely proposed it; no live item is half materialized because a sibling
   failed. Queue image work after the surviving family/rarity is known.

Update `prompts/_includes/item-family.njk`, item family schema/parser, shared
item XML guidance, `ItemBatchGenerationPlan`, `ItemReuseService`, the server
adapters and relevant standard/TinyBrain includes together. Craft output must
still honor existing success-degree/output/quantity rules; the family program
starts only after that result is accepted. Individual `createThing`/named tools
that already know fields pass them as constraints, not a second model question.

**Audit and gate every creation/mutation entry point before its first live
write.** Besides inventory, barter, container, location, named, event and craft
generation, this includes the direct `PUT /api/things/:id` editor (currently
sets name, rarity, level, bonuses, effects, slot, metadata and registered fields
individually in `api.js`), object update and create tools, mod-owned Thing field
updates, and generated item outputs from `POST /api/things/:id/separate`.
Canonical identity/rarity/level/intrinsic/structural patches must prepare a
family-backed candidate and compatible instance-state overlay through
`ThingMutationService` **before** any setter, partial split, image reset, or
placement runs; they cannot patch the live Thing first and retrofit family
metadata afterward. Pure instance-state changes keep their own checked native
operation and do not fork a family. A genuine AI-generated separation output is
a new portable design and goes through the roster/family path; a physical
`split-stack` or quantity transfer copies its existing family reference,
rarity/level and current state without new family authoring. Scenery remains on
its native path. An implementation audit should enumerate all callers of
`ThingMutationService`, direct Thing setters, `Thing.copy`, the event handlers,
and tool registrations, then prove each portable creation/design change either
uses this gate or is an explicit physical split/instance-state operation.

## Permanent alteration

Replace the current complete-item `alterThingByPrompt` request with a checked
two-phase XML decision. Phase 1 reports the resulting absolute level, rarity,
and whether the **requested permanent change** includes anything beyond level
and rarity; use already known event name/quantity/change constraints as fixed
inputs. This flag describes the request, not a prediction about an as-yet
missing canonical rarity tier or its effects. Example:

```xml
<alterationPlan>
  <level>5</level><rarity>rare</rarity><furtherPermanentChanges>false</furtherPermanentChanges>
</alterationPlan>
```

**Next resolve or extend the target rarity of the existing family** and supply
that actual canonical baseline to the remaining decision. If
`furtherPermanentChanges` is false, rematerialize its **complete** rarity/level
base; setting only `thing.level` or `thing.rarity` would leave stale
bonuses/effects. If true, the changes checkpoint receives the real resolved
baseline, requires a distinct canonical new name (reusing an appropriate
existing family when its complete definition matches; otherwise authoring a
new family beginning at the resulting rarity), and asks only for the actual
further changes and any still-unknown name. The model never has to predict
effects from a missing tier. A proposed same-name base change rejects with a
path and rename/reuse choices. Scenery retains its separate alteration behavior.

Preflight target quantity, current holder, candidate, family fingerprint and
instance-state overlay before splitting or mutating. For a partial stack,
prepare the selected quantity and split through the native reversible path
only at commit. Preserve the original Thing ID for full-record in-place
replacement (on one unit if a charged target must split a multi-count record);
a partial split gets fresh selected IDs while the source keeps its ID and
unselected count. Explicit references to selected/other items remain valid.
Apply the selected canonical base and preserve compatible current charge,
temporary effects, contents, module links, equipment and metadata through an
explicit field policy; validate those relationships against the new variant.
For an existing pool with unchanged mode/unit, retain the **absolute current
amount** and reject a target capacity below it; do not use a fill ratio, clamp,
refill, or substitute ammunition. A changed mode/unit or removed pool is an
incompatibility requiring explicit resolution. Approved policy for a target
variant adding a pool where none existed: use that canonical variant's declared
fresh `initialAmount` on each validated count-one candidate. If selected
quantity exceeds one, prepare one candidate per selected unit and preserve the
total: a fully selected source retains its original ID on one candidate,
whereas a partially selected source keeps its original ID and unselected count.
Do not invent prior charge or apply a pool to a multi-count Thing. Preserve compatible
temporary effects as instance state without duplicating new intrinsic effects.
Reject an incompatible state with a clear actionable error before mutation;
never clamp charge, invent effects, detach modules, empty a container, or
unequip silently. Commit family and Thing replacement with one rollback scope
and recheck request/epoch/fingerprint immediately before apply. Native operation
receipts/idempotency prevent replay from creating another family or split.

## Name-only selection and prompt context

Add one central holder-scoped resolver used by ordinary name-only event,
consumption, use, transfer and alteration paths. It first restricts candidates
to that operation's eligible real holder, visibility, ownership, type and
mechanical requirements. Exact selected Thing IDs, selected rarity/level, or
explicit player intent constrain the eligible set and **never spill** into
unspecified variants. Sort the remaining exact-name candidates by configured
**lowest rarity**, then **lowest absolute level**, then stable Thing ID. A
single-target operation selects one exact record; a quantity operation returns
deterministic `{thingId,count}` allocations across records in that order.
Validate the **total** eligible count and all operation-specific constraints
before consuming, splitting, moving, or altering any member. For common x1 and
rare x2, a name-only request for 2 allocates common x1 plus rare x1; a request
for 4 errors with all three unchanged. This closes the current
`Events.consume_item` path where earlier candidates can be consumed before a
later shortage is discovered. Never cross holders or substitute an ineligible
item. Surface a useful choice/error when a single-target action cannot safely
accept the aggregate. Update `server.js` `findThingByName` callers, `Events.js`,
and name-only API/tool paths rather than changing registry order.

Project each holder's eligible items into one `<itemGroup>` per canonical name
within the existing player, NPC, party, location and container XML sections.
Keep the readable summary `* Widget (common L.2 x4, rare L.5 x2)` and nested
XML `<variants>/<variant>` entries with rarity, **absolute** level, summed
quantity, value/short description where they differ, and exact `<item>` IDs,
counts and relevant state for unambiguous selection. A shared description/value
appears once; differing rarity descriptions, values, equipment/charge/module/
content/temporary status state remain explicit per variant or per Thing.
Use text escaping and native `useShortDescriptions` policy; never embed JSON in
XML. Keep hidden Thing and installed-module filtering, holder boundaries and
token/prompt ownership unchanged. This is a context projection, not a save or
Thing identity rewrite.

## Grouped Play UI and transfers

Run the app's existing sort/search/slot/equipment filters and holder-specific
eligibility before building presentation groups. Each visible aggregate is one
card/row for one name in one real holder; its total and bulk action describe
the exact included Thing IDs and quantities. A single eligible Thing may retain
its ordinary native card. Use the current `renderThingCollectionPanel` and
`CollectionView` for classic/grid/small-grid/table and all eight shared call
sites, and reuse `buildThingCollectionEntry` for every expanded child. Retain
the physical list and exact IDs behind each group, including separate
same-rarity/level entries with different current state. Counts, sorting,
selection, tooltips, mod context targets and action callbacks read that list,
never a fabricated aggregate Thing.

The parent card remains at its **original collection position** when opened.
Its art is the highest rarity present, border colors split into equal vertical
height bands for each represented rarity independent of quantity, count is the
sum, and a level badge appears only if all members share a level. Every child
and ordinary single-item card also shows its level badge. Each visible badge
uses `L.<level>` (for example, `L.2`), small black text with a white outline immediately left of
the count; only a mixed-level aggregate parent suppresses its badge.
No visible title is added to icon cards. Parent hover uses the native tooltip
style with each summary line such as `Scrap Metal Shard (L.2) x4`, name in its
rarity color, and a small italic `Click to expand` line. Opening hides that
summary on both the overlay and covered trigger, so no parent tooltip appears
through the expanded unit. Child cards/rows show their complete native tooltip and native
click/drag/select/context/lightbox behavior, with ordinary spacing and a clear
margin/shadow between parent and variants; tables keep table-compatible rows.

Use one shared group-expansion controller composed with `AnchoredPopup` or its
native portal/lifetime facilities. Keep the original collection cell/row as a
same-size footprint and focus trigger, without moving layout or reserving
internal gaps. Portal the **expanded unit as a whole**: a presentation copy of
the aggregate top card overlays the originating card's exact rectangle, with
child variants directly beneath it. The copy is never a fabricated Thing;
it forwards group click/drag/action semantics to the real member-ID snapshot,
while focus and close return to the original trigger. Choose a portal inside
the active native modal's top layer, or the page body outside a modal, so
clipping/scroll containers and `:modal` stacking do not hide the unit.
Anchor below when it fits, reposition within the viewport when necessary,
and use internal scrolling for excess variants. Only one expansion is open.
Parent click toggles, another parent/Escape closes, and close restores focus.
Mobile tap and Enter/Space activate the same button semantics. Set
`closeOnAction:false`: a child action runs its normal handler before closing;
drag stays open until successful drop and remains open on cancellation/failure.
Rerender, holder change, page disposal and asynchronous result guards retire
the old portal/listeners without reviving a stale group.

Dragging a collapsed parent is an **all-members** operation, not an arbitrary
representative item. Add a checked bulk transfer command carrying source holder,
destination holder, exact `{thingId,count}` members, game epoch and freshness
token. Preflight every member, equipped/charge/module/container restrictions,
destination capacity and compatible target before changing any holder. Commit
all counts/holders atomically with rollback of only owned changes and precise
successful-drop acknowledgement. Container bulk moves may reuse their existing
bulk validation/transport where equivalent; barter offer staging and final
commit keep their native price/quantity transaction. A single-item equipment,
crafting slot, module install, reload or other incompatible target rejects the
collapsed group clearly and directs the player to expand/select a child;
it never silently chooses one. Child drag/action keeps existing per-Thing API.

## Legacy saves and activation boundary

Build a **read-only migration inventory** before enabling family enforcement on
an existing game. Load version 1/2 catalogue definitions and family IDs under
their current validation; do not rewrite live Things, save files, asset
metadata, Thing IDs, quest/recipe/charge/module references or names while
scanning. Preserve existing authored family IDs and exact variants. Group
observations by normalized name, rarity and absolute level; compare the
projected canonical base separately from instance state. Derive a family from
saved Things only when complete original raw bonuses and all structural fields
are provable and compatible. A level-scaled observation without trustworthy raw
bonuses is **not** reverse-engineered. In particular, a keeper's observed
level-scaled stats are not silently treated as raw family bonuses. Conflicting
same-name designs, missing raw mechanics, rarity-image disagreements, and
ambiguous name-based references appear in a review inventory with exact Thing
IDs, holders, levels, rarities, complete mechanics/state deltas and existing
family/art links. Ordinary instance differences alone do not imply distinct
canonical designs.

### Keeper review, locks, and physical stacks

Review correction: only cohorts containing competing mechanical designs require
a human keeper choice. A single item, or several mechanically equivalent items,
is not a conflict. Such cohorts are processed without a keeper prompt when the
original family template is provable; otherwise their existing names, mechanics,
IDs and holders are preserved and reported explicitly. Missing original scaling
data alone must not force a rename. Existing staged keeper, lock, naming and
artwork choices survive this reclassification. Shared artwork is reviewed once
at the final stage, with saved selections summarized and editable rather than
repeated on every cohort. An explicit artwork choice can also update preserved
legacy instances without inventing a canonical mechanical family.
For a genuine conflict whose selected keeper lacks original scaling data,
the explicit choice may copy that keeper's observed base mechanics within the
same absolute level and rarity, preserving compatible current instance state.
This does not establish a raw family template: no synthetic raw bonuses or
family binding are saved, and the receipt records the unresolved scaling data.

For each conflicting original normalized-name group, show a merge chooser. Reuse
the native `thingStackCombinerModal` keeper-card presentation,
`CollectionView`/choice surfaces, full Thing tooltips/lightbox, and item context
menu rather than inventing another stack card. A player explicitly selects an
**unlocked keeper design** for the review cohort. An individual stack's
right-click `Lock`/`Unlock` action changes the staged migration choice only;
the chooser shows the current lock and keeper state. Locking or unlocking
clears that stack's uncommitted proposed rename and releases its staged name
reservation so it can be regenerated from the new choice. Locking the selected
keeper clears that selection; if unlocked records remain, another unlocked
keeper must be selected before commit. If all
records are locked, the group is rename-only: give each conflicting design a
distinct new name without selecting a winning design. No prompt runs on each
toggle; the reviewed merge/continue action flushes the staged naming batches.
No runtime item changes occur before the final commit.

An **unlocked** record adopts the selected keeper's canonical *base design*
only after this explicit player choice. This is the sole legacy exception to
preserving every observed mechanic: the player has chosen which design wins.
Retain each adopted record's count, real holder, original absolute level and
rarity, and compatible instance state; a Thing ID is retired only if its
unlocked stack is explicitly consolidated under the checked merge below.
Keeper choice resolves
conflicting designs only within the **same normalized original name, absolute
level and rarity**. Other level/rarity cohorts and all real holders remain
separate. The audit must still prove that winners selected at different levels
can be derived from one raw family template; tuple-local choices do not prove
cross-level scaling compatibility. If that cannot be shown, stop that family
mapping for explicit review rather than inventing raw bonuses.
Preflight charge mode/units/amount, temporary effects, equipped slot, installed
modules and links, nonempty contents, and all dependent references; incompatible
state stops unchanged for explicit resolution under the approved state rule.
Do not silently erase state or use the keeper's count/holder as a shortcut.
A **locked** record keeps its full mechanics and instance state and is excluded
from keeper normalization and physical merging. If its design conflicts under
the original name, assign it a distinct new canonical name through the naming
program below; rename only, with the same ID, count, holder, level, rarity,
effects, modules, contents and current state. Never force an unprovable raw
template from its observed scaled stats. Unknown raw templates stay explicitly
reviewable even after a name is chosen.

The keeper choice authorizes **compatible physical consolidation during the
migration**, as well as choosing the canonical base design. Within each
approved name+absolute-level+rarity cohort, partition unlocked records by
their **real holder**. For each holder, preflight every member and use the
selected keeper Thing ID if that keeper is present there; otherwise retain a
stable local representative Thing ID while applying the selected keeper's
design. Sum eligible counts only inside that holder. Never teleport counts
between player, NPC, location, container, barter or other holders, or merge
across level/rarity cohorts. Locked stacks remain separate with unchanged IDs,
mechanics, count and holder. Charged, equipped, nonempty-container,
installed-module or otherwise state-incompatible/protected records remain
separate under their native restrictions; if even their canonical base
replacement cannot retain state, stop that proposed operation unchanged for
explicit resolution.

Reuse the native `POST /api/things/combine-stacks` validation and count/holder
preparation where equivalent, or a migration adapter with the same checked
merge invariants and atomic reference handling. Do not call the existing route
blindly: it deletes source Thing IDs and currently requires same holder and
rarity, unequipped, non-container, uninstalled item stacks. Before retiring
any explicitly consolidated **unlocked** source ID, reconcile or redirect
every structured reference to its holder-local survivor and verify no
dangling reference. If a reference cannot be mapped safely, stop for review
before commit and keep those stacks unchanged. Preserve every other Thing ID
and list all survivor/source IDs and before/after quantities in the migration
receipt. The review includes protected records as visible evidence without
broadening the native physical-merge eligibility.

### Rename batches and correction contract

Create one rename candidate per conflicting locked stack/design record, keyed
by stable existing Thing ID; multiple physical units in `count` are **one**
candidate, never one model row per unit. An exact same-design cluster may share
one candidate only when every member ID and state is proven equivalent for
family identity; no implicit physical merge follows. The host supplies each
candidate's original normalized-name group, full existing stats, level,
rarity, effects, modifiers, charge/module/contents facts relevant to its
distinction, selected keeper design and lock/conflict reason. The model supplies
**names only**, never new mechanics, rarity, level, recurring classification or
holder choices. Use logged, tool-free, schema-checked XML completions in both
standard and TinyBrain paths. The named response is a nested XML list such as
`<renames><rename><thingId>thing_42</thingId><name>Distinct Name</name></rename></renames>`;
the ID associates a response with its frozen candidate, while the host owns
every other fact. Do not add `maxTokens` or embed JSON in XML.

Partition by **original normalized name**, keeping every candidate from one
original-name group in the same prompt. Stable-order those groups, then pack
whole groups into batches targeting about 30 stack/design records: stop before
the next whole group would cross 30; a single group larger than 30 runs alone
without a hard cap or truncation. Thus sizes 12+12+12 yield 24/12, 25+10 yield
25/10, and a 40-record group yields one 40-record prompt. One completion is
requested per initial batch. Log the complete prompt, accepted rows and
field-specific correction feedback.

Validate each *well-formed* XML row independently: known unresolved candidate
ID exactly once, nonblank canonical name, normalized-name uniqueness against
active families, unselected saved items, protected names, accepted rows from
this and earlier batches, and sibling proposals, plus the ordinary family-name
rules. Keep valid rows and reserve their names immediately in the staged
session, so later batches cannot collide. For duplicate suggestions, accept
the first valid row in stable candidate order and mark only the colliding rows
unresolved; never throw away valid siblings or retry the whole batch. Unknown,
duplicate-ID, missing and malformed populated fields receive a path and repair
instruction. If the entire XML envelope is malformed, no row is trusted from
that completion; existing XML parser feedback describes the syntax error and
its original cause for the one allowed further attempt. A malformed response
counts as a naming attempt; it does not open an additional parser retry loop.
Host validation, stale-state and cancellation errors are
not mislabeled as model name mistakes.

Give each unresolved/colliding candidate **one further naming attempt**.
Repack unresolved original-name groups by the same atomic-group rule. Each
retry contains the selected keeper, every candidate and already accepted
sibling name in that original-name group as **read-only context**, but asks for
output rows only for unresolved IDs. Include the collision reason and reserved
or forbidden names. Accepted siblings are never asked to rename again.
If a record still has no valid distinct name after that second attempt, stop
asking the model for that record and apply the user's explicit deterministic
fallback `Original Item Name, L2, Common`, substituting its original absolute
level and rarity label (`L2`, with **no dot** in the name; the UI badge remains
`L.2`). Check the fallback against all reserved and active names. If it
collides with a different design, append the first available numeric version
suffix ` v2`, ` v3`, and so on, in stable candidate order, reserving each accepted
name immediately. Check each complete proposed name against the normalized
global namespace; do not infer that an existing trailing `v2` belongs to this
candidate. This explicit fallback belongs only to this reviewed legacy naming
workflow; it does not weaken ordinary item-generation validation.

### Staging, commit, and resume

Keep review choices, individual locks, original IDs and fingerprints, accepted
names, reserved-name set, per-candidate attempt counts and unresolved reasons
in a durable **migration draft**, separate from live Thing/family mutation.
The draft can resume after UI refresh or process restart against the same save;
recheck its source-save fingerprint, game generation, Thing IDs, holder/count,
mechanics/state, family revision and name namespace before continuing or
committing. A stale or changed source stops with a concrete review error rather
than applying an old choice. Cancellation before commit leaves live game and
save unchanged; it may retain the review draft for deliberate resume/discard.
No partial batch of valid model names changes the live game.

Only after every group has a reviewed disposition and every proposed mutation,
name, compatible state and reference is validated does one migration commit
create/extend only provable canonical family records, apply approved unlocked
keeper designs, consolidate eligible unlocked stacks within each real holder,
rename locked records, update exact and name-based references through explicit
reviewed mappings, and persist the catalogue/save together. Check all
quantities and per-holder membership before and after. Preserve surviving and
locked Thing IDs; retire only explicitly consolidated source IDs after their
structured references are remapped and verified. Record the original IDs in
the receipt. If a name-only or exact-ID reference cannot be mapped
unambiguously, stop for review rather than guess. Commit
checks source freshness again and rolls back only its own changes on failure;
retrying the same completed draft is idempotent. Existing per-Thing image
files/metadata/pointers remain until the approved manual shared-art choice is
made for each conflicting family/rarity. An unresolved legacy item remains
usable with original mechanics/ID/art, while canonical rematerialization or
new same-name authoring for that unresolved identity fails explicitly. Saved
`reusable` is read only for old-schema loading and never sent to new prompts.

Activation requires reviewed migration output and a separate user-authorized
runtime deployment. This plan does not start a migration or change the running
game.

## Implementation sequence and evidence

1. **Pure domain first:** family v3 validation, fingerprint-checked same-ID extension,
   canonical base/instance projection, selected-rarity materialization and
   read-only migration audit. Check old save loading, all rarity orders, effects differing
   across rarities, charged templates and unknown raw-bonus/conflict refusal.
2. **Legacy review and draft:** reuse the native keeper chooser/cards and add
   per-stack locks; persist choice/lock/rename progress separately from live
   game state. Run whole-original-name XML rename batches, reserve valid names,
   retry only unresolved rows once and use the approved deterministic fallback
   with ` v2`, ` v3` collision suffixes. Preflight cross-level raw-family
   compatibility, protected state, checked same-holder physical consolidation,
   source-ID reference redirects, holder/count conservation,
   manual shared art, source freshness and idempotent atomic commit before
   any runtime mutation. Keep unresolved records usable without invented raw
   mechanics. This phase does not activate or run migration on a live save.
3. **Staged generation:** compact XML roster, frozen absolute levels, cached
   variant resolution and missing-tier authoring through standard/TinyBrain
   queue owners; then wire inventory/barter/container/location/named/event and
   portable craft/separate output. Audit direct editor/object/tool mutation
   gates before setters, while physical splits retain the family. Verify
   ordinary first-family inclusive range, renamed-design single tier, parser
   correction, cancellation, stale epoch, concurrent same-name extensions,
   exact count and rollback without unrelated Thing deletion. Confirm prompts
   are logged and no extra known fields/tool calls/full-catalogue mechanics are
   requested.
4. **Alteration and selection:** pure phase-1/phase-2 validators, state-preserving
   candidate preparation, atomic partial/full replacement, family commit and
   idempotency; central holder-scoped name/quantity resolver. Exercise a
   missing target rarity before the changes checkpoint, retained absolute
   charge, temp status, equipped/module/container incompatibilities and
   explicit-ID/tier/level overrides. The common x1 + rare x2 example must
   allocate a request for two across both IDs; a request for four must leave
   all three untouched.
5. **Context and art:** grouped XML projection in every item-bearing base-context
   section, exact ID/state coverage, hidden/module filters and shared-prefix
   cache behavior; family/rarity image pointer, merge-before-art, stale job and
   explicit regeneration. Compare save/load and image metadata round trips.
6. **Presentation and transfer:** shared collection grouping, parent/child
   visuals/tooltips, modal-safe portal, keyboard/mobile/desktop/table layout,
   then atomic aggregate drag/transfer. Browser checks cover all eight shared
   holders, filter/sort changes, one-open lifetime, overlaid aggregate top at
   the exact originating footprint without layout gaps, child/ordinary `L.2`
   badges and mixed-parent suppression, child native actions, drag
   success/cancel, incompatible targets, focus and clipped/short viewports.
   Save/load checks cover expanded records and family
   art without rewriting historical item references.

Legacy acceptance includes the batching boundaries 12+12+12 -> 24/12,
25+10 -> 25/10, and a lone 40-record name group -> 40, where records are
stacks/designs rather than physical units. Exercise a response with one
colliding name and multiple valid siblings: retain/reserve the valid names,
retry only unresolved IDs with their original-name siblings as read-only
context, then apply the approved fallback and ` v2`/` v3` suffix after the second
failed attempt. Check malformed whole XML, same-name cross-batch collisions,
all-locked rename-only groups, keeper lock/reselection, draft resume,
cancellation, stale save/runtime generation, conflicting artwork, unknown raw
bonuses, name-only reference ambiguity, and commit rollback. Verify unchanged
Thing IDs, count totals, holders and mechanics for locked rename-only records,
and explicitly approved keeper design for unlocked records. Verify that
eligible unlocked stacks in one holder sum into the selected keeper ID when
present there or a stable local representative otherwise, and that only those
source IDs retire after checked reference redirects. Cross-holder,
cross-level, cross-rarity and protected physical merges must be rejected; a
failed preflight leaves every record and reference unchanged.

## Conservative implementation defaults

- **Legacy conflicts and unknown raw bonuses:** produce the exact-ID review
  inventory and choice draft, keep unresolved Things usable with their
  original mechanics, and block family rematerialization/new same-name
  authoring until a reviewed mapping or rename exists. Explicitly unlocked
  records may adopt their selected keeper's design; locked and unreviewed
  records retain original mechanics. Do not infer raw bonuses by reversing
  rounded level scaling. A chosen name does not by itself prove a canonical
  unscaled template.
- **Filtering and bulk drag:** filter and apply visibility/installed-module
  exclusions before grouping. The parent count, tooltip and atomic all-members
  transfer refer only to the exact visible eligible member IDs and quantities
  in that group snapshot. Never collect every same-name item on the server or
  move hidden/excluded siblings.

## Approved state and artwork decisions

The user approved both defaults on 2026-11-14. Neither remains an open design
question; implementation and migration have not been started.

1. **Incompatible current state during canonical level/rarity changes.**
   Approved: **stop unchanged and require explicit resolution**
   when the target cannot retain the current charge mode/unit/absolute amount,
   equipped slot, installed modules or nonempty contents. A compatible existing
   charge pool retains its exact absolute amount, not its fill ratio; no clamp
   or refill occurs. Removing/changing a pool requires explicit resolution.
   When the new canonical variant introduces a pool to an uncharged item, the
   approved policy is to use that variant's validated fresh `initialAmount`
   on one count-one candidate per selected unit, preserving total quantity and
   source IDs as described above; do not invent earlier charge. Compatible
   temporary effects remain ordinary instance state.
2. **Different legacy images for one future family/rarity.** Approved:
   **require an explicit shared-art choice** during reviewed migration,
   while preserving all existing image files, metadata and per-Thing pointers.
   Do not auto-select an image from conflicting historical assets. Once chosen,
   regeneration/upload targets the family/rarity slot.

## Approved legacy review decisions

The user also approved both legacy workflow choices on 2026-11-14:

1. Keeper review is scoped to the same normalized original name, absolute
   level and rarity. Other level/rarity variants and every real holder are
   preserved; a cohort-local winner does not prove cross-level raw-family
   compatibility.
2. The explicit naming fallback starts with `Original Item Name, L2, Common`
   (substituting that record's absolute level and rarity, with `L2` rather than
   the UI badge's `L.2`). If this name conflicts with a different design,
   append the first available stable version suffix ` v2`, ` v3`, and so on.
   Reserve the result before the next record or batch.

## Independent review record

An independent Astra/high critique of the initial plan found five contract
gaps, incorporated above: direct editor/object/tool and generated separation
paths needed a pre-mutation family gate; ordinary new families needed a chosen
inclusive rarity range while renamed modifications start at one tier; the
alteration flag needed to describe the requested change before a missing
canonical tier could be known; quantity-based name resolution needed complete
preflighted allocations across ordered IDs; and the expanded UI needed the
aggregate top card portaled over its exact original footprint, with child and
ordinary-card level badges. The review narrowed pending user decisions to
the two state/art questions above; the user subsequently approved both defaults.
The keeper/lock/rename workflow and its two approved choices were added
**after** that critique; the earlier review does not certify this new migration
section. No implementation or migration was run.
