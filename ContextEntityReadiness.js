'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const IdGenerator = require('./IdGenerator.js');

const PROJECTION_KIND = Object.freeze({ actor: 'npc', item: 'thing', location: 'location', region: 'region', quest: 'quest', faction: 'faction' });

/** Notification readiness only: native generators still own their commits. */
class ContextEntityReadiness {
    #groups = new AsyncLocalStorage();
    #pending = new Map();

    constructor({ getOwner, isEnabled, resolveScope, append }) {
        for (const [name, callback] of Object.entries({ getOwner, isEnabled, resolveScope, append })) {
            if (typeof callback !== 'function') throw new TypeError(`ContextEntityReadiness requires ${name}().`);
        }
        Object.assign(this, { getOwner, isEnabled, resolveScope, append });
    }

    reset() { this.#pending.clear(); }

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
            catch (error) { this.#discard(group); throw error; }
            if (result && typeof result.then === 'function') {
                return Promise.resolve(result).then(value => {
                    try { this.#release(group); return value; }
                    catch (error) { this.#discard(group); throw error; }
                }, error => { this.#discard(group); throw error; });
            }
            try { this.#release(group); return result; }
            catch (error) { this.#discard(group); throw error; }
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
        if (entityKind === 'npc') group.transitions = group.transitions.filter(change => change.actorId !== id);
    }

    publish(entityKind, entity, { operationId, operationVersion } = {}) {
        if (!this.isEnabled()) return;
        if (this.isActive()) { this.register(entityKind, entity); return; }
        if (!entity || typeof entity.id !== 'string' || !entity.id.trim()) throw new TypeError('A ready entity needs its canonical ID.');
        const owner = this.getOwner();
        if (!owner) throw new Error('Ready entity publication requires an installed prompt runtime.');
        const scope = this.resolveScope(entityKind, entity.id);
        const completion = owner.createCompletionHandle({ entityKind, id: entity.id, scope });
        owner.completeCompletionHandle(completion);
        this.append({ runtimeGeneration: owner.runtimeGeneration, operationId, operationVersion,
            changes: [{ type: 'entity-ready', entityKind, id: entity.id, scope, completion }] });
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
        const changes = [];
        for (const record of group.records.values()) {
            const scope = this.resolveScope(record.entityKind, record.id);
            const completion = group.owner.createCompletionHandle({ entityKind: record.entityKind, id: record.id, scope });
            group.owner.completeCompletionHandle(completion);
            changes.push({ type: 'entity-ready', entityKind: record.entityKind, id: record.id, scope, completion });
        }
        changes.push(...group.transitions);
        if (changes.length) {
            group.releasing = true;
            this.append({
                runtimeGeneration: group.runtimeGeneration,
                operationId: IdGenerator.nextSequential('context_generation'),
                operationVersion: 'complete',
                changes
            });
        }
        this.#discard(group);
    }

    #discard(group) {
        for (const record of group.records.values()) {
            if (this.#pending.get(record.key) === record) this.#pending.delete(record.key);
        }
        group.active = false;
        group.records.clear();
        group.transitions.length = 0;
    }
}

module.exports = ContextEntityReadiness;
