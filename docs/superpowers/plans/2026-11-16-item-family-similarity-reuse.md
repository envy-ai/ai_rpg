# Proposal-first item generation and bounded family similarity reuse

Status: implemented and verified offline. Runtime
configuration, live game state and service activation remain unchanged.

## Intended result

Generate intended portable-item designs before exposing catalogue candidates.
Search existing canonical families locally, show only a bounded shortlist, and
ask the model whether any candidate is genuinely interchangeable with each
intended design. Reuse an accepted family; author a new family when none fits.
The model may retain a distinct new design even when an existing name scores
highly. Retrieval relevance never establishes identity or requires reuse.

This replaces the full catalogue references currently supplied to generation
rosters. It does not add another lookup alongside those references. The current
267-family list already costs roughly 6,280 prompt tokens and will grow; proposal
prompt size must become independent of total catalogue size. Ordinary scene,
owner, source-item and requested-item context remain available.

Search names, short descriptions and full descriptions, in that decreasing
order of importance. Support spelling mistakes, word-order changes and bounded
English synonym expansion without a new model/provider, embedding API, database
or runtime network dependency.

## Scope, effort and uncertainty

This is a substantial shared generation change with a small local search engine,
strict XML matching contract and several native integration boundaries. The
largest effort is preserving proposal-to-canonical mappings and explicit
constraints across inventory, container, location, named/reward, barter and
craft/separation paths. The search algorithm is the smaller portion.

Implementation needs source/schema/prompt edits, a reproducible synonym-data
conversion, focused mocked-provider and native transactional tests, and relevant
documentation. It does not require live model calls or service restarts. Ranking
weights and synonym precision need fixture-based tuning; their initial values
below are routine implementation defaults, not claims of measured optimality.
Existing save IDs, family variants and historical receipts remain unchanged.

## Observed integration points and material gotchas

- `ItemReuseService.createSession()` owns staged proposals, exact name lookup,
  shared in-flight authoring, freshness checks and post-placement family commit.
  Its `getPromptFamilies()` currently projects the entire catalogue.
- `ItemCatalogue.getFamiliesByName()` currently clones/scans all families.
  `generation` guards game replacement, but ordinary family commits and
  transactional restoration can change families without changing it. Search
  needs its own mutation lifecycle and an efficient exact-name map.
- `ItemReuseService.resolve()` currently treats nearly every populated seed
  field as strict equality. In particular, narrative description prose can
  reject an otherwise authoritative exact-name family. Quest grants in
  `Events` supply reward descriptions as seeds. Fix the guidance/constraint
  contract; do not merely suppress the resulting exception.
- Roster validators preserve fixed seed names, row order, quantities, rarity and
  relative level. Canonical substitution needs an explicit mapping so these
  original guarantees remain meaningful. Do not overwrite original seeds to
  make their validators pass.
- Inventory and location rosters currently contain too little portable design
  intent to distinguish same-topic but different designs. Add a compact intent
  cue when unknown; reuse known request/context guidance without asking again.
- `CanonicalItemOutputBatch` currently resolves craft/separation outputs by
  name/rarity/count/level only. Preserve intended output distinctions at that
  boundary instead of discarding them before matching.
- Location TinyBrain passes a retained `withNestedPrompt` runner into family
  resolution. Inventory and craft/separation also retain native queue owners.
  Matching must join those owners and must not create a nested independent
  queue reservation that can deadlock at concurrency one.
- Similar names can denote different forms or mechanics: sealant foam and a
  sealant-foam repair kit are not automatically interchangeable. Conversely,
  differently worded descriptions do not prove different mechanics.

These choices follow the user's requested behavior: ordinary generated/narrative
names, including quest reward proposals, may resolve to semantically equivalent
canonical names through an explicit mapping. Existing canonical identity
references remain exact. No further user decision is required for these defaults.
The coordinator approved implementation after the plan and critic review.

## Proposal, guidance and canonical identity contracts

