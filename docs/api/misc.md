# Misc & Utility API

## GET /api/log-viewer/files and GET /api/log-viewer/file

Read-only diagnostic logs for `session=logs` (current session in `logs/`) or `session=logs_prev` (previous session in `logs/logs_prev/`), relative to the application root. The top-level `logs_prev/` directory is not used.

- `/api/log-viewer/files` returns `{ success: true, files: [{ name, createdAt, size }] }`, ordered by creation date newest first, then filename.
- `/api/log-viewer/file` additionally requires `name=<encoded filename>` and returns `{ success: true, file: { name, createdAt, size, content } }` with full UTF-8 content.
- Responses disable caching. Invalid arguments return 400, forbidden file types return 403, missing paths return 404, and other filesystem errors return 500; all errors contain `{ success: false, error, stack }`.
- Only regular files directly under the two allowed directories are accessible; traversal and symlink access are rejected.

See [LogViewer](../classes/LogViewer.md) for the Tools page, filtering, error modal, and test workflow.

## GET /api/features/location-image-generation
Return whether location image generation is enabled. The value is derived from `config.imagegen.enabled`.

Browser use:
- `views/index.njk` reads this flag on page load and stores it on `window.locationImageGenerationEnabled`.

Response:
- 200: `{ enabled: boolean }` (no `success` flag)
- 500: `{ error }`

## GET /api/hello
Simple health check.

Response:
- 200: `{ message: 'Hello World!', timestamp, port }` (no `success` flag)

## GET /api/llm-completion-cassette/status

Returns the process-local deterministic completion recording/replay state.

Response:

- 200: `{ success: true, replay, recording }`; active version 2 replay status includes source/resolved paths, entry totals, consumption, `allConsumed`, and `completionActive`. Recording status includes its path, entry count, completeness, and active-completion state.
- 500: `{ success: false, error }` when the configured fixture cannot be loaded or validated.

## POST /api/llm-completion-cassette/assert-consumed

Requires an active version 2 replay, no logical completion currently in progress, and zero unused entries. It never resets or advances the cassette.

Response:

- 200: `{ success: true, replay }`.
- 409: `{ success: false, error, replay, recording }` when replay is absent, legacy, active, or not fully consumed.

## POST /api/llm-completion-cassette/complete-recording

Marks the configured version 2 recording complete only after the owning scenario has settled. Optional body: `{ description?: string }`.

Response:

- 200: `{ success: true, recording }`.
- 409: `{ success: false, error, replay, recording }` when recording is not configured or cannot safely be completed.

## POST /api/llm-completion-cassette/reset-incomplete-recording

Atomically resets the configured version 2 recording destination to a fresh empty incomplete document. Optional body: `{ description?: string }`. This is a test-harness lifecycle operation for recovering after a failed live-record scenario in the same server process.

The operation requires an idle cassette serialization queue and refuses completed recordings. Callers that need the partial trace must archive the incomplete document before resetting it; the follow-up scenario runner does this automatically in the failed attempt's artifact directory.

Response:

- 200: `{ success: true, recording, discardedTotal }`.
- 409: `{ success: false, error, replay, recording }` when no recording is configured, cassette work is active/queued, the document is invalid, or the recording is complete.

## POST /api/test-config
Test an AI backend configuration without saving it.

Request:
- Body for OpenAI-compatible backends: `{ backend?: string, endpoint: string, apiKey: string, model: string }`
- Body for Codex bridge: `{ backend: 'codex_cli_bridge', model?: string, codexBridge?: object }`
- Body for Cline bridge: `{ backend: 'cline_cli_bridge', model?: string, clineBridge?: object }`
- Body for Kimi bridge: `{ backend: 'kimi_cli_bridge', model?: string, kimiBridge?: object }`
- The OpenAI-compatible test calls `<endpoint>/chat/completions` using the supplied API key and model.
- The Codex bridge test validates the provided bridge settings before sending a short bridge test prompt.
- The Cline bridge test validates the provided bridge settings before sending a short Cline bridge test prompt.
- The Kimi bridge test validates the provided bridge settings before sending a short prompt through the existing local Kimi login; it does not use an API key.

Response:
- 200: `{ success: true, message: 'Configuration test successful' }`
- 400: `{ error }` for missing required fields or invalid bridge configuration (no `success` flag)
- 408: `{ error: 'Request timeout' }` (no `success` flag)
- 503: `{ error: 'Cannot connect to API endpoint' }` (no `success` flag)
- Provider HTTP status: `{ error: 'API Error (<status>): <message>' }` (no `success` flag)
- 500: `{ error }` for invalid backend responses or other test failures (no `success` flag)

## POST /api/prompts/:promptId/cancel
Cancel an in-flight LLM prompt.

Request:
- Path: `promptId` is the tracked prompt-progress id.
- Body (optional): `{ clientId?: string }`
  - When `clientId` is supplied, pending player-input requests for that client are also cancelled.

