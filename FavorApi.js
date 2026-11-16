'use strict';
const IndividualFavor = require('./IndividualFavor.js');
/** Focused HTTP adapter. The host supplies the shared admission/mutation boundary. */
function register(app, { runtime, runMutation, includePlayerList = true } = {}) {
    if (!app || !runtime || typeof runtime.state !== 'function' || typeof runMutation !== 'function') throw new Error('FavorApi.register requires app, FavorRuntime instance and runMutation({actorIds}, work).');
    const fail = (res, error) => res.status(error.status || (error.code === 'GAMEPLAY_BUSY' ? 409 : 500)).json({ success: false, error: error.message, stack: error.stack });
    const route = (fn, mutation = false) => async (req, res) => {
        try {
            const ids = [req.params.providerId, req.params.beneficiaryId, runtime.state().player?.id].filter(Boolean);
            const execute = () => fn(req, res);
            if (mutation) await runMutation({ actorIds: [...new Set(ids)].sort(), request: req, response: res }, execute);
            else await execute();
        } catch (error) { fail(res, error); }
    };
    const provider = id => {
        const deps = runtime.state().deps;
        if (typeof deps.findActorById !== 'function') throw new Error('Favor administration requires canonical findActorById dependency.');
        const actor = deps.findActorById(id);
        if (!actor) throw Object.assign(new Error(`Individual favor provider ${id} does not exist.`), { status: 404 });
        return actor;
    };
    const tuple = req => ({ providerKind: 'individual', providerId: req.params.providerId, favorId: req.params.favorId });
    const checkedInput = (req, previous = null) => {
        const body = req.body;
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('Individual favor body must contain ordinary definition fields.'), { status: 400 });
        for (const key of ['providerCharacterId', 'providerIdentity', 'source', 'receipts', 'operationId']) if (Object.hasOwn(body, key)) throw Object.assign(new Error(`Individual favor.${key} is server-owned; use the provider-qualified route and ordinary definition fields.`), { status: 400 });
        if (Object.hasOwn(body, 'id') && (!previous || body.id !== previous.id)) throw Object.assign(new Error('Individual favor.id is server-owned and immutable; omit it on creation and preserve the exact existing ID on edit.'), { status: 400 });
        const actor = provider(req.params.providerId);
        if (!previous && (actor.isDead === true || !(actor.health > 0))) throw Object.assign(new Error('A new individual favor requires its exact living provider.'), { status: 400 });
        const content = { ...(previous || {}), ...body, ...(previous ? { id: previous.id } : {}), providerCharacterId: actor.id, providerIdentity: { name: actor.name } };
        if (Object.hasOwn(body, 'cooldown') && !Object.hasOwn(body, 'cooldownMinutes')) delete content.cooldownMinutes;
        try { return IndividualFavor.normalize(content, { register: false }); }
        catch (cause) { throw Object.assign(new Error(cause.message, { cause }), { status: 400 }); }
    };
    if (includePlayerList) app.get('/api/player/favors', route((req, res) => res.json(runtime.listPayload({ includeLocked: req.query?.includeLocked === 'true' }))));
    app.get('/api/favors/:providerKind/:providerId/:favorId/targets', route((req, res) => res.json({ success: true, ...runtime.targetOptions(req.params) })));
    app.get('/api/favors/individual/:providerId', route((req, res) => {
        const actor = provider(req.params.providerId);
        const definitions = actor.hiddenFromPlayer === true ? [] : IndividualFavor.forProvider(actor.id);
        res.json({ success: true, providerKind: 'individual', providerId: actor.id, favors: definitions });
    }));
    app.put('/api/favors/individual/:providerId', route((req, res) => {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).some(key => key !== 'favors') || !Array.isArray(req.body.favors)) throw Object.assign(new Error('Individual favor full-list edit requires only {favors:[ordinary definitions]}; use an empty array to retire all definitions.'), { status: 400 });
        const existing = new Map(IndividualFavor.forProvider(req.params.providerId).map(row => [row.id, row]));
        const next = req.body.favors.map(raw => {
            const old = raw?.id ? existing.get(raw.id) : null;
            if (raw?.id && !old) throw Object.assign(new Error(`Individual favor ${raw.id} does not belong to this provider; omit its ID for a new definition.`), { status: 400 });
            return checkedInput({ ...req, body: raw }, old);
        });
        const favors = IndividualFavor.replaceProvider(req.params.providerId, next);
        runtime.emitChanged({ reason: 'individual_definitions_replaced', providerKind: 'individual', providerId: req.params.providerId });
        res.json({ success: true, providerKind: 'individual', providerId: req.params.providerId, favors });
    }, true));
    app.post('/api/favors/individual/:providerId', route((req, res) => {
        const favor = IndividualFavor.set(checkedInput(req));
        runtime.emitChanged({ reason: 'individual_definition_created', providerKind: 'individual', providerId: favor.providerCharacterId, favorId: favor.id });
        res.status(201).json({ success: true, favor });
    }, true));
    app.put('/api/favors/individual/:providerId/:favorId', route((req, res) => {
        const existing = runtime.resolve(tuple(req)).favor;
        const favor = IndividualFavor.set(checkedInput(req, existing));
        runtime.emitChanged({ reason: 'individual_definition_updated', providerKind: 'individual', providerId: favor.providerCharacterId, favorId: favor.id });
        res.json({ success: true, favor });
    }, true));
    app.delete('/api/favors/individual/:providerId/:favorId', route((req, res) => {
        const existing = runtime.resolve(tuple(req)).favor;
        IndividualFavor.remove(existing.id);
        runtime.emitChanged({ reason: 'individual_definition_retired', providerKind: 'individual', providerId: existing.providerCharacterId, favorId: existing.id });
        res.json({ success: true, removed: existing });
    }, true));
    app.delete('/api/favors/individual/:providerId/:favorId/grants/:beneficiaryId', route((req, res) => {
        runtime.resolve(tuple(req));
        const actor = provider(req.params.beneficiaryId);
        const existing = actor.getIndividualFavorGrant(req.params.favorId);
        if (existing && existing.providerCharacterId !== req.params.providerId) throw Object.assign(new Error('The selected entitlement belongs to another exact provider.'), { status: 400 });
        const removed = actor.removeIndividualFavorGrant(req.params.favorId);
        runtime.emitChanged({ reason: 'individual_entitlement_revoked', providerId: req.params.providerId, favorId: req.params.favorId, beneficiaryCharacterId: actor.id });
        res.json({ success: true, removed });
    }, true));
    return runtime;
}
module.exports = { register };
