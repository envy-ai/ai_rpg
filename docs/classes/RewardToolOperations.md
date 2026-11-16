# RewardToolOperations

This native tool adapter persists accepted ownership/favor commands before mutation. It composes canonical history/player access, native appendEntry and shared assertCurrent callbacks; it is not a second ownership, grant or activation journal.

`accept({toolName,toolCallId,roundKey,request,sourceText,category},prepare)` identifies one canonical player/tool call within its server-owned source round. A matching saved `metadata.rewardToolOperation` returns the original detached command before fresh target/recipient/provider checks. Reusing the source with different exact input rejects. Preparation synchronously validates a native domain command and uses the shared sequential operation allocator. The command, raw request fingerprint and source identity are appended through native hidden, prompt-excluded history before commit.

The source passage uses the matching canonical user entry when available, or the actual native request text supplied internally by the tool loop. Evidence/reasons are required authored facts; the adapter supplies no affirmative/default commitment. Metadata source fields retain canonical entry/section references. New commands require admitted shared gameplay ownership and an exact native history entry ID.

Private saved state retains accepted commands and their bound revisions/allocated novel favor identities for retry. Public history/exports remove rewardToolOperation through the native server metadata filter. Domain property operation receipts and IndividualFavorGrants receipts remain mutation authority. Intentional native source-history deletion removes that source's reprocessing context, just as ordinary event-pass history deletion does; the adapter creates no independent global command store.


`validateSaved(record)` strictly validates the versioned source keys/hash, request fingerprint, supported native tool identity and exact domain command without live target/provider lookup. It delegates structural mechanics to CharacterOwnershipService.validatePrepared or IndividualFavorGrants.normalizeCommand, retains native ID reservations and the optional canonical provider-name snapshot, and verifies the accepted entry/section/passage. Persistence uses this before clearing live state; accept uses it before saving and before replay.
