const axios = require('axios');

const pollIntervalMs = 500;
const requestTimeoutMs = 750;
const activeAttempts = new Map();

// Adamant's slots have no request IDs. Observe only an idle-to-active transition
// on a single-slot server while this process has one transport on the endpoint.
function trackAdamantPromptProgress({ endpoint, model, headers, signal, enabled, onProgress, onUnavailable, onError }) {
    const controller = new AbortController();
    let timer;
    let observedProcessing = false;
    let latest = null;

    const stop = () => {
        clearTimeout(timer);
        controller.abort();
        signal.removeEventListener('abort', stop);
    };
    const stopUncertain = () => {
        stop();
        onUnavailable();
    };
    const attempts = activeAttempts.get(endpoint) || new Set();
    for (const stopOther of attempts) stopOther();
    attempts.add(stopUncertain);
    activeAttempts.set(endpoint, attempts);
    signal.addEventListener('abort', stop, { once: true });
    if (!enabled || signal.aborted || attempts.size > 1) stop();

    const readSlots = async () => {
        const { data } = await axios.get(endpoint, {
            headers,
            signal: controller.signal,
            timeout: requestTimeoutMs,
            maxRedirects: 0,
            responseType: 'json'
        });
        if (!Array.isArray(data) || data.some(slot => typeof slot?.is_processing !== 'boolean')) {
            throw new Error('Adamant /slots must return slot objects with boolean is_processing fields.');
        }
        return data;
    };

    const handleError = error => {
        if (controller.signal.aborted) return;
        stopUncertain();
        onError(error);
    };

    const prepare = async () => {
        if (controller.signal.aborted) return;
        try {
            const slots = await readSlots();
            if (slots.length > 1 || slots[0]?.is_processing) stopUncertain();
        } catch (error) {
            handleError(error);
        }
    };

    const readProgress = async () => {
        try {
            const slots = await readSlots();
            if (controller.signal.aborted) return;
            const slot = slots[0];
            if (slots.length > 1 || (observedProcessing && !slot?.is_processing)) {
                stopUncertain();
                return;
            }
            if (slot?.is_processing) {
                if (slot.model !== model || slot.api !== 'openai') {
                    stopUncertain();
                    return;
                }
                observedProcessing = true;
                if (slot.state === 'decoding') {
                    stop();
                    return;
                }
                if (slot.state !== 'prefill') {
                    throw new Error(`Adamant /slots reported unexpected active slot state ${JSON.stringify(slot.state)}.`);
                }
                const { prompt_tokens: total, prefill_done: processed } = slot;
                // Adamant omits a count until the engine can measure the prefill.
                if (processed !== null) {
                    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(processed)
                        || processed < 0 || processed > total) {
                        throw new Error(`Adamant /slots requires 0 <= prefill_done <= prompt_tokens; received ${JSON.stringify(processed)} of ${JSON.stringify(total)}.`);
                    }
                    if (latest && (total !== latest.total || processed < latest.processed)) {
                        stopUncertain();
                        return;
                    }
                    if (total > 0 && (!latest || processed > latest.processed)) {
                        latest = { total, processed };
                        onProgress(latest);
                    }
                }
            }
            start();
        } catch (error) {
            handleError(error);
        }
    };

    const start = () => {
        if (!controller.signal.aborted) timer = setTimeout(readProgress, pollIntervalMs);
    };
    const finish = () => {
        stop();
        if (attempts.delete(stopUncertain) && attempts.size === 0) activeAttempts.delete(endpoint);
    };
    return { prepare, start, stop, finish };
}

module.exports = { trackAdamantPromptProgress };
