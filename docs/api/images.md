# Images & Jobs API

Common payloads: see `docs/api/common.md` for shared job and entity shapes.

Image generation is controlled by `config.imagegen`. The configured engine is one of `comfyui`, `nanogpt`, or `openai`. ComfyUI jobs render workflow templates from `imagegen/`; those templates receive both `image` job values and the full runtime `config` object. NanoGPT and OpenAI jobs call their HTTP image APIs and save the returned base64 image locally. Saved image files live in `public/generated-images/`, and generated image metadata is stored in the `generatedImages` map that is serialized with game state.

Image jobs use the statuses `queued`, `processing`, `completed`, `failed`, and `timeout`. `imagegen.maxConcurrentJobs` controls concurrent processing on the normal path. When ComfyUI `imagegen.batch_prompts` is true, ordinary jobs with the same effective workflow and exact width/height share one ordered prompt-list submission instead; different resolutions are separate batches. When a request includes `clientId`, the server subscribes that client to `image_job_update` realtime events for the queued or joined job. Job snapshots and realtime updates include `isRendering`, `renderProgress`, and `renderNodeId`. A single-image ComfyUI job reports the active sampler node's `value / max` percentage. A prompt-list batch instead combines the repeated per-image passes of every sampler node into one monotonic overall percentage shared by all jobs in that batch, because ComfyUI exposes the saved output list only after the workflow completes.

Thing job payloads retain their stored `item` or `scenery` `entityType`. The browser canonicalizes both aliases to its shared `thing` image-host key when caching and applying render progress, so item/scenery placeholders receive realtime spinner/progress overlays.

For OpenAI and NanoGPT engines, final image prompts include the active setting's `baseContextPreamble` before job execution. ComfyUI prompts do not receive that preamble. Character, location, item, scenery, and faction-emblem prompt prefixes from the active setting are applied where the generation path supports them.

## GET /api/comfyui/workflow-options

Returns live workflow choices from the active ComfyUI client's `/object_info`
response and available custom template filenames from `imagegen/`.

The JSON object contains string arrays `model`, `text_encoder`,
`text_encoder_type`, `vae`, `sampler`, `scheduler`, `loras`, and `workflows`.
Sampler choices combine `KSampler`, `KSamplerAdvanced`, and `KSamplerSelect`
`sampler_name` inputs; schedulers combine `KSampler`, `KSamplerAdvanced`, and
`BasicScheduler` `scheduler` inputs. Encoder types combine `CLIPLoader`,
`CLIPLoaderGGUF`, `DualCLIPLoader`, and `DualCLIPLoaderGGUF` `type` inputs.
Discovery supports both array-based combo schemas and the current
`["COMBO", { options: [...] }]` representation, deduplicating and sorting
values within each queried group. Uninitialized or failed ComfyUI access
returns HTTP 503 with `{ success: false, error }`.

## POST /api/images/prompt
Generate the final editable prompt for a known entity without queueing image rendering.

Request:
- Body: `{ entityType: 'player'|'npc'|'location'|'thing'|'item'|'scenery'|'faction', entityId: string }`

Response:
- 200: `{ success: true, entityType, entityId, prompt, promptType, generatedPrompt? }`
- 400/404/409/500/503 with `{ success: false, error }`

Notes:
- This endpoint is used by the browser's `Regenerate Image +` context-menu action.
- Player/NPC, location, item, scenery, and faction prompts run the same LLM prompt-writing templates as normal entity image generation.
- The returned `prompt` is the final text intended for image rendering. Type-specific prefixes are already prepended as applicable. Factions use `prompts/_includes/faction-emblem-prompt.njk`; locations also include the deterministic base location scene wrapper.
- Thing prompts select the item or scenery setting prefix from the Thing's persisted `thingType`, including when prompt-writing requests are batched. The scenery template places fixed features in their surrounding environment; its prompt logs use `scenery_image`, while portable items use `item_image`.
- A successful response stores that same final text on the target entity's persisted `imagePrompt`, even if the user later cancels the edit modal.
- The endpoint does not clear current image ids, set pending image jobs, or queue rendering. The confirmed edited prompt is sent separately to `POST /api/images/request`.
- Location exits are intentionally unsupported here because their image path does not use the LLM prompt-writing step.

## POST /api/images/request
Queue, join, or reuse image generation for a known entity.

