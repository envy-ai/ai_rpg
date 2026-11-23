const axios = require('axios');

class AdamantModelClient {
    constructor({ endpoint, model, headers, timeoutMs, httpClient = axios }) {
        if (typeof model !== 'string' || !model || model !== model.trim()) {
            throw new Error('Adamant model control requires an exact model ID from /v1/models.');
        }
        this.baseUrl = AdamantModelClient.resolveBaseUrl(endpoint);
        this.model = model;
        this.headers = headers;
        this.timeoutMs = timeoutMs;
        this.httpClient = httpClient;
    }

    static resolveBaseUrl(endpoint) {
        let url;
        try {
            url = new URL(endpoint);
        } catch (cause) {
            throw new Error('ai.endpoint for Adamant must be a valid HTTP(S) URL.', { cause });
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
            || !url.pathname.endsWith('/v1/chat/completions')) {
            throw new Error('ai.endpoint for Adamant must be an HTTP(S) /v1 base or /v1/chat/completions URL. Put credentials in the AI authentication settings and leave query parameters and fragments empty.');
        }
        return `${url.origin}${url.pathname.slice(0, -'/chat/completions'.length)}`;
    }

    #findModel(models) {
        if (!Array.isArray(models)) throw new Error('Adamant returned an invalid model list.');
        const model = models.find(entry => entry?.id === this.model);
        if (!model) {
            throw new Error(`Adamant does not advertise ai.model "${this.model}". Use its model ID from /v1/models.`);
        }
        return model;
    }

    async request(path, { body, signal } = {}) {
        const url = `${this.baseUrl.slice(0, -'/v1'.length)}${path}`;
        const options = { headers: this.headers, timeout: this.timeoutMs, maxRedirects: 0, signal };
        try {
            const response = body
                ? await this.httpClient.post(url, body, options)
                : await this.httpClient.get(url, options);
            return response.data;
        } catch (cause) {
            const detail = cause.response?.data?.error?.message;
            throw new Error(`Adamant ${path} for "${this.model}" failed: ${detail || cause.message}`, { cause });
        }
    }

    async getModelStatus({ signal } = {}) {
        const payload = await this.request('/v1/models', { signal });
        const status = this.#findModel(payload?.data).status;
        if (status?.value === 'failed') {
            throw new Error(`Adamant failed to load "${this.model}": ${status.error || 'no error details returned'}`);
        }
        if (!['loaded', 'loading', 'unloaded'].includes(status?.value)) {
            throw new Error(`Adamant reported an invalid status for "${this.model}": ${JSON.stringify(status)}.`);
        }
        return status.value;
    }

    async loadModel() { await this.#setLoaded(true); }

    async unloadModel() { await this.#setLoaded(false); }

    async #setLoaded(loaded) {
        const identity = await this.request('/v1/status');
        if (identity?.service !== 'basalt' || typeof identity.loaded !== 'boolean'
            || typeof identity.loading !== 'boolean') {
            throw new Error('ai.endpoint did not return Adamant model status at /v1/status. Verify that this is the Adamant server before controlling its model.');
        }
        const target = this.#findModel(identity.models);
        if (loaded && identity.model === this.model && identity.loaded && !identity.loading
            && !identity.asleep && target.status?.value === 'loaded') {
            return;
        }
        const operation = loaded ? 'load' : 'unload';
        const accepted = loaded ? ['loaded'] : ['unloaded', 'not loaded'];
        const result = await this.request(`/v1/${operation}`, { body: { model: this.model } });
        if (result?.model !== this.model || result.loaded !== loaded || result.loading !== false
            || !accepted.includes(result.status)) {
            throw new Error(`Adamant could not verify ${operation} for "${this.model}" (model: ${result?.model}, status: ${result?.status}, loaded: ${result?.loaded}, loading: ${result?.loading}).`);
        }
    }
}

module.exports = AdamantModelClient;