Response:
- 200: `{ success: true, message, playerInputRequests: { cancelledCount: number } }`
- 400/404: `{ success: false, error }`

## POST /api/prompts/cancel-all
Cancel all tracked in-flight LLM prompts and pending player-input requests.

This endpoint remains a text-prompt control. Whole-turn cancellation, image queue interruption, and autosave restoration use `POST /api/turn/cancel-and-rollback`; ordinary `POST /api/load` uses that same full runtime cancellation barrier automatically.

Request (optional):
- Body: `{ waitForDrain?: boolean, timeoutMs?: number, clientId?: string }`
  - `waitForDrain` defaults to `true`.
  - `timeoutMs` defaults to `5000`; it must be a finite number greater than or equal to `0`.
  - `timeoutMs` is floored to an integer and only affects the drain wait.
  - When `clientId` is supplied, only pending player-input requests for that client are cancelled. Without `clientId`, all pending player-input requests are cancelled.

Response:
- 200: `{ success: true, message, waitForDrain, timeoutMs, cancellation, drain, playerInputRequests }`
  - `cancellation`: `{ canceledCount, canceledPromptIds, trackedBefore, trackedAfter, activeAttemptsBefore, activeAttemptsAfter, activeReservationsBefore, activeReservationsAfter, activeAfterRequest }`. `canceledCount` includes untracked non-stream/silent attempts and requests still in pre-transport model lifecycle work; only UI-tracked requests appear in `canceledPromptIds`. Active staged reservations are separately invalidated so the next checkpoint cannot start.
  - `drain`: `null` when `waitForDrain` is `false`; otherwise `{ elapsedMs, activeCount, trackedCount, activeAttemptCount, activeReservationCount }`
  - `playerInputRequests`: `{ cancelledCount }`
- 400: `{ success: false, error }` for invalid request fields or cancellation errors
- 408: `{ success: false, error }` (drain wait timed out)

Cancelled logical completions fail with terminal `PROMPT_CANCELLED` errors. They do not become blank model responses and cannot enter parser, TinyBrain checkpoint, or transport retry loops.

## POST /api/prompts/:promptId/retry
Abort the current in-flight LLM prompt attempt and immediately retry the same prompt call.

For a TinyBrain prompt this retries the model request at the current checkpoint. Earlier checkpoints and completed tool calls keep their results. A successful response acknowledges the interruption request. The replacement response arrives through the usual prompt progress stream.

Request:
- Path: `promptId` is the tracked prompt-progress id.

Response:
- 200: `{ success: true, message }`
- 400/404: `{ success: false, error }`

## POST /api/slash-command
Execute a registered slash command.

Request:
- Body: `{ command: string, args?: object, argsText?: string, userId?: string, clientId?: string }`
  - `command` is trimmed and resolved by command name or alias.
  - `args` must be an object when supplied; other values are treated as an empty object.
  - `argsText` is the raw text after the command name. For commands that declare positional args, the server tokenizes `argsText` left-to-right, preserving quoted strings, to fill missing `args` values without overwriting supplied values.
  - Declared positional arg types support `integer`, `boolean`, and `string`.
  - Command `validateArgs(...)` errors return an `errors` array.
  - `clientId` allows a command to request a refresh for only the invoking browser tab.

Response:
- 200: `{ success: true, replies: array, executionOptions: { showExecutionOverlay: boolean } }`
  - Each reply is normalized to `{ content: string, ephemeral: boolean, action?: object }`.
  - Supported reply action type: `request_file_upload`, which the chat client routes into the shared slash-command upload modal.
  - `request_file_upload` supports `title`, `description`, `accept`, `multiple`, `uploadMessage`, `submitLabel`, and `cancelLabel`.
  - `executionOptions.showExecutionOverlay` defaults to `true`; commands such as `/import_item` can set it to `false` so an immediate UI action can open without the pre-reply `Executing command...` overlay.
  - When a command requests a client refresh and `clientId` is supplied, the server emits `chat_history_updated` with requested flags such as `locationRefreshRequested: true` or `relationshipGraphRefreshRequested: true` to the invoking tab.
- 400/404/500 with `{ success: false, error | errors }`

## POST /api/slash-command/upload
Send one or more uploaded text files to a slash command that implements `handleUpload(...)`.

Request:
- Body: `{ command: string, args?: object, argsText?: string, userId?: string, clientId?: string, uploads: Upload[] | Upload }`
- `Upload`: `{ filename: string, content: string, mimeType?: string, size?: number }`
  - `filename` is required after trimming.
  - `content` must be a string.
  - `mimeType` is optional.
  - `size` is retained only when it is a finite nonnegative number.
- `uploads` must contain at least one upload entry.
- The target command must implement `handleUpload(interaction, args, uploads)`.

Response:
- 200: `{ success: true, replies: array }`
- 400/404/500 with `{ success: false, error | errors }`
