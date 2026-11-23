# ItemReuseService

Frozen absolute generation levels anchor newly authored prices in per-rarity
family `valueAnchors`, separate from immutable intrinsic variants. Resolved items
carry that original anchor and their derived target-level per-unit value. Old
unused tiers initialize only at first real known-level generation, within the
same staged family transaction. Shared standard/TinyBrain instructions value new
variants at the supplied level without asking the model to repeat it or solve a
coefficient. See [ItemValueService](ItemValueService.md).

Every portable generated item resolves through a canonical named family. The
model never classifies an item as standard, nonstandard or reusable. A family
stores immutable intrinsic variants for a continuous configured rarity range;
ordinary new families author that inclusive range, while a newly renamed
permanent design starts at its resulting rarity. A request for a missing rarity
extends an existing family with every missing intermediate tier and preserves
its saved ID and previous variants. Scenery uses its separate native path.

Every newly authored family variant now requires an explicit nonblank
`shortDescription` through the shared prompt, named schema and domain parser.
Normal/new families, renamed designs and missing tiers share this rule;
previously saved variants are neither revalidated as new output nor rewritten.
The prompt asks for a 5–10 word essence summary without the name, stats or rarity,
with no word-count validator or synthesized summary text.

`createSession()` provides `resolve(request)`, `resolveBatch(requests)`,
`assertCurrent()` and `commit()`. Free proposals first query
[ItemFamilySearchIndex](ItemFamilySearchIndex.md), then the logged strict XML
[matching adapter](ItemFamilyMatch.md) judges at most eight candidates per row.
`resolveBatch` groups up to eight proposals before stable-order resolution.
An exact spelling match in a free proposal is still a candidate: intended new
mechanics can require a distinct new name/family. Only explicit `familyId` or
`identityBound:true` requests bypass semantic matching and require the saved
canonical identity. Missing bound identities fail rather than authoring them.

Resolved items use `family.name`, retain `itemReuseProposalName` and an explicit
`itemReuseResolution` proposed/canonical mapping, and carry their frozen absolute
level, rarity, count and discovery state. Narrative `description`,
`shortDescription` and `designIntent` guide selection/authoring without requiring
identical saved prose. String `item.type` constraints compare after trimming,
NFC normalization and lowercasing. The resolved item keeps the canonical label's
original spelling. Other populated seed mechanics retain their existing exact
comparisons. Conflicts name the field and give the requested and canonical
values. Missing-tier constraints are checked inside the authoring parser's
correction budget. Optional scalars treat null/blank text as omission while
preserving zero/false. Merchant stock alone supplies
`canonicalValueForReuse:true`: its proposed value guides a new family, while an
accepted existing family retains its canonical scaled price. Other explicit
value constraints stay exact.

The adapter validates a complete named XML schema and native item/mod fields,
including charge pools, effects and modules, before live Thing creation.
Family-v3 now reuses the ordinary registered-field XML specimen, exposing active
module IDs and the native single-type omission rule without adding world-wide
module-count balancing to a fixed-name design. Populated invalid slot IDs retain
field-specific correction guidance and alternatives; omitted sole types become
explicit canonical entry IDs before family validation/persistence.
Registered extension fields that request clearing the ordinary equipment slot
use the native `ThingFieldRegistry` rule for both stored variants and later
materialization; the family does not preserve a contradictory old slot.
`initialAmount` is required for a charge-bearing template. Fresh charged copies
use count one; current charge on an existing item never becomes the template
default. Raw bonuses are stored per variant and scaled by the existing level
and rarity rules when a concrete copy is materialized. Permanent intrinsic
statuses, grants and target/equipper effects remain part of the variant;
holder, contents, installed links and temporary state remain on instances.

The session stages proposals without changing the saved catalogue. Its commit
runs only after candidates pass native validation and their placement succeeds;
callers own the scoped rollback of newly created Things and family commits.
Authoritative name identity remains exact after trim/NFC/case normalization;
retrieval normalization never merges family identity. Multiple saved matches,
stale family fingerprints, game reset and unsupported seed conflicts fail
explicitly. Concurrent equivalent authoring requests can share one in-flight
promise, while independent operations retain separate session commits.

