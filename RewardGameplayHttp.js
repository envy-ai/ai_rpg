'use strict';

const PromptFailureReporter = require('./PromptFailureReporter.js');

/** Native HTTP settlement adapter; the runtime remains the sole admission owner. */
function create({ runtime, getPlayer, getNativeGeneration, waitForContextWork, reconcile } = {}) {
    if (!runtime || typeof runtime.wrap !== 'function' || typeof runtime.assertCurrent !== 'function') {
        throw new TypeError('Reward HTTP integration requires the canonical gameplay runtime.');
    }
    for (const [name, callback] of Object.entries({ getPlayer, getNativeGeneration, waitForContextWork, reconcile })) {
        if (typeof callback !== 'function') throw new TypeError(`Reward HTTP integration requires ${name}().`);
    }
    return function withOperation(handler, options = {}) {
        if (typeof handler !== 'function') throw new TypeError('Reward HTTP handler must be a function.');
        return runtime.wrap(async (req, res, next) => {
            const originalJson = res.json;
            let responseChecked = false;
            let operationError = null;
            res.json = function sendRewardResponse(payload) {
                if (!responseChecked) {
                    // Mark first so the original error can itself be sent.
                    responseChecked = true;
                    if (getPlayer()) { runtime.assertCurrent(); reconcile(); }
                }
                const body = payload && typeof payload === 'object' && !Array.isArray(payload)
                    ? require('./RewardEventPresentation.js').publicEventResult(payload) : payload;
                return originalJson.call(this, body);
            };
            try {
                return await handler(req, res, next);
            } catch (error) {
                operationError = error;
                throw error;
            } finally {
                res.json = originalJson;
                // Replacement owns old-generation cancellation/drain separately.
                if (getPlayer() && runtime.current()?.nativeGeneration === getNativeGeneration()) {
                    try {
                        runtime.assertCurrent();
                        await waitForContextWork();
                        runtime.assertCurrent();
                        reconcile();
                    } catch (settlementError) {
                        PromptFailureReporter.reportIndependent(settlementError, {
                            metadataLabel: 'turn_postprocessing', kind: 'gameplay'
                        });
                        let failure = settlementError;
                        if (operationError && operationError !== settlementError) {
                            failure = new AggregateError([operationError, settlementError],
                                'Gameplay failed and its tracked continuation also failed.', { cause: operationError });
                        }
                        throw failure;
                    }
                }
            }
        }, options);
    };
}

function assertFreshChatRequest({ request, admittedRequest, activeRequestIds, history } = {}) {
    const id = typeof request?.body?.requestId === 'string' ? request.body.requestId.trim() : '';
    if (!id) return;
    const inFlight = activeRequestIds.has(id) && admittedRequest !== request;
    if (!inFlight && !history.some(entry => typeof entry?.id === 'string' && entry.id.trim() === id)) return;
    const guidance = inFlight
        ? 'is already in progress. Wait for that request to finish; do not submit it again.'
        : 'has already been used. Reload the page to obtain fresh request IDs, then submit the action again.';
    throw Object.assign(new Error(`Chat request ID "${id}" ${guidance}`), { status: 409, code: 'CHAT_REQUEST_ID_REUSED' });
}

module.exports = { create, assertFreshChatRequest };
