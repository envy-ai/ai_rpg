# StrataImageContextCache

`StrataImageContextCache.js` retains one held Strata conversation across a
protected no-base workflow or image batch through the native session-file API.
It preserves ordinary full text requests and shared-prefix policy. The active
filename policy follows the [frozen-base plan](../superpowers/plans/2026-11-16-frozen-base-context-append-only-updates.md).

Enable it on the effective `image_prompt_generation` AI profile:

```yaml
ai:
  image_generation_handoff:
    provider: strata
    mode: elastic
  strata_context_cache_directory: /c/tmp
```

The target must configure `ai.strata_runtime` with matching endpoint/model and
verified ownership. `ai.strata_context_cache_directory` defaults to `/tmp` in
`config.default.yaml` and when omitted; explicit null disables snapshots. The path
preference enables no capability by itself: it is unused without managed elastic
Strata, including unmanaged and `ram_standby` handoffs. The named Strata profile
selects `/c/tmp`. The former nested handoff path field is not accepted.

The directory must already exist and resolve without symbolic links. It must be
owned by root or the AI RPG user and accessible to the game for reading, writing
and traversal. Group/other-writable directories require the sticky bit, permitting
normal `/tmp` mode 1777; private user-owned directories such as mode 0700 are also
accepted. No directory permissions are changed. Both AI RPG and Strata must see
the same directory. Snapshot files remain private and owned by the game user.

The saved native run JSON must independently set top-level `slot_save_path` to
that exact directory. This is a server setting, not a native engine argument.
Its activation requires an authorized restart. HTTP status does not expose the
save directory; actual local snapshot validation detects a mismatch before
rendering. Disabled API, missing file, wrong size, and permissions failures are
reported explicitly.

The lifecycle holds one existing exclusive gate across save, GPU shrink, the
whole image batch, ComfyUI cleanup, GPU reserve restoration, and disk restoration.
Cancelled or failed renders still attempt recovery, preserving all independent
render/GPU/runtime errors. Cache persistence errors are visible recoverable diagnostics.
Restoration neither reacquires the gate nor starts a model. A manually
switched-off model retains the existing render-only path.

`LLMClient` waits for that same native lifecycle admission before checking held
Strata provenance. An independent request queued while another protected owner
is restoring its snapshot must observe the restored canonical session, rather
than mistake the owner's temporary side conversation for lost cache state.
Shared-to-exclusive admission rereads the session after waiting. A protected
workflow that began without a canonical session can save one established by a
later child before displacing it. Snapshot validation, runtime ownership checks
and genuine cache diagnostics remain unchanged; no live instrumentation or
additional polling is required.

Validated native continuations may resume their own partial canonical or no-base
request under that same protected owner. Live branch and XML-repetition
corrections, clean token batches, explicit streaming-capability switches and
bounded local response corrections retain their existing validation and retry
budgets. The continuation receipt requires unchanged world runtime, endpoint,
model and system/tool/template compatibility and is replaced at the next
dispatch. Genuine failed transports and unrelated requests retain their
provenance diagnostics. This permission never marks a partial session as
canonical or changes an outer workflow's verified SAVE/RESTORE receipt.

The client uses root `POST /slots/0?action=save|restore` with `{filename}` and the
captured effective headers. Reverse-proxy prefixes are preserved. Before each
operation it verifies managed owner/instance/host/API start identity and the
loaded exact model. It validates slot, filename, positive integer token/byte
counts and nonnegative timing. The local artifact must be a private regular
file owned by the game user with the exact returned size. Recovery additionally
requires unchanged device, inode, size and modification time and matching
restored token/byte counts.

Native SAVE keeps the full completed live token stream, its images/KV state, and
the deepest pinned checkpoint's token/state bytes. Native RESTORE validates the
model geometry and replaces the live session and checkpoint arrays. The native
file format does **not** serialize the checkpoint's `pinned` boolean. The next
request supplies its own `strata_prefix` and repins a matching restored
checkpoint or reads to a new pin. A changed update journal therefore still
requires suffix prefill; saved token/byte acknowledgements alone do not prove
a cache hit. This is established from native source, not a live model probe.

Only the installed typed native refusal `HTTP 400`, `error.kind: "invalid"`,
`error.message: "no complete session to save"`, without `published: true`, means
no held snapshot exists. The lifecycle logs that explicit outcome and continues.
Other persistence failures throw typed `STRATA_CONTEXT_CACHE_ERROR` errors with
original causes. `cacheError(cause, message?)` creates that wrapper and
`isRecoverableError(error)` rejects wrapped cancellation and runtime-identity
failures. The owning LLM/image lifecycle reports recoverable cache errors and
continues with a cache miss, rather than restoring an unverified receipt. Runtime
identity failures carry `STRATA_CONTEXT_CACHE_RUNTIME_IDENTITY` and still fail
the operation. File, path, byte and ownership checks are never relaxed.
Once SAVE is dispatched, image cancellation
does not abort that bounded request, allowing its acknowledgement to determine
whether recovery is needed. Recovery ignores a cancelled image signal and uses
bounded requests. Original errors remain in causes or an AggregateError.

`installationFilename` is stable for the installation path across restarts and
is the sole disposable filename in the configured directory. A new SAVE first
invalidates the old in-memory receipt, rejects a foreign, linked, or nonprivate
existing file, then relies on Strata's native same-directory atomic replacement
of an owned prior artifact. An active verified snapshot cannot be overwritten.
Successful verified RESTORE deletes only its acknowledged file. Failed recovery
leaves that one disposable file for a later independent SAVE; there is no
pre-unlink, startup replay, or directory scan. Game saves and logs are never
deleted. External API clients must remain quiescent during the transaction;
the in-process gate cannot serialize independent callers.

The constructor supports injected `httpClient`, `fileSystem` (`fs.promises`
methods), `uid`, `ensureRuntimeReady`, the exact installation `filename`, `signal`, and `timeoutMs`
(default 600000; the lifecycle passes the effective connection timeout). The client
also defaults `contextCacheDirectory` to `/tmp`.
`save()` returns `{saved: true, filename, tokens, bytes}` or
`{saved: false, reason: 'no_complete_session'}`. `hasSavedSnapshot` records a
verified snapshot. `restore()` requires that receipt and consumes it only after
successful recovery and artifact removal.