Request:
- Body: `{ entityType: 'player'|'npc'|'location'|'exit'|'location-exit'|'location_exit'|'thing'|'item'|'scenery'|'faction', entityId: string, force?: boolean, clientId?: string, prompt?: string, useExistingPrompt?: boolean }`

Response:
- 200: `{ success, entityType, entityId, imagePrompt, jobId?, job?, imageId?, skipped, reason, message, existingJob }`
- 202: same shape when generation is skipped without queueing an image-rendering job
- 409: same shape when generation fails before a usable existing job is available
- 400/404/500 with `{ success: false, error }`

Notes:
- `entityType` is normalized. Player and NPC requests resolve through the player registry and return `entityType: 'player'` or `'npc'` from the target record. `exit`, `location-exit`, and `location_exit` all target a `LocationExit`. `thing`, `item`, and `scenery` target known `Thing` records, and the response type follows the thing's stored type when available.
- If the entity already has a usable image and `force` is false, the response is `success: true`, `skipped: true`, and includes `imageId`.
- `force: true` requests a fresh image and clears the current image reference for the target type while the new job is tracked. For locations, force generation also clears cached weather/lighting variants for the old base image.
- Duplicate requests for the same player/NPC, location, location exit, thing, or location variant join the active prompt-generation or image-rendering work when possible. A joined request returns `existingJob: true` and includes the active `jobId` when an image job exists.
- NPC portrait requests without `force` are limited to NPCs at the current player location or in the current player party.
- Thing image requests can target a live placed `Thing` in an actor or barter inventory, container, or location; current server eligibility does not require player inventory or current-location ownership.
- A Thing image target must still be the exact live registered record in an actual inventory, barter inventory, container, or location. Automatic stack placement decides merging before art is requested; the deleted incoming record cannot receive a prompt or job. The surviving stack keeps its existing image and image prompt. If a target disappears during prompt writing or before job completion, the image request fails instead of attaching the result to a deleted Thing; explicit forced regeneration remains available for a placed survivor.
- Player/NPC, location, item, scenery, and faction image paths use an LLM prompt-writing step before the image job is queued. Prompt generation retries up to `imagegen.prompt_generation_attempts` times, default `3`; empty final prompts, prompt/context XML, and wrapper text are rejected. Exhausted retries return `skipped: true`, `reason: "image-prompt-failed"`, and no image-rendering job.
- When `prompt` is provided, it is treated as a user-confirmed final image prompt and must be a non-empty string. The LLM prompt-writing step is skipped, but the normal entity attachment, dimensions, negative prompt, realtime subscription, and forced-regeneration behavior still apply.
- `useExistingPrompt: true` reads the target's persisted `imagePrompt`, skips LLM/template prompt generation, and uses that exact value. It cannot be combined with `prompt`; a target with no saved prompt returns `409` rather than falling back to prompt generation.
- Every successfully generated, deterministic, or user-confirmed final base-entity prompt is stored in `imagePrompt` before the rendering job is queued. Initial entity construction leaves the field blank. Location weather variants remain display-only and do not overwrite the base location prompt.
- Every LLM image-prompt writer receives the ordinary canonical base context. Portrait, location, item/scenery and action-icon templates are wrapped centrally before queueing; their original writer instructions and entity-specific request remain after the shared base-context end marker. Already wrapped faction/seasonal-vision prompts are preserved. The synchronous native base builder avoids scheduling an unrelated memory-selection prompt. Shared scene context is reference material; image instructions still choose the depicted subject. Direct and batched writers explicitly disable native tools. Batched output instructions stay in the late user task, leaving the canonical system prompt unchanged.
- LLM-authored image-prompt requests are debounced and batched unless `imagegen.prompt_batching.enabled` is `false`. The queue waits `imagegen.prompt_batching.delay_ms` after the last compatible request and sends up to `imagegen.prompt_batching.max_items` prompt-writing requests per batch. Base-context prompts are compatible only when their system prompt and shared pre-instruction context match; a compatible batch includes that context once, retains exactly one internal base-context boundary, and preserves every entity-specific instruction as a separate request.
- Final ComfyUI rendering is independently controlled by `imagegen.batch_prompts`. When enabled, ordinary queued jobs are grouped by effective workflow plus exact width and height. The workflow receives an ordered `images` array, all jobs share the Comfy prompt id/cancellation, and the server requires one returned image per prompt before attaching each output to its original entity. Location weather variants are excluded because they use source-image uploads and a dedicated img2img workflow.
- When any effective AI config has `unload_during_image_generation: true`, its real LLM transport attempt strictly calls ComfyUI `/free` with both cleanup flags before contacting the text backend; failure stops that prompt. This includes image-prompt writing and still applies when rendering is disabled through a cleanup-only ComfyUI client. For effective `image_prompt_generation`, prompt-writing requests additionally skip the normal debounce and flush immediately. Rendering waits until every currently queued/in-flight image-prompt request has finished. The server then blocks other text prompts, unloads the exact effective model through llama.cpp router mode, drains all queued ComfyUI renders, and invokes Cache Monitor's `/comfyui-cache-monitor/release_vram` endpoint to preserve the registered RAM-backed cache. If that endpoint fails, it uses full `/free` cleanup and emits a browser warning recommending the custom nodes. It then reloads the model and releases waiting text prompts. Image-prompt requests received while rendering stay queued for the next cycle.
- With effective `terminate_during_image_generation: true`, the same prompt flush, quiescence, and exclusive text gate apply, but the server terminates the process group associated with its saved local llama.cpp PID instead of calling router unload. After the render queue drains—even when rendering fails—it strictly invokes Cache Monitor's `/comfyui-cache-monitor/release_vram`, immediately executes `local_startup_script_path`, waits for llama.cpp `/health`, and only then releases waiting prompts. The local process is first created during AI RPG startup with the full cleanup-before-script ordering. Router unload and local termination cannot be enabled together.
- Base location scene prompts are rendered through `templates/location-image-prompt.njk` after the LLM prompt-writing step. The template receives `image.prompt`, the full `location`, `hasLocalWeather`, and `weatherScope`; the default template adds neutral baseline time/weather guidance for the base image.
- Thing image dimensions use `imagegen.default_settings.image`, with optional overrides from `imagegen.item_settings.image` or `imagegen.scenery_settings.image`. Character image jobs and pre-rendered browser portrait aspect ratios use `imagegen.character_settings.image`, falling back to `imagegen.default_settings.image` when either character dimension is omitted. Location and exit images use their respective configured settings or defaults.
- Faction emblem jobs use `imagegen.faction_settings.image`, defaulting to `1024 × 1024`. Before storage, every generated emblem is converted to PNG and alpha-masked to the ellipse inscribed by the actual output width and height. Uploads are stored as supplied and are not automatically masked.

