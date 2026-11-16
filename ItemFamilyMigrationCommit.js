'use strict';

const { createHash } = require('node:crypto');
const ItemCatalogue = require('./ItemCatalogue.js');
const ItemFamilyMigrationService = require('./ItemFamilyMigrationService.js');
const { assertCanonicalCandidate } = require('./CanonicalItemFamilyService.js');
const ItemFamilyReferenceIndex = require('./ItemFamilyReferenceIndex.js');
const Thing = require('./Thing.js');
const Player = require('./Player.js');
const Location = require('./Location.js');
const IdGenerator = require('./IdGenerator.js');

const clone = value => JSON.parse(JSON.stringify(value));
const normalized = value => String(value || '').trim().normalize('NFC').toLowerCase();
const rarityKey = value => Thing.normalizeRarityKey(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fail = (field, message, fix, cause) => {
    const error = new Error(`${field}: ${message} ${fix}`, cause ? { cause } : undefined);
    error.field = field; error.fix = fix;
    throw error;
};
const displayPath = path => path.reduce((text, segment) => typeof segment === 'number'
    ? `${text}[${segment}]` : `${text ? text + '.' : ''}${segment}`, '');

function holderRecord(holder) {
    if (holder?.type === 'player' || holder?.type === 'npc' || holder?.type === 'barter') {
        const record = Player.getById(holder.id);
        if (!record) fail('holder', `Actor ${holder.id} disappeared.`, 'Refresh the review before committing.');
        return record;
    }
    if (holder?.type === 'container') {
        const record = Thing.getById(holder.id);
        if (!record?.isContainer) fail('holder', `Container ${holder.id} disappeared.`, 'Refresh the review before committing.');
        return record;
    }
    if (holder?.type === 'location') {
        const record = Location.get(holder.id);
        if (!record) fail('holder', `Location ${holder.id} disappeared.`, 'Refresh the review before committing.');
        return record;
    }
    fail('holder.type', `Unknown holder ${holder?.type}.`, 'Use the real reviewed holder identity.');
}

function holderHas(holder, thingId) {
    const record = holderRecord(holder);
    if (holder.type === 'barter') return record.hasBarterInventoryItem(thingId);
    if (holder.type === 'player' || holder.type === 'npc' || holder.type === 'container') return record.hasInventoryItem(thingId);
    return record.thingIds.includes(thingId);
}

function restoreHolder(thing, holder) {
    const record = holderRecord(holder);
    if (holderHas(holder, thing.id)) return;
    let result;
    if (holder.type === 'barter') result = record.addBarterInventoryItem(thing);
    else if (holder.type === 'player' || holder.type === 'npc') result = record.addInventoryItem(thing, { suppressNpcEquip: true, mergeStacks: false });
    else if (holder.type === 'container') result = record.addInventoryItem(thing, { mergeStacks: false });
    else result = record.addThingId(thing.id, { mergeStacks: false });
    if (!result || !holderHas(holder, thing.id)) fail(`holder.${holder.type}:${holder.id}`, `Could not restore original Thing ${thing.id}.`, 'Inspect this failed migration transaction; its holder rollback is incomplete.');
}

function captureHolderOrder(holder) {
    const record = holderRecord(holder);
    const restoreOrder = holder.type === 'barter' ? record.captureBarterInventoryOrderRollback()
        : holder.type === 'player' || holder.type === 'npc' || holder.type === 'container'
            ? record.captureInventoryOrderRollback() : record.captureThingIdOrderRollback();
    return { holder: clone(holder), record, restoreOrder };
}

function restoreHolderOrder({ holder, record, restoreOrder }) {
    if (holderRecord(holder) !== record) fail(`holder.${holder.type}:${holder.id}`, 'The original holder object changed during rollback.', 'Restore the same live holder before retrying migration.');
    restoreOrder();
}

function replaceNested(root, path, before, after) {
    let cursor = root;
    for (const segment of path.slice(0, -1)) {
        if (!cursor || typeof cursor !== 'object' || !(segment in cursor)) fail(displayPath(path), 'The live structured reference changed since preflight.', 'Refresh the review before committing.');
        cursor = cursor[segment];
    }
    const leaf = path.at(-1);
    if (!cursor || !equal(cursor[leaf], before)) fail(displayPath(path), 'The live structured reference changed since preflight.', 'Refresh the review before committing.');
    cursor[leaf] = after;
}

/** Synchronous, reviewed, holder-local migration. No model call or save write occurs here. */
function commitReviewedItemFamilyMigration({ draft, things, chatHistory, generatedImages, serializeState,
    resolveHolder, getEpoch, getSaveFingerprint, scaleBonuses, thingMutationService } = {}) {
    if (!draft || !(things instanceof Map) || !Array.isArray(chatHistory) || !(generatedImages instanceof Map)
        || typeof serializeState !== 'function' || typeof resolveHolder !== 'function'
        || typeof getEpoch !== 'function' || typeof getSaveFingerprint !== 'function'
        || typeof scaleBonuses !== 'function'
        || !thingMutationService || typeof thingMutationService.validateCandidate !== 'function') {
        throw new TypeError('Migration commit needs the reviewed draft, native registries, complete snapshot and mutation adapters.');
    }
    const requestEpoch = getEpoch();
    const requestSaveFingerprint = getSaveFingerprint();
    const catalogueBefore = ItemCatalogue.captureTransactionalState();
    let snapshot;
    try { snapshot = serializeState(); }
    finally { ItemCatalogue.restoreTransactionalState(catalogueBefore); }
    const references = new ItemFamilyReferenceIndex(snapshot);
    const plan = ItemFamilyMigrationService.prepareCommit(draft, {
        things, catalogue: ItemCatalogue, resolveHolder, referenceIndex: references,
        gameEpoch: requestEpoch, sourceSaveFingerprint: requestSaveFingerprint,
        scaleBonuses,
        validateCandidate: data => thingMutationService.validateCandidate(Thing.fromJSON(data, { register: false }), { operation: 'item-family-migration-preflight' })
    });
    const skippedThingIds = new Set(plan.receipt.skippedThingIds || []);
    if (getEpoch() !== requestEpoch || getSaveFingerprint() !== requestSaveFingerprint) {
        fail('gameEpoch', 'The game or source save changed during migration preflight.', 'Start a new review in the current loaded game.');
    }
    const originalById = new Map(draft.source.members.map(member => [member.thingId, { data: clone(member.thing), holder: clone(member.holder) }]));
    const originalLiveById = new Map([...originalById.keys()].map(id => [id, Thing.getById(id)]));
    const reviveById = new Map([...originalLiveById].map(([id, thing]) => [id, thing.captureDeletionRollback()]));
    const holderOrders = new Map();
    for (const operation of plan.operations.merge) {
        const key = JSON.stringify([operation.holder.type, operation.holder.id]);
        if (!holderOrders.has(key)) holderOrders.set(key, captureHolderOrder(operation.holder));
    }
    const nameMappings = plan.operations.rename.map(operation => ({
        originalName: originalById.get(operation.thingId).data.name,
        newName: operation.newName, thingId: operation.thingId
    }));
    const referenceEdits = [...references.prepareRedirects(plan.redirects), ...references.prepareNameMappings(nameMappings)];
    referenceEdits.forEach(edit => references.assertSupportedLiveEdit(edit));
    for (const edit of referenceEdits) {
        if (edit.path[0] === 'things' && skippedThingIds.has(edit.path[1])) {
            fail(`things.${edit.path[1]}`, 'A reviewed reference edit would change an item excluded for ambiguous or missing ownership.',
                'Leave that item untouched and resolve its structured reference before applying this explicit rename.');
        }
    }
    const affectedChat = new Map();
    const affectedImages = new Map();
    const affectedMetadata = new Map();
    const imageBefore = new Map(Thing.getAll().map(thing => [thing.id, thing.imageId || null]));
    const proposedFamilies = plan.familyProposals.map(clone);
    const selectedArtwork = new Map(plan.operations.art.map(choice => [JSON.stringify([normalized(choice.familyName), choice.rarity]), choice.imageId]));
    for (const family of proposedFamilies) {
        for (const rarity of family.rarities) {
            if (family.imageByRarity?.[rarity]) continue;
            const selected = selectedArtwork.get(JSON.stringify([normalized(family.name), rarity]));
            const observed = [...new Set(draft.source.members.filter(member => normalized(member.thing.name) === normalized(family.name)
                && rarityKey(member.thing.rarity) === rarity && member.thing.imageId).map(member => member.thing.imageId))];
            if (selected || observed.length === 1) {
                family.imageByRarity ||= {};
                family.imageByRarity[rarity] = selected || observed[0];
            }
        }
    }
    ItemCatalogue.validateFamilyCommit(proposedFamilies);
    const familyByName = name => {
        const matches = ItemCatalogue.getFamiliesByName(name);
        if (matches.length !== 1) fail('familyName', `Expected one canonical family for ${name}, found ${matches.length}.`, 'Resolve catalogue identity before committing migration.');
        return matches[0];
    };
    const materializeDetached = (data, familyName = null) => {
        const value = clone(data);
        if (familyName) {
            const family = familyByName(familyName);
            // Approved migration may canonicalize a saved display-case rarity.
            // Read-only review and source fingerprints retain the original value.
            value.rarity = rarityKey(value.rarity);
            value.metadata = { ...(value.metadata || {}), itemFamilyId: family.id, itemReuseFamilyName: family.name };
            // Native materialization represents absent optional base fields as
            // null. Add only those empty mirrors; populated legacy values stay
            // untouched and must still match the selected family exactly.
            for (const field of ['value', 'weight', 'properties']) {
                if (value.metadata[field] === undefined) value.metadata[field] = null;
            }
            value.imageId = family.imageByRarity?.[rarityKey(value.rarity)] || value.imageId || null;
            value.metadata.itemReuseFingerprint = createHash('sha256').update(JSON.stringify(ItemCatalogue.blueprintFrom(value))).digest('hex');
        } else if (value.metadata) {
            delete value.metadata.itemFamilyId;
            delete value.metadata.itemReuseFamilyName;
            delete value.metadata.itemReuseFingerprint;
        }
        const candidate = Thing.fromJSON(value, { register: false });
        thingMutationService.validateCandidate(candidate, { operation: 'item-family-migration-commit' });
        if (familyName) assertCanonicalCandidate({ thing: candidate, candidate, catalogue: ItemCatalogue, scaleBonuses });
        return candidate;
    };
    let catalogueCommitted = false;
    const commitNativeTransaction = () => {
    const migrationContextSlice = Globals.contextPublicationReady
        ? Globals.captureMigrationContextStageSlice() : null;
    try {
        ItemCatalogue.commitFamilies(proposedFamilies);
        catalogueCommitted = true;
        const normalizedStates = new Map(plan.candidateStates.map(entry => [entry.thingId, entry.candidate]));
        for (const operation of plan.operations.normalize) {
            const live = things.get(operation.thingId) || Thing.getById(operation.thingId);
            if (!live || !originalById.has(live.id)) fail(`things.${operation.thingId}`, 'Reviewed Thing disappeared before commit.', 'Refresh the review; no other record should be changed.');
            const candidate = materializeDetached(normalizedStates.get(live.id), operation.familyName);
            thingMutationService.commitUpdate(live, { before: originalById.get(live.id).data, candidate }, { operation: 'item-family-migration' });
        }
        for (const operation of plan.operations.rename) {
            const live = things.get(operation.thingId) || Thing.getById(operation.thingId);
            const original = originalById.get(operation.thingId)?.data;
            if (!live || !original) fail(`things.${operation.thingId}`, 'Reviewed locked Thing disappeared before rename.', 'Refresh the review.');
            const data = { ...clone(original), name: operation.newName };
            const hasFamily = ItemCatalogue.getFamiliesByName(operation.newName).length === 1;
            const candidate = materializeDetached(data, hasFamily ? operation.newName : null);
            thingMutationService.commitUpdate(live, { before: original, candidate }, { operation: 'item-family-migration-rename' });
        }
        for (const operation of plan.operations.merge) {
            const keeper = things.get(operation.keepThingId) || Thing.getById(operation.keepThingId);
            for (const sourceId of operation.sourceThingIds) {
                const source = things.get(sourceId) || Thing.getById(sourceId);
                if (!source || !keeper || !Thing.canMergeStacks(keeper, source)) {
                    fail(`operations.merge.${sourceId}`, 'Reviewed same-holder stacks are no longer mechanically mergeable.', 'Keep them separate and refresh the review before trying again.');
                }
                if (Thing.mergeIntoExistingStack(source, [keeper]) !== keeper) fail(`operations.merge.${sourceId}`, 'Native stack merge did not return the reviewed keeper.', 'Keep the original stacks unchanged and refresh the review.');
                things.delete(sourceId);
            }
            if (keeper.count !== operation.totalCount) fail(`operations.merge.${keeper.id}.count`, 'Merged quantity differs from the approved total.', 'Keep source quantities unchanged and restart review.');
        }
        for (const edit of referenceEdits) {
            if (ItemFamilyReferenceIndex.isNativeLedgerPath(edit.path)) continue;
            if (edit.path[0] === 'chatHistory') {
                const index = edit.path[1];
                if (!affectedChat.has(index)) affectedChat.set(index, clone(chatHistory[index]));
                const next = clone(chatHistory[index]);
                replaceNested(next, edit.path.slice(2), edit.before, edit.after);
                chatHistory[index] = next;
            } else if (edit.path[0] === 'generatedImages') {
                const id = edit.path[1];
                if (!generatedImages.has(id)) fail(displayPath(edit.path), 'Generated image record disappeared after reference preflight.', 'Refresh the review.');
                if (!affectedImages.has(id)) affectedImages.set(id, clone(generatedImages.get(id)));
                const next = clone(generatedImages.get(id));
                replaceNested(next, edit.path.slice(2), edit.before, edit.after);
                generatedImages.set(id, next);
            } else {
                const id = edit.path[1];
                const thing = Thing.getById(id);
                if (!thing && plan.receipt.retiredThingIds.includes(id)) continue;
                if (!thing) fail(displayPath(edit.path), 'Referenced Thing disappeared during commit.', 'Refresh the review.');
                if (!affectedMetadata.has(id)) affectedMetadata.set(id, clone(thing.metadata || {}));
                const metadata = clone(thing.metadata || {});
                replaceNested(metadata, edit.path.slice(3), edit.before, edit.after);
                thing.metadata = metadata;
            }
        }
        for (const choice of plan.operations.art) {
            const families = ItemCatalogue.getFamiliesByName(choice.familyName);
            if (families.length > 1) fail('operations.art.familyName', `Multiple families match ${choice.familyName}.`, 'Resolve catalogue identity before assigning shared artwork.');
            if (families.length === 1) {
                const family = families[0];
                ItemCatalogue.setFamilyImage(family.id, choice.rarity, choice.imageId, {
                    expectedImageId: family.imageByRarity?.[choice.rarity] || null
                });
            }
            // Explicit art also unifies unbound legacy copies. It requires no
            // raw family proof and never changes their mechanics or holder.
            for (const thing of Thing.getAll()) {
                if (!skippedThingIds.has(thing.id) && thing.thingType === 'item' && normalized(thing.name) === normalized(choice.familyName)
                    && rarityKey(thing.rarity) === choice.rarity && thing.imageId !== choice.imageId) {
                    thing.imageId = choice.imageId;
                }
            }
        }
        const artFamilies = new Map(ItemCatalogue.getFamilies().map(family => [family.id, family]));
        for (const thing of Thing.getAll()) {
            if (skippedThingIds.has(thing.id)) continue;
            const family = artFamilies.get(thing.metadata?.itemFamilyId);
            if (!family) continue;
            const sharedImage = family.imageByRarity?.[rarityKey(thing.rarity)] || null;
            if (sharedImage && thing.imageId !== sharedImage) thing.imageId = sharedImage;
        }
        for (const member of draft.source.members) {
            if (!plan.receipt.retiredThingIds.includes(member.thingId)
                && (!Thing.getById(member.thingId) || !holderHas(member.holder, member.thingId))) {
                fail(`things.${member.thingId}.holder`, 'A reviewed survivor left its original holder.', 'Do not move items across holders during migration.');
            }
        }
        if (migrationContextSlice) {
            const retiredSources = [...new Set(plan.operations.merge.flatMap(operation => operation.sourceThingIds))];
            for (const sourceId of retiredSources) {
                if (Thing.getById(sourceId)) {
                    fail(`operations.merge.${sourceId}`, 'A source Thing still exists after its reviewed stack retirement.',
                        'Inspect the native merge before publishing its context result.');
                }
            }
            Globals.finalizeMigrationSourceRetirements(migrationContextSlice, retiredSources);
        }
        return plan.receipt;
    } catch (error) {
        const rollbackErrors = [];
        for (const [index, original] of affectedChat) chatHistory[index] = original;
        for (const [id, original] of affectedImages) generatedImages.set(id, original);
        for (const [id, metadata] of affectedMetadata) {
            const thing = Thing.getById(id);
            if (thing) { try { thing.metadata = metadata; } catch (cause) { rollbackErrors.push(cause); } }
        }
        for (const [id, original] of originalById) {
            try {
                let live = Thing.getById(id);
                if (!live) {
                    reviveById.get(id)();
                    live = Thing.getById(id);
                    if (live !== originalLiveById.get(id)) throw new Error(`Thing ${id} was not restored as its original live object.`);
                } else {
                    live.replaceStateFrom(Thing.fromJSON(original.data, { register: false }), { preserveCreatedAt: false, restoreLastUpdated: true });
                }
                restoreHolder(live, original.holder);
                live.replaceStateFrom(Thing.fromJSON(original.data, { register: false }), { preserveCreatedAt: false, restoreLastUpdated: true });
            } catch (cause) { rollbackErrors.push(cause); }
        }
        for (const snapshot of holderOrders.values()) {
            try { restoreHolderOrder(snapshot); }
            catch (cause) { rollbackErrors.push(cause); }
        }
        for (const [id, imageId] of imageBefore) {
            const thing = Thing.getById(id);
            if (thing && thing.imageId !== imageId) {
                try { thing.imageId = imageId; } catch (cause) { rollbackErrors.push(cause); }
            }
        }
        if (catalogueCommitted) {
            try { ItemCatalogue.restoreTransactionalState(catalogueBefore); }
            catch (cause) { rollbackErrors.push(cause); }
        }
        if (rollbackErrors.length) throw new AggregateError([error, ...rollbackErrors], 'Item family migration failed and rollback was incomplete.', { cause: error });
        throw error;
    }
    };
    const Globals = require('./Globals.js');
    if (!Globals.contextPublicationReady) return commitNativeTransaction();
    const owner = Globals.getTurnPromptContext();
    if (!owner) throw new Error('Item family migration needs the installed context runtime before commit.');
    return Globals.withStagedContextUpdates({
        runtimeGeneration: owner.runtimeGeneration,
        operationId: IdGenerator.nextSequential('context_item_family_migration'),
        operationVersion: '1'
    }, commitNativeTransaction);
}

module.exports = { commitReviewedItemFamilyMigration };
