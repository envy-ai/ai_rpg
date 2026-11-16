# QuestIndividualFavorRewards

The `individual-favor` handler shares `QuestFavorRewards.js` with faction rewards and commits through [IndividualFavorGrants](IndividualFavorGrants.md). It exposes the same `prepare`, `normalize`, `validate`, `isSatisfied`, `apply`, `summarize`, and pure detached `preview` APIs described in [QuestFactionFavorRewards](QuestFactionFavorRewards.md), replacing `factionId` with `providerCharacterId`.

The beneficiary is persisted explicitly. Providers are exact living PCs or NPCs; the quest giver is not implicitly the provider. Preparation requires established repeatable commitment evidence through raw `reason` or context `commitmentEvidence`/`source.reason`, and rejects territorial route/travel guarantees. Existing/new promises retain source and mechanics privately until completion. Quest delivery grants permanent access without activating the service or changing provider/recipient resources, location, time or cooldown.

`FactionFavorXml.parseGrantNode(node,{providerKind:'individual',event?})` accepts strict provider/beneficiary fields and exactly one nested `existingFavor` or `newFavor`; event mode requires `reason`. Definitions, entitlements and durable receipts survive awarding quest/provider deletion. Common quest results are immutable historical presentation projections, with the shared grant journal providing replay authority.