## POST /api/images/location-variant/request
Queue, join, or reuse the current weather/lighting display variant for a location image.

Request:
- Body: `{ locationId: string, force?: boolean, clientId?: string }`

Response:
- 200: `{ success, locationId, sourceImageId, variantKey, conditions, imageId?, jobId?, job?, skipped, reason?, message?, existingJob }`
- 202: same shape when generation is skipped because the request cannot queue a variant job
- 409: same shape when generation fails before a usable existing job is available
- 400/404/500 with `{ success: false, error }`

Notes:
- The server resolves the source from the authoritative `location.imageId`; clients do not submit a source image id.
- Location variants require `imagegen.engine: 'comfyui'`. Other engines return `skipped: true` with `reason: 'unsupported-engine'`.
- A usable base image is required. Missing base image, missing image metadata/file, or a base image whose metadata source is `location_weather_variant` produces a skipped response.
- The ComfyUI workflow template comes from the canonical `imagegen.workflow.edit` selection, including its optional `custom_template`. A missing selected template returns a clear template-specific error.
- Conditions are derived from world time, the location's effective weather exposure, and the containing region's weather. Explicit `hasWeather` wins. For legacy locations with no hint, names ending in `Exterior` resolve to `yes`, while a location or containing region ending in `Interior` resolves to `no`; other legacy locations resolve to `yes`. The response `conditions` includes `variantKey`, lighting fields, weather fields, date/time labels, season, the season's exterior/interior image descriptions, and weather-scope flags.
- Locations with `generationHints.hasWeather="sheltered"` use regional weather. Legacy `outside` values normalize to `sheltered` when loaded. Without vision, the deterministic edit prompt labels this as exterior weather.
- Without vision, locations with effective weather exposure `no` use the dedicated interior deterministic edit prompt and the active season's `interiorDescription`. It preserves the established room and applies interior lighting, color, textiles, heating/cooling, ventilation, decor, or stored-material changes without inventing trees, visible vegetation, sky, openings, or precipitation.
- Base location generation uses scope-specific negative guidance: indoor locations reject outdoor scenes, sky, landscape, trees, exterior vegetation, and indoor precipitation, while non-indoor locations reject enclosed-room/indoor-only results.
- Cached variants require the same location, source image id, season key, lighting key, effective weather-scope key, and applicable weather key. Vision variants use separate versioned keys and include regional weather for interiors as well. A cache hit returns `success: true`, `skipped: true`, and `imageId`.
- `force: true` removes the cached variant for the current conditions, queues a replacement, and leaves the base `location.imageId` unchanged.
- Variant images are display-only. They are stored on the location's image variant map and do not replace the base location image.
- With an enabled dedicated vision configuration or an effective prompt model whose `has_vision` is true, the server renders the base-context `generate-seasonal-image-vision` prompt and attaches the authoritative base location image. Its override/logging label is `generate_seasonal_image_vision`. Its validated `<imageEditingInstructions>` becomes the edit prompt. `N/A` caches reuse of the base image without submitting an image-edit job. Concurrent requests for the same vision variant share the pending prompt; vision generation failures surface as errors.
- If the base image or game runtime changes while instructions are being generated, the result is skipped with `reason: 'stale-source-image'` and no variant or edit job is created. The vision path uses the common scene-preservation negative prompt; the older interior-specific exclusions apply only to deterministic variants.
- Without vision, the edit prompt is rendered locally from `templates/location-weather-variant-image-prompt.njk`, where exterior seasonal guidance is labeled `Seasonal appearance`, or `templates/location-weather-variant-interior-image-prompt.njk` for locations with no visible outdoor weather.
- The location context menu's `Regenerate Seasonal Image` action sends `force: true`, replacing the cached variant for the current season, lighting, and applicable weather while preserving the base image.
- When a variant job runs, the server logs the final rendered image-edit prompt before rendering/submitting the ComfyUI workflow. The standard Krea 2 Identity Edit v1.2, Flux Klein, and Qwen edit workflows also send the prompt through a Crystools `Show any [Crystools]` node with the `Final Prompt` prefix. Krea editing uploads the source under both the existing `sourceFilename` template field and the standard runner-compatible `input_filename` alias.
- After saving an edited variant image, the server compares source and edited image dimensions and logs a warning when they differ.

