'use strict';

const Globals = require('./Globals.js');
const Thing = require('./Thing.js');
const Player = require('./Player.js');
const Location = require('./Location.js');
const ItemCatalogue = require('./ItemCatalogue.js');
const IdGenerator = require('./IdGenerator.js');
const ItemFamilyMigrationService = require('./ItemFamilyMigrationService.js');
const TechniqueSelectionContext = require('./TechniqueSelectionContext.js');
const LLMClient = require('./LLMClient.js');

function resolveItemFamilyMigrationHolder(thing) {
    if (!thing?.id || Thing.getById(thing.id) !== thing) throw new Error(`Migration Thing ${thing?.id || 'unknown'} is not live.`);
    const matches = [];
    for (const actor of Player.getAll()) {
        if (actor.hasInventoryItem?.(thing.id)) matches.push({ type: actor.id === Globals.currentPlayer?.id ? 'player' : 'npc', id: actor.id, label: actor.name });
        if (actor.hasBarterInventoryItem?.(thing.id)) matches.push({ type: 'barter', id: actor.id, label: `${actor.name} barter stock` });
    }
    for (const container of Thing.getAll()) {
        if (container.id !== thing.id && container.isContainer && container.hasInventoryItem?.(thing.id)) {
            matches.push({ type: 'container', id: container.id, label: container.name });
        }
    }
    for (const location of Location.getAll()) {
        if (location.thingIds.includes(thing.id)) matches.push({ type: 'location', id: location.id, label: location.name });
    }
    if (matches.length !== 1) {
        const error = new Error(`things.${thing.id}.holder: expected exactly one real holder, found ${matches.length}. Repair holder membership before reviewing this item; metadata is not an authoritative ledger.`);
        error.field = `things.${thing.id}.holder`;
        error.fix = 'Repair the real holder ledger, then begin a new review.';
        throw error;
    }
    return matches[0];
}

// Migration scans a saved world, so build one native ledger index per review
// operation. Other actions retain the strict single-Thing holder resolver.
function createMigrationReviewHolderResolver() {
    const byThingId = new Map();
    const add = (thingId, holder) => {
        if (typeof thingId !== 'string' || !thingId) return;
        if (!byThingId.has(thingId)) byThingId.set(thingId, []);
        const matches = byThingId.get(thingId);
        if (!matches.some(value => value.type === holder.type && value.id === holder.id)) matches.push(holder);
    };
    for (const actor of Player.getAll()) {
        const actorType = actor.id === Globals.currentPlayer?.id ? 'player' : 'npc';
        for (const thing of actor.getInventoryItems()) {
            if (thing && actor.hasInventoryItem(thing.id)) add(thing.id, { type: actorType, id: actor.id, label: actor.name });
        }
        for (const thing of actor.getBarterInventoryItems()) {
            if (thing && actor.hasBarterInventoryItem(thing.id)) add(thing.id, { type: 'barter', id: actor.id, label: `${actor.name} barter stock` });
        }
    }
    for (const container of Thing.getAll()) {
        if (!container.isContainer) continue;
        for (const thing of container.getInventoryItems()) {
            if (thing.id !== container.id) add(thing.id, { type: 'container', id: container.id, label: container.name });
        }
    }
    for (const location of Location.getAll()) {
        for (const thingId of location.thingIds) add(thingId, { type: 'location', id: location.id, label: location.name });
    }
    return thing => {
        if (!thing?.id || Thing.getById(thing.id) !== thing) throw new Error(`Migration Thing ${thing?.id || 'unknown'} is not live.`);
        const matches = byThingId.get(thing.id) || [];
        if (matches.length === 1) return matches[0];
        return { ignored: true, kind: matches.length === 0 ? 'unplaced' : 'ambiguous', matchCount: matches.length,
            reason: matches.length === 0
                ? `Thing ${thing.id} has no real holder ledger entry; migration leaves it unchanged.`
                : `Thing ${thing.id} appears in ${matches.length} real holder ledgers; migration leaves it unchanged.` };
    };
}

