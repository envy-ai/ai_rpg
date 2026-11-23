# AdamantVramClient

`AdamantVramClient.js` borrows VRAM from the running Adamant expert cache for a
ComfyUI render batch. It uses the root profile's exact model, endpoint, timeout,
and authentication through [AdamantModelClient](AdamantModelClient.md).

Before resizing, the client checks `/v1/status` for a loaded, awake Adamant
model with elastic VRAM. It captures the service start time and the exact
model's expert-slot count from `/metrics`. It posts the GPU's total MiB to
`/v1/vram` as `reserve_mib`, allowing Adamant's expert cache to shrink to its
minimum. Adamant resizes the cache in chunks. Rendering requires the response
to report at least the configured minimum of measured free VRAM and
`/v1/status` to confirm the resulting resize.

After ComfyUI cleanup, the client verifies the captured service and model and
posts `{"reserve_mib": null}` to restore Adamant's startup reserve. It verifies
the reported reserve and slot count against live status and returns the pre-render
count alongside the result. A verified restore can finish with fewer slots. The
[image lifecycle](ImageGenerationModelLifecycle.md) holds AI RPG's model gate
through rendering and recovery and logs a warning for a shortfall of 15% or more
from the pre-render count. A dispatched resize can finish after image
cancellation, so the client waits for it to settle within the request timeout
and recovery uses a separate request.

Adamant's resize endpoint acts on its current loaded model. The AI RPG gate
serializes its own prompts and model operations. Use a dedicated Adamant
instance for the handoff because independent clients can switch models outside
that gate. See [configuration](../config.md#adamant-elastic-vram-handoff).