## POST /api/images/upload
Upload an image and replace the current image for an entity.

Request:
- Body: `{ entityType: 'location'|'thing'|'item'|'scenery'|'npc'|'player'|'faction', entityId: string, imageDataUrl: string }`

Response:
- 200: `{ success: true, entityType, entityId, imageId, image, location? | thing? | npc? | player? | faction?, message }`
- 400: `{ success: false, error }`

Notes:
- Supported upload MIME types are PNG, JPEG, WebP, and GIF. JPEG accepts `image/jpeg` and `image/jpg`.
- `imageDataUrl` must be a base64 data URL. The server validates the decoded bytes against the declared PNG, JPEG, WebP, or GIF signature. SVG uploads are rejected.
- Uploaded images are stored in `public/generated-images/` with an extension matching the submitted MIME type. Metadata has `source: 'upload'` and records the target entity type/id.
- Uploading artwork to a family-bound item updates the family's image for that rarity and the live copies at that tier through the same operation used by the item editor.
- Location uploads replace the base `location.imageId`, clear pending base-image tracking for that location, and clear cached weather/lighting variants for the replaced base image.
- `thing`, `item`, and `scenery` all resolve to known `Thing` records and return `entityType: 'thing'`. `npc` and `player` resolve through the character registry and validate that NPC uploads do not target the player and player uploads do not target NPCs.

## POST /api/generate-image
Custom image generation endpoint for arbitrary prompts.

Request:
- Body: `{ prompt: string, width?, height?, seed?, negative_prompt?, async?: boolean, clientId?: string }`

Response:
- 200 (async, default): `{ success: true, jobId, status, message, estimatedTime }`
- 200 (`async=false` compatibility mode): `{ success: true, imageId, images, metadata, processingTime }`
- 400: `{ success: false, error }`
- 503: `{ success: false, error }` when image generation is disabled or no image client is initialized
- 500: `{ success: false, error }`