Keep an immutable accepted proposal with stable operation-local row identity,
original name, rarity, count, relative level, frozen absolute level, design
guidance and explicit structured constraints. Row references are local integers;
allocate saved family IDs only through the shared `IdGenerator` at native commit.

Use a short `designIntent` field for newly proposed unknown designs: describe the
form, intended function or distinguishing feature without authoring complete
mechanics. Extend strict roster XML schemas/parsers accordingly for inventory,
location and separation, with standard/TinyBrain parity. Where source requests
already provide the intent, bind it locally and do not request it again. Carry
known short/full descriptions through named requests and craft output adapters.

Narrative `description`, `shortDescription` and contextual notes are guidance,
not byte-for-byte equality constraints against saved canonical prose. Explicit
structured mechanical fields remain constraints and must still validate before
reuse or authoring. Counts, rarity and levels remain native host-owned values.
Preserve omitted/self-closing/empty/whitespace scalar semantics, explicit zero
and false, and distinct meaningful empty-list/object contracts.

Represent a resolution separately: proposal row, selected family identity or
staged new-family identity, original proposed name, final canonical name and
decision. Validate the original request against the proposal, then validate the
resolved result against the approved mapping and all remaining exact constraints.
The instantiated Thing uses the canonical family name. Downstream validation,
container minimum totals and result reporting must consume the mapping rather
than assume proposed name equals final name. Do not merge proposal rows merely
because multiple rows resolve to one family; preserve counts/order/placement.

Carry explicit reference intent through the adapters: an identity-bound family
ID or genuinely bound canonical request can use the authoritative local fast
path. Narrative wording cannot force reauthoring that bound family; populated
hard mechanical conflicts still fail with their field and correction. Do not
infer identity binding merely because a free proposal's name happens to match
the catalogue exactly, or because it passed through `generateItemsByNames`.
Ordinary generated/narrative names, including quest reward proposals, undergo
semantic matching even on an exact-name hit. Exact hits receive a ranking boost
and remain candidates; their distinguishing design intent still governs reuse.

A deliberately different permanent design with a colliding name must take an
explicit new-name branch: author a distinct allowed name, recheck collisions,
then create its own family. Never silently change the existing family, silently
ignore mechanics, or endlessly retry an immutable-name conflict. A genuinely
bound request cannot take that branch without an explicit request for a new
design.

## Local weighted-field retrieval

Create a focused `ItemFamilySearchIndex` shared by `ItemReuseService`, backed by
canonical families rather than live Things or observed archive definitions.
Expose bounded search records; do not use `getFamilies()` on every lookup.

Maintain two normalization contracts:

1. Identity preserves the existing trim/NFC/lowercase matching semantics.
2. Retrieval uses Unicode-aware word tokenization, normalized whitespace and
   punctuation, plus supplemental compatibility/diacritic-folded forms. These
   broader forms only retrieve candidates and never merge identities.

Index fields separately: canonical name, short descriptions and descriptions.
Use distinct text from the saved rarity variants, deduplicating repeated text
within a family. Count document frequency once per family. Normalize field
length and term frequency so many tiers, repeated boilerplate and long prose do
not overwhelm a short precise name. Retain source rarity/path information for
relevant snippets and later summaries. Missing legacy optional text contributes
no terms; malformed populated data still follows canonical validation.

Start with BM25F-style field weights `name: 5`, `shortDescription: 2`,
`description: 1`, then tune against representative fixtures. Add a strong exact
name/phrase boost, word-order-independent term scoring, and lower-weight
character-trigram evidence for typos. Use inverted token/trigram postings and
family document statistics. Do not compute edit distance against every family
or expand every description through the synonym dictionary.

Expand meaningful query words or recognized phrases using direct same-synset
lemmas at a lower weight than literal matches. Bound alternatives per term and
overall query expansion deterministically. Avoid transitive relations,
hypernyms, antonyms and unrestricted all-senses expansion. Retain original terms;
do not replace them with synonyms. Common/polysemous terms receive conservative
treatment and IDF reduces their influence. Synonyms improve recall; the judge
still prevents false matches caused by an unrelated word sense.

