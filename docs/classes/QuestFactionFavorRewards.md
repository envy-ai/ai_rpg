# QuestFactionFavorRewards

The `faction-favor` handler composes the native faction catalogue and [shared favor grant journal](IndividualFavorGrants.md). Existing exact references preserve reputation availability; newly promised definitions use `availability: {kind:'quest-grant'}` and remain detached until completion.

`prepare(raw, context)` accepts `factionId`, optional explicit `beneficiaryCharacterId`, exactly one `existingFavor: {favorId}` or `newFavor`, and label/description. Context supplies canonical actor/faction lookups and source facts. It allocates stable benefit/favor IDs and retains canonical mechanics and source in private `prepared` data. `normalize` validates the saved entry without live-global lookup. `preview(entry)` returns safe detached promised names, descriptions, cooldown, target/presence/effect and permanent-access requirement text without exposing the private command.

The five registry methods are `normalize`, `validate`, `isSatisfied`, `apply`, and `summarize`. Delivery context includes `quest`, quest-owning `player`, `findActorById`, `findFactionById`, and optional `assertCurrent`. Durable domain receipt lookup precedes live checks; `validate` repairs missing common reward projection. Plain existing access reaches `apply` to record an independent already-unlocked receipt. Operation identity is `quest:${questId}:benefit:${benefitId}:favor-grant`. Results use only [QuestRewardResults](QuestRewardResults.md), with provider/favor/recipient display facts. Grant delivery never invokes an effect or changes usage.

[QuestIndividualFavorRewards](QuestIndividualFavorRewards.md) uses the same focused adapter implementation. `FactionFavorXml.parseGrantNode(node,{providerKind:'faction'})` is the strict nested XML codec used by quest/event preparation.
