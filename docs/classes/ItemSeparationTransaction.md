# ItemSeparationTransaction

`ItemSeparationTransaction.js` exports `commitItemSeparation`, the synchronous
native transaction after complete detached separation preparation. The API owns
source visibility/eligibility, real-holder resolution, frozen source/epoch and
response refresh. The module owns no model, prompt, save write or server startup.

`commitItemSeparation({source,original,context,preparedEntries,physicalSplit,
session,mutationService,things,deleteSource,bindFamilies,getEpoch,expectedEpoch})`
requires the unchanged original live Thing, exact epoch/source DTO, native holder
and mutation adapters. It refuses ambiguous/missing holder membership, charge,
module links and nonempty/unresolved contents. Generated separation requires an
unequipped source; a true physical split can retain its existing equipment on
the original Thing ID. All output candidates validate before live mutation.

A physical split retains the original ID with count one and uses native
`Thing.copy` for the remaining one-unit fragments. This retains family identity,
art, complete raw/observed mechanics and temporary state while assigning native
independent technique-grant/source IDs to copies. It never reconstructs raw
bonuses, renames the design, nests physical fragments, calls a model or creates a
family. The source's native prepared count update and holder placement opt out
of automatic merging.

Generated output commits its prepared family session, creates every native
candidate through `ThingMutationService`, binds the committed family/art, then
consumes the original. The first returned container receives the remaining
portable outputs, while scenery remains at its source location. Actor ordinary
inventory, barter stock, real containers and location ledgers keep their native
placement methods with automatic merging disabled.

The native `Player.withNeedBarWorldMutation` boundary preserves actor need/effect/
gear state. The transaction also captures source deletion-registration rollback,
original source state, source container/location state, barter membership and the
complete synchronous catalogue transaction state. Failure empties/disposes only
newly created output containers/Things, restores the original ID/state/holder and
catalogue, and retains all rollback failures alongside the original cause in an
`AggregateError`. No asynchronous work occurs during this commit boundary, so
rollback cannot delete unrelated concurrently created records or overwrite
unrelated prompt-time changes. A pre-commit stale source/game fails without any
mutation.
