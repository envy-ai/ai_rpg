# SceneSummaries

## Purpose
`SceneSummaries` manages scene-level summaries derived from chat history. The store supports older-history prompt compaction, scene-summary coverage diagnostics, Story Tools editing, and chat tools that inspect or rebuild stored scene ranges.

The implementation class lives in `SceneSummaies.js` (the project filename uses that spelling) and is initialized as `Globals.sceneSummaries` during server startup.

## Stored Model
- `_scenes`: normalized scene records shaped as `{ startIndex, endIndex, startEntryId, endEntryId, summary, details, quotes }`.
- `_entryIdToIndex`: chat entry id to 1-based scene-summary index position. Persisted mappings are a bijection over stored scene coverage: every covered index has exactly one entry id, every entry id has exactly one index, and look-ahead context outside committed scenes is not retained.
- `_entryIdToNpcNames`: chat entry id to NPC names observed for absent-character checks.
- `_metadata`: `{ version, updatedAt, lastSummarizedRange? }`.

`startIndex` and `endIndex` are inclusive positions in the shared scene-summary index, not raw `chatHistory` array offsets. `startEntryId` and `endEntryId` anchor each stored range back to saved chat entries.

Saves store the serialized payload in `sceneSummaries.json`. `Utils.serializeGameState()` requires a serializable scene-summary store, `Utils.writeSerializedGameState()` writes the file, and `Utils.loadSerializedGameState()` reads it with `{}` as the missing-file default. `Utils.hydrateGameState()` loads it into `Globals.getSceneSummaries()` using the live chat-history index as the authority. Hydration prunes legacy look-ahead mappings, chooses the live entry when a legacy duplicate numeric index exists, and preserves the safe scene prefix when a genuinely covered source entry was deleted. Other validation failures warn, clear the summary store, and allow the rest of the save to load.

## Shared Scene-Summary Index
`scene_summary_index.js` defines the indexed entry set used by generation, range diagnostics, slash commands, chat tools, and automatic threshold summarization.

The index excludes:
- system-role and ephemeral prompt-history entries;
- prompt diagnostics such as `tool-call-debug`, `check-results`, debug tool-call metadata, check-result metadata, or diagnostic text headers;
- entries marked with `metadata.excludeFromBaseContextHistory === true`;
- `event-summary`, `status-summary`, `plot-summary`, and `plot-expander` entries;
- summary-style entries excluded by `shouldExcludeSummaryEntry(...)` when `excludeSummaries` is true;
- entries containing omitted-result markers such as crafting, event, quest, additional-result, or salvage headings.

Hidden story-note entries remain eligible when they carry narrative content. This includes `supplemental-story-info`, `offscreen-npc-activity-daily`, `offscreen-npc-activity-weekly`, and `while-you-were-away`.

The automatic trigger counts published narration inside the uncovered index range. Player action inputs, NPC plans, travel notices, and hidden notes count as zero. Indexed supporting rows still go into the summary prompt and keep their positions in the stored coverage map.

Indexed text comes from `content` or, if content is empty, `summary`. Normalization strips scene-illustration markdown lines, removes leading `!`, `!!`, or `#` markers from lines, compacts blank lines, and requires every indexed entry to have a non-empty persisted id.

`findDeletedCoveredSceneSummaryEntryIds(...)` compares the contiguous stored entry mapping with live chat IDs. Manual deletion of a covered source entry invalidates the scene containing the earliest deletion plus every later scene and logs the preserved coverage boundary; the next automatic threshold run rebuilds only that suffix from the remaining history. Directly edited or legacy saves are reconciled during hydration and checked again before scheduled summarization. Until invalidation, base-context rendering refuses stale coverage so deleted text cannot survive through a derived summary and the missing chat item is not treated as corruption.

## Generation Flow
`Globals.summarizeScenesForHistoryRange({ chatHistory, startIndex, endIndex, redo })` is the server-side scene summarizer.

