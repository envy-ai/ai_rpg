'use strict';

class GameplayBusyError extends Error {
    constructor(message = 'Gameplay is busy. Retry after the current operation settles.') {
        super(message); this.name = 'GameplayBusyError'; this.code = 'GAMEPLAY_BUSY'; this.retryable = true;
    }
}

/** One runtime owner: admission precedes settlement tracking; full operations serialize. */
class GameplayMutationGate {
    #generation = 0;
    #open = true;
    #replacing = false;
    #tail = Promise.resolve();
    #leases = new WeakMap();
    #accepted = new Set();
    #lifecycle = null;
    get generation() { return this.#generation; }
    get accepting() { return this.#open; }
    get busy() { return this.#accepted.size > 0 || this.#replacing; }

    assertCurrent(lease) {
        const state = lease && this.#leases.get(lease);
        if (!state || !state.active || state.generation !== this.#generation) {
            const error = new Error('The gameplay runtime changed; this operation cannot commit.');
            error.code = 'STALE_GAMEPLAY_OPERATION'; throw error;
        }
        return lease;
    }

    /** Public callers cannot manufacture a parent lease. Nested work never waits on itself. */
    async run({ parent = null, playerIds = [], preflight = null, rejectIfBusy = false, onAdmitted = null } = {}, callback) {
        if (typeof callback !== 'function') throw new TypeError('Gameplay operation requires a callback.');
        const ids = [...new Set(playerIds)].sort();
        if (ids.some(id => typeof id !== 'string' || !id.trim())) throw new TypeError('Gameplay player IDs must be canonical nonempty IDs.');
        if (parent) {
            this.assertCurrent(parent);
            const state = this.#leases.get(parent);
            if (ids.some(id => !state.playerIds.includes(id))) throw new Error('Nested gameplay work cannot widen its parent player ownership; acquire all players in the outer operation.');
            if (preflight) await preflight(parent);
            this.assertCurrent(parent);
            return callback(parent);
        }
        if (!this.#open || (rejectIfBusy && this.busy)) throw new GameplayBusyError();
        // Decision busy checks occur before acceptance or the API's active-work registration.
        if (preflight) await preflight(null);
        if (!this.#open || (rejectIfBusy && this.busy)) throw new GameplayBusyError();
        const generation = this.#generation;
        let finish;
        const settled = new Promise(resolve => { finish = resolve; });
        this.#accepted.add(settled);
        const previous = this.#tail;
        let unlock;
        this.#tail = new Promise(resolve => { unlock = resolve; });
        const lease = Object.freeze({ generation });
        const state = { generation, playerIds: ids, active: true };
        this.#leases.set(lease, state);
        let releaseSettlement = null;
        let admissionFailure = null;
        try {
            try { if (onAdmitted) releaseSettlement = onAdmitted(lease); }
            catch (cause) { admissionFailure = cause; }
            await previous;
            if (admissionFailure) throw admissionFailure;
            this.assertCurrent(lease);
            if (preflight) await preflight(lease);
            this.assertCurrent(lease);
            return await callback(lease);
        } finally {
            state.active = false;
            this.#accepted.delete(settled);
            try { if (typeof releaseSettlement === 'function') releaseSettlement(); }
            finally { unlock(); finish(); }
        }
    }

    /** Snapshot copies must finish synchronously under the mutation boundary. */
    snapshot({ parent = null } = {}, capture) {
        const take = lease => {
            this.assertCurrent(lease);
            const value = capture(lease);
            if (value && typeof value.then === 'function') throw new TypeError('Save snapshot capture must be synchronous; perform disk writes after capture.');
            return value;
        };
        return this.run({ parent }, take);
    }

    /** Native load preparation closes admission before it knows whether replacement can start. */
    beginReplacement({ invalidate = true } = {}) {
        if (this.#replacing) throw new GameplayBusyError('A runtime replacement is already in progress.');
        const token = Object.freeze({});
        this.#replacing = true;
        this.#open = false;
        this.#lifecycle = { token, invalidated: invalidate, drained: false, failed: false };
        if (invalidate) this.#generation += 1;
        return token;
    }

    #replacement(token) {
        if (!this.#lifecycle || this.#lifecycle.token !== token) throw new Error('Runtime replacement requires its canonical lifecycle lease.');
        return this.#lifecycle;
    }

    async drainReplacement(token, { cancel = null, drain = null } = {}) {
        const state = this.#replacement(token);
        if (!state.invalidated) { this.#generation += 1; state.invalidated = true; }
        const errors = [];
        try { if (cancel) await cancel(this.#generation); } catch (error) { errors.push(error); }
        // Cancellation failures still settle accepted writers before another world can be installed.
        await Promise.all([...this.#accepted]);
        try { if (drain) await drain(); } catch (error) { errors.push(error); }
        state.drained = true;
        if (errors.length) {
            state.failed = true;
            if (errors.length === 1) throw errors[0];
            throw new AggregateError(errors, 'Runtime cancellation/drain failed; replacement was not applied.', { cause: errors[0] });
        }
    }

    endReplacement(token, { success = true } = {}) {
        const state = this.#replacement(token);
        // Aborting preparation before invalidation must not interrupt the current world.
        const canOpen = success && !state.failed && (!state.invalidated || state.drained);
        this.#open = canOpen;
        this.#replacing = false;
        this.#lifecycle = null;
    }

    /** Close/invalidate first; drain without held mutation gates; then install the new world. */
    async replace(options = {}, replaceWorld) {
        if (typeof replaceWorld !== 'function') throw new TypeError('Runtime replacement requires a callback.');
        const token = this.beginReplacement();
        let success = false;
        try {
            await this.drainReplacement(token, options);
            const result = await replaceWorld(this.#generation);
            success = true;
            return result;
        } finally {
            this.endReplacement(token, { success });
        }
    }

}
const gameplayMutationGate = new GameplayMutationGate();
module.exports = { GameplayMutationGate, GameplayBusyError, gameplayMutationGate };
