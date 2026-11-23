# PlayerActionCompanions

`PlayerActionCompanions.js` owns automatic party travel and the exact-identifier contract for non-party characters who accompany the player during a player-action move.

The module also builds the read-only local character descriptor used by the TinyBrain hidden-contest parser. `collectPlayerActionHiddenContestContext(...)` returns the current player plus living party/local NPCs with canonical ids, names, aliases, NPC identity, and current `hiddenFromPlayer` state. The parser—not free-form prose matching—uses that descriptor to validate reveal and hide plans before code resolves their mechanics.

`resolvePreResolvedPlayerActionHiddenContestToolCall(...)` recognizes a later opposed-check call only when its actor (when supplied), opponent, configured skill, and configured attribute semantics identify one already-resolved hidden contest. Exact canonical names, aliases, ids, and the usual player aliases are accepted. An omitted actor is inferred only when the other mechanics select exactly one contest; ambiguity throws. A match returns a cloned authoritative result marked so the generic check-results recorder does not create a second history row. Unrelated opposed checks continue through the ordinary resolver.

## Candidate collection

`collectPlayerActionAccompanyingCharacters({ currentPlayer, location, players })` returns living NPCs eligible to leave the movement origin with the player:

- living non-party NPCs registered in the origin location's `npcIds` list.

Party members are intentionally excluded because they travel with the player automatically and must not be repeated in the model-authored selection. `collectPlayerActionAutomaticPartyMembers({ currentPlayer, players })` separately returns the living NPC party roster used by the movement executor and authoritative movement-event filtering. The player, dead characters, remote non-party NPCs, and missing actor records are excluded or rejected. Each descriptor is represented as `{ name, aliases }`. Canonical names and aliases are compared as trimmed, case-insensitive, complete identifiers. Partial-name matching is not used. Distinct candidates must have distinct canonical names, but shared aliases are allowed in the non-party candidate list so unrelated NPCs with a naturally duplicated alias cannot prevent the player-action prompt from rendering.

Player-action base prompt records retain an authoritative `isDead` flag for local NPCs and party members. Both the staged TinyBrain and monolithic player-action templates exclude dead actors from the “present and aware” response roster and its character-AI-note list. This does not remove them from the base world/party context: a persistent dead party member remains available as dead-state context but is excluded from automatic living-party travel normalization. The separate non-party movement-candidate collector enforces the same living-only rule before parsing an accompanying-character selection.

## Selection normalization

`normalizePlayerActionAccompanyingCharacterSelection(characterNames, allowedCharacters)` accepts an array of exact canonical names or aliases and returns canonical names. Unknown identifiers, an alias shared by multiple candidates, and selecting the same character more than once—such as once by name and once by alias—throw before movement is applied. A shared alias therefore fails only when the model actually selects that ambiguous alias; either candidate remains selectable by its full canonical name.

## Movement

`movePlayerActionAccompanyingCharacters(...)` validates the entire model-authored non-party selection against the original movement location before mutating state. Independently of whether that selection is empty, it adds every living party member to the movement plan. It then removes all planned actors from location NPC lists and applies the destination according to existing party invariants:

- automatic party members retain party membership, have `currentLocation` cleared, and are not inserted into the destination `npcIds` list;
- selected non-party NPCs retain non-party status, receive the player's destination as `currentLocation`, and are added to the destination `npcIds` list.

This module deliberately does not recruit or dismiss anyone. Player-action event checks remain the authority for party-membership changes.

Each complete non-party move uses `Player.withNpcPlacementContext` around the existing roster removal, actor move and destination insertion. Its notification sees the final authoritative holder/scene state. It adds no world rollback; if a native step fails after a surviving change, the original error is preserved and the actual remaining projection is published. Party travel retains its off-location invariant and separate membership semantics.

`snapshotPlayerMovementParticipants(...)` classifies the names returned by a successful movement against the living party roster at that movement boundary. Its frozen result has the canonical player name, individually named non-party movers, and a `partyMoved` boolean. `formatPlayerMovementSummary(...)`, re-exported from the shared [PlayerMovementSummary](PlayerMovementSummary.md) browser/CommonJS module, turns that receipt plus the resolved destination name into one sentence: player first, non-party movers next, and `the party` last only when party movers exist. It uses an Oxford comma for three or more subjects and does not infer movers from the destination NPC list. The API writes this sentence into the persisted event summary that later base-context history reads. The same formatter includes the living automatic party in client-generated exit and blank map/Favorites travel comments.

## Follow-Up Watch Item

Companion movement may be inferred when the player action and evolving draft reasonably establish that an eligible character travels with the player; explicit agreement is not required. This preserves useful narrative movement and NPC agency. Revisit this policy only if future live prose produces recurring material movement/bookkeeping mismatches, and prefer a structured selection or state-boundary correction over inspecting or mechanically classifying free-form prose.