- It requires a configured AI backend.
- It builds the shared index with `excludeSummaries: true`.
- `startIndex` and `endIndex` accept positive integers or `"all"`.
- `"all"`, with or without `redo`, always generates from entry 1 through the current end and atomically replaces the complete stored scene list and entry-id index map only after generation and validation succeed.
- Numeric-range `redo: true` plans the overlapping replacement range in a staged store, adds bounded following-scene context based on `summaries.scene_summary_max_entries_per_prompt`, and commits only the exact replacement range after generation and validation succeed. A failed redo preserves the existing summaries.
- Long ranges are chunked against `summaries.scene_summary_max_entries_per_prompt` or the default of `500`.
- Each chunk renders `prompts/scene-summarize.xml.njk`. With `ai.tinybrain_prompts.scene_summarize` enabled under the master TinyBrain switch, the wrapper runs the staged `prompts/_includes/scene-summarize.tinybrain.njk` program; otherwise it makes the existing one-shot `LLMClient.chatCompletion(...)` call with `metadataLabel: 'scene_summarize'`, `runInBackground: true`, and whole-response XML validation disabled.
- Before each render, enabled mods may add chunk-specific guidance through `scope.registerSceneSummarizeContributor(fn)`. Contributors receive `{ fullHistoryLines }`, omit themselves with an empty/null result, and render in both the one-shot detail guidance and each TinyBrain scene-detail checkpoint; non-string results fail the render explicitly.
- The staged program first proposes and then verifies strictly ascending scene-start boundaries. It requests one parser-validated summary for each completed boundary interval, then a local result builder assembles the ordinary `<scenes>` response and adds the final following-scene marker expected by the existing downstream parser. No extra formatting completion is required.
- Each TinyBrain `scene_summary_entry` request uses the [scene entry schema](../../schemas/xml/scene-summary-entry.schema.xml). With the live XML guard enabled, opening `<details>` or another `<summary>` inside the summary text triggers correction during generation. The entry parser also checks the assigned start index and the limit of two quotes.
- One-shot prompt and response data are logged under the `scene_summarize` prefix. TinyBrain checkpoints, retries, and the locally assembled result share one incremental `scene_summarize_tinybrain` log.
- Parsing extracts the final `<scenes>...</scenes>` block, so Step 1 and Step 2 prose in the prompt response does not have to be valid XML.
- Parsed `<details>` text is split into trimmed bullet lines. `<quote>` nodes require non-empty `character` and `text`.
- The final parsed scene is used as the boundary marker for the preceding scene and is not stored as a completed summary.
- Stored `entryIndexMap` entries include `npcNames` from chat-entry metadata when present. Although the prompt may include an unfinished following scene as boundary context, only indexes inside `summarizedRange` are committed.
- Generation sets `summarizedRange.start` to the requested range start and anchors the first stored scene there when the model treats leading prompt entries as setup. Generated scenes must continuously cover the complete `summarizedRange`.
- `addSummaryResult(...)` stages and validates the entire merge before changing live state. It rejects discontinuous generated coverage and replacements that would cut through only part of an existing scene.

Range errors use `scene_summary_diagnostics.js` and include scalar call context: requested start/end, resolved range, `redo`, and indexed-entry count.

## Instance API
- `clear()`: empties scenes, entry maps, NPC-name maps, and metadata.
- `addSummaryResult(summaryResult)`: atomically validates `scenes` and `entryIndexMap`, anchors to `summarizedRange` when supplied, rejects discontinuous coverage or partial stored-scene overlaps, removes every prior mapping in the committed numeric range, installs the new one-to-one mappings and scenes, prunes mappings outside all stored scene coverage, and updates metadata.
- `replaceWithSummaryResult(summaryResult)`: validates a result in a temporary `SceneSummaries` instance, then atomically replaces scenes, entry mappings, NPC-name mappings, and metadata. Invalid replacement data leaves the existing store unchanged.
- `containsEntry(entryId)`: resolves an entry id through `_entryIdToIndex` and returns whether that index is covered by a stored scene.
- `getContiguousSummarizedEndIndex()`: returns the last scene-summary index covered without a gap from index `1`, or `0` when no contiguous coverage exists. Base-context history uses this stable frontier to separate covered and raw records.
- `getFirstUnsummarizedIndex(totalEntries)`: returns the first uncovered 1-based index or `null` when all entries through `totalEntries` are covered.
- `deleteSummariesOverlappingRange(startIndex, endIndex)`: removes overlapping stored scenes and returns the uncovered range that should be summarized.
- `invalidateFromEntryIds(entryIds)`: finds the earliest mapped deletion, removes its containing scene and all later scenes, prunes their mappings, and reports the preserved contiguous boundary.
- `getScenes()`: returns cloned scenes in insertion order.
- `getScenesInOrder()`: returns cloned scenes sorted by `startIndex`.
- `updateSceneAtDisplayIndex(displayIndex, updates)`: replaces editable fields for the 1-based stored display number while preserving range and entry ids.
- `ingestNpcNamesFromEntries(entries)`: updates `_entryIdToNpcNames` for indexed chat entries with `metadata.npcNames`.
- `getAbsentCharactersByScene(characterNames)`: returns a `Map` from scene `startIndex` to character names absent from indexed entries in that scene.
- `serialize()`: returns `{ version, metadata, scenes, entryIndexMap }` with sorted entry mappings and NPC-name data.
- `load(data, { authoritativeEntryIndexMap? })`: clears current state, treats empty data as no stored summaries, prunes mappings outside scene coverage, reconciles legacy duplicate mappings against live history when supplied, preserves only the safe prefix after a covered deletion, and throws when the remaining scene data or mappings violate the one-to-one coverage invariant.

