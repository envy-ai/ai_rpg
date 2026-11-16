# QuestConfirmationManager

## Purpose

`QuestConfirmationManager.js` owns durable quest offers and their decisions until the next gameplay action starts. Quest generation records a complete private quest candidate plus a client-safe preview and immediately returns; it does not wait for a browser response. An offer remains pending until one client explicitly accepts or declines it.

The manager is game-scoped rather than connection-scoped. Disconnecting the browser that triggered an offer does not discard it, and any connected client may resolve it. Accept and Decline can be changed repeatedly across clients until a gameplay action seals the decision. Repeating the current choice is idempotent.

## Lifecycle

1. `Events.received_quest` generates a plain quest candidate without constructing `Quest`; this avoids registering an unaccepted quest in global quest indexes.
2. `requestConfirmation(...)` stores the candidate and returns its public record synchronously. If the same player already has a pending offer with the same NFC-normalized, trimmed, whitespace-collapsed, case-insensitive name, it returns the first offer's public record instead. The first candidate, rewards, request/chat/location linkage and ID remain authoritative; no second ID is allocated.
3. After ordinary turn event/status rows are recorded, `api.js` appends a `type: "quest-offer"` chat entry and links its chat id with `attachChatEntry(...)`. While-you-were-away event checks do the same immediately, filtering by the exact confirmation ids returned by that event pass so an older unlinked offer cannot be parented to the new arrival entry.
4. All clients receive a global `chat_history_updated` broadcast and render the saved offer inline.
5. `/api/quests/confirm` calls `resolveConfirmation(...)`. First acceptance constructs the real `Quest` and adds it to the saved player. The manager retains the complete candidate and decision. Declining an accepted offer removes that exact quest from the player and static Quest indexes; accepting again preserves its quest/objective IDs and all reward/private data.
6. The API updates the same chat entry to `accepted` or `declined`, keeps its choices available, and broadcasts the change globally. The next gameplay action removes decided manager records and sets `decisionRevisable: false` on those rows. Pending offers remain pending.

Existing quests matched by name are still updated in place and do not produce a new offer.

## Stored Record

Retained records contain:

- `confirmationId`
- `playerId`
- `quest`: the complete serializable candidate, including private fields such as `secretNotes`
- `preview`: the sanitized display payload
- `requestId`, `parentId`, `locationId`, and `chatEntryId`
- `createdAt`
- `status`: `pending`, `accepted`, or `declined`
- `acceptedQuestId`: the stable quest identity allocated on first acceptance, retained after a later decline
- `resolvedAt`, `resolvedByClientId`: latest decision metadata

`getPendingConfirmation(...)` and `getPendingConfirmations()` filter unresolved offers; `getConfirmation(...)` and `getRevisableConfirmations()` include retained accepted/declined decisions. They expose only the public record, replacing the private candidate with `preview`. The preview contains quest name/description/summary/giver, objectives, item/currency/XP rewards, faction reputation, NPC disposition deltas, typed benefits, and narrative reward notes. It does not expose secret notes. Public records include `status`, `questId`, `decisionRevisable: true`, and latest decision metadata.

Candidates and public previews also carry `originLocationLevel`, `relativeLevel`, and derived `level`. The anchor is captured during generation and preserved across delayed acceptance and save/load. XP previews expose authored base `rewardXp`; final XP depends on quest/player levels and the native experience scaler. Hydrating older pending offers assigns origin `1`, offset `0`, level `1`; positive saved XP is preserved, otherwise base XP becomes 25 per required objective with a minimum of one objective. Hydration updates both private candidate and public preview together.

Generated faction reputation tiers are resolved before this manager receives a candidate. Private candidates and public previews retain only numeric reward snapshots, so configuration reloads, delayed acceptance, and save/load cannot change a pending offer's faction rewards or expose internal tier labels. Older numeric offers continue to hydrate without tier conversion.

## API

