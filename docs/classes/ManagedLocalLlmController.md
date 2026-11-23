# ManagedLocalLlmController

`ManagedLocalLlmController.js` supplies the shared header's process-session local
LLM control. Configuration can select native `ai.strata_runtime`, a game-owned
llama startup script, or `ai.local_llm_provider: adamant`. AI RPG owns the
configured Strata and llama.cpp processes. The Adamant button manages the configured model through
the independently launched server. See [StrataRuntime](StrataRuntime.md),
[LocalLlamaServerProcess](LocalLlamaServerProcess.md), and [AdamantModelClient](AdamantModelClient.md).

The constructor accepts `desiredOn` (boolean, default true). With
`--no-llm-autostart`, server boot initializes it false with confirmed physical-off
state for owned processes. With Adamant, the flag skips the startup load and
preserves the model state reported by Adamant. Readiness and start handlers still
initialize, and the header's explicit on operation enables prompts. Managed router
preloading and the default player's optional inventory prompt are skipped while off.
External/remote-only boot paths remain unchanged. The flag is retained by the
existing self-restart argv path and never enters saves/configuration.

Explicit on/off operations serialize through `LLMClient.withExclusiveModelLifecycle`.
Off records intent immediately, waits for active text/image work, and stops the
owned process or unloads the Adamant model. That intent persists until explicit on, independently of game
loads/saves and configuration files. Local prompts fail once with a clear
nonretryable lifecycle error while off; explicit remote-provider overrides remain
usable for independent prompt work. The original refusal carries
`code: "LOCAL_LLM_OFF"`. `/api/chat` also calls `assertPromptAllowed` before
registering active turn work or mutating game state, rejecting a configured/off
session even if a gameplay prompt would use a remote override. Non-travel `#`
comments remain available; travel comments are gated. The preflight reads manual
intent without a readiness probe and forwards the original message and stack in
HTTP 409 for the existing persistent client error dialog. Prewritten image renders
can run while off without model handoff/restart.
Managed image renders use the gate even when image-handoff mode is `none`.
Render-only handling uses confirmed physical shutdown independently of a pending
on/off request, preserving correct ordering when an image was queued first.
Termination-mode image recovery skips restarting the local process after an off
request. Image work and automatic startup-script switching expose busy activity,
so their temporary model absence shows yellow rather than an unexpected exit.

Status verifies Strata's owned readiness or llama's live owned process plus HTTP
`/health`; PID presence alone never yields green. Inspection responses recheck
pending operations before publishing a state. Concurrent status reads in the
same lifecycle revision share one inspection. Results from an older revision
re-read current status, so a delayed success or failure cannot overwrite a newer
observation or transition. An inspection failure preserves its original message
and stack but is checked again by the next existing status poll; a successful
current inspection clears that error. Starting an explicit transition or managed
activity invalidates obsolete inspection errors, so busy snapshots do not expose
them. This adds no polling timer or readiness request outside existing callers.

Strata header status inspection uses `StrataRuntime.inspectOwnedReadiness`, which
checks the captured owner, instance, service containment, endpoint, model and
HTTP start identity without joining the runtime's serialized prompt/start/stop
operation queue. A completed invalid check still reports its original error.
The separate five-second deadline applies only while no prompt is processing.
`inspectWithPromptAwareDeadline(inspect, {hasActivePrompts, timeoutMs=5000})`
passes no short abort signal when prompt work is already active. An idle
inspection uses one timer that rechecks activity before aborting; if a prompt
began meanwhile, the short deadline is waived. A deadline expiry is inconclusive:
the controller returns `waiting` without a popup, and the existing header poll
tries again. It never claims the model is running from a timeout. Late probe
success after an abort is discarded. A prior completed readiness error remains
visible until a successful current inspection clears it. The timer is cleared
in `finally`, and no new poll is introduced. Activity includes silent completions and staged queue
reservations. Existing Strata CLI/HTTP limits and strict readiness failures
remain unchanged.

Original explicit start/stop operation errors and stack traces remain separately
latched until successful explicit recovery; status inspection cannot clear them.
A failed stop keeps
manual-off intent and cleanup receipts; another click retries off. An absent
failed model offers on; an unhealthy live model offers off.

## API

`GET /api/local-llm` returns `{ success, configured, kind, desiredOn, nextEnabled,
state, error }`. `kind` is `strata`, `llama`, `adamant` or null. States are `off`, `waiting`,
`starting`, `stopping`, `running`, and `error`; errors contain message and stack.
`nextEnabled` defines the single button's next recovery/toggle action.

`POST /api/local-llm` accepts only `{ enabled: boolean }`, waits for its serialized
transition and returns the same status. Invalid bodies return 400. Operation
failure returns 500 with message, stack and an authoritative status snapshot.
With Adamant, the API transitions the named model's loaded state and leaves the
external process under its own launcher.

The constructor injects `resolveConfiguration`, `inspect`, `isPresent`, `start`,
`stop`, and `withExclusiveModelLifecycle`. `getStatus`, `snapshot`, `setEnabled`,
`assertPromptAllowed`, `isConfigured` and `withActivity` are independently testable.
`registerLocalLlmControlRoutes` shares the same controller with both API routes.
`inspectWithPromptAwareDeadline` is exported for isolated status-deadline tests.
The server initializes managers before accepting requests. A stopped native Strata
manager creates a fresh unique contained service on the next explicit start only
after the prior service's cleanup succeeded.

## Header

The shared header includes one native `.app-header-action` with a 9px LED: dark
off, red error, yellow waiting/starting/stopping, green running. Desktop shows
`LLM`; phone uses a 44px LED-only button outside the menu with a full accessible
label. Native Space/Enter activation, `aria-pressed`, `aria-busy`, a live state
label and transition disabling expose state without relying on color alone.

`public/js/local-llm-control.js` polls the API and sends explicit transitions;
pending requests retain yellow even if a concurrent poll returns older running
state. BusyButton adopts existing transition disabling without replacing LED content;
StatusSurface updates the existing live state label. The single 2s scheduler and
revision guard remain controller-owned. Cached pagehide keeps the controller live;
final pagehide releases timers/listeners/presentation owners and ignores late UI
continuations, without canceling committed server transitions. Errors use the existing PageFeedback modal with server stack and suppress
identical repeated polling dialogs. The server renders the control only when
configured, so a still-running older backend renders no control and makes no new
API polls before the separately authorized code-reload restart.

The [implementation plan](../superpowers/plans/2026-10-31-local-llm-toggle.md)
records scope and verification. Tests use mocked managers/API responses; no real
runtime control is required.
