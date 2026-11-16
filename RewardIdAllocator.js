'use strict';

const IdGenerator = require('./IdGenerator.js');

/** Exact compact identities; existing names/UUIDs are reserved and never rewritten. */
function reserve(id, type = null) {
    if (typeof id !== 'string' || !id.trim()) throw new Error('Reward identity must be nonempty text.');
    const value = id.trim();
    if (type) IdGenerator.register(type, value);
    else IdGenerator.registerSequential(value);
    return value;
}
function allocate(category, type = null) {
    return reserve(IdGenerator.nextSequential(category), type);
}
function discipline(title, existing = [], suppliedId = null) {
    const normalized = IdGenerator.normalizeName(title);
    const values = existing instanceof Map ? [...existing.values()] : existing;
    const matches = values.filter(value => IdGenerator.normalizeName(value.name) === normalized);
    if (matches.length > 1) throw new Error(`discipline.name "${title}" matches multiple saved identities; reconcile ${matches.map(value => value.id).join(', ')} without rewriting saved references.`);
    if (matches.length) {
        if (suppliedId && suppliedId !== matches[0].id) throw new Error(`discipline.id ${suppliedId} conflicts with existing full-title identity ${matches[0].id}; reuse that ID.`);
        return reserve(matches[0].id, 'discipline');
    }
    const id = suppliedId || `discipline_${normalized}`;
    const occupied = values.find(value => value.id === id);
    if (occupied) throw new Error(`discipline.id ${id} belongs to "${occupied.name}", not "${title}"; reconcile the conflicting identities.`);
    return reserve(id, 'discipline');
}
module.exports = { reserve, allocate, discipline };
