# AdamantModelClient

`ai.local_llm_provider: adamant` enables the existing AI RPG header control for
the model named by `ai.model` at the configured OpenAI-compatible endpoint. Use
the exact ID advertised by Adamant at `/v1/models`. AI RPG keeps the selected
provider, endpoint, and model for the lifetime of its server process.

The client reads the selected model's status from `/v1/models`. Before issuing
`POST /v1/load` or `POST /v1/unload`, it checks the server identity and exact
model in `/v1/status`. It sends the named model in the request, verifies the
result, and uses the same HTTP authentication as completions. An unsuccessful
operation retains its diagnostic and appears through the existing header error
surface.

Normal AI RPG startup ensures the configured model is loaded. Starting AI RPG
with `--no-llm-autostart` defers loading and mutes game prompts until the user
turns the model on from the header. Explicit model loads and unloads serialize
with AI RPG prompt and image work through the [local LLM controller](ManagedLocalLlmController.md).
AI RPG shutdown leaves Adamant's process and its model under their existing
launcher.
