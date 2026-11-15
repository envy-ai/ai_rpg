const { Worker } = require('worker_threads');
const path = require('path');
const crypto = require('crypto');
const { prepareSlopHistorySnapshot } = require('./SlopAnalysisSnapshot.js');

class SlopHistoryRefresh {
    constructor() {
        this.worker = null;
        this.ready = null;
        this.pending = null;
        this.inFlight = null;
        this.nextId = 1;
        this.failure = null;
        this.desiredKey = null;
        this.closing = false;
    }

    static keyFor(payload) {
        return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    }

    #ensureHealthy() {
        if (this.closing) throw new Error('Slop history refresh is closed.');
        if (this.failure) {
            throw new Error(`Slop history refresh failed: ${this.failure.message}`, { cause: this.failure });
        }
    }

    getReadyOrPrepareSync(payload, { publish = true } = {}) {
        this.#ensureHealthy();
        const key = SlopHistoryRefresh.keyFor(payload);
        if (publish) {
            this.desiredKey = key;
            if (this.pending?.key !== key) this.pending = null;
        }
        if (this.ready?.key === key) return this.ready.snapshot;
        const snapshot = prepareSlopHistorySnapshot(payload);
        if (publish) this.ready = { key, snapshot };
        return snapshot;
    }

    queueRefresh(payload) {
        this.#ensureHealthy();
        const key = SlopHistoryRefresh.keyFor(payload);
        this.desiredKey = key;
        if (this.ready?.key === key) {
            this.pending = null;
            return;
        }
        if (this.inFlight?.key === key) {
            this.pending = null;
            return;
        }
        if (this.pending?.key === key) return;
        this.pending = { key, payload };
        this.#dispatch();
    }

    #dispatch() {
        if (!this.pending || this.inFlight || this.failure || this.closing) return;
        if (!this.worker) {
            const worker = new Worker(path.join(__dirname, 'SlopHistoryRefreshWorker.js'));
            this.worker = worker;
            worker.on('message', message => this.#receive(message));
            worker.on('error', error => {
                if (!this.closing && this.worker === worker) this.failure = error;
            });
            worker.on('exit', code => {
                if (!this.closing && code !== 0 && !this.failure) {
                    this.failure = new Error(`Slop history refresh worker exited with code ${code}.`);
                }
                if (this.worker === worker) this.worker = null;
            });
            worker.unref();
        }
        const job = this.pending;
        this.pending = null;
        this.inFlight = { id: this.nextId++, key: job.key };
        this.worker.postMessage({ id: this.inFlight.id, key: job.key, payload: job.payload });
    }

    #receive(message) {
        if (this.closing) return;
        if (!this.inFlight || message?.id !== this.inFlight.id || message.key !== this.inFlight.key) {
            this.failure = new Error('Slop history refresh worker returned an unexpected job.');
            return;
        }
        const completed = this.inFlight;
        this.inFlight = null;
        if (completed.key !== this.desiredKey) {
            this.#dispatch();
            return;
        }
        if (message.error) {
            const error = new Error(message.error.message || 'Slop history preparation failed.');
            if (message.error.stack) error.stack = message.error.stack;
            this.failure = error;
            return;
        }
        if (!message.snapshot || !(message.snapshot.wordCounts instanceof Map)
            || !(message.snapshot.ngramCounts instanceof Map)) {
            this.failure = new Error('Slop history refresh worker returned an invalid snapshot.');
            return;
        }
        if (completed.key === this.desiredKey) this.ready = { key: completed.key, snapshot: message.snapshot };
        this.#dispatch();
    }

    recordFailure(error) {
        this.failure = error instanceof Error ? error : new Error(String(error));
    }

    invalidate() {
        this.ready = null;
        this.pending = null;
        this.desiredKey = null;
    }

    close() {
        this.closing = true;
        const worker = this.worker;
        this.worker = null;
        this.pending = null;
        this.inFlight = null;
        if (worker) return worker.terminate();
        return Promise.resolve();
    }
}

module.exports = SlopHistoryRefresh;
