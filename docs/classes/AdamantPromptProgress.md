# AdamantPromptProgress

The Adamant OpenAI stream has no `prompt_progress` events. A streamed completion
to the explicitly configured Adamant endpoint can use the existing authenticated
`GET /slots` route. The tracker requires an idle single-slot baseline and uses
`prefill_done / prompt_tokens` for an active OpenAI slot with the matching model.
Those counts already include any prefix the server reused.

The progress tracker is intended for an Adamant instance dedicated to AI RPG.
Slot rows have no request IDs, so an external same-model client starting during
the same idle window cannot be distinguished. A busy baseline, multiple slots,
overlapping AI RPG transports, and ambiguous slot changes suppress updates. Only
advancing counts extend the start-idle deadline. Polling checks at 500 ms intervals
until decoding, first generated output, cancellation, or attempt settlement.
Failed or malformed telemetry is logged and the completion continues.