Notes:
- This endpoint uses the same job queue and image processor as entity image requests but does not attach the result to an entity.
- `prompt` is required, trimmed, and limited to 1000 characters.
- Width and height default to `imagegen.default_settings.image` values and must resolve within `64..4096`.
- Seed defaults to a random integer up to `1000000`; values outside `0..1000000` are rejected.
- `negative_prompt` defaults to `blurry, low quality, distorted` when omitted.
- For OpenAI and NanoGPT engines, the submitted prompt receives the active setting's `baseContextPreamble` before job execution. ComfyUI skips that preamble.
- `async: false` waits for the queued job to complete and returns the generated image data in the HTTP response.

## GET /api/jobs/:jobId
Fetch image job status.

Response:
- 200: `{ success: true, job, result?, error? }`
- 404: `{ success: false, error }`

Notes:
- `job` includes `id`, `status`, `progress`, `message`, `createdAt`, `startedAt`, and `completedAt`.
- Completed jobs include `{ imageId, images, metadata }` in `result`.
- Failed and timed-out jobs include `error`.

## DELETE /api/jobs/:jobId
Cancel an image job.

Response:
- 200: `{ success: true, message }`
- 400: `{ success: false, error }` when the job is already completed, failed, or timed out
- 404: `{ success: false, error }`

Notes:
- Queued jobs are removed from `jobQueue`.
- The endpoint marks the job as `failed`, sets `error: 'Job cancelled by user'`, and records `completedAt`. It does not call a backend-specific cancellation API.

## GET /api/jobs
List tracked image jobs.

Response:
- 200: `{ success: true, jobs: JobSummary[], queue: { pending, processing } }`

Notes:
- Jobs are sorted newest first.
- Each summary includes a prompt preview truncated to 50 characters.
- `queue.pending` is the current queue length. `queue.processing` is `1` when at least one image job is processing and `0` otherwise.

## GET /api/images/:imageId
Fetch generated image metadata.

Response:
- 200: `{ success: true, metadata }`
- 404: `{ success: false, error }`

Notes:
- Image ids containing path separators or path traversal are rejected by lookup normalization.
- If metadata is missing but a matching file exists in `public/generated-images/` with a known image extension, the server reconstructs minimal metadata from the file before responding.

## GET /api/images/:imageId/file
Serve a generated image without requiring the client to know the stored file extension.

Response:
- 200: image bytes via `res.sendFile(...)`, with an inline `Content-Disposition` filename derived from the owning character, location, thing, or exit
- 404: `{ success: false, error }`

Notes:
- The route resolves saved image metadata first, then scans `public/generated-images/` for `.png`, `.jpg`, `.jpeg`, `.webp`, or `.gif`.
- Public UI image rendering uses this route for `imageId` references.
- Browser save actions receive a filesystem-safe descriptive filename such as `Aster Vale.png`, `Moonlit Blade.webp`, or `Azure Watch.png`. Location weather/lighting variants use the owning location name. Images no longer attached to a known entity fall back to `generated-image-<imageId>.<extension>`.

## GET /api/images
List generated image metadata currently tracked by the server.

Response:
- 200: `{ success: true, images, count }`

Notes:
- This route returns the current `generatedImages` map contents; it does not scan `public/generated-images/` for untracked files.

## Ability and technique icons

`POST /api/images/request`, `/api/images/prompt`, and `/api/images/upload` also accept `entityType: 'ability' | 'technique'`. Technique `entityId` is the catalogue technique ID. Ability `entityId` is the explicit composite `actorId:abilityId`; the actor and persisted ability ID must exist, and ability IDs cannot contain colons. Known learned, declined, and pending-choice ability records share the same identity/metadata contract. No name-only lookup is used for an image request.

Icons reuse ordinary job queueing, prompt batching/retries/logging, realtime subscribers, saved prompts, forced generation, confirmed prompt editing, `useExistingPrompt`, uploads, and game image storage. Job/realtime payloads preserve the exact entity type and composite ID. Rendering is requested lazily by visible UI; loading a save does not bulk-generate historical icons. Disabled image generation returns the ordinary skipped result. Prompt failures remain explicit errors and never create successful placeholder jobs.