Required scene fields are validated with explicit errors: positive `startIndex`, valid `endIndex`, non-empty `startEntryId`, non-empty `endEntryId`, and non-empty `summary`. `details` defaults to `[]` when omitted and must be an array when provided. `quotes` defaults to `[]`; quote objects require non-empty `character` and `text`.

## Prompt Context Rendering
Base-context rendering uses the stored contiguous scene coverage for older history. `max_summarized_log_entries` caps the covered records considered for rendering. `max_unsummarized_log_entries` counts full narration entries to trigger automatic scene summarization.

Until a new summary block succeeds, all prompt-visible records after the contiguous coverage frontier remain raw, even when their count temporarily exceeds the configured trigger. This keeps the already summarized prompt prefix stable and prevents unsummarized records from disappearing. Non-indexed records such as event summaries follow the chronological position of the same frontier.

`buildSceneSummarySegments(...)`:
- reads ordered scenes and serialized entry mappings from `Globals.getSceneSummaries()`;
- ingests NPC names from the selected older-history entries;
- computes absent characters for each scene against the characters currently relevant to context;
- emits one scene block when the selected history first reaches a covered scene;
- skips hidden chat entries while walking history;
- falls back to per-entry summary lines for selected entries not covered by a stored scene.

Rendered scene blocks include:
- `Scene N:` where `N` is local to emitted scene blocks in the selected older-history window;
- an in-world start-time label when the scene start entry has `metadata.worldTime`;
- `[absent characters: ...]`;
- the stored summary;
- detail bullets under `Details for scene N:`;
- quote lines under `Quotes for scene N:`.

Because base-context scene numbers are local to the emitted older-history window, they are not always the same as the global stored display numbers from `getScenesInOrder()`.

## Commands
- `/scene_summaries` and `/summary_ranges` list stored summaries in display order, show `Entry N` or `Entries N-M`, and report coverage gaps against the shared scene-summary index.
- `/summarize check` reports unsummarized indexed-entry counts.
- `/summarize all` and `/summarize all true` rebuild every scene from entry 1 and replace the complete mapping store after successful validation. A failed rebuild preserves the previous store.
- `/summarize N` and `/summarize N-M` summarize explicit shared-index ranges.
- Successful `/summarize` runs write a text export under `exports/`.
- `/scrub_legacy_debug [dry_run]` removes stored diagnostic pollution such as `Checks: ...` and `Tool call debug: ...` lines from chat history and scene summaries without running the scene summarizer. It refuses to blank a required scene summary.

## API And UI
`GET /api/scene-summaries` returns stored scenes in display order as `{ success, sceneSummaries, count }`.

`PUT /api/scene-summaries/:index` edits one stored scene by 1-based display number. The request requires non-empty `summary`; accepts `details` as an array or newline-delimited string; requires `quotes` to be an array of `{ character, text }`; preserves the stored range and entry ids; and returns `{ success, sceneSummary, persisted }`.

The persistence helper rewrites `sceneSummaries.json` and `metadata.json` with `totalSceneSummaries` when an active save directory is available. It returns `persisted: false` when runtime state is loaded without an active save directory and throws if active save metadata points to a missing directory.

The Story Tools `Scene Summaries` tab loads the list with `GET /api/scene-summaries`, displays `Scene N` plus the stored entry range, edits summary and detail text, parses quote lines as `Character: quote`, and saves through the `PUT` route.

## Chat Tools
- `getFullScene({ sceneNumber })` is an information-gathering tool. It resolves the 1-based stored display number from `getScenesInOrder()`, walks chat history through the shared scene-summary index, and returns `<fullScene>` XML containing the stored summary and delineated scene entries. Entry labels cover player actions, user questions, generic prompts, NPC actions, storyteller prose, and eligible hidden scene notes.
- `rerunSceneSummary({ sceneNumber, reason? })` is a generic-prompt-only mutation tool. It resolves a stored scene range, calls `Globals.summarizeScenesForHistoryRange(...)` with `redo: true`, merges the regenerated summaries, calls the active-save persistence helper, and returns `<rerunSceneSummaryResult>` XML with range and persistence metadata.
- `editSceneSummary({ sceneNumber, summary, details?, quotes?, reason? })` is a generic-prompt-only mutation tool. It uses `updateSceneAtDisplayIndex(...)`, stores omitted `details` or `quotes` as empty arrays, calls the active-save persistence helper, and returns `<editSceneSummaryResult>` XML with update metadata.

Direct chat-history edits through `editChatLogEntry(...)` do not automatically delete or rerun scene summaries. A caller can follow such edits with `rerunSceneSummary(...)` for affected stored scenes.