function registerItemFamilyMigrationApiRoutes(app, {
    getEpoch, promptEnv, parseXMLTemplate, prepareBasePromptContext, commitDraft,
    scaleBonuses, validateAutomaticCandidate
} = {}) {
    if (!app || typeof app.get !== 'function' || typeof app.post !== 'function' || typeof app.put !== 'function') throw new TypeError('Item family migration routes require an Express app.');
    if (typeof getEpoch !== 'function' || !promptEnv || typeof parseXMLTemplate !== 'function'
        || typeof prepareBasePromptContext !== 'function' || typeof commitDraft !== 'function'
        || typeof scaleBonuses !== 'function' || typeof validateAutomaticCandidate !== 'function') {
        throw new TypeError('Item family migration routes require runtime, prompt and commit adapters.');
    }
    let busy = false;
    const requiredLoaded = () => {
        if (Globals.gameLoaded !== true) throw new Error('Load or start a game before reviewing saved item families.');
    };
    // The saved draft itself is provenance across a reload. This independently
    // computed content fingerprint prevents rebasing it onto changed items.
    const getSourceSaveFingerprint = (resolveHolder = createMigrationReviewHolderResolver()) => ItemFamilyMigrationService.audit({
        things: Thing.getAll(), families: ItemCatalogue.getFamilies(),
        rarityDefinitions: Thing.getAllRarityDefinitions(), resolveHolder,
        gameEpoch: null, sourceSaveFingerprint: null
    }).sourceFingerprint;
    const audit = (draft = null) => {
        requiredLoaded();
        const resolveHolder = createMigrationReviewHolderResolver();
        return ItemFamilyMigrationService.audit({
            things: Thing.getAll(), families: ItemCatalogue.getFamilies(),
            rarityDefinitions: Thing.getAllRarityDefinitions(), resolveHolder,
            scaleBonuses, validateAutomaticCandidate,
            gameEpoch: draft?.gameEpoch ?? getEpoch(), sourceSaveFingerprint: getSourceSaveFingerprint(resolveHolder)
        });
    };
    const readDraft = ({ strict = false, onRebaseError = null } = {}) => {
        const saved = ItemCatalogue.getMigrationDraft();
        let draft = saved ? ItemFamilyMigrationService.reclassifyDraft(saved,
            { scaleBonuses, validateAutomaticCandidate }) : saved;
        if (draft) {
            try { draft = ItemFamilyMigrationService.repairSourceSnapshot(draft); }
            catch (error) {
                if (strict) throw error;
                if (onRebaseError) onRebaseError(error);
                return draft;
            }
        }
        if (!draft || audit(draft).sourceFingerprint === draft.sourceFingerprint) return draft;
        try { return ItemFamilyMigrationService.rebasePresentationChanges(draft, audit()); }
        catch (error) {
            if (strict) throw error;
            if (onRebaseError) onRebaseError(error);
            return draft;
        }
    };
    const currentDraft = () => {
        requiredLoaded();
        const draft = readDraft({ strict: true });
        if (!draft) throw new Error('No staged item family migration review exists. Create a draft first.');
        if (audit(draft).sourceFingerprint !== draft.sourceFingerprint) {
            const error = new Error('The reviewed items, holders or family definitions changed. Start a new draft; no migration was applied.');
            error.field = 'draft.sourceFingerprint';
            error.fix = 'Refresh the saved review; item mechanics and holder changes cannot be rebased automatically.';
            error.code = 'ITEM_MIGRATION_STALE_DRAFT';
            throw error;
        }
        if (draft.gameEpoch === getEpoch()) return draft;
        const current = audit();
        return ItemFamilyMigrationService.rebaseEpoch(draft, current);
    };
    const respondError = (res, error) => res.status(error?.field ? 400 : 500).json({
        success: false, error: error?.message || String(error),
        ...(error?.field ? { field: error.field } : {}), ...(error?.fix ? { fix: error.fix } : {}),
        ...(error?.code ? { code: error.code } : {}), stack: error?.stack
    });
    const wrap = handler => async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try { await handler(req, res); } catch (error) { respondError(res, error); }
    };
    const requireIdle = () => { if (busy) throw new Error('An item family review operation is already in progress; wait for it to finish before editing choices.'); };
    const saveChoice = update => {
        requireIdle();
        const draft = update(currentDraft());
        ItemCatalogue.setMigrationDraft(draft);
        return draft;
    };

    app.get('/api/item-families/capabilities', wrap(async (_req, res) => {
        res.json({ success: true, familySchemaVersion: 3, migrationReview: true, aggregateTransfer: true });
    }));
    app.get('/api/item-families/migration', wrap(async (_req, res) => {
        let rebaseError = null;
        const draft = readDraft({ onRebaseError: error => { rebaseError = error; } });
        const result = audit(draft);
        const stale = draft && (Boolean(rebaseError) || result.sourceFingerprint !== draft.sourceFingerprint);
        res.json({ success: true, required: result.required, draft,
            groups: result.groups, artConflicts: result.artConflicts, skippedItems: result.skippedItems,
            blockingIssues: [...result.blockingIssues, ...(stale ? [{ field: 'draft.sourceFingerprint',
                message: rebaseError?.message || 'The saved draft is stale.',
                fix: rebaseError?.fix || 'Create a new review draft from the current unchanged items.',
                code: rebaseError?.code || 'ITEM_MIGRATION_STALE_DRAFT' }] : [])] });
    }));
    app.post('/api/item-families/migration/draft', wrap(async (_req, res) => {
        requireIdle();
        if (ItemCatalogue.getMigrationDraft()) {
            const resumed = currentDraft();
            ItemCatalogue.setMigrationDraft(resumed);
            return res.json({ success: true, draft: resumed });
        }
        const draft = ItemFamilyMigrationService.createDraft(audit(), {
            id: IdGenerator.nextSequential('item_migration')
        });
        ItemCatalogue.setMigrationDraft(draft);
        res.json({ success: true, draft });
    }));
    app.delete('/api/item-families/migration/draft', wrap(async (req, res) => {
        requireIdle(); requiredLoaded();
        const draft = readDraft();
        if (!draft || req.body?.draftId !== draft.id || req.body?.sourceFingerprint !== draft.sourceFingerprint) {
            const error = new Error('draft.sourceFingerprint: the review changed before discard. Refresh the current review; its choices were preserved.');
            error.field = 'draft.sourceFingerprint';
            error.fix = 'Refresh and discard the exact current draft ID and source fingerprint.';
            error.code = 'ITEM_MIGRATION_STALE_DRAFT';
            throw error;
        }
        ItemCatalogue.setMigrationDraft(null);
        res.json({ success: true, discarded: true });
    }));
    app.put('/api/item-families/migration/draft/groups/:groupId', wrap(async (req, res) => {
        const draft = saveChoice(current => ItemFamilyMigrationService.setKeeper(current, req.params.groupId, req.body?.keeperThingId ?? null));
        res.json({ success: true, draft });
    }));
    app.put('/api/item-families/migration/draft/locks/:thingId', wrap(async (req, res) => {
        const draft = saveChoice(current => ItemFamilyMigrationService.setLock(current, req.params.thingId, req.body?.locked));
        res.json({ success: true, draft });
    }));
    app.post('/api/item-families/migration/draft/art', wrap(async (req, res) => {
        const draft = saveChoice(current => ItemFamilyMigrationService.setArtChoice(current, req.body || {}));
        res.json({ success: true, draft });
    }));
    app.post('/api/item-families/migration/draft/choices', wrap(async (req, res) => {
        requireIdle();
        const saved = ItemCatalogue.getMigrationDraft();
        const current = currentDraft();
        const requestedFingerprint = req.body?.sourceFingerprint;
        const matchesCurrent = requestedFingerprint === current.sourceFingerprint;
        const matchesProvenSavedBaseline = saved?.id === current.id
            && saved.sourceFingerprint !== current.sourceFingerprint
            && requestedFingerprint === saved.sourceFingerprint;
        if (req.body?.draftId !== current.id || (!matchesCurrent && !matchesProvenSavedBaseline)) {
            const error = new Error('draft.sourceFingerprint: the reviewed draft changed before these choices were saved. Refresh the review and submit choices against its current ID and fingerprint.');
            error.field = 'draft.sourceFingerprint';
            error.fix = 'Refresh the review and submit the exact current draft ID and source fingerprint.';
            error.code = 'ITEM_MIGRATION_STALE_DRAFT';
            throw error;
        }
        const batch = req.body || {};
        for (const field of ['locks', 'keepers', 'art']) {
            if (batch[field] !== undefined && !Array.isArray(batch[field])) {
                const error = new Error(`${field}: expected an array of reviewed choices.`);
                error.field = field; error.fix = `Provide ${field} as an array, or omit it when empty.`;
                throw error;
            }
        }
        const unique = (field, values, keyOf) => {
            const seen = new Set();
            for (const [index, value] of values.entries()) {
                const key = keyOf(value);
                if (seen.has(key)) {
                    const error = new Error(`${field}[${index}]: the same review choice appears twice in one batch.`);
                    error.field = `${field}[${index}]`;
                    error.fix = `Submit each ${field} target once with its final chosen value.`;
                    throw error;
                }
                seen.add(key);
            }
        };
        unique('locks', batch.locks || [], value => value?.thingId);
        unique('keepers', batch.keepers || [], value => value?.groupId);
        unique('art', batch.art || [], value => JSON.stringify([
            String(value?.familyName || '').trim().normalize('NFC').toLowerCase(),
            Thing.normalizeRarityKey(value?.rarity)
        ]));
        let staged = current;
        for (const entry of batch.locks || []) staged = ItemFamilyMigrationService.setLock(staged, entry?.thingId, entry?.locked);
        for (const [index, entry] of (batch.keepers || []).entries()) {
            if (!entry || !Object.prototype.hasOwnProperty.call(entry, 'keeperThingId')) {
                const error = new Error(`keepers[${index}].keeperThingId: supply an unlocked keeper ID or explicit null to clear the choice.`);
                error.field = `keepers[${index}].keeperThingId`;
                error.fix = 'Use a real unlocked Thing ID, or explicit null for a partial saved review.';
                throw error;
            }
            staged = ItemFamilyMigrationService.setKeeper(staged, entry.groupId, entry.keeperThingId);
        }
        for (const entry of batch.art || []) staged = ItemFamilyMigrationService.setArtChoice(staged, entry || {});
        ItemCatalogue.setMigrationDraft(staged);
        res.json({ success: true, draft: staged });
    }));
    app.post('/api/item-families/migration/draft/names', wrap(async (_req, res) => {
        requireIdle(); busy = true;
        const startEpoch = getEpoch();
        try {
            let draft = currentDraft();
            for (let round = 1; round <= 2; round++) {
                const batches = ItemFamilyMigrationService.planRenameBatches(draft);
                for (const batch of batches) {
                    const context = await prepareBasePromptContext();
                    const batchXml = TechniqueSelectionContext.xmlValue('itemFamilyRenameBatch', {
                        originalNameGroups: batch.originalNameGroups, reservedNames: batch.reservedNames,
                        acceptedSiblings: batch.acceptedSiblings
                    });
                    const feedback = batch.candidates.filter(candidate => candidate.attempts > 0 && candidate.unresolvedReason)
                        .map(candidate => ({ thingId: candidate.thingId, reason: candidate.unresolvedReason }));
                    const rendered = promptEnv.render('base-context.xml.njk', {
                        ...context, promptType: 'item-family-legacy-rename-v3',
                        itemFamilyRenameBatchXml: batchXml,
                        itemFamilyRenameFeedbackXml: feedback.length ? TechniqueSelectionContext.xmlValue('issues', feedback) : null
                    });
                    const prompt = parseXMLTemplate(rendered);
                    if (!prompt.systemPrompt || !prompt.generationPrompt) throw new Error('Legacy item rename prompt is missing system or task instructions.');
                    const response = await LLMClient.chatCompletion({
                        messages: [{ role: 'system', content: prompt.systemPrompt }, { role: 'user', content: prompt.generationPrompt }],
                        metadataLabel: 'item_family_legacy_rename_v3', xmlSchema: 'item-family-legacy-rename-v3.schema.xml',
                        validateXML: false, throwOnError: true, allowToolCalls: false
                    });
                    if (getEpoch() !== startEpoch || ItemCatalogue.getMigrationDraft()?.sourceFingerprint !== draft.sourceFingerprint) {
                        throw new Error('Item rename completion was cancelled because the game or review changed; no item name was applied.');
                    }
                    let next;
                    let validationError;
                    try {
                        next = ItemFamilyMigrationService.applyRenameResponse(draft, batch, response);
                    } catch (error) {
                        validationError = error;
                        throw error;
                    } finally {
                        LLMClient.logPrompt({ prefix: 'item_family_legacy_rename_v3', metadataLabel: 'item_family_legacy_rename_v3',
                            systemPrompt: prompt.systemPrompt, generationPrompt: prompt.generationPrompt, response,
                            sections: [{ title: 'Validation', content: validationError
                                ? String(validationError.stack || validationError)
                                : JSON.stringify(next.nameFeedback.at(-1)) }] });
                    }
                    draft = ItemCatalogue.setMigrationDraft(next);
                }
            }
            res.json({ success: true, draft });
        } finally { busy = false; }
    }));
    app.post('/api/item-families/migration/draft/commit', wrap(async (_req, res) => {
        requireIdle(); busy = true;
        try {
            const draft = currentDraft();
            const receipt = await commitDraft(draft, { resolveHolder: createMigrationReviewHolderResolver(),
                gameEpoch: getEpoch(), getSaveFingerprint: getSourceSaveFingerprint });
            ItemCatalogue.setMigrationDraft(null);
            res.json({ success: true, receipt });
        } finally { busy = false; }
    }));
}

module.exports = { registerItemFamilyMigrationApiRoutes, resolveItemFamilyMigrationHolder };
