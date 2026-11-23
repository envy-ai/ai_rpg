# PlayerMovementSummary

`public/js/player-movement-summary.js` provides the shared browser/CommonJS movement sentence formatter. `PlayerActionCompanions.js` re-exports `formatPlayerMovementSummary(...)` for existing server callers.

`formatPlayerMovementSummary({ playerName, destinationName, nonPartyNames, partyMoved })` names the player first, individually selected non-party movers next, and `the party` last when living party members moved. It validates populated names, removes duplicate non-party names, and uses an Oxford comma for three or more subjects. Server event summaries supply the successful movement participant receipt rather than inferring movers from destination NPCs.

`formatAutomaticPlayerMovementSummary({ currentPlayer, destinationName, characters })` builds the automatic exit-travel message and blank map/Favorites travel comment from the current player's living NPC party roster. Expanded `partyMembers` records are used directly; temporary ID-only roster entries resolve through the native `currentNpcData` map supplied as `characters`, and unresolved records throw. Dead members do not cause `the party` to appear. An empty or omitted roster produces the player-only sentence.

These automatic messages retain the existing pre-move chat submission lifecycle. Their comment-only paths select no non-party companions; prompt-selected non-party movers are recorded individually in the subsequent authoritative movement event summary. For a player named Exis with a living party, both automatic comment paths produce `# Exis and the party moved to Tower Maintenance Bay.`
