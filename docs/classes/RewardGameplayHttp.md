# RewardGameplayHttp

`create({runtime,getPlayer,getNativeGeneration,waitForContextWork,reconcile})` produces the native API's `withRewardGameplayOperation(handler,options)` adapter. It composes `RewardGameplayRuntime`, checks delivery reconciliation before the first JSON response, restores the native response method, and retains admission until native tracked actor-memory/continuity work settles. Disconnection does not release the operation early. Original handler and settlement failures are retained together when both occur.

Old-generation cancellation skips current-world reconciliation; the native replacement lifecycle owns cancellation and draining. Reconciliation is cached by the delivery service's state revision and canonical history/player identities. It does not scan unchanged history on ordinary requests.

`assertFreshChatRequest({request,admittedRequest,activeRequestIds,history})` is the exact `/api/chat` request-ID check. A request's own admission tracking is valid; another active request or an ID already stored in history receives `CHAT_REQUEST_ID_REUSED` with HTTP 409. It does not grant permission to replay a completed gameplay turn.
