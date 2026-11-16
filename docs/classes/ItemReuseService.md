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

`createSession()` provides `resolve(request)`, `getPromptFamilies()`,
`assertCurrent()` and `commit()`. `resolve` returns a detached item definition
with a frozen absolute level, rarity, stack quantity and per-instance discovery
state. It looks up a saved exact canonical name first, then invokes the logged
`item-family-v3` XML authoring adapter only for unknown designs or tiers.
Incompatible populated seed constraints fail with a field-specific correction;
they never silently turn a portable item into an unbound generation. Optional
seed scalars treat null and whitespace as omission while preserving explicit
zero and false. Known name, rarity, count and level are bound by the server and
are not requested again from the model.

The adapter validates a complete named XML schema and native item/mod fields,
including charge pools, effects and modules, before live Thing creation.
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
Matching is exact after trim/NFC/case normalization. Multiple saved matches,
stale family fingerprints, game reset and unsupported seed conflicts fail
explicitly. Concurrent equivalent authoring requests can share one in-flight
promise, while independent operations retain separate session commits.

Inventory, barter stock, container contents, named item creation and location
generation use the compact XML roster before family resolution. Complete
known rosters can be constructed locally. No portable roster entry may fall
through to a free-form item response when family resolution fails. Location
scenery remains a separate generated Thing. Standard and TinyBrain callers use
the same family authoring rules and bounded parser correction.

Family task context uses the ordinary shared base wrapper and a task suffix
with owner/scene, matched lore, XML seed, saved family and only unknown tier
fields. This preserves the shared prompt cache prefix. Optional context text
is validated as text before strict XML escaping; owner level is explicitly
serialized as a finite number, including zero. Deterministic host render
failures retain their cause and stop outer model retries.