Inventory, barter stock, container contents, named item creation and location
generation use the compact XML roster before family resolution. Complete
known rosters can be constructed locally. No portable roster entry may fall
through to a free-form item response when family resolution fails. Location
scenery remains a separate generated Thing. Standard and TinyBrain callers use
the same family authoring rules and bounded parser correction.

The server's `createItemReuseSession(context)` adapter runs the existing native
`ensureThingNamesAllowed` program on detached new proposals before native
matching/authoring. This shared boundary covers inventory and barter stock,
container contents, named rewards, location items, crafting and separation.
`prepareItemReuseRequestName` preserves original requests/seeds and supplies only
a repaired name to detached authoring inputs; `restoreItemReuseProposalName`
verifies and records the original-to-repaired-to-canonical mapping. Count, rarity,
relative/absolute levels and design/mechanical guidance remain unchanged. Saved
`familyId`/`identityBound:true` references use ordinary identity validation;
existing canonical family names are preserved and free proposals still receive
semantic matching. A current-session check precedes naming and follows each
awaited correction before any further naming, matching or authoring.

That native adapter also requires summaries on every detached resolved output.
Known family summaries pass through without another prompt. When a selected
legacy tier lacks one, it uses the existing logged `ensureThingShortDescriptions`
helper before live creation, batching `resolveBatch` outputs and retaining the
originating nested queue owner. A session-local memo avoids repeating that work
for the same family/tier/canonical description. Runtime freshness is checked
before and after generation, and a still-blank result fails explicitly. Only
the new detached instance receives this generated presentation field; existing
family templates, IDs, fingerprints and live items remain unchanged. This is
selected-output completion, not bulk backfill or a fabricated text fallback.

The reusable `_includes/item-name-repair.njk` insert is selected by
`itemNameRegen.namesOnly` within the existing base-context `item-name-regen`
task. It supplies XML-escaped identity/design evidence and all banned name words,
asking only for supplied IDs and candidate names. Its dedicated
`item-name-repair.schema.xml` and strict semantic parser reject malformed XML,
wrong/extra/missing rows, unknown/duplicate identities or fields and nested scalar
content in the native bounded correction conversation. No descriptions or other
proposal fields are rewritten. Every accepted/rejected attempt is logged as
`thing_name_regen`; failures propagate with their original cause. Standard and
TinyBrain callers retain their existing queue/nested-prompt owner, and TinyBrain
does not regenerate an accepted roster to fix a name. Legacy names/description
repair prompts retain their original response shape when `namesOnly` is unset.
Matching's distinct `newName` proposals use the same repair and are rechecked for
collisions and banned words inside matching's responsible parser retry. Exhausted
nested repairs propagate rather than multiplying name and matching retry budgets.

Proposal prompts never include the global family catalogue. New unknown designs
carry a compact `designIntent`; known guidance is bound locally without asking
again. Saved candidate records include complete relevant-tier prose, structural
mechanics and authoritative raw bonuses. Matching task evidence is limited to
48,000 characters, recursively splitting multi-row requests and rejecting an
oversized single row explicitly without truncating evidence. All new names pass
the existing canonical naming policy during matching correction.

Session-local families participate in later matching, including later rows in
the same chunk. They remain unpublished and unallocated until commit. Relevant
saved/staged changes trigger at most three freshness reconciliation cycles;
repeated changes fail detached preparation. Final synchronous freshness checks
reject newly changed evidence before placement, without a global batch lock.
A successful empty search can author new; search or judge failure never silently
creates a family. Native queue ownership and `withNestedPrompt` cover matching
and authoring together, including TinyBrain with capacity one.

Family task context uses the ordinary shared base wrapper and a task suffix
with owner/scene, matched lore, XML seed, saved family and only unknown tier
fields. This preserves the shared prompt cache prefix. Optional context text
is validated as text before strict XML escaping; owner level is explicitly
serialized as a finite number, including zero. Deterministic host render
failures retain their cause and stop outer model retries.

The proposal response protocol uses v4 templates/schemas. New server processes
set `itemFamilySimilarityV4`; shared inventory/container/craft entrypoints choose
v4 only with that flag. Old processes keep the intent-free v3 response contract
until restart. Matching uses its new unique prompt/schema; full family authoring
and scenery expansion retain their established native contracts.