Search with proposal name plus its known short/full descriptions or compact
intent, respecting the same field precedence where available. A query need not
repeat text already known in a seed. Rank the postings union, select a bounded
top K with deterministic ties, and return family references/scores/evidence.
Default `K = 8`; no padded irrelevant candidates are required when fewer match.
A successful empty search can proceed directly to new-family authoring. Search
failure must propagate and cannot be interpreted as an empty result.

Construction is proportional to indexed text. Incremental changes touch changed
families' postings and document statistics. Query cost follows matching postings
and a bounded top-K selection rather than cloning/serializing the catalogue.
Broad terms may still have large posting lists; verify operation counts and
latency on a larger synthetic catalogue without imposing flaky CI timing gates.

### Synonym resource and reproducibility

Use the pinned Open English WordNet 2025 release as the offline source:
[official downloads](https://en-word.net/downloads) and
[2025 release](https://github.com/globalwordnet/english-wordnet/releases/tag/2025-edition).
Coordinator research identified a 2025-12-31 release; no installed WordNet
dataset was found in the checked standard locations. The coordinator downloaded
the official XML source for preparation only:

- Source: `https://en-word.net/static/english-wordnet-2025.xml.gz`.
- Local preparation artifact: `tmp/english-wordnet-2025.xml.gz`.
- Size: 11,363,503 bytes.
- Source SHA-256:
  `9ca6d1dcb75f822fdd66617f7d9da48142ace38dd544d6ad5e2feca1674ad3fe`.
- Pinned release notices are prepared in `tmp/oewn-2025-LICENSE.md` and
  `tmp/oewn-2025-WNDB_License.txt`; copy their applicable original text into the
  maintained resource package during implementation.

The generated production asset is `data/item-family-synonyms/wordnet-2025.json`,
with its pinned provenance and license notices in the same directory and the
reproducible `scripts/build-item-family-synonyms.py` builder. See the resource
README for the complete generated hashes and conversion policy. The source
XML's lexical entries expose `Lemma@writtenForm` and `Sense@synset`,
which permit a deterministic direct-synset conversion without a new dependency.

Before bundling, verify the actual chosen artifact and its license notices. Keep
the required CC-BY-4.0 attribution and applicable Princeton WordNet derivative
notices with the source/provenance documentation. Pin release, artifact URL and
SHA-256; record the source and generated asset hashes, converter version, chosen
relations/part-of-speech policy and deterministic conversion command. Produce a
compact lemma-to-direct-synset-alternatives asset rather than shipping glosses
and unrelated ontology relations to runtime.

Conversion is an explicit maintenance/build action; runtime loads the checked
local asset and performs no downloads. Missing or malformed required bundled
data raises a useful startup error. Do not silently disable promised synonym
search, opportunistically download data, or introduce an external provider.
Dictionary updates are deliberate data changes with regenerated fixtures/hashes.
The coordinator will confirm the final artifact/license packaging during review.

## Catalogue and session lifecycle

Add a family mutation revision/notification boundary covering successful family
commits, game clear/hydration, transactional restoration and any other path that
replaces indexed text. Keep game `generation` as the cross-world guard. Index
normal commits incrementally; restoration may explicitly rebuild/invalidate the
derived index. Artwork-only changes need no text reindex. Price-anchor changes
still retain native fingerprint correctness even when ranking text is unchanged.

Keep exact-name indexing consistent at the same mutation boundary. Index data
is derived process-local state, not new authoritative save state. Rebuild it
from validated saved families after loading; preserve all old IDs/references.

Overlay the operation's staged families during search. Temporary candidate
references must resolve only inside their owning session. After awaited matching
or authoring, check the current world and relevant family fingerprints. Requery
when catalogue changes can introduce candidates for an uncommitted new design;
do not author from a stale assumption that no existing match exists.

Track a session staging revision as well as the saved-catalogue revision. Accept
batched decisions in stable row order: before authoring each create decision,
include families staged by preceding rows and reconcile newly relevant candidates.
Two synonymous proposals in the same judge chunk can both initially choose
create, so checking only the saved revision or only the next chunk is insufficient.
An accepted reuse of an earlier staged family preserves both proposal rows and
their quantities; it does not collapse their placement contracts.

Bound freshness reconciliation separately from response parser retries: allow
at most three re-search/rejudge cycles for a still-pending decision after relevant
saved or staged changes. If changes keep invalidating its reviewed evidence,
fail the detached operation with a clear current-state error through the native
error path. Do not spin indefinitely, silently commit stale decisions, or turn
exhaustion into automatic new-family creation.

Preserve native in-flight sharing for equivalent authoring requests, with keys
including design intent and hard constraints where relevant. Same normalized
names within a session cannot independently author incompatible families. Native
atomic family commit rejects incompatible concurrent same-name proposals;
identical accepted results may share the saved family. Cross-session staged
designs must not become globally visible before commit.

Complete any needed re-search/rejudging while all outputs remain detached. The
final synchronous native commit checks that reviewed identities and newly
relevant candidates have not changed since preparation; on a genuine race,
reject explicitly before live placement instead of saving a duplicate or
silently substituting another family. Do not add a global asynchronous batch
lock or invalidate every exact reuse for unrelated catalogue changes.

## Bounded semantic judging

Implement a shared matching prompt adapter alongside existing family authoring,
using the ordinary shared base wrapper and task suffix. Keep task-only search
results out of the shared cache prefix. Use the caller's metadata label,
configuration, progress/failure reporting and retained queue owner.

Supply accepted proposal intent and explicit constraints, then only its retrieved
candidates. A compact candidate record needs canonical identity, rarity range,
requested-tier short/description evidence and discriminating mechanics: type,
slot, charge/ammo mode, effects, grants, container/tool flags and registered mod
fields when relevant. Name/rarities alone are insufficient. When the requested
tier is absent, identify it as missing and show relevant existing-tier evidence;
native contiguous extension authors the missing tier after selection.

Deduplicate candidate records within a chunk. Start with at most eight proposals
and eight candidates per proposal, and enforce an explicit prompt budget rather
than allowing a large input batch or pathological description to escape bounds.
Implementation retains full relevant-tier descriptions and structural mechanics,
including authoritative raw bonuses, without excerpt truncation. Split oversized
chunks recursively against a 48,000-character task-evidence budget; an oversized
single row fails explicitly before completion. This narrower implementation
avoids both hidden distinguishing prose and another detail-review protocol. Do not send the whole catalogue as a detail review.

Return strict nested XML with exactly one branch per proposal: select an allowed
candidate reference, or create a new family. Known proposal fields need not be
echoed. Require a concise distinction/reason where it helps audit an ambiguous
choice; do not request chain-of-thought. Validate root/structure, unknown and
duplicate fields, row completeness, reference membership and branch-specific
requirements through bounded parser-feedback retries. Errors identify the row,
field, problem and valid correction. Exhausted matching/transport errors stop
the affected operation with original causes and native persistent error UI.

Prompt instructions explicitly permit new designs despite high lexical scores;
shared setting, material or broad purpose does not require reuse. Do not rewrite
the proposal's distinguishing intended features to fit the nearest family.
After selection, existing canonical validation enforces actual hard constraints.
Do not silently create new when a selected candidate is mechanically invalid;
correct the decision through its responsible bounded parser stage.

## Caller integration and parity

| Path | Native boundary and required work |
|---|---|
| Inventory / barter stock | `generateOwnedInventoryForCharacter`, `resolveItemBatchRoster`: no catalogue in proposals; batch matching; preserve fixed stock rows, values/quotes, count and order. |
| Named / event / quest reward | `generateItemsByNames`: carry known intent and explicit identity-binding mode; map narrative proposal names to canonical names; fast-path only truly bound references; preserve quest ID/index receipts and existing final-name reporting. |
| Pending container contents | `generateContainerContentsForThing`: preserve original seed minimum totals through the explicit mapping, including repeated rows and allowed additional entries; retain pending seeds on failure. |
| Location population | `generateLocationThings`: standard/TinyBrain proposal then shared match/resolve; preserve item/scenery counts, rarity requirements, frozen levels and scenery collision rules. |
| Craft / harvest / salvage | `CanonicalItemOutputBatch.prepare`, crafting API: retain intended design/constraints from the approved output before resolving; consume no inputs until the whole detached batch validates. |
| Separation | `separateThingByPrompt`, `CanonicalItemOutputBatch`: preserve whole-object semantics, source freshness and physical split behavior; portable proposals match before preparation. |

Inventory, location, named and container prompt injection sites currently call
`getPromptFamilies()`. Separation also uses the shared family-reference include.
Remove active global-list exposure and obsolete instructions from all of them;
audit shared base/reference includes so a hidden second injection does not remain.
Older inactive compatibility templates should not govern new runtime behavior;
update source-version contracts deliberately where required by the native server.

Standard and TinyBrain use the same search/decision semantics and strict parsers.
TinyBrain checkpoints only retry their failing stage, never rerun accepted
proposal selection because a nested family authoring response failed. Forward
`withNestedPrompt` through matching as well as authoring. Log every new prompt
with `LLMClient.logPrompt()`, use XML including nested structures, no native
tools and no `<maxTokens/>`. Keep existing terminal catalogue-result behavior
when all portable items resolve and no scenery remains.

## Ordered implementation and verification

1. Review this plan and chosen data artifact/license packaging. Establish the
   proposal/guidance/hard-constraint and explicit identity mapping contracts.
2. Implement reproducible offline synonym conversion and its pinned asset,
   provenance, attribution and loader validation. No runtime downloads.
3. Add the weighted-field index and catalogue mutation/name-index lifecycle;
   verify retrieval and lifecycle independently before prompt integration.
4. Add strict proposal intent and match-decision XML schemas/parsers, bounded
   common standard/TinyBrain prompt adapter, correction logging and prompt-budget
   behavior. Keep genuinely identity-bound canonical fast paths local.
5. Integrate batch/session matching, staged candidates, concurrency/freshness and
   explicit new-name conflicts without changing native commit ownership.
6. Wire all caller mappings and constraint handling, including the real quest
   description regression, container totals and craft intent preservation.
   Remove full catalogue references from every active proposal path.
7. Verify focused unit/native integration cases, then the affected generation,
   canonical catalogue, value, crafting and TinyBrain suites. Broaden only for
   shared failures or uncovered boundaries. Tests run in the mandated transient
   systemd scope with 16 GiB memory and no swap; artifacts belong in `./tmp`.
8. Update `ItemReuseService`, `ItemCatalogue`, `ItemBatchGenerationPlan`,
   `LocationThingGenerationPlan`, `CanonicalItemOutputBatch` and new search/data
   class documentation, plus `docs/README.md`. Syntax-check changed files.
   Record completed verification and unmeasured live behavior in this plan.

### Acceptance cases

- Proposal prompts contain no catalogue list. A generated novel conductive or
  pressure-reactive foam remains distinct from ordinary foam when its intended
  function differs, even if the existing name is the top-ranked candidate.
- A free proposal with an exact canonical-name collision and a distinct intended
  design reaches the semantic decision, chooses new-design authoring and receives
  a distinct name. Exact spelling alone never bypasses novelty review. A truly
  bound canonical reference skips the judge and preserves its saved identity.
- `Foam Sealant` retrieves `Sealant Foam` despite word order; `Selant Foam`
  retrieves it despite the typo. Exact canonical identity remains stricter than
  retrieval normalization.
- Matching evidence only in short/full description retrieves a family with a
  differently worded name. Equivalent-strength literal name evidence outranks
  short-description evidence, which outranks full-description evidence.
- A rare distinguishing term beats ubiquitous words such as `kit`; repeated
  rarity boilerplate and very long full descriptions do not dominate scoring.
- A pinned-dictionary synonym such as `glue` / `mucilage` can improve recall;
  polysemy such as a physical `seal` versus sealant does not auto-merge designs.
- Sealant foam and a sealant-foam repair kit can both be retrieved, but the
  semantic decision distinguishes their form, intended use and mechanics.
- K, chunk limits and prompt budgets hold on large batches. Relevant mechanical
  evidence remains reviewable; over-budget exceptional inputs fail explicitly.
- Successful no-hit search authors a new family. Search/judge failure does not
  silently author. Invalid XML, wrong references, missing/duplicate rows and
  conditional-field failures receive bounded actionable correction.
- A quest reward whose narrative description differs from its exact canonical
  family's prose grants once with preserved quest ID/index receipts. Genuine
  structured mechanical conflicts still reject without changing the family.
- Canonical substitutions preserve each proposal's quantities, rarity, absolute
  and relative levels, row order, container minimum totals and barter metadata.
  Distinct permanent same-name designs require a new canonical name.
- Successful commits update search immediately; rollback restores it; clear and
  hydration isolate worlds; stage overlays do not leak across operations.
  Concurrent equivalent-name attempts do not create duplicate identities.
- Two synonymous same-intent rows in one judge chunk initially choosing create
  reconcile against the first staged family before the second authors. They can
  share its canonical identity while preserving both rows and quantities. A
  deliberately distinct second intent may still author its own distinct family.
  Repeated relevant concurrent changes exhaust the finite reconciliation budget
  and fail before placement rather than hanging or silently duplicating designs.
- Existing IDs, save round trips, immutable tiers, charge initialization,
  price/value anchors, family artwork and provenance remain correct. Placement
  or crafting failure leaves no orphan families/Things and consumes no inputs.
- Standard and TinyBrain pass native inventory, container, location, named
  reward, barter, craft and separation scenarios with concurrency one and
  independent owners; no deadlock or repeated accepted roster prompt occurs.
- Synthetic growth checks demonstrate indexed retrieval without recurring full
  catalogue clones/world scans. Offline fixture results establish ranking and
  model-contract correctness; live semantic quality and latency remain separate
  measurements unless the user authorizes a live probe.

No git operations, server restart/reload, live API/model calls, game load/save,
or live-game writes are included. Activation remains a separate user action.

## Implementation status

Production integration is implemented. The new proposal protocol uses v4
includes/schemas and the new-process `itemFamilySimilarityV4` flag; undefined
flags retain intent-free v3 prompts for an older running process. Family
matching has a unique prompt/schema, complete candidate evidence and a 48,000
character task budget with splitting or explicit failure. Retained owner
integration includes named/container programs, native quest grants, crafting,
separation and location TinyBrain checkpoints. Caller guidance and original
proposal/canonical mappings remain explicit through native preparation.

Offline verification passed the affected service/native integration checks.
The testing agent used the required systemd 16 GiB/no-swap scopes throughout.
The v4-scoped run (`tmp/item-similarity-v4-tests.tap`) retained 78 unaffected
passes; five stale v3 expectations were corrected and the affected 15 cases
passed on rerun. The final active inventory prompt checks passed 6/6 and the
old/new protocol isolation checks passed 2/2. These overlap prior affected runs;
do not add their counts. Earlier generation/canonical tests and the final matching,
authoring, named, location and container run passed; their records are in
`tmp/item-similarity-affected-tests.tap` and
`tmp/item-similarity-final-affected.tap`.

Owned integration syntax checks passed for nine JavaScript files, 23 changed
ordinary Nunjucks templates and 15 new/changed XML schema documents, including
schema file-reference existence. The testing agent also compiled the native
production schemas. No live model
quality or latency measurement, game mutation, server reload/restart, or git
operation was performed by this implementation. Activation remains separate.
