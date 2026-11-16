# MainQuestHeroJourney

`MainQuestHeroJourney.js` defines the twelve ordered story beats used when a new main quest starts with **Follow the Hero’s Journey**. The beat names follow Christopher Vogler’s twelve-stage outline ([original guide](https://www.mccc.edu/~voorhees/dma135/Vogler_Practical_Guide.pdf), [publisher catalog](https://catdir.loc.gov/catdir/toc/ecip0721/2007026844.html)); the brief descriptions in code explain their narrative roles for this game.

The server maps beat 1 to stage 1 through beat 12 to stage 12. Models write the stage titles, outlines, exit conditions, and later details; they do not repeat the selected checkbox or beat labels in response XML. The shared `_includes/main-quest-hero-journey.njk` renders this list for standard and TinyBrain generation, stage, and check prompts. The beats allow different routes and actual outcomes: refusal does not force the player to refuse, and ordeal or resurrection does not require death.