- `requestConfirmation({ quest, preview?, playerId, requestId?, parentId?, locationId? })` validates the player and serializable candidate, including required recorded origin and relative level, then reuses an exact normalized-name pending offer for that same player or creates a durable sequential `quest_offer_N`. Different names and different players remain independent. The duplicate check does not reinterpret the quest's meaning, update the original candidate, or migrate older saved pending records. Missing level metadata is normalized only during saved-offer hydration.
- `attachChatEntry(confirmationId, { chatEntryId, parentId?, locationId? })` links the pending record to its durable chat row.
- `hasPending()`, `getPendingConfirmation(id)`, and `getPendingConfirmations()` inspect only unresolved state.
- `getConfirmation(id)` and `getRevisableConfirmations()` inspect every retained offer.
- `sealDecisions({ questId? })` removes decided records for one exact quest, or all decided records when no quest id is supplied. It returns their public records; pending offers are never sealed.
- `resolveConfirmation({ confirmationId, clientId, accepted })` applies the latest boolean decision synchronously. Same-choice retries are idempotent; opposite choices update the canonical player quest. After sealing, changes throw `QUEST_CONFIRMATION_RESOLVED`. If an accepted quest was changed or disappeared outside the normal mutation boundaries, the manager retires the decision and throws `QUEST_CONFIRMATION_CHANGED`; the API locks the row and surfaces the original error/stack instead of undoing progress or rewards.
- `serializePending()` returns JSON-safe records for save storage.
- `hydratePending(records)` strictly validates saved records and referenced players.
- `rejectAll(reason)` clears runtime records during new-game reset or the pre-load cancellation barrier. The target save's records are hydrated after its players load.
- `rejectAllForClient()` is intentionally a no-op because offers do not belong to a connection.

The legacy `timeoutMs` constructor option is validated for configuration compatibility but does not expire offers. Pending means pending until accept or decline.

## Persistence And Recovery

Private candidates now retain strictly normalized typed reward promises, common results, large scenery definitions and delivery records. Public previews use [QuestRewardPreview](QuestRewardPreview.md), sourced from the canonical candidate rather than trusting a supplied display payload. Technique/discipline, qualified favor, property-recipient and large-item facts remain visible without exposing prepared definitions or source authorization. Hydration follows the same boundary; malformed present reward state is rejected.

`Utils.writeSerializedGameState()` writes unresolved and still-revisable decided records to `pendingQuestConfirmations.json`; missing files load as an empty array for older saves. After player hydration, `/api/load` hydrates the manager and reconciles every retained record with its exact linked inline chat entry and authoritative status/preview. The authoritative `/api/chat` pending-offer gate repeats that reconciliation before returning its 409 response, which also repairs runtime records created by an earlier code path that did not append the row. A record with `chatEntryId: null` gets a new row during reconciliation when no matching row already exists. Reconciliation reuses and links an existing matching row, creates only genuinely unlinked rows, and returns the rows it created so callers can broadcast `chat_history_updated`. Duplicate rows, a non-null `chatEntryId` whose row is missing or unrelated, or a pending chat row with no corresponding saved record are treated as corruption and fail loudly.

## Turn Gate

`POST /api/chat` checks the manager before registering or mutating a new turn. Before returning the gate response, it reconciles missing inline rows, globally broadcasts when it created one, and refreshes the public records so every returned offer includes its new `chatEntryId`. If any offer remains pending it returns HTTP 409 with:

```json
{
  "error": "Accept or decline the pending quest offer before taking the next turn.",
  "code": "QUEST_CONFIRMATION_REQUIRED",
  "pendingQuestConfirmations": []
}
```

The client performs the same check from loaded chat history for immediate feedback, but the server check is authoritative across tabs and clients.

## Decision lifetime and compatibility

Valid ordinary/creative/forced-event chat actions, direct travel, plausible crafting or location modification, checked container opening, and nonzero manual world-time changes seal decided offers. Request-shape, pending-choice, pending-ability, travel-lock/metadata, and native action preflight failures do not seal decisions. The API seals before action execution; once an action has started, a later generation/execution failure does not reopen earlier decisions. Merely reading `?` information, `@`/backslash meta prompts, `#` comments, inspecting UI, saving, and loading do not themselves seal decisions.

Direct movement retains its existing due-vehicle-arrival preflight before exit
validation. It finalizes arrivals due at the existing clock value without
advancing time, progressing quests or awarding rewards, so blocked boarding or
disembarking does not close the decision window. A valid traversal seals before
destination expansion and movement.

The API installs `Globals.sealQuestOfferDecisions({ questId? })` to preflight exact chat linkage, retire manager records, lock chat rows, and broadcast the change synchronously. Specific accepted-quest edits, abandonment, objective progress, reward application, generated updates, and quest/objective mutation tools seal that quest's offer before mutation, even inside meta prompts or manual actions. Faction favor activation uses its validated `beforeApply` boundary to seal before mechanical effects. Quest progress, granted items, XP, and other rewards are never rolled back. Main-quest stage quests bypass this offer mechanism and retain their existing behavior.

Saved accepted records must match an exact owned quest ID; saved declined records retain an unregistered full candidate, including original private fields and numeric reward snapshots. Missing status in an older pending record means `pending`. Older finalized chat-only offers remain final: their complete candidates were discarded, so the implementation does not reconstruct them from public previews, infer identities from names, or reopen old duplicate-name offers. A retained decided same-name offer cannot be generated again as a pending duplicate; it raises an explicit instruction to revise the existing offer instead.
