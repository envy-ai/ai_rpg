'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const IdGenerator = require('./IdGenerator.js');

const PROJECTION_KIND = Object.freeze({ actor: 'npc', item: 'thing', location: 'location', region: 'region', quest: 'quest', faction: 'faction' });

/** Notification readiness only: native generators still own their commits. */
class ContextEntityReadiness {
    #groups = new AsyncLocalStorage();
    #pending = new Map();
    #committed = new Map();
    #directPending = new Map();
    #directReceipts = new WeakMap();
    #related = new WeakMap();

    constructor({ getOwner, isEnabled, resolveScope, append }) {
        for (const [name, callback] of Object.entries({ getOwner, isEnabled, resolveScope, append })) {
            if (typeof callback !== 'function') throw new TypeError(`ContextEntityReadiness requires ${name}().`);
        }
        Object.assign(this, { getOwner, isEnabled, resolveScope, append });
    }

    setRelatedCaptureHooks({ captureBefore, releaseBefore }) {
        if (typeof captureBefore !== 'function' || typeof releaseBefore !== 'function') {
            throw new TypeError('Ready related changes require native captureBefore and releaseBefore callbacks.');
        }
        this.captureBefore = captureBefore;
        this.releaseBefore = releaseBefore;
        return this;
    }

    reset() { this.#pending.clear(); this.#committed.clear(); this.#directPending.clear(); this.#directReceipts = new WeakMap(); this.#related = new WeakMap(); }

    captureRelatedChanges(entityKind, id, identity, changes) {
        if (!this.isEnabled()) return null;
        if (!Object.values(PROJECTION_KIND).includes(entityKind) || typeof id !== 'string' || !id.trim()) {
            throw new TypeError('Ready-related changes require a supported native entity kind and exact ID.');
        }
        if (typeof this.captureBefore !== 'function' || typeof this.releaseBefore !== 'function') {
            throw new Error('Native ready-related capture hooks are unavailable.');
        }
        const owner = this.getOwner();
        if (!owner) throw new Error('Ready-related changes require the installed prompt runtime.');
        const group = this.#groups.getStore();
        if (group?.active) this.#assertCurrent(group);
        const operationId = group?.active
            ? (group.operationId ||= IdGenerator.nextSequential('context_generation')) : identity?.operationId;
        const operationVersion = group?.active ? 'complete' : identity?.operationVersion;
        const input = { runtimeGeneration: owner.runtimeGeneration, operationId, operationVersion, changes };
        owner.validateCandidate(input);
        if (changes.some(change => change.type === 'entity-ready')) {
            throw new TypeError('Ready-related changes cannot contain another ready handle; register each entity in the native cohort.');
        }
        input.changes = structuredClone(changes);
        const capture = this.captureBefore(input);
        const token = Object.freeze({});
        const record = { owner, group: group?.active ? group : null, entityKind, id, input,
            capture, released: false, attached: false };
        this.#related.set(token, record);
        if (record.group) (group.related ||= new Set()).add(record);
        return token;
    }

    /** Retry final publication only; native initialization is never rerun. */
    retryPending() {
        for (const group of this.#committed.values()) {
            this.#release(group);
        }
        for (const record of this.#directPending.values()) this.#publishDirect(record);
    }

    isActive() { return this.#groups.getStore()?.active === true; }

    isPending(entityKind, id) {
        const record = this.#pending.get(`${entityKind}:${id}`);
        return Boolean(record && !record.group.releasing);
    }

    fail(error) {
        const group = this.#groups.getStore();
        if (group?.active) {
            this.#assertCurrent(group);
            group.errors.push(error instanceof Error ? error : new Error(String(error)));
        }
    }

    run(callback) {
        if (typeof callback !== 'function') throw new TypeError('A generation readiness scope requires its native callback.');
        if (!this.isEnabled()) return callback();
        const parent = this.#groups.getStore();
        if (parent?.active) {
            return this.#invoke(parent, callback);
        }
        const owner = this.getOwner();
        if (!owner) throw new Error('Generation readiness requires an installed prompt runtime.');
        const group = { owner, runtimeGeneration: owner.runtimeGeneration, records: new Map(), transitions: [], errors: [], active: true };
        return this.#groups.run(group, () => {
            let result;
            try { result = this.#invoke(group, callback); }
            catch (error) { this.#discardFailure(group, error); }
            if (result && typeof result.then === 'function') {
                return Promise.resolve(result).then(value => {
                    try { this.#release(group); return value; }
                    catch (error) { if (!group.initialized) this.#discardFailure(group, error); throw error; }
                }, error => this.#discardFailure(group, error));
            }
            try { this.#release(group); return result; }
            catch (error) { if (!group.initialized) this.#discardFailure(group, error); throw error; }
        });
    }

    #invoke(group, callback) {
        try {
            const result = callback();
            return result && typeof result.then === 'function'
                ? Promise.resolve(result).catch(error => { group.errors.push(error); throw error; })
                : result;
        } catch (error) { group.errors.push(error); throw error; }
    }

    register(entityKind, entity) {
        if (!this.isEnabled()) return;
        const group = this.#groups.getStore();
        if (!group?.active) throw new Error(`Register ${entityKind} readiness inside its native generation scope.`);
        if (!entity || typeof entity.id !== 'string' || !entity.id.trim()) {
            throw new TypeError(`Generated ${entityKind} needs its canonical ID before readiness registration.`);
        }
        this.#assertCurrent(group);
        const key = `${entityKind}:${entity.id}`;
        const existing = this.#pending.get(key);
        if (existing && existing.group !== group) throw new Error(`Generated ${key} is already owned by another readiness scope.`);
        if (!existing) {
            const record = { key, entityKind, id: entity.id, group };
            group.records.set(key, record);
            this.#pending.set(key, record);
        }
    }

    discard(entityKind, id) {
        const key = `${entityKind}:${id}`;
        const record = this.#pending.get(key);
        if (!record) return;
        const group = this.#groups.getStore();
        if (record.group !== group) throw new Error(`Cannot discard another generation owner's ${key}.`);
        this.#pending.delete(key);
        group.records.delete(key);
        for (const related of group.related || []) {
            if (related.entityKind === entityKind && related.id === id) related.attached = false;
        }
        if (entityKind === 'npc') group.transitions = group.transitions.filter(change => change.actorId !== id);
    }

    publish(entityKind, entity, { operationId, operationVersion, relatedChanges = null } = {}) {
        if (!this.isEnabled()) return;
        if (!entity || typeof entity.id !== 'string' || !entity.id.trim()) throw new TypeError('A ready entity needs its canonical ID.');
        const owner = this.getOwner();
        if (!owner) throw new Error('Ready entity publication requires an installed prompt runtime.');
        const related = relatedChanges ? this.#related.get(relatedChanges) : null;
        if (relatedChanges && (!related || related.owner !== owner || related.entityKind !== entityKind || related.id !== entity.id)) {
            throw new Error('Ready-related changes do not match the installed entity and runtime.');
        }
        if (this.isActive()) {
            const group = this.#groups.getStore();
            if (related && related.group !== group) throw new Error('Ready-related changes belong to another generation cohort.');
            this.register(entityKind, entity);
            if (related) related.attached = true;
            return;
        }
        if (typeof operationId !== 'string' || !operationId.trim()
            || typeof operationVersion !== 'string' || !operationVersion.trim()) {
            throw new TypeError('Ready entity publication requires a stable native operationId and operationVersion.');
        }
        const previous = this.#directReceipts.get(entity);
        if (previous?.owner === owner && previous.operationId === operationId && previous.operationVersion === operationVersion) {
            if (previous.entityKind !== entityKind) throw new Error('Ready entity replay changed its native entity kind.');
            if (previous.related !== related) throw new Error('Ready entity replay changed its captured related changes.');
            return this.#publishDirect(previous);
        }
        if (related && (related.group || related.input.operationId !== operationId || related.input.operationVersion !== operationVersion)) {
            throw new Error('Ready-related changes do not match the native publication identity.');
        }
        const record = { owner, entityKind, entity, operationId, operationVersion,
            key: JSON.stringify([operationId, operationVersion]), notification: null, related };
        const pending = this.#directPending.get(record.key);
        if (pending && pending.entity !== entity) throw new Error('Ready entity operation identity is already held by another installed entity.');
        this.#directReceipts.set(entity, record);
        this.#directPending.set(record.key, record);
        return this.#publishDirect(record);
    }

    #publishDirect(record) {
        if (record.owner !== this.getOwner()) throw new Error('Ready entity publication belongs to a replaced world runtime.');
        try {
            if (!record.notification) {
                const scope = this.resolveScope(record.entityKind, record.entity.id);
                const completion = record.owner.createCompletionHandle({ entityKind: record.entityKind, id: record.entity.id, scope });
                record.owner.completeCompletionHandle(completion);
                record.notification = { runtimeGeneration: record.owner.runtimeGeneration,
                    operationId: record.operationId, operationVersion: record.operationVersion,
                    changes: [{ type: 'entity-ready', entityKind: record.entityKind, id: record.entity.id, scope, completion },
                        ...(record.related?.input.changes || [])] };
            }
            const result = this.append(record.notification);
            this.#releaseRelated(record.related);
            this.#directPending.delete(record.key);
            return result;
        } catch (cause) {
            this.#directPending.set(record.key, record);
            const error = new Error(`Generated ${record.entityKind} ${record.entity.id} is installed, but context publication failed: ${cause.message}`, { cause });
            error.committedOperationId = record.operationId;
            error.committedEntityIds = [record.entity.id];
            throw error;
        }
    }

    /** Absorb unpublished initialization; independent source changes survive. */
    hold(input) {
        if (!Array.isArray(input?.changes)) throw new TypeError('Readiness notifications require typed changes.');
        const published = [];
        for (const change of input.changes) {
            let record;
            if (change.type === 'party-membership') record = this.#pending.get(`npc:${change.actorId}`);
            else if (change.type === 'entity' || change.type === 'remove') {
                const kind = PROJECTION_KIND[change.projection];
                if (kind) record = this.#pending.get(`${kind}:${change.id}`);
                if (!record && change.projection === 'item') {
                    const recipient = change.set?.find(entry => entry.path === 'holderId')?.value;
                    if (recipient) record = this.#pending.get(`npc:${recipient}`);
                }
            }
            if (!record || record.group.releasing) { published.push(change); continue; }
            this.#assertCurrent(record.group);
            if (change.type === 'party-membership') {
                record.group.transitions.push({ ...change });
            }
            // Other held fields are read from final canonical state at release;
            // publishing them before the birth snapshot would repeat them.
        }
        return published;
    }

    #assertCurrent(group) {
        if (!group.active || this.getOwner() !== group.owner
            || this.getOwner()?.runtimeGeneration !== group.runtimeGeneration) {
            throw new Error('Generated entity readiness belongs to a replaced world runtime.');
        }
    }

    #release(group) {
        this.#assertCurrent(group);
        const failures = [...new Set(group.errors)];
        if (failures.length === 1) throw failures[0];
        if (failures.length) throw new AggregateError(failures, 'Required generated-entity initialization failed.', { cause: failures[0] });
        if (!group.initialized) {
            group.initialized = true;
            group.releasing = true;
            group.operationId ||= IdGenerator.nextSequential('context_generation');
            this.#committed.set(group.operationId, group);
        }
        try {
            if (!group.notification) {
                const changes = [];
                for (const record of group.records.values()) {
                    const scope = this.resolveScope(record.entityKind, record.id);
                    const completion = group.owner.createCompletionHandle({ entityKind: record.entityKind, id: record.id, scope });
                    group.owner.completeCompletionHandle(completion);
                    changes.push({ type: 'entity-ready', entityKind: record.entityKind, id: record.id, scope, completion });
                }
                changes.push(...group.transitions);
                for (const related of group.related || []) if (related.attached) changes.push(...related.input.changes);
                group.notification = { runtimeGeneration: group.runtimeGeneration,
                    operationId: group.operationId, operationVersion: 'complete', changes };
            }
            if (group.notification.changes.length) this.append(group.notification);
            this.#discard(group);
        } catch (cause) {
            const error = new Error(`Generated entities finished initialization, but context publication failed: ${cause.message}`, { cause });
            error.committedOperationId = group.operationId;
            error.committedEntityIds = [...group.records.values()].map(record => record.id);
            throw error;
        }
        this.#committed.delete(group.operationId);
    }

    #discardFailure(group, error) {
        try { this.#discard(group); }
        catch (cleanupError) {
            throw new AggregateError([error, cleanupError], 'Generated entity initialization failed and its context capture cleanup failed.', { cause: error });
        }
        throw error;
    }

    #discard(group) {
        for (const related of group.related || []) this.#releaseRelated(related);
        for (const record of group.records.values()) {
            if (this.#pending.get(record.key) === record) this.#pending.delete(record.key);
        }
        group.active = false;
        group.records.clear();
        group.transitions.length = 0;
    }

    #releaseRelated(record) {
        if (record && !record.released) {
            this.releaseBefore(record.capture);
            record.released = true;
        }
    }
}

module.exports = ContextEntityReadiness;
