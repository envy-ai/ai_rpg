'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { gameplayMutationGate, GameplayBusyError } = require('./GameplayMutationGate.js');

/** Host adapter: the lease lives in async-local state, never in request JSON. */
class RewardGameplayRuntime {
    constructor({ gate = gameplayMutationGate, getPlayer, getNativeGeneration,
        isDecisionBusy, assertRequestAllowed, onAdmitted } = {}) {
        for (const [name, callback] of Object.entries({ getPlayer, getNativeGeneration, isDecisionBusy, assertRequestAllowed, onAdmitted })) {
            if (typeof callback !== 'function') throw new TypeError(`Reward gameplay runtime requires ${name}.`);
        }
        Object.assign(this, { gate, getPlayer, getNativeGeneration, isDecisionBusy, assertRequestAllowed, onAdmitted });
        this.context = new AsyncLocalStorage();
    }

    current() { return this.context.getStore() || null; }

    assertCurrent(context = this.current()) {
        if (!context) throw new Error('A canonical gameplay operation is required before reward mutation.');
        this.gate.assertCurrent(context.lease);
        if (context.nativeGeneration !== this.getNativeGeneration()) {
            const error = new Error('The loaded gameplay runtime changed; refresh before retrying this operation.');
            error.code = 'STALE_GAMEPLAY_OPERATION';
            throw error;
        }
        if (context.player !== this.getPlayer()) {
            const error = new Error('The canonical player changed; refresh before retrying this operation.');
            error.code = 'STALE_GAMEPLAY_OPERATION';
            throw error;
        }
        return context;
    }

    run(work, { actorIds = [], request = null, allowPending = false, decision = false } = {}) {
        if (typeof work !== 'function') throw new TypeError('Reward gameplay work must be a function.');
        const parent = this.current();
        if (parent) {
            this.assertCurrent(parent);
            return work(parent);
        }
        const player = this.getPlayer();
        const playerIds = [...new Set([player?.id, ...actorIds].filter(Boolean))];
        let nativeGeneration;
        return this.gate.run({
            playerIds,
            rejectIfBusy: true,
            preflight: lease => {
                // The second preflight includes this operation's own settlement entry.
                if (!lease && this.isDecisionBusy()) throw new GameplayBusyError('The current turn or its postprocessing is still finishing. Retry after it settles.');
                const permitsPending = typeof allowPending === 'function' ? allowPending(request) : allowPending;
                if (typeof permitsPending !== 'boolean') throw new TypeError('Gameplay allowPending must be a boolean or a server-owned predicate returning boolean.');
                this.assertRequestAllowed(request, { allowPending: permitsPending, decision });
            },
            onAdmitted: () => {
                nativeGeneration = this.getNativeGeneration();
                return this.onAdmitted(request);
            }
        }, lease => this.context.run({ lease, nativeGeneration, player, request }, async () => {
            this.assertCurrent();
            return work(this.current());
        }));
    }

    wrap(handler, options = {}) {
        if (typeof handler !== 'function') throw new TypeError('Gameplay HTTP handler must be a function.');
        return async (req, res, next) => {
            try {
                return await this.run(() => handler(req, res, next), { ...options, request: req });
            } catch (error) {
                if (res.headersSent) {
                    if (typeof next === 'function') return next(error);
                    throw error;
                }
                const status = error.statusCode || error.status || (error.retryable || error.code === 'QUEST_LARGE_ITEM_DELIVERY_REQUIRED' ? 409 : 500);
                return res.status(status).json({ success: false, error: error.message, code: error.code,
                    stack: error.stack, ...(error.pendingDeliveries ? { pendingDeliveries: error.pendingDeliveries } : {}),
                    ...(error.pending ? { pending: error.pending } : {}),
                    ...(error.chatEntryIds ? { chatEntryIds: error.chatEntryIds } : {}) });
            }
        };
    }
}

module.exports = RewardGameplayRuntime;