Prompt writers use separate `prompts/ability-image.xml.njk` and `prompts/technique-image.xml.njk`, configurable through `imagegen.prompt_generator_templates.ability` / `.technique`. Each explains readable square icon composition, a distinctive central symbol, strong contrast, the active world's aesthetic, and exclusion of lettering, UI borders, portraits, and elaborate scenes. Global writer instructions are `imagegen.image_prompt_instructions.ability` / `.technique`; nonblank world-profile `imagePromptInstructionsAbility` / `imagePromptInstructionsTechnique` override them. Final prompts independently receive `imagePromptPrefixAbility` / `imagePromptPrefixTechnique`. Saved/confirmed final prompts are used exactly, without applying a prefix twice.

Each type has independent `imagegen.ability_settings.image` / `imagegen.technique_settings.image` dimensions, defaulting to 1024 × 1024. Ability image metadata lives on the actor's ability record; technique image metadata lives in the saved world's separate technique `icons` map. Icon writes do not append mechanical revisions, change actor pins, or invalidate prepared technique mechanics. The adapter revalidates ability actor identity and technique runtime epoch on every read/write; ordinary image jobs additionally reject stale runtime generations. Removed targets fail before a job is reported completed.

### Discipline category emblems

The same three image endpoints also accept `{ entityType: 'discipline', entityId: '<discipline catalogue id>' }` and all ordinary icon force/edit/saved-prompt/job options. Discipline targets share the technique runtime-epoch guard and the same queue, attachment, prompt logging, upload, and lazy-demand behavior. Their art persists separately in `TechniqueService.disciplineIcons`, with no image properties on canonical discipline records. Renaming/re-describing a discipline retains saved artwork until explicit regeneration; prompt generation reads the current canonical text.

`prompts/discipline-image.xml.njk` is an independent writer template configured by `imagegen.prompt_generator_templates.discipline`. It calls for a readable square category emblem representing the whole field of practice, distinct from a single spell or move, with one bold motif, world-consistent aesthetics, strong contrast, and no lettering or UI border. Global guidance is `imagegen.image_prompt_instructions.discipline`, overridden by nonblank `imagePromptInstructionsDiscipline`; `imagePromptPrefixDiscipline` is the independently applied final prefix. Rendering uses `imagegen.discipline_settings.image`, default 1024 × 1024. These use the same World Profiles/global Image Prompts controls as ability/technique icons.

### Faction favor icons

The same endpoints accept `{ entityType: 'favor', entityId: '<favor id>' }` with all ordinary icon options. Favor ids are unique across factions, so no composite id is used. The `ActionIconTarget` adapter resolves the favor through `Faction.findFavor`, re-checks on every read and write that the same faction object is still registered and still has the favor, and writes `imageId`/`imagePrompt` back with `faction.setFavor`, so a deleted favor or a reloaded game fails before a job reports completion. Art lives on the favor record itself; renaming or rewording a favor keeps its icon until regenerated. Rendering is lazy (Factions tab and favor menu).

`prompts/favor-image.xml.njk` (`imagegen.prompt_generator_templates.favor`) asks for one bold motif for the service, styled after the faction (its name and short description are included). Global guidance is `imagegen.image_prompt_instructions.favor`, overridden by nonblank `imagePromptInstructionsFavor`; `imagePromptPrefixFavor` is the final prefix. Rendering uses `imagegen.favor_settings.image`, default 1024 × 1024. Both setting fields appear in World Profiles, and the global field in Image Prompts.

Canonical image-writer wrapping applies `populateNpcSelectedMemoriesSync` after
the synchronous base build. It reuses the ordinary selected-memory projection
and existing cache without scheduling a memory-selection LLM job. This prevents
ordinary-to-image and image-to-vision requests from alternately emptying and
restoring the same reference memories in their shared prefix. Already wrapped
requests retain their existing preparation path.

Queued render jobs launch in a detached native prompt scope, so their later
vision/text work cannot borrow the TinyBrain owner that happened to enqueue them.
The global image-writer batch queue instead captures each request's native scope:
only requests with matching prompt keys and compatible owner/progress/tool scopes
batch together. Flush dispatch restores each group's captured scope, preserving
awaited child writers while unrelated requests queue independently. Expired owned
scopes fail visibly; they are never silently converted to independent work.
