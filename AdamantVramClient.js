const AdamantModelClient = require('./AdamantModelClient.js');
const { isAbortError, throwIfAborted } = require('./image_client_utils.js');

function isNonnegativeInteger(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

class AdamantVramClient {
    #client;
    #model;
    #minFreeVramMib;
    #signal;
    #baseline = null;

    constructor({ endpoint, model, headers = {}, timeoutMs = 120000, minFreeVramMib, signal = null, httpClient } = {}) {
        if (!Number.isSafeInteger(minFreeVramMib) || minFreeVramMib <= 0) {
            throw new Error('Adamant minFreeVramMib must be a positive integer.');
        }
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            throw new Error('Adamant timeoutMs must be positive.');
        }
        this.#client = new AdamantModelClient({ endpoint, model, headers, timeoutMs, httpClient });
        this.#model = model;
        this.#minFreeVramMib = minFreeVramMib;
        this.#signal = signal;
    }

    get releaseMayHaveStarted() {
        return this.#baseline !== null;
    }

    async #read(path, signal) {
        throwIfAborted(signal, 'Adamant image handoff cancelled.');
        try {
            return await this.#client.request(path, { signal });
        } catch (error) {
            if (isAbortError(error.cause)) throw error.cause;
            throw error;
        }
    }

    async #getStatus(signal) {
        const status = await this.#read('/v1/status', signal);
        if (status?.service !== 'basalt' || status.model !== this.#model) {
            throw new Error(`Adamant /v1/status must identify service "basalt" and exact model "${this.#model}".`);
        }
        if (status.loaded !== true || status.loading !== false || status.asleep !== false || status.vram?.elastic !== true) {
            throw new Error(`Adamant model "${this.#model}" must be loaded and awake with elastic VRAM enabled.`);
        }
        if (!isNonnegativeInteger(status.started)) {
            throw new Error('Adamant /v1/status is missing a valid server start identity (started).');
        }
        if (this.#baseline && status.started !== this.#baseline.started) {
            throw new Error('Adamant server identity changed during the image handoff.');
        }
        return status;
    }

    async #resize(reserveMib) {
        // Adamant completes the native resize even if the image request is cancelled.
        const result = await this.#client.request('/v1/vram', { body: { reserve_mib: reserveMib } });
        if (result?.status !== 'ok') {
            throw new Error(`Adamant /v1/vram did not confirm a resize of the loaded model (status: ${result?.status}).`);
        }
        for (const key of ['reserve_mib', 'vram_free_mib', 'expert_slots']) {
            if (!isNonnegativeInteger(result[key])) {
                throw new Error(`Adamant /v1/vram must report a nonnegative integer ${key}.`);
            }
        }
        return result;
    }

    async #verifyResize(result, signal) {
        const { vram } = await this.#getStatus(signal);
        if (vram.reserve_mib !== result.reserve_mib || vram.expert_slots !== result.expert_slots) {
            throw new Error('Adamant /v1/status did not confirm the reserve_mib and expert_slots reported by /v1/vram.');
        }
    }

    async releaseForImages() {
        try {
            if (this.releaseMayHaveStarted) {
                throw new Error('Adamant image handoff requires restoration before another VRAM release.');
            }
            const { started, machine } = await this.#getStatus(this.#signal);
            const totalMib = machine?.gpu?.total_mib;
            if (!Number.isSafeInteger(totalMib) || totalMib <= 0) {
                throw new Error('Adamant /v1/status must report a valid positive GPU capacity (machine.gpu.total_mib).');
            }
            if (this.#minFreeVramMib > totalMib) {
                throw new Error(`Adamant minimum free VRAM ${this.#minFreeVramMib} MiB exceeds GPU capacity ${totalMib} MiB.`);
            }
            // The startup expert count is reported by /metrics before the first resize.
            const { engine } = (await this.#read('/metrics', this.#signal)) ?? {};
            if (engine?.model !== this.#model || !isNonnegativeInteger(engine.expert_slots)) {
                throw new Error(`Adamant /metrics must report a nonnegative integer engine.expert_slots for exact model "${this.#model}".`);
            }
            throwIfAborted(this.#signal, 'Adamant image handoff cancelled.');
            this.#baseline = { started, expertSlots: engine.expert_slots };
            const result = await this.#resize(totalMib);
            if (result.reserve_mib !== totalMib) {
                throw new Error(`Adamant /v1/vram reported reserve_mib ${result.reserve_mib}; requested ${totalMib} MiB.`);
            }
            if (result.vram_free_mib < this.#minFreeVramMib) {
                throw new Error(`Adamant reported ${result.vram_free_mib} MiB of free VRAM; image rendering requires ${this.#minFreeVramMib} MiB.`);
            }
            await this.#verifyResize(result, this.#signal);
            throwIfAborted(this.#signal, 'Adamant image handoff cancelled before rendering.');
            return result;
        } catch (error) {
            error.releaseMayHaveStarted = this.releaseMayHaveStarted;
            throw error;
        }
    }

    async restore() {
        if (!this.#baseline) throw new Error('Adamant VRAM restore requires an attempted image release.');
        await this.#getStatus();
        const result = await this.#resize(null);
        await this.#verifyResize(result);
        const previousExpertSlots = this.#baseline.expertSlots;
        this.#baseline = null;
        return { ...result, previousExpertSlots };
    }
}

module.exports = AdamantVramClient;
